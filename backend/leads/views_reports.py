"""Phase 7: role dashboards and reports. Everything is computed on the server, inside the same
visibility rule as every other lead query (``rbac.lead_scope_q``), with a fixed number of database
queries however many leads there are (no per-lead loops, no downloading every lead into the browser).

  GET /api/dashboard/overview/      dashboard.view        numbers for the signed-in user's role
  GET /api/reports/funnel/          reports.view          leads per step of the Sales / Paperwork pipeline
  GET /api/reports/sources/         reports.view          leads, conversions and Lost per lead source
  GET /api/reports/lost-reasons/    reports.lost          why leads were lost
  GET /api/reports/payouts/         finance.view_ledger   what Finance has paid, by month and person
  GET /api/reports/evidence/        audit.view            how many stage changes have proof, and who skipped it
"""
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db.models import Count, Exists, OuterRef, Q, Sum
from django.db.models.functions import TruncMonth
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from . import pipelines
from .models import (Campaign, IncentiveEntry, Lead, LeadAuditLog, LeadStage, Pipeline, Reminder, Settlement,
                     default_pipeline_id)
from .permissions import HasPerm
from .rbac import EXIT_KINDS, has_perm, is_admin, lead_scope, lead_scope_q, pipeline_access
from .rbac import pipeline_ids as rbac_pipeline_ids

User = get_user_model()

WON_KINDS = ('won', 'closed')
STUCK_DAYS = 7              # an open lead nobody touched for this long counts as "stuck"
EVIDENCE_LIST_LIMIT = 50


def money(value):
    return f'{Decimal(value or 0):.2f}'


def scoped_leads(user):
    return Lead.objects.filter(lead_scope_q(user))


def pipeline_filter(queryset, request, field='pipeline_id'):
    """``?pipeline_id=<id>`` narrows a lead queryset to one pipeline and ``?campaign=<id>`` to one campaign
    (a bad value is a 400, not silence)."""
    for param, lookup in (('pipeline_id', field), ('campaign', 'campaign_id')):
        raw = request.query_params.get(param)
        if raw in (None, ''):
            continue
        try:
            queryset = queryset.filter(**{lookup: int(raw)})
        except (TypeError, ValueError):
            raise ValidationError({param: 'Send the number from the list.'})
    return queryset


def _is_open(prefix='stage__'):
    """Open work: not won, closed or an exit stage (a lead with no stage counts as open)."""
    return ~Q(**{f'{prefix}kind__in': WON_KINDS + EXIT_KINDS}) | Q(**{f'{prefix}isnull': True})


def role_kind(user):
    """Which dashboard the person gets. Decided by what they can do, never by a role's name."""
    if is_admin(user):
        return 'admin'
    if has_perm(user, 'finance.settle') or (has_perm(user, 'incentives.view_all') and lead_scope(user) == 'none'):
        return 'finance'
    access = pipeline_access(user)
    if access in ('sales', 'paperwork'):
        return access
    if lead_scope(user) == 'created':
        return 'marketer'
    return 'manager' if lead_scope(user) in ('all', 'team') else 'staff'


class Overview(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'dashboard.view'}

    def get(self, request):
        user = request.user
        now = timezone.now()
        today = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
        d7, d30 = now - timedelta(days=7), now - timedelta(days=30)
        leads = pipeline_filter(scoped_leads(user), request)
        won, lost, open_ = Q(stage__kind__in=WON_KINDS), Q(stage__kind__in=EXIT_KINDS), _is_open()

        # One query for every headline number
        agg = leads.aggregate(
            total=Count('id'), open=Count('id', filter=open_), won=Count('id', filter=won), lost=Count('id', filter=lost),
            new_7d=Count('id', filter=Q(created_at__gte=d7)), new_30d=Count('id', filter=Q(created_at__gte=d30)),
            won_30d=Count('id', filter=won & Q(updated_at__gte=d30)),
            stuck=Count('id', filter=open_ & Q(updated_at__lt=now - timedelta(days=STUCK_DAYS))),
            mine_open=Count('id', filter=open_ & Q(assigned_to=user)),
            mine_won_30d=Count('id', filter=won & Q(assigned_to=user, updated_at__gte=d30)),
            queue=Count('id', filter=open_ & Q(assigned_to__isnull=True, stage__pipeline='sales')),
        )
        total = agg['total']
        data = {
            'kind': role_kind(user),
            'leads': {'total': total, 'open': agg['open'], 'converted': agg['won'], 'lost': agg['lost'],
                      'new_7d': agg['new_7d'], 'new_30d': agg['new_30d'], 'converted_30d': agg['won_30d'],
                      'stuck': agg['stuck'], 'conversion_rate': round(agg['won'] * 100 / total, 1) if total else 0},
            'mine': {'open': agg['mine_open'], 'converted_30d': agg['mine_won_30d']},
            'queue': agg['queue'] if pipeline_access(user) in ('sales', 'all') else 0,
        }
        data['by_stage'] = [
            {'stage': r['stage__name'] or 'No stage', 'pipeline': r['stage__pipeline'] or 'none', 'kind': r['stage__kind'] or 'open', 'count': r['count']}
            for r in leads.values('stage__name', 'stage__pipeline', 'stage__kind', 'stage__order').annotate(count=Count('id')).order_by('stage__order', 'stage__name')
        ]

        if has_perm(user, 'reminders.view'):
            due = Reminder.objects.filter(user=user, status__in=('pending', 'due', 'snoozed', 'rescheduled')).filter(lead_scope_q(user, 'lead__'))
            f = due.aggregate(overdue=Count('id', filter=Q(scheduled_at__lt=now)),
                              today=Count('id', filter=Q(scheduled_at__gte=now, scheduled_at__lt=today + timedelta(days=1))),
                              next_7d=Count('id', filter=Q(scheduled_at__gte=now, scheduled_at__lt=now + timedelta(days=7))))
            data['followups'] = f

        if has_perm(user, 'incentives.view_own'):
            own = IncentiveEntry.objects.filter(beneficiary=user).exclude(status='reversed')
            sums = own.aggregate(payable=Sum('amount', filter=Q(status='payable')), paid=Sum('amount', filter=Q(status='settled')))
            data['earnings'] = {'payable': money(sums['payable']), 'paid': money(sums['paid'])}

        if has_perm(user, 'incentives.view_all'):
            rows = {r['status']: r for r in IncentiveEntry.objects.values('status').annotate(t=Sum('amount'), n=Count('id'))}
            paid_30d = Settlement.objects.filter(created_at__gte=d30).aggregate(t=Sum('total'))['t']
            data['money'] = {
                'payable': money(rows.get('payable', {}).get('t')),
                'people_owed': IncentiveEntry.objects.filter(status='payable', beneficiary__isnull=False).values('beneficiary').distinct().count(),
                'awaiting_allocation': money(rows.get('awaiting_allocation', {}).get('t')),
                'awaiting_allocation_entries': rows.get('awaiting_allocation', {}).get('n', 0),
                'paid_total': money(rows.get('settled', {}).get('t')),
                'paid_30d': money(paid_30d),
            }

        if has_perm(user, 'reports.view') and lead_scope(user) == 'all':
            team = (leads.filter(assigned_to__isnull=False).values('assigned_to__username')
                    .annotate(open=Count('id', filter=open_), converted_30d=Count('id', filter=won & Q(updated_at__gte=d30)))
                    .order_by('-open', 'assigned_to__username')[:25])
            data['team'] = [{'user': r['assigned_to__username'], 'open': r['open'], 'converted_30d': r['converted_30d']} for r in team]

        if is_admin(user):
            data['partners'] = {
                'active_referrals': Lead.objects.filter(b2b_partner__isnull=False, incentive_settled_at__isnull=True).count(),
                'partners': Lead.objects.filter(b2b_partner__isnull=False).values('b2b_partner').distinct().count(),
            }
        return Response(data)


class ReportBase(APIView):
    permission_classes = [HasPerm]


class Funnel(ReportBase):
    """How many leads are at or beyond each step. A lead that has moved on has passed the earlier steps,
    so "reached" counts leads now at or beyond the step. Leads that dropped out are listed separately."""
    perm_map = {'get': 'reports.view'}

    def get(self, request):
        pipeline = request.query_params.get('pipeline', 'sales')
        if pipeline not in ('sales', 'paperwork'):
            raise ValidationError({'pipeline': 'Use sales or paperwork.'})
        # The funnel is for ONE pipeline: the chosen campaign's, else the chosen one, else the CRM's default
        raw = request.query_params.get('pipeline_id')
        raw_campaign = request.query_params.get('campaign')
        allowed = rbac_pipeline_ids(request.user)
        campaign = None
        if raw_campaign not in (None, ''):
            try:
                campaign = Campaign.objects.select_related('default_pipeline').get(pk=int(raw_campaign))
            except (TypeError, ValueError, Campaign.DoesNotExist):
                raise ValidationError({'campaign': 'Choose a campaign from the list.'})
        try:
            if campaign is not None:
                chosen = pipelines.campaign_pipeline(campaign)
                if raw not in (None, '') and int(raw) != chosen.pk:
                    raise ValidationError({'pipeline_id': f"Campaign '{campaign.name}' uses the pipeline '{chosen.name}'."})
            else:
                chosen = Pipeline.objects.get(pk=int(raw)) if raw not in (None, '') else Pipeline.objects.get(pk=default_pipeline_id())
        except (TypeError, ValueError, Pipeline.DoesNotExist):
            raise ValidationError({'pipeline_id': 'Choose a pipeline from the list.'})
        if allowed is not None and chosen.pk not in allowed:
            if raw not in (None, '') or campaign is not None:
                raise ValidationError({'campaign' if campaign is not None else 'pipeline_id': 'Choose a pipeline from the list.'})
            chosen = Pipeline.objects.filter(pk__in=allowed).order_by('order', 'id').first() or chosen
        leads = scoped_leads(request.user).filter(pipeline=chosen)
        if campaign is not None:
            leads = leads.filter(campaign=campaign)
        per_stage = {r['stage']: r['n'] for r in leads.values('stage').annotate(n=Count('id'))}
        all_stages = list(LeadStage.objects.filter(pipeline_ref=chosen).order_by('order', 'id'))
        steps = [s for s in all_stages if s.pipeline == pipeline]
        step_ids = {s.id for s in steps}
        # Leads sitting in a LATER stage outside this pipeline have finished every step of it
        converted = {s.id for s in all_stages if s.kind in WON_KINDS}
        later = converted | ({s.id for s in all_stages if s.pipeline == 'paperwork'} if pipeline == 'sales' else set())
        beyond = sum(per_stage.get(i, 0) for i in later - step_ids)
        counts = [per_stage.get(s.id, 0) for s in steps]
        rows, first = [], None
        for i, step in enumerate(steps):
            reached = sum(counts[i:]) + beyond
            first = reached if first is None else first
            rows.append({'stage': step.name, 'kind': step.kind, 'now_here': counts[i], 'reached': reached,
                         'percent_of_first': round(reached * 100 / first, 1) if first else 0})
        dropped = {r['stage__kind']: r['n'] for r in leads.filter(stage__kind__in=EXIT_KINDS).values('stage__kind').annotate(n=Count('id'))}
        return Response({'pipeline': pipeline, 'pipeline_id': chosen.id, 'pipeline_name': chosen.name,
                         'campaign_id': campaign.id if campaign else None, 'campaign_name': campaign.name if campaign else None,
                         'steps': rows, 'dropped': dropped})


class Sources(ReportBase):
    perm_map = {'get': 'reports.view'}

    def get(self, request):
        rows = (pipeline_filter(scoped_leads(request.user), request).values('source')
                .annotate(leads=Count('id'), converted=Count('id', filter=Q(stage__kind__in=WON_KINDS)),
                          lost=Count('id', filter=Q(stage__kind__in=EXIT_KINDS)),
                          open=Count('id', filter=_is_open()))
                .order_by('-leads', 'source'))
        labels = dict(Lead.SOURCE_CHOICES)
        out = []
        for r in rows:
            key = r['source'] or 'unknown'
            out.append({'source': key, 'label': labels.get(r['source'], 'Not recorded'), 'leads': r['leads'], 'open': r['open'],
                        'converted': r['converted'], 'lost': r['lost'],
                        'conversion_rate': round(r['converted'] * 100 / r['leads'], 1) if r['leads'] else 0})
        return Response({'sources': out})


class LostReasons(ReportBase):
    perm_map = {'get': 'reports.lost'}

    def get(self, request):
        leads = pipeline_filter(scoped_leads(request.user), request).filter(stage__kind__in=EXIT_KINDS)
        by_kind = {r['stage__kind']: r['n'] for r in leads.values('stage__kind').annotate(n=Count('id'))}
        reasons = (leads.filter(stage__kind='lost').values('lost_reason_ref__name').annotate(n=Count('id')).order_by('-n', 'lost_reason_ref__name'))
        return Response({
            'by_kind': by_kind,
            'reasons': [{'reason': r['lost_reason_ref__name'] or 'No reason recorded', 'count': r['n']} for r in reasons],
        })


class Payouts(ReportBase):
    perm_map = {'get': 'finance.view_ledger'}

    def get(self, request):
        by_month = (Settlement.objects.annotate(month=TruncMonth('paid_on')).values('month')
                    .annotate(total=Sum('total'), payments=Count('id')).order_by('-month')[:24])
        by_person = (Settlement.objects.values('beneficiary__username').annotate(total=Sum('total'), payments=Count('id'))
                     .order_by('-total', 'beneficiary__username')[:50])
        recent = Settlement.objects.select_related('beneficiary')[:20]
        return Response({
            'by_month': [{'month': r['month'].strftime('%Y-%m') if r['month'] else None, 'total': money(r['total']), 'payments': r['payments']} for r in by_month],
            'by_person': [{'user': r['beneficiary__username'], 'total': money(r['total']), 'payments': r['payments']} for r in by_person],
            'recent': [{'id': s.id, 'user': s.beneficiary.username, 'total': money(s.total), 'paid_on': s.paid_on, 'reference': s.reference} for s in recent],
        })


class Evidence(ReportBase):
    """Stage changes with and without proof. Anything without proof was done by someone allowed to skip the rule.
    It names people, so it needs the same permission as the audit trail."""
    perm_map = {'get': 'audit.view'}

    def get(self, request):
        try:
            days = min(max(int(request.query_params.get('days', 30)), 1), 365)
        except (TypeError, ValueError):
            days = 30
        since = timezone.now() - timedelta(days=days)
        # An Admin moving a lead to another pipeline lands it on that pipeline's first stage: that is not a step forward
        # that needs proof, so those rows (written in the same moment as a "Pipeline Changed" row) are left out
        moved = LeadAuditLog.objects.filter(
            action='Pipeline Changed', lead=OuterRef('lead'),
            timestamp__gte=OuterRef('timestamp') - timedelta(seconds=5), timestamp__lte=OuterRef('timestamp') + timedelta(seconds=5))
        changes = (LeadAuditLog.objects.filter(action='Stage Changed', timestamp__gte=since)
                   .filter(lead_scope_q(request.user, 'lead__')).exclude(Exists(moved)))
        has_docs = Exists(LeadAuditLog.evidence_documents.through.objects.filter(leadauditlog_id=OuterRef('pk')))
        has_calls = Exists(LeadAuditLog.evidence_calls.through.objects.filter(leadauditlog_id=OuterRef('pk')))
        with_proof = Q(has_docs) | Q(has_calls)
        missing = changes.exclude(with_proof)
        total = changes.count()
        without = missing.count()
        by_user = {}
        for r in changes.values('user__username').annotate(n=Count('id')):
            name = r['user__username'] or 'System'
            by_user[name] = {'user': name, 'changes': r['n'], 'without_proof': 0}
        for r in missing.values('user__username').annotate(n=Count('id')):
            by_user[r['user__username'] or 'System']['without_proof'] = r['n']
        rows = list(by_user.values())
        for r in rows:
            r['percent_with_proof'] = round((r['changes'] - r['without_proof']) * 100 / r['changes'], 1) if r['changes'] else 100
        rows.sort(key=lambda r: (-r['without_proof'], r['user']))
        listing = missing.select_related('lead', 'user').order_by('-timestamp')[:EVIDENCE_LIST_LIMIT]
        return Response({
            'days': days, 'changes': total, 'with_proof': total - without,
            'percent_with_proof': round((total - without) * 100 / total, 1) if total else 100,
            'by_user': rows,
            'without_proof': [{'lead': a.lead_id, 'lead_name': a.lead.name, 'user': a.user.username if a.user else 'System',
                               'from': a.old_value, 'to': a.new_value, 'when': a.timestamp} for a in listing],
        })
