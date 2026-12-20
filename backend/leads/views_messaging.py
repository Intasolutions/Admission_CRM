"""Phase 8A foundation: the API behind Settings > WhatsApp messages. Admin only (the existing "Manage integrations" permission)."""
import re

from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import messaging
from .models import MessageLog, MessagingSettings
from .rbac import has_perm
from .serializers import mask_phone
from .views import RBACViewMixin, int_param

TEMPLATE_NAME = re.compile(r'^[a-z0-9_]{0,100}$')       # Meta template names: lowercase letters, numbers, underscores
LANGUAGE = re.compile(r'^[a-z]{2,3}(_[A-Z]{2})?$')
TEST_PHONE = re.compile(r'^\+?[0-9 ]{8,16}$')
MOST_LOG_ROWS = 200


class MessagingSettingsSerializer(serializers.ModelSerializer):
    meta_connected = serializers.SerializerMethodField()
    placeholders = serializers.SerializerMethodField()

    class Meta:
        model = MessagingSettings
        fields = ['whatsapp_enabled', 'provider', 'welcome_enabled', 'stage_updates_enabled', 'welcome_text', 'stage_text',
                  'meta_welcome_template', 'meta_stage_template', 'meta_language', 'updated_at', 'meta_connected', 'placeholders']
        read_only_fields = ['updated_at']

    def get_meta_connected(self, obj):
        return messaging.meta_connected()           # only "yes" or "no": the token is never shown

    def get_placeholders(self, obj):
        return {event: list(keys) for event, keys in messaging.PLACEHOLDERS.items()}

    def _check_text(self, value, event):
        value = (value or '').strip()
        if not value:
            raise serializers.ValidationError('Write the message.')
        bad = messaging.unknown_placeholders(value, messaging.PLACEHOLDERS[event])
        if bad:
            allowed = ', '.join('{' + k + '}' for k in messaging.PLACEHOLDERS[event])
            raise serializers.ValidationError(f"This message cannot use {', '.join('{' + b + '}' for b in bad)}. You can use: {allowed}.")
        return value

    def validate_welcome_text(self, value):
        return self._check_text(value, 'welcome')

    def validate_stage_text(self, value):
        return self._check_text(value, 'stage_update')

    def _check_template(self, value):
        value = (value or '').strip()
        if not TEMPLATE_NAME.match(value):
            raise serializers.ValidationError('A template name uses only small letters, numbers and underscores, like welcome_inquiry.')
        return value

    validate_meta_welcome_template = _check_template
    validate_meta_stage_template = _check_template

    def validate_meta_language(self, value):
        if not LANGUAGE.match(value or ''):
            raise serializers.ValidationError('Use a language code like en or en_GB.')
        return value

    def validate(self, data):
        current = self.instance
        enabled = data.get('whatsapp_enabled', current.whatsapp_enabled if current else False)
        provider = data.get('provider', current.provider if current else 'practice')
        if enabled and provider == 'meta' and not messaging.meta_connected():
            raise serializers.ValidationError({'provider': 'WhatsApp (Meta) is not connected on the server yet. Stay on Practice mode until it is.'})
        return data


class MessagingViewSet(RBACViewMixin, viewsets.ViewSet):
    """`settings/` (read and change the switches and wording), `log/` (what was sent or skipped) and `test/` (send a sample message)."""
    perm_map = {'config': 'settings.integrations', 'log': 'settings.integrations', 'send_test': 'settings.integrations'}

    @action(detail=False, methods=['get', 'patch'], url_path='settings')
    def config(self, request):
        row = messaging.settings_row()
        if request.method == 'PATCH':
            serializer = MessagingSettingsSerializer(row, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save(updated_by=request.user)
            row.refresh_from_db()
        return Response(MessagingSettingsSerializer(row).data)

    @action(detail=False, methods=['get'], url_path='log')
    def log(self, request):
        rows = MessageLog.objects.select_related('lead')
        lead_id = int_param(request, 'lead')
        if lead_id is not None:
            rows = rows.filter(lead_id=lead_id)
        for name, choices in (('status', MessageLog.STATUS_CHOICES), ('event', MessageLog.EVENT_CHOICES)):
            value = request.query_params.get(name)
            if value in dict(choices):
                rows = rows.filter(**{name: value})
        show_phone = has_perm(request.user, 'leads.view_contact')
        events = dict(MessageLog.EVENT_CHOICES)
        return Response([{
            'id': row.id, 'created_at': row.created_at, 'lead_id': row.lead_id, 'lead_name': row.lead.name if row.lead else '',
            'event': row.event, 'event_label': events.get(row.event, row.event), 'provider': row.provider,
            'to_phone': row.to_phone if show_phone else mask_phone(row.to_phone), 'body': row.body, 'status': row.status,
            'detail': row.detail,
        } for row in rows[:MOST_LOG_ROWS]])

    @action(detail=False, methods=['post'], url_path='test')
    def send_test(self, request):
        phone = str(request.data.get('phone') or '').strip()
        if not TEST_PHONE.match(phone):
            raise serializers.ValidationError({'phone': 'Enter a phone number with 8 to 15 digits.'})
        try:
            row = messaging.send_test(phone, request.data.get('event') or 'welcome')
        except ValueError as error:
            raise serializers.ValidationError({'detail': str(error)})
        return Response({'id': row.id, 'status': row.status, 'detail': row.detail, 'body': row.body, 'provider': row.provider}, status=201)
