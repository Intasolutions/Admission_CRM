"""The incentive engine (BRD 4.6): split a course amount when a seat converts, let Admin decide
who earns shared shares, and let Finance settle balances into an append-only ledger.

Money rules: Decimal only, two places, rounding remainder always goes to Admin/company so the
shares add up to the course amount to the paisa. Everything that changes several rows runs in one
transaction. Ledger rows are written once and never changed (see ``models.AppendOnlyModel``)."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Max, Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import (
    Activity, CallRecord, IncentiveAccrual, IncentiveAllocation, IncentiveEntry, Lead,
    LeadAuditLog, LeadDocument, LeadHandoff, LedgerEntry, Settlement, SplitRule,
)

CENT = Decimal('0.01')
HUNDRED = Decimal('100')
TEAMS = ('sales', 'paperwork')


def money(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


# ── Rules ────────────────────────────────────────────────────────────────────

def validate_rule_percentages(values):
    """``values``: dict of the six percentages. Raises ValidationError with a plain message."""
    pcts = {k: Decimal(str(v)) for k, v in values.items()}
    for key, pct in pcts.items():
        if pct < 0 or pct > 100:
            raise ValidationError({key: 'Use a percentage between 0 and 100.'})
    direct = pcts['marketer_pct'] + pcts['sales_pct'] + pcts['paperwork_pct'] + pcts['admin_pct']
    if direct != HUNDRED:
        raise ValidationError(f'Marketer + Sales + Paperwork + Admin must add up to 100% (now {direct}%).')
    for tier in ('b2b_tier1_pct', 'b2b_tier2_pct'):
        if pcts[tier] > pcts['marketer_pct'] + pcts['admin_pct']:
            raise ValidationError({tier: 'A partner share cannot be more than the Marketer and Admin shares together.'})


def active_rule(course):
    rule = SplitRule.objects.filter(course=course, is_active=True).first() if course else None
    return rule or SplitRule.objects.filter(course__isnull=True, is_active=True).first()


def compute_split(amount, rule, source_kind, tier=None):
    """Pure split of ``amount``. ``source_kind``: 'marketer', 'b2b_partner' or None.
    Returns ``{'source': (pct, amount), 'sales': ..., 'paperwork': ..., 'admin': ...}``; Admin gets
    whatever is left, so the parts always add up exactly."""
    amount = money(amount)
    if source_kind == 'b2b_partner':
        source_pct = rule.b2b_tier2_pct if tier == 2 else rule.b2b_tier1_pct
    elif source_kind == 'marketer':
        source_pct = rule.marketer_pct
    else:
        source_pct = Decimal('0')
    out = {
        'source': (Decimal(source_pct), money(amount * Decimal(source_pct) / HUNDRED)),
        'sales': (Decimal(rule.sales_pct), money(amount * Decimal(rule.sales_pct) / HUNDRED)),
        'paperwork': (Decimal(rule.paperwork_pct), money(amount * Decimal(rule.paperwork_pct) / HUNDRED)),
    }
    paid = sum(v[1] for v in out.values())
    paid_pct = sum(v[0] for v in out.values())
    out['admin'] = (HUNDRED - paid_pct, amount - paid)
    return out


def split_among(share, percents):
    """Divide ``share`` by the given percents (a list adding to 100); the last gets the remainder."""
    amounts = [money(share * Decimal(p) / HUNDRED) for p in percents]
    amounts[-1] = share - sum(amounts[:-1])
    return amounts


# ── Who worked the lead ──────────────────────────────────────────────────────

def contributors(lead, team):
    """People who worked ``lead`` in ``team``'s part of the journey, with what they did.
    Sales = before the handoff to Paperwork (or all of it when there was none); Paperwork = after."""
    return contributors_for([(lead.id, team)])[(lead.id, team)]


CHUNK = 500   # ids per query: stays far below every database's limit on query parameters


def _chunks(values):
    values = list(values)
    for i in range(0, len(values), CHUNK):
        yield values[i:i + CHUNK]


def contributors_for(pairs):
    """``contributors`` for many (lead id, team) pairs at once, in a fixed number of queries.
    Returns {(lead_id, team): [{'user', 'stage_changes', 'uploads', 'calls', 'notes'}]}."""
    pairs = list(dict.fromkeys(pairs))
    if not pairs:
        return {}
    teams_by_lead = defaultdict(set)
    for lead_id, team in pairs:
        teams_by_lead[lead_id].add(team)
    lead_ids = list(teams_by_lead)

    cutoffs = {}
    for ids in _chunks(lead_ids):
        for lead_id, created in LeadHandoff.objects.filter(lead_id__in=ids).order_by('created_at').values_list('lead_id', 'created_at'):
            cutoffs.setdefault(lead_id, created)

    def in_team(lead_id, team, ts):
        cutoff = cutoffs.get(lead_id)
        if cutoff is None:
            return team == 'sales'
        return ts < cutoff if team == 'sales' else ts >= cutoff

    people = defaultdict(lambda: defaultdict(lambda: {'stage_changes': 0, 'uploads': 0, 'calls': 0, 'notes': 0}))

    def count(rows, kind):
        for lead_id, user_id, ts in rows:
            for team in teams_by_lead[lead_id]:
                if in_team(lead_id, team, ts):
                    people[(lead_id, team)][user_id][kind] += 1

    audit_actions = ['Stage Changed', 'Follow-up Date Set', 'Follow-up Date Changed']
    for ids in _chunks(lead_ids):
        count(LeadAuditLog.objects.filter(lead_id__in=ids, user__isnull=False, action__in=audit_actions)
              .values_list('lead_id', 'user_id', 'timestamp'), 'stage_changes')
    for ids in _chunks(lead_ids):
        count(LeadDocument.objects.filter(lead_id__in=ids).values_list('lead_id', 'user_id', 'uploaded_at'), 'uploads')
    for ids in _chunks(lead_ids):
        count(CallRecord.objects.filter(lead_id__in=ids).values_list('lead_id', 'user_id', 'timestamp'), 'calls')
    for ids in _chunks(lead_ids):
        count(Activity.objects.filter(lead_id__in=ids).values_list('lead_id', 'user_id', 'timestamp'), 'notes')

    # Admin's own clicks (confirming a conversion, moving a stage for someone) are administration,
    # not work on the lead, so Admin is never counted as a contributor.
    user_ids = {uid for per_user in people.values() for uid in per_user if uid is not None}
    users = {}
    for ids in _chunks(user_ids):
        for u in User.objects.filter(id__in=ids, is_active=True).select_related('profile__role'):
            if not _is_external(u) and not _is_admin(u):
                users[u.id] = u
    return {pair: [{'user': users[uid], **stats} for uid, stats in people.get(pair, {}).items() if uid in users] for pair in pairs}


def _is_admin(user):
    profile = getattr(user, 'profile', None)
    return bool(user.is_superuser or (profile and profile.role.is_locked))


def _is_external(user):
    profile = getattr(user, 'profile', None)
    return bool(profile and profile.role.is_external)


# ── Accrual ──────────────────────────────────────────────────────────────────

def _audit(lead, user, action, text):
    LeadAuditLog.objects.create(lead=lead, user=user, action=action, new_value=text)


@transaction.atomic
def accrue(lead, actor=None):
    """Create the incentive entries for a converted lead. Safe to call twice (returns the live
    accrual). Returns None when there is nothing to split (no course amount or no rule)."""
    live = IncentiveAccrual.objects.filter(lead=lead, reversed_at__isnull=True).first()
    if live:
        return live
    course = lead.course
    if course is None or course.commissionable_amount <= 0:
        _audit(lead, actor, 'Incentive Not Calculated', 'Set the lead\'s course (with a commissionable amount) and calculate again.')
        return None
    rule = active_rule(course)
    if rule is None:
        _audit(lead, actor, 'Incentive Not Calculated', 'No split rule is set up yet.')
        return None

    if lead.b2b_partner_id:
        source_kind, source_user = 'b2b_partner', lead.b2b_partner
    elif lead.source == 'marketer' and lead.source_user_id:
        source_kind, source_user = 'marketer', lead.source_user
    else:
        source_kind, source_user = None, None  # unallocated: stays in the company pool
    split = compute_split(course.commissionable_amount, rule, source_kind, lead.b2b_tier)

    accrual = IncentiveAccrual.objects.create(
        lead=lead, course=course, amount=money(course.commissionable_amount), rule=rule, created_by=actor)
    entries = []
    admin_pct, admin_amount = split['admin']
    if source_kind:
        pct, amount = split['source']
        entries.append(IncentiveEntry(accrual=accrual, lead=lead, beneficiary=source_user, role=source_kind,
                                      percent=pct, amount=amount, status='payable'))
    for team in TEAMS:
        pct, amount = split[team]
        if amount > 0:
            entries.append(IncentiveEntry(accrual=accrual, lead=lead, role=team, percent=pct, amount=amount,
                                          status='awaiting_allocation'))
    entries.append(IncentiveEntry(accrual=accrual, lead=lead, role='admin', percent=admin_pct, amount=admin_amount,
                                  status='company', note='Company share' + ('' if source_kind else ' (includes the unallocated lead-source share)')))
    IncentiveEntry.objects.bulk_create(entries)
    _audit(lead, actor, 'Incentive Calculated', f'{accrual.amount} split using rule v{rule.version}')
    for team in TEAMS:
        auto_allocate(lead, team)
    return accrual


def auto_allocate(lead, team):
    """One person worked the team's part: give them the share without waiting for Admin."""
    if not IncentiveEntry.objects.filter(lead=lead, role=team, status='awaiting_allocation').exists():
        return
    people = contributors(lead, team)
    if len(people) == 1:
        allocate(lead, team, [(people[0]['user'], Decimal('100'))], decided_by=None,
                 reason='Only person who worked this part of the lead', auto=True)


@transaction.atomic
def allocate(lead, team, splits, decided_by, reason, auto=False, company=False):
    """Set who earns ``team``'s share of ``lead``. ``splits`` = [(user, percent)] adding to 100,
    or ``company=True`` to keep the share in the company pool. Replaces an earlier, unpaid decision."""
    if team not in TEAMS:
        raise ValidationError({'team': 'Choose sales or paperwork.'})
    accrual = IncentiveAccrual.objects.filter(lead=lead, reversed_at__isnull=True).first()
    if accrual is None:
        raise ValidationError('This lead has no calculated incentive yet.')
    current = IncentiveEntry.objects.select_for_update().filter(accrual=accrual, role=team).exclude(status='reversed')
    if current.filter(status='settled').exists():
        raise ValidationError('This share has already been paid and can no longer be changed.')
    if not auto and not str(reason or '').strip():
        raise ValidationError({'reason': 'Write why you chose this split.'})

    pct = accrual.rule.sales_pct if team == 'sales' else accrual.rule.paperwork_pct
    share = money(accrual.amount * Decimal(pct) / HUNDRED)
    if company:
        splits = [(None, Decimal('100'))]
    else:
        if not splits:
            raise ValidationError({'splits': 'Choose at least one person.'})
        if sum(Decimal(str(p)) for _, p in splits) != HUNDRED:
            raise ValidationError({'splits': 'The percentages must add up to exactly 100.'})
        if any(Decimal(str(p)) <= 0 for _, p in splits) or len({u.id for u, _ in splits}) != len(splits):
            raise ValidationError({'splits': 'Each person once, with a percentage above 0.'})
        for user, _ in splits:
            if not user.is_active or _is_external(user):
                raise ValidationError({'splits': f'{user.username} cannot earn staff incentives.'})

    current.update(status='reversed', note='Replaced by a newer allocation')
    decision = (IncentiveAllocation.objects.filter(lead=lead, team=team).aggregate(m=Max('decision'))['m'] or 0) + 1
    percents = [Decimal(str(p)) for _, p in splits]
    amounts = split_among(share, percents)
    for (user, p), amount in zip(splits, amounts):
        IncentiveAllocation.objects.create(lead=lead, team=team, user=user, percent=p, decision=decision,
                                           auto=auto, decided_by=decided_by, reason=(reason or '')[:255])
        IncentiveEntry.objects.create(
            accrual=accrual, lead=lead, beneficiary=user, role=team,
            percent=money(Decimal(pct) * Decimal(str(p)) / HUNDRED), amount=amount,
            status='company' if user is None else 'payable',
            note='Kept by the company' if user is None else '')
    who = 'company' if company else ', '.join(f'{u.username} {p}%' for u, p in splits)
    _audit(lead, decided_by, 'Incentive Allocated', f'{team}: {who}' + (f' ({reason})' if reason else ''))


@transaction.atomic
def reverse_conversion(lead, actor, reason):
    """Undo a conversion's incentives. Unpaid entries are cancelled; money already paid gets a
    negative entry that Finance recovers from the person's next payment. Nothing is deleted."""
    accrual = IncentiveAccrual.objects.filter(lead=lead, reversed_at__isnull=True).first()
    if accrual is None:
        raise ValidationError('There is nothing to reverse for this lead.')
    if not str(reason or '').strip():
        raise ValidationError({'reason': 'Write why this is being reversed.'})
    for entry in list(accrual.entries.select_for_update()):
        if entry.status in ('payable', 'awaiting_allocation', 'company'):
            entry.status = 'reversed'
            entry.note = 'Conversion reversed'
            entry.save(update_fields=['status', 'note'])
        elif entry.status == 'settled' and entry.amount > 0 and entry.beneficiary_id:
            IncentiveEntry.objects.create(
                accrual=accrual, lead=lead, beneficiary=entry.beneficiary, role=entry.role, percent=entry.percent,
                amount=-entry.amount, status='payable', note='Recovery: conversion reversed after payment')
    accrual.reversed_at = timezone.now()
    accrual.save(update_fields=['reversed_at'])
    _audit(lead, actor, 'Incentive Reversed', reason)


# ── Settlement (Finance) ─────────────────────────────────────────────────────

def balances():
    """Payable balance per person: [{'user', 'total', 'entries'}], biggest first."""
    rows = (IncentiveEntry.objects.filter(status='payable', beneficiary__isnull=False)
            .values('beneficiary').annotate(total=Sum('amount')))
    users = {u.id: u for u in User.objects.filter(id__in=[r['beneficiary'] for r in rows]).select_related('profile__role')}
    return sorted(({'user': users[r['beneficiary']], 'total': r['total']} for r in rows), key=lambda r: -r['total'])


@transaction.atomic
def settle(user_id, finance_user, reference, paid_on, notes=''):
    """Pay everything payable to one person: balance to 0, immutable ledger lines, one receipt."""
    entries = list(IncentiveEntry.objects.select_for_update().select_related('lead')
                   .filter(beneficiary_id=user_id, status='payable'))
    if not entries:
        raise ValidationError('This person has nothing payable.')
    total = sum(e.amount for e in entries)
    if total <= 0:
        raise ValidationError('The payable entries add up to zero or less (a recovery); there is nothing to pay.')
    if not str(reference or '').strip():
        raise ValidationError({'reference': 'Enter the payment reference.'})
    settlement = Settlement.objects.create(
        beneficiary_id=user_id, total=total, reference=reference.strip()[:120], paid_on=paid_on,
        notes=(notes or '')[:255], finance_user=finance_user)
    LedgerEntry.objects.bulk_create([
        LedgerEntry(settlement=settlement, entry=e, beneficiary_id=user_id, lead_id_ref=e.lead_id,
                    lead_name=e.lead.name, role=e.role, amount=e.amount, finance_user=finance_user)
        for e in entries])
    IncentiveEntry.objects.filter(pk__in=[e.pk for e in entries]).update(status='settled')
    Lead.objects.filter(pk__in={e.lead_id for e in entries if e.role == 'b2b_partner'},
                        b2b_partner_id=user_id).update(incentive_settled_at=timezone.now())
    return settlement
