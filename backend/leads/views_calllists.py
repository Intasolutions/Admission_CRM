"""Call lists: a manager gives one person a named list of leads to call.

  GET    /api/call-lists/                       own lists; everyone's with calllists.manage
  POST   /api/call-lists/                       calllists.manage: {name, assigned_to, lead_ids | pick, stage, campaign, limit}
  GET    /api/call-lists/<id>/                  the list with its leads
  DELETE /api/call-lists/<id>/                  calllists.manage
  POST   /api/call-lists/<id>/items/<item>/     {done: true|false}: the person it is for, or calllists.manage

Logging a call on a lead ticks it off by itself. A list never changes who owns a lead, and only ever holds leads the
person it is for may already open.
"""
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response

from .models import CallList, CallListItem, Lead, Reminder
from .permissions import HasPerm
from .rbac import CLOSED_KINDS, EXIT_KINDS, has_perm, is_external, lead_scope_q
from .sales_app import ACTIVE_REMINDER, mask
from .views_reports import _is_open

MAX_LEADS = 200
PICKS = ('never_called', 'overdue', 'no_followup', 'unassigned', 'all_open')


def visible(user):
    leads = Lead.objects.filter(lead_scope_q(user))
    if not has_perm(user, 'leads.view_closed'):
        leads = leads.exclude(stage__kind__in=EXIT_KINDS)
    return leads


def _whole_number(value, name):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise ValidationError({name: 'Choose a valid value.'})


class CallListViewSet(viewsets.ViewSet):
    permission_classes = [HasPerm]
    perm_map = {'list': 'leads.view', 'retrieve': 'leads.view', 'tick': 'leads.view',
                'create': 'calllists.manage', 'destroy': 'calllists.manage'}

    def _lists(self, user):
        lists = CallList.objects.select_related('assigned_to', 'created_by')
        return lists if has_perm(user, 'calllists.manage') else lists.filter(assigned_to=user)

    def _get(self, pk):
        found = self._lists(self.request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        if found is None:
            raise NotFound('There is no such call list.')
        return found

    @staticmethod
    def _head(c, total, done):
        name = lambda u: (u.get_full_name() or u.username) if u else None
        return {'id': c.id, 'name': c.name, 'note': c.note, 'assigned_to': c.assigned_to_id,
                'assigned_to_name': name(c.assigned_to), 'created_by_name': name(c.created_by),
                'created_at': c.created_at, 'total': total, 'done': done}

    def list(self, request):
        lists = self._lists(request.user).annotate(total=Count('items'), done=Count('items', filter=Q(items__done_at__isnull=False)))
        return Response([self._head(c, c.total, c.done) for c in lists.order_by('-created_at', '-id')[:100]])

    def retrieve(self, request, pk=None):
        call_list = self._get(pk)
        items = list(call_list.items.filter(lead__in=visible(request.user)).select_related('lead__stage'))
        head = self._head(call_list, len(items), sum(1 for i in items if i.done_at))
        head['items'] = [{'id': i.id, 'lead_id': i.lead_id, 'name': i.lead.name, 'phone': mask(i.lead.phone, request.user),
                          'stage_name': i.lead.stage.name if i.lead.stage_id else None, 'done_at': i.done_at} for i in items]
        return Response(head)

    def create(self, request):
        from django.contrib.auth.models import User
        data = request.data if isinstance(request.data, dict) else {}
        name = str(data.get('name') or '').strip()
        if not name:
            raise ValidationError({'name': 'Give the list a name.'})
        person = User.objects.filter(pk=_whole_number(data.get('assigned_to'), 'assigned_to'), is_active=True).first()
        if person is None or is_external(person) or not has_perm(person, 'leads.view'):
            raise ValidationError({'assigned_to': 'Choose a person on the staff who works on leads.'})

        leads, chosen = self._candidates(request.user, data)
        limit = min(max(_whole_number(data.get('limit') or MAX_LEADS, 'limit'), 1), MAX_LEADS)
        ids = list(leads.filter(pk__in=visible(person).values('pk')).order_by('created_at', 'id').values_list('pk', flat=True)[:limit])
        if not ids:
            raise ValidationError('No lead matches that this person may open. Nothing was created.')
        with transaction.atomic():
            call_list = CallList.objects.create(name=name[:120], note=str(data.get('note') or '').strip()[:300],
                                                assigned_to=person, created_by=request.user)
            CallListItem.objects.bulk_create([CallListItem(call_list=call_list, lead_id=i) for i in ids])
        skipped = max(chosen - len(ids), 0) if chosen is not None else 0
        return Response({**self._head(call_list, len(ids), 0), 'skipped': skipped}, status=201)

    def _candidates(self, user, data):
        """``(leads, how many were named)``: the leads asked for, among those the maker may open."""
        leads = visible(user)
        lead_ids = data.get('lead_ids')
        if lead_ids:
            if not isinstance(lead_ids, list):
                raise ValidationError({'lead_ids': 'Send a list of lead numbers.'})
            wanted = {_whole_number(i, 'lead_ids') for i in lead_ids[:MAX_LEADS]}
            return leads.filter(pk__in=wanted), len(wanted)

        pick = data.get('pick')
        if pick not in PICKS:
            raise ValidationError({'pick': f'Choose one of: {", ".join(PICKS)}.'})
        leads = leads.filter(_is_open())
        if pick == 'never_called':
            leads = leads.filter(last_contacted_at__isnull=True)
        elif pick == 'unassigned':
            leads = leads.filter(assigned_to__isnull=True)
        elif pick == 'overdue':
            late = Reminder.objects.filter(status__in=ACTIVE_REMINDER, scheduled_at__lt=timezone.now())
            leads = leads.filter(pk__in=late.values('lead_id'))
        elif pick == 'no_followup':
            leads = leads.exclude(pk__in=Reminder.objects.filter(status__in=ACTIVE_REMINDER).values('lead_id')).exclude(stage__kind__in=CLOSED_KINDS)
        for name in ('stage', 'campaign'):
            if data.get(name):
                leads = leads.filter(**{f'{name}_id': _whole_number(data[name], name)})
        return leads, None

    def destroy(self, request, pk=None):
        self._get(pk).delete()
        return Response(status=204)

    @action(detail=True, methods=['post'], url_path=r'items/(?P<item>[0-9]+)')
    def tick(self, request, pk=None, item=None):
        found = self._get(pk).items.filter(pk=item, lead__in=visible(request.user)).first()
        if found is None:
            raise NotFound('That lead is not on this list.')
        done = (request.data if isinstance(request.data, dict) else {}).get('done', True)
        found.done_at = timezone.now() if done not in (False, 'false', '0', 0) else None
        found.save(update_fields=['done_at'])
        return Response({'id': found.id, 'done_at': found.done_at})
