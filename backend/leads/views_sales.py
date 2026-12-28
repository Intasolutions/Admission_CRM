"""Phase 12: API for the Sales mobile app.

  GET  /api/my-day/                 leads.view          overdue and due follow-ups, fresh leads, the queue, targets
  GET  /api/my-followups/           reminders.view      the person's own follow-ups: overdue, today, coming up
  GET  /api/recent-calls/           activities.view     the latest calls logged; ?team=1 everybody's (reports.view + see all)
  GET  /api/team-activity/          reports.view        manager view: every sales person and the shared queue
  /api/sales-targets/               targets.manage      Admin sets the daily / weekly / monthly targets
"""
from rest_framework import serializers, viewsets
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from . import sales_app
from .models import Lead, SalesTarget
from .permissions import HasPerm
from .rbac import EXIT_KINDS, has_perm, is_external, lead_scope, lead_scope_q
from .utils_phone import InvalidPhone, normalize_phone


class MyDay(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'leads.view'}

    def get(self, request):
        return Response(sales_app.my_day(request.user))


class MyFollowUps(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'reminders.view'}

    def get(self, request):
        return Response(sales_app.my_followups(request.user))


class RecentCalls(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'activities.view'}

    def get(self, request):
        everyone = request.query_params.get('team') in ('1', 'true')
        if everyone and not (has_perm(request.user, 'reports.view') and lead_scope(request.user) == 'all'):
            raise PermissionDenied("Other people's calls are for people who can see every lead.")
        return Response(sales_app.recent_calls(request.user, everyone))


class TeamActivity(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'reports.view'}

    def get(self, request):
        if lead_scope(request.user) != 'all':
            raise PermissionDenied('The team view is for people who can see every lead.')
        return Response(sales_app.team_activity(request.user))


def _team_only(user):
    if lead_scope(user) != 'all':
        raise PermissionDenied('The team view is for people who can see every lead.')


class TeamReport(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'reports.view'}

    def get(self, request, person=None):
        _team_only(request.user)
        month = request.query_params.get('month')
        if person is None:
            return Response(sales_app.team_report(request.user, month))
        found = sales_app.sales_people().filter(pk=person).first()
        if found is None:
            raise NotFound('There is no such sales person.')
        return Response(sales_app.person_report(request.user, found, month))


class MatchPhones(APIView):
    """Which of these numbers belong to leads the person may open (for "calls to log" from the phone's call log)."""
    permission_classes = [HasPerm]
    perm_map = {'post': 'leads.view_contact'}

    def post(self, request):
        numbers = request.data.get('numbers') if hasattr(request.data, 'get') else None
        if not isinstance(numbers, list):
            raise ValidationError({'numbers': 'Send a list of phone numbers.'})
        wanted = {}
        for raw in numbers[:200]:
            try:
                wanted.setdefault(normalize_phone(str(raw)), []).append(str(raw))
            except InvalidPhone:
                continue
        leads = Lead.objects.filter(lead_scope_q(request.user), phone__in=[n for n in wanted if n])
        if not has_perm(request.user, 'leads.view_closed'):
            leads = leads.exclude(stage__kind__in=EXIT_KINDS)
        return Response({raw: {'lead_id': lead.id, 'name': lead.name} for lead in leads for raw in wanted[lead.phone]})


class SalesTargetSerializer(serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username', default=None)
    kind_label = serializers.CharField(source='get_kind_display', read_only=True)
    period_label = serializers.CharField(source='get_period_display', read_only=True)

    class Meta:
        model = SalesTarget
        fields = ['id', 'user', 'user_name', 'kind', 'kind_label', 'period', 'period_label', 'value']

    def validate_value(self, value):
        if value < 1:
            raise serializers.ValidationError('A target must be at least 1.')
        return value

    def validate_user(self, user):
        if user is not None and (not user.is_active or is_external(user)):
            raise serializers.ValidationError('Choose a person on the staff who can sign in.')
        return user

    def validate(self, data):
        # Same person (or "everyone"), kind and period twice would make two answers to one question
        get = lambda name: data[name] if name in data else getattr(self.instance, name, None)
        clash = SalesTarget.objects.filter(user=get('user'), kind=get('kind'), period=get('period'))
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError('There is already a target for this person, kind and period. Edit that one.')
        return data


class SalesTargetViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = SalesTargetSerializer
    queryset = SalesTarget.objects.select_related('user')
    pagination_class = None
    perm_map = {a: 'targets.manage' for a in ('list', 'retrieve', 'create', 'update', 'partial_update', 'destroy')}
