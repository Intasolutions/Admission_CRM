"""Phase 1: standard Lost reasons and the Admin-only Lost Leads Vault."""
from django.db import transaction
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Activity, Lead, LeadAuditLog, LeadStage, LostReason
from .permissions import AUTHENTICATED, HasPerm
from .rbac import EXIT_KINDS, has_perm, lead_scope_q
from .serializers import LeadSerializer


class LostReasonSerializer(serializers.ModelSerializer):
    class Meta:
        model = LostReason
        fields = ['id', 'name', 'requires_note', 'is_active', 'order']


class LostReasonViewSet(viewsets.ModelViewSet):
    """Everyone signed in can read the active list (for the Lost dialog); Admin edits it."""
    permission_classes = [HasPerm]
    serializer_class = LostReasonSerializer
    perm_map = {
        'list': AUTHENTICATED, 'retrieve': AUTHENTICATED,
        'create': 'settings.lost_reasons', 'update': 'settings.lost_reasons',
        'partial_update': 'settings.lost_reasons', 'destroy': 'settings.lost_reasons',
    }
    pagination_class = None

    def get_queryset(self):
        queryset = LostReason.objects.all()
        if not has_perm(self.request.user, 'settings.lost_reasons'):
            queryset = queryset.filter(is_active=True)
        return queryset

    def perform_destroy(self, instance):
        if instance.leads.exists():  # keep history readable: retire it instead
            raise ValidationError("This reason is used by lost leads. Turn it off instead of deleting it.")
        instance.delete()


class LostVaultViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Every lead currently marked Lost, for auditing (Admin by default). ``restore`` brings one
    back into the pipeline with a written reason. Evidence is opened through the normal
    documents / call-records endpoints with ``?lead=<id>``."""
    permission_classes = [HasPerm]
    serializer_class = LeadSerializer
    perm_map = {'list': 'vault.view', 'retrieve': 'vault.view', 'restore': 'vault.restore'}

    def get_queryset(self):
        queryset = (Lead.objects.filter(lead_scope_q(self.request.user), stage__kind='lost')
                    .select_related('stage', 'campaign', 'assigned_to__profile__role', 'lost_reason_ref',
                                    'last_contacted_by', 'created_by'))
        params = self.request.query_params
        if params.get('reason'):
            queryset = queryset.filter(lost_reason_ref_id=params['reason']) if params['reason'].isdigit() else queryset
        if params.get('search'):
            queryset = queryset.filter(name__icontains=params['search'])
        return queryset.order_by('-updated_at')

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        lead = self.get_object()
        reason = str(request.data.get('reason') or '').strip()
        if not reason:
            raise ValidationError({'reason': 'Write why this lead is being restored.'})
        try:
            stage = LeadStage.objects.get(pk=request.data.get('stage'))
        except (LeadStage.DoesNotExist, TypeError, ValueError):
            raise ValidationError({'stage': 'Choose the stage to restore the lead into.'})
        if stage.kind in EXIT_KINDS or stage.kind == 'closed':
            raise ValidationError({'stage': 'Choose an active pipeline stage, not a Lost, Next intake, Domestic or Closed one.'})
        if stage.pipeline_ref_id != lead.pipeline_id:
            raise ValidationError({'stage': f"Choose a stage of this lead's pipeline ({lead.pipeline.name})."})
        old_reason = lead.lost_reason
        with transaction.atomic():
            lead._audit_user = request.user
            lead.stage = stage
            lead.lost_reason = None
            lead.lost_reason_ref = None
            lead.save()
            LeadAuditLog.objects.create(
                lead=lead, user=request.user, action='Restored from Lost Vault',
                old_value=old_reason, new_value=reason)
            Activity.objects.create(
                lead=lead, user=request.user, activity_type='note',
                note=f"Restored from the Lost Vault into '{stage.name}'. Reason: {reason}")
        return Response(LeadSerializer(lead, context=self.get_serializer_context()).data)
