"""Phase 12 (Sales mobile app): the numbers behind "My Day" and the manager's team view.

Everything here is read-only and computed inside the same visibility rule as every other lead query
(``rbac.lead_scope_q``), with a fixed number of database queries however many leads or people there are.
"""
from datetime import timedelta

from django.db.models import Count, Min, Q, Sum
from django.utils import timezone

from .models import Activity, CallListItem, Lead, LeadHandoff, Reminder, SalesTarget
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
    elif kind == 'admissions':
        rows = Lead.objects.filter(admitted_at__gte=since, admitted_by__isnull=False)
        key = 'admitted_by_id'
    else:  # handoffs
        rows = LeadHandoff.objects.filter(created_at__gte=since, from_user__isnull=False)
        key = 'from_user_id'
    if user_ids is not None:
        rows = rows.filter(**{f'{key}__in': user_ids})
    return {r[key]: r['n'] for r in rows.values(key).annotate(n=Count('id'))}


NO_CALLS = {'calls': 0, 'answered': 0, 'talk_seconds': 0}


def _call_numbers():
    return {'calls': Count('id'), 'answered': Count('id', filter=Q(call_status='connected')), 'talk_seconds': Sum('call_duration')}


def call_stats(since, user_ids):
    """``{user id: {calls, answered, talk_seconds}}`` since ``since`` (one query)."""
    rows = (Activity.objects.filter(activity_type='call', timestamp__gte=since, user_id__in=user_ids)
            .values('user_id').annotate(**_call_numbers()))
    return {r['user_id']: {'calls': r['calls'], 'answered': r['answered'], 'talk_seconds': r['talk_seconds'] or 0} for r in rows}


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
    calls = call_stats(today_start, [user.id]).get(user.id, NO_CALLS)
    data = {'generated_at': now, 'overdue': [], 'today': [], 'upcoming_count': 0, 'new_leads': [], 'queue': 0,
            'calls_today': calls['calls'], 'answered_today': calls['answered'], 'talk_seconds_today': calls['talk_seconds'],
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


def recent_calls(user, everyone=False):
    """The latest calls logged, newest first, on leads the person may still open: their own, or (for the team view)
    everybody's. The numbers for today count the work done, like My Day does."""
    today_start = period_start('day')
    rows = Activity.objects.filter(activity_type='call').filter(lead_scope_q(user, 'lead__'))
    if not has_perm(user, 'leads.view_closed'):
        rows = rows.exclude(lead__stage__kind__in=CLOSED_KINDS)
    today = Activity.objects.filter(activity_type='call', timestamp__gte=today_start)
    if not everyone:
        rows, today = rows.filter(user=user), today.filter(user=user)
    totals = today.aggregate(**_call_numbers())
    mine = (Activity.objects.filter(user=user, timestamp__gte=timezone.now() - timedelta(days=7))
            .exclude(device_call_id='').values_list('device_call_id', flat=True))
    return {
        'device_ids': list(mine),
        'today': {**totals, 'talk_seconds': totals['talk_seconds'] or 0},
        'calls': [{
            'id': a.id, 'lead_id': a.lead_id, 'lead_name': a.lead.name, 'phone': mask(a.lead.phone, user),
            'user_name': a.user.get_full_name() or a.user.username, 'timestamp': a.timestamp,
            'call_direction': a.call_direction, 'call_status': a.call_status, 'call_duration': a.call_duration,
            'call_outcome': a.call_outcome, 'note': a.note,
        } for a in rows.select_related('lead', 'user').order_by('-timestamp', '-id')[:LIST_LIMIT]],
    }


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
    calls_today = call_stats(period_start('day', now), ids)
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
            'calls_today': calls_today.get(p.id, NO_CALLS)['calls'],
            'answered_today': calls_today.get(p.id, NO_CALLS)['answered'],
            'talk_seconds_today': calls_today.get(p.id, NO_CALLS)['talk_seconds'],
            'followups_today': followups_today.get(p.id, 0),
            'handoffs_this_month': handoffs_month.get(p.id, 0),
            'targets': progress[p.id],
        } for p in people],
    }


# ── the manager's reports ─────────────────────────────────────────────────────
def month_range(text=None):
    """``(start, end, 'YYYY-MM')`` of a month in local time; this month when nothing (or nonsense) is asked."""
    start = period_start('month')
    try:
        year, month = (int(x) for x in str(text).split('-'))
        start = start.replace(year=year, month=month)
    except (ValueError, TypeError):
        pass
    end = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
    return start, end, start.strftime('%Y-%m')


def sales_people():
    from django.contrib.auth import get_user_model
    return (get_user_model().objects.filter(is_active=True, profile__role__pipeline_access='sales', profile__role__is_external=False)
            .select_related('profile__role').order_by('username'))


def _by(rows, key, **numbers):
    return {r[key]: r for r in rows.values(key).annotate(**numbers)}


def _rate(part, whole):
    return round(part * 100 / whole) if whole else 0


def people_numbers(viewer, people, start, end):
    """One row per person for a month, with a fixed number of queries."""
    ids = [p.id for p in people]
    leads = Lead.objects.filter(lead_scope_q(viewer))
    open_rows = _by(leads.filter(_is_open(), assigned_to__in=ids), 'assigned_to', n=Count('id'))
    calls = Activity.objects.filter(activity_type='call', user_id__in=ids, timestamp__gte=start, timestamp__lt=end)
    call_rows = _by(calls, 'user_id', contacted=Count('lead', distinct=True), **_call_numbers())
    followups = _by(Reminder.objects.filter(user_id__in=ids, created_at__gte=start, created_at__lt=end), 'user_id', n=Count('id'))
    admitted = _by(Lead.objects.filter(admitted_by__in=ids, admitted_at__gte=start, admitted_at__lt=end), 'admitted_by', n=Count('id'))
    targets = target_table(ids)
    out = []
    for p in people:
        c = call_rows.get(p.id, {})
        out.append({
            'id': p.id, 'username': p.username, 'name': p.get_full_name() or p.username,
            'open_leads': open_rows.get(p.id, {}).get('n', 0),
            'contacted': c.get('contacted', 0), 'calls': c.get('calls', 0), 'answered': c.get('answered', 0),
            'answered_percent': _rate(c.get('answered', 0), c.get('calls', 0)),
            'talk_seconds': c.get('talk_seconds') or 0,
            'followups': followups.get(p.id, {}).get('n', 0),
            'admissions': admitted.get(p.id, {}).get('n', 0),
            'admission_target': targets.get((p.id, 'admissions', 'month')),
        })
    return out


def team_report(viewer, month=None):
    start, end, label = month_range(month)
    people = list(sales_people())
    rows = people_numbers(viewer, people, start, end)
    rows.sort(key=lambda r: (-r['admissions'], -r['calls'], r['name']))
    leads = Lead.objects.filter(lead_scope_q(viewer))
    stages = (leads.filter(_is_open(), stage__isnull=False).values('pipeline__name', 'stage__name', 'stage__order')
              .annotate(n=Count('id')).order_by('pipeline__name', 'stage__order'))
    calls = Activity.objects.filter(activity_type='call', timestamp__gte=start, timestamp__lt=end).filter(lead_scope_q(viewer, 'lead__'))
    totals = calls.aggregate(incoming=Count('id', filter=Q(call_direction='incoming')), **_call_numbers())
    return {
        'month': label,
        'enquiries': leads.filter(created_at__gte=start, created_at__lt=end).count(),
        'admitted': leads.filter(admitted_at__gte=start, admitted_at__lt=end).count(),
        'not_assigned': leads.filter(_is_open(), assigned_to__isnull=True).count(),
        'calls': totals['calls'], 'calls_in': totals['incoming'], 'calls_out': totals['calls'] - totals['incoming'],
        'answered': totals['answered'], 'talk_seconds': totals['talk_seconds'] or 0,
        'admission_target': sum(r['admission_target'] or 0 for r in rows) or None,
        'stages': [{'pipeline': s['pipeline__name'], 'stage': s['stage__name'], 'count': s['n']} for s in stages],
        'people': rows,
    }


def person_report(viewer, person, month=None):
    start, end, label = month_range(month)
    now = timezone.now()
    row = people_numbers(viewer, [person], start, end)[0]
    mine = Lead.objects.filter(lead_scope_q(viewer)).filter(_is_open(), assigned_to=person)
    reached = mine.filter(activities__activity_type='call', activities__call_status='connected').distinct().count()
    calls = (Activity.objects.filter(activity_type='call', user=person, timestamp__gte=start, timestamp__lt=end)
             .filter(lead_scope_q(viewer, 'lead__')).select_related('lead'))

    def call_row(a):
        return {'id': a.id, 'lead_id': a.lead_id, 'lead_name': a.lead.name, 'timestamp': a.timestamp, 'note': a.note,
                'call_direction': a.call_direction, 'call_status': a.call_status, 'call_duration': a.call_duration}

    return {
        **row, 'month': label, 'reached': reached, 'not_reached': row['open_leads'] - reached,
        'followups_overdue': Reminder.objects.filter(user=person, status__in=ACTIVE_REMINDER, scheduled_at__lt=now)
                                             .filter(lead_scope_q(viewer, 'lead__')).count(),
        'longest_calls': [call_row(a) for a in calls.filter(call_duration__gt=0).order_by('-call_duration', '-id')[:10]],
        'recent_calls': [call_row(a) for a in calls.order_by('-timestamp', '-id')[:20]],
    }


# ── call lists ────────────────────────────────────────────────────────────────
def tick_call_lists(lead, user):
    """A logged call finishes that lead on every open call list of the person who made it."""
    CallListItem.objects.filter(lead=lead, call_list__assigned_to=user, done_at__isnull=True).update(done_at=timezone.now())
