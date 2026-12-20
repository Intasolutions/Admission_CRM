"""Phase 12 (Sales mobile app): the numbers behind "My Day" and the manager's team view.

Everything here is read-only and computed inside the same visibility rule as every other lead query
(``rbac.lead_scope_q``), with a fixed number of database queries however many leads or people there are.
"""
from datetime import timedelta

from django.db.models import Count, Min, Q
from django.utils import timezone

from .models import Activity, Lead, LeadHandoff, Reminder, SalesTarget
from .rbac import CLOSED_KINDS, EXIT_KINDS, has_perm, lead_scope_q
from .views_reports import _is_open

ACTIVE_REMINDER = ('pending', 'due', 'snoozed', 'rescheduled')
PERIODS = ('day', 'week', 'month')
KIND_LABELS = dict(SalesTarget.KIND_CHOICES)
PERIOD_LABELS = {'day': 'today', 'week': 'this week', 'month': 'this month'}
LIST_LIMIT = 50


def period_start(period, now=None):
    """The start of today, of this week (Monday) or of this month, in the server's local time."""
    local = timezone.localtime(now or timezone.now()).replace(hour=0, minute=0, second=0, microsecond=0)
    if period == 'week':
        return local - timedelta(days=local.weekday())
    if period == 'month':
        return local.replace(day=1)
    return local


def counts_since(kind, since, user_ids=None):
    """``{user id: how many}`` of one kind of work done since ``since`` (one query)."""
    if kind == 'calls':
        rows = Activity.objects.filter(activity_type='call', timestamp__gte=since)
        key = 'user_id'
    elif kind == 'followups':
        rows = Reminder.objects.filter(created_at__gte=since)
        key = 'user_id'
    else:  # handoffs
        rows = LeadHandoff.objects.filter(created_at__gte=since, from_user__isnull=False)
        key = 'from_user_id'
    if user_ids is not None:
        rows = rows.filter(**{f'{key}__in': user_ids})
    return {r[key]: r['n'] for r in rows.values(key).annotate(n=Count('id'))}


def target_table(user_ids):
    """``{(user id, kind, period): value}`` for the given people, with the default (person ``None``) filled in
    for every person who has no target of their own for that kind and period."""
    own, default = {}, {}
    for t in SalesTarget.objects.filter(Q(user__isnull=True) | Q(user_id__in=user_ids)):
        (default if t.user_id is None else own)[(t.user_id, t.kind, t.period)] = t.value
    table = {}
    for uid in user_ids:
        for (_, kind, period), value in default.items():
            table[(uid, kind, period)] = value
        for (owner, kind, period), value in own.items():
            if owner == uid:
                table[(uid, kind, period)] = value
    return table


def progress_for(user_ids, now=None):
    """``{user id: [progress rows]}``: for each target the person has, what they did so far. A fixed number of
    queries: one per kind and period that has at least one target."""
    now = now or timezone.now()
    table = target_table(user_ids)
    wanted = sorted({(kind, period) for (_, kind, period) in table})
    done = {(kind, period): counts_since(kind, period_start(period, now), user_ids) for kind, period in wanted}
    order = {k: i for i, (k, _) in enumerate(SalesTarget.KIND_CHOICES)}
    out = {uid: [] for uid in user_ids}
    for (uid, kind, period), value in table.items():
        n = done[(kind, period)].get(uid, 0)
        out[uid].append({'kind': kind, 'label': KIND_LABELS[kind], 'period': period, 'period_label': PERIOD_LABELS[period],
                         'target': value, 'done': n, 'percent': min(100, round(n * 100 / value)) if value else 100})
    for rows in out.values():
        rows.sort(key=lambda r: (order[r['kind']], PERIODS.index(r['period'])))
    return out


def mask(value, user):
    from .serializers import mask_phone
    return value if has_perm(user, 'leads.view_contact') else mask_phone(value)


def reminder_row(r, user):
    lead = r.lead
    return {'id': r.id, 'lead_id': lead.id, 'lead_name': lead.name, 'phone': mask(lead.phone, user),
            'stage_name': lead.stage.name if lead.stage_id else None, 'scheduled_at': r.scheduled_at,
            'note': r.note or '', 'status': r.status}


def my_day(user):
    """What a sales person should do now: overdue and due follow-ups, fresh leads nobody called yet, the shared queue,
    and how they stand against their targets."""
    now = timezone.now()
    today_start = period_start('day', now)
    tomorrow = today_start + timedelta(days=1)
    data = {'generated_at': now, 'overdue': [], 'today': [], 'upcoming_count': 0, 'new_leads': [], 'queue': 0,
            'calls_today': Activity.objects.filter(user=user, activity_type='call', timestamp__gte=today_start).count(),
            'targets': progress_for([user.id], now)[user.id]}

    if has_perm(user, 'reminders.view'):
        active = (Reminder.objects.filter(user=user, status__in=ACTIVE_REMINDER).filter(lead_scope_q(user, 'lead__'))
                  .select_related('lead__stage'))
        if not has_perm(user, 'leads.view_closed'):
            active = active.exclude(lead__stage__kind__in=CLOSED_KINDS)
        data['overdue'] = [reminder_row(r, user) for r in active.filter(scheduled_at__lt=now).order_by('scheduled_at')[:LIST_LIMIT]]
        data['today'] = [reminder_row(r, user) for r in active.filter(scheduled_at__gte=now, scheduled_at__lt=tomorrow).order_by('scheduled_at')[:LIST_LIMIT]]
        data['upcoming_count'] = active.filter(scheduled_at__gte=tomorrow).count()

    leads = Lead.objects.filter(lead_scope_q(user))
    if not has_perm(user, 'leads.view_closed'):
        leads = leads.exclude(stage__kind__in=EXIT_KINDS)
    open_leads = leads.filter(_is_open())
    fresh = open_leads.filter(assigned_to=user, last_contacted_at__isnull=True).select_related('stage').order_by('-created_at')[:20]
    data['new_leads'] = [{'id': l.id, 'name': l.name, 'phone': mask(l.phone, user), 'stage_name': l.stage.name if l.stage_id else None,
                          'created_at': l.created_at} for l in fresh]
    data['queue'] = open_leads.filter(assigned_to__isnull=True, stage__pipeline='sales').count() if has_perm(user, 'leads.view') else 0
    return data


def my_followups(user):
    """The person's own open follow-ups in three lists: overdue, today (the rest of today) and coming up."""
    now = timezone.now()
    tomorrow = period_start('day', now) + timedelta(days=1)
    data = {'generated_at': now, 'overdue': [], 'today': [], 'later': [], 'later_total': 0}
    if not has_perm(user, 'reminders.view'):
        return data
    active = (Reminder.objects.filter(user=user, status__in=ACTIVE_REMINDER).filter(lead_scope_q(user, 'lead__'))
              .select_related('lead__stage'))
    if not has_perm(user, 'leads.view_closed'):
        active = active.exclude(lead__stage__kind__in=CLOSED_KINDS)
    later = active.filter(scheduled_at__gte=tomorrow)
    data['overdue'] = [reminder_row(r, user) for r in active.filter(scheduled_at__lt=now).order_by('scheduled_at')[:LIST_LIMIT]]
    data['today'] = [reminder_row(r, user) for r in active.filter(scheduled_at__gte=now, scheduled_at__lt=tomorrow).order_by('scheduled_at')[:LIST_LIMIT]]
    data['later'] = [reminder_row(r, user) for r in later.order_by('scheduled_at')[:LIST_LIMIT]]
    data['later_total'] = later.count()
    return data


def team_activity(viewer):
    """The manager's view: one row per active sales person, and the state of the shared queue."""
    from django.contrib.auth import get_user_model
    User = get_user_model()
    now = timezone.now()
    people = list(User.objects.filter(is_active=True, profile__role__pipeline_access='sales', profile__role__is_external=False)
                  .select_related('profile__role').order_by('username'))
    ids = [p.id for p in people]
    leads = Lead.objects.filter(lead_scope_q(viewer)).filter(_is_open())

    per_person = {r['assigned_to']: r for r in leads.filter(assigned_to__in=ids).values('assigned_to').annotate(
        open=Count('id'), untouched=Count('id', filter=Q(last_contacted_at__isnull=True)))}
    overdue = dict(Reminder.objects.filter(user_id__in=ids, status__in=ACTIVE_REMINDER, scheduled_at__lt=now)
                   .filter(lead_scope_q(viewer, 'lead__')).values_list('user').annotate(n=Count('id')))
    calls_today = counts_since('calls', period_start('day', now), ids)
    followups_today = counts_since('followups', period_start('day', now), ids)
    handoffs_month = counts_since('handoffs', period_start('month', now), ids)
    progress = progress_for(ids, now)

    queue = leads.filter(assigned_to__isnull=True, stage__pipeline='sales')
    oldest = queue.aggregate(oldest=Min('created_at'))['oldest']
    return {
        'generated_at': now,
        'queue': {'waiting': queue.count(), 'oldest_waiting_hours': round((now - oldest).total_seconds() / 3600, 1) if oldest else 0},
        'people': [{
            'id': p.id, 'username': p.username, 'name': p.get_full_name() or p.username,
            'open_leads': per_person.get(p.id, {}).get('open', 0),
            'untouched_leads': per_person.get(p.id, {}).get('untouched', 0),
            'overdue_followups': overdue.get(p.id, 0),
            'calls_today': calls_today.get(p.id, 0),
            'followups_today': followups_today.get(p.id, 0),
            'handoffs_this_month': handoffs_month.get(p.id, 0),
            'targets': progress[p.id],
        } for p in people],
    }
