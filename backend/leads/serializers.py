from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.utils import timezone
from rest_framework import serializers

from .models import (
    Lead, LeadStage, CustomField, LeadCustomFieldValue,
    Activity, Reminder, Campaign, LeadDocument, LeadAuditLog,
    Workflow, WorkflowLog, CallRecord, InternalTask,
)
from .models_integrations import IntegrationSetting
from .permissions import is_admin_or_manager, is_lst_agent, can_work_on_lead
from .utils_documents import (
    ALLOWED_EXTENSIONS, BLOCKED_CONTENT_TYPES, document_url, extension_of, max_upload_bytes,
)
from .utils_phone import normalize_phone, InvalidPhone


def request_user(serializer):
    request = serializer.context.get('request')
    return getattr(request, 'user', None) if request else None


class LeadFixedOnUpdateMixin:
    """The lead a record belongs to is chosen when it is created and cannot be changed later
    (otherwise a record could be moved onto a lead the user has no access to)."""

    def get_fields(self):
        fields = super().get_fields()
        if isinstance(self.instance, models.Model) and 'lead' in fields:
            fields['lead'].read_only = True
        return fields


class IntegrationSettingSerializer(serializers.ModelSerializer):
    class Meta:
        model = IntegrationSetting
        fields = '__all__'


class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False)
    role = serializers.CharField(source='profile.role', required=False)
    permissions = serializers.JSONField(source='profile.permissions', required=False)
    is_lst_agent = serializers.BooleanField(source='profile.is_lst_agent', required=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'password', 'role', 'permissions', 'is_lst_agent']

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # A superuser is always an admin, even without a CRM profile
        if instance.is_superuser:
            data['role'] = 'admin'
        if data.get('is_lst_agent') is None:
            data['is_lst_agent'] = False
        # Other users' contact details and permission settings are for admins/managers only
        viewer = request_user(self)
        if viewer is not None and viewer.pk != instance.pk and not is_admin_or_manager(viewer):
            data.pop('permissions', None)
            data.pop('email', None)
        return data

    def validate(self, attrs):
        password = attrs.get('password')
        if password:
            candidate = self.instance or User(
                username=attrs.get('username', ''), email=attrs.get('email', ''),
                first_name=attrs.get('first_name', ''), last_name=attrs.get('last_name', ''))
            try:
                validate_password(password, candidate)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({'password': list(exc.messages)})
        return attrs

    def create(self, validated_data):
        profile_data = validated_data.pop('profile', {})
        password = validated_data.pop('password', None)
        user = super().create(validated_data)
        if password:
            user.set_password(password)
            user.save()

        from .models import UserProfile
        # A profile already exists (created by the post_save signal); apply the submitted role etc.
        profile, _ = UserProfile.objects.update_or_create(user=user, defaults=profile_data)
        user.profile = profile  # refresh the cached profile so the response shows the saved role
        return user

    def update(self, instance, validated_data):
        profile_data = validated_data.pop('profile', {})
        password = validated_data.pop('password', None)
        user = super().update(instance, validated_data)

        if password:
            user.set_password(password)
            user.save()

        from .models import UserProfile
        profile, _ = UserProfile.objects.update_or_create(user=user, defaults=profile_data)
        user.profile = profile
        return user


class LeadStageSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeadStage
        fields = '__all__'


class CampaignSerializer(serializers.ModelSerializer):
    assigned_users_details = UserSerializer(source='assigned_users', many=True, read_only=True)
    lead_count = serializers.SerializerMethodField()

    class Meta:
        model = Campaign
        fields = '__all__'

    def get_lead_count(self, obj):
        annotated = getattr(obj, 'lead_total', None)
        return annotated if annotated is not None else obj.leads.count()


class CustomFieldSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomField
        fields = '__all__'


class LeadCustomFieldValueSerializer(serializers.ModelSerializer):
    field_slug = serializers.ReadOnlyField(source='field.name')
    field_label = serializers.ReadOnlyField(source='field.label')

    class Meta:
        model = LeadCustomFieldValue
        fields = ['id', 'field', 'field_slug', 'field_label', 'value']


class LeadAuditLogSerializer(serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username')

    class Meta:
        model = LeadAuditLog
        fields = '__all__'


class CallRecordSerializer(LeadFixedOnUpdateMixin, serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username')

    class Meta:
        model = CallRecord
        fields = '__all__'
        read_only_fields = ['user']


class LeadSerializer(serializers.ModelSerializer):
    # Only admins/managers may set these; for everyone else they are read-only (silently ignored)
    MANAGER_ONLY_FIELDS = ('assigned_to', 'external_id', 'last_contacted_at', 'last_contacted_by')

    stage_name = serializers.ReadOnlyField(source='stage.name')
    campaign_name = serializers.ReadOnlyField(source='campaign.name')
    is_final = serializers.ReadOnlyField(source='stage.is_final')
    assigned_to_name = serializers.ReadOnlyField(source='assigned_to.username')
    assigned_to_is_lst = serializers.SerializerMethodField()
    last_contacted_by_name = serializers.ReadOnlyField(source='last_contacted_by.username')
    custom_values = LeadCustomFieldValueSerializer(many=True, read_only=True)
    custom_data = serializers.JSONField(write_only=True, required=False)
    probability = serializers.ReadOnlyField(source='stage.probability', default=0)
    lead_score = serializers.IntegerField(read_only=True)
    ai_status_summary = serializers.CharField(read_only=True)
    call_records = CallRecordSerializer(many=True, read_only=True)
    forecasted_value = serializers.SerializerMethodField()
    has_pending_reminder = serializers.SerializerMethodField()
    is_at_risk = serializers.BooleanField(read_only=True)
    collect_demographics = serializers.ReadOnlyField(source='campaign.collect_demographics', default=True)
    created_by_name = serializers.ReadOnlyField(source='created_by.username')

    class Meta:
        model = Lead
        fields = [
            'id', 'name', 'email', 'phone', 'company', 'lead_source', 'campaign', 'campaign_name',
            'assigned_to', 'assigned_to_name', 'assigned_to_is_lst', 'stage', 'stage_name', 'is_final',
            'probability', 'lost_reason', 'deal_value', 'forecasted_value', 'lead_score',
            'ai_status_summary', 'last_contacted_at', 'last_contacted_by', 'last_contacted_by_name',
            'created_at', 'updated_at', 'external_id', 'age', 'place', 'qualification',
            'created_by', 'created_by_name', 'custom_values', 'custom_data', 'call_records',
            'has_pending_reminder', 'is_at_risk', 'collect_demographics',
        ]
        read_only_fields = ['created_by', 'created_at', 'updated_at']
        extra_kwargs = {
            'phone': {'validators': []},
        }

    def get_fields(self):
        fields = super().get_fields()
        if not is_admin_or_manager(request_user(self)):
            for name in self.MANAGER_ONLY_FIELDS:
                fields[name].read_only = True
        return fields

    def get_assigned_to_is_lst(self, obj):
        return is_lst_agent(obj.assigned_to) if obj.assigned_to_id else False

    def get_has_pending_reminder(self, obj):
        annotated = getattr(obj, 'pending_reminder_flag', None)
        if annotated is not None:
            return annotated
        return obj.reminders.filter(scheduled_at__gt=timezone.now()).exists()

    def get_forecasted_value(self, obj):
        if obj.stage and obj.deal_value:
            return (obj.deal_value * obj.stage.probability) / 100
        return 0.00

    def validate_phone(self, value):
        try:
            norm_phone = normalize_phone(value, strict=True)
        except InvalidPhone as exc:
            raise serializers.ValidationError(str(exc))
        if not norm_phone:
            return None
        if self.context.get('skip_phone_duplicate_check'):
            return norm_phone

        # Stored phones are always normalized, so an exact (indexed) match is enough
        qs = Lead.objects.filter(phone=norm_phone).select_related('assigned_to', 'campaign')
        if self.instance and self.instance.pk:
            qs = qs.exclude(pk=self.instance.pk)
        existing = qs.first()
        if existing:
            user = request_user(self)
            if user is not None and can_work_on_lead(user, existing):
                assigned_str = f" assigned to {existing.assigned_to.username}" if existing.assigned_to else ""
                raise serializers.ValidationError(
                    f"Mobile number '{value}' already exists for lead '{existing.name}'{assigned_str}. Duplicate mobile numbers are not allowed."
                )
            raise serializers.ValidationError(
                f"Mobile number '{value}' already exists in the CRM (on a lead you do not have access to). Duplicate mobile numbers are not allowed."
            )
        return norm_phone

    def validate_custom_data(self, value):
        if value in (None, ''):
            return {}
        if not isinstance(value, dict):
            raise serializers.ValidationError('Must be an object of {custom field id: value}.')
        cleaned = {}
        for key, val in value.items():
            try:
                cleaned[int(key)] = val
            except (TypeError, ValueError):
                raise serializers.ValidationError(f"Unknown custom field '{key}'.")
        known = self.context.get('known_custom_field_ids')
        if known is None:
            known = set(CustomField.objects.filter(id__in=cleaned.keys()).values_list('id', flat=True))
        unknown = sorted(set(cleaned) - set(known))
        if unknown:
            raise serializers.ValidationError(f"Unknown custom field id(s): {', '.join(map(str, unknown))}.")
        return cleaned

    def validate(self, data):
        stage = data.get('stage')
        if not stage and self.instance:
            stage = self.instance.stage

        lost_reason = data.get('lost_reason')
        if not lost_reason and self.instance:
            lost_reason = data.get('lost_reason', self.instance.lost_reason)

        if stage and ('lost' in stage.name.lower() or 'intake' in stage.name.lower() or 'domestic' in stage.name.lower()):
            if not lost_reason or not str(lost_reason).strip():
                raise serializers.ValidationError({"lost_reason": "A reason must be provided when moving to this stage."})

        return data

    @staticmethod
    def _save_custom_values(lead, custom_data):
        for field_id, value in custom_data.items():
            if value is None:
                continue
            LeadCustomFieldValue.objects.update_or_create(
                lead=lead, field_id=field_id, defaults={'value': str(value)})

    def create(self, validated_data):
        custom_data = validated_data.pop('custom_data', {})
        with transaction.atomic():
            lead = super().create(validated_data)
            self._save_custom_values(lead, custom_data)
        return lead

    def update(self, instance, validated_data):
        custom_data = validated_data.pop('custom_data', {})
        with transaction.atomic():
            lead = super().update(instance, validated_data)
            self._save_custom_values(lead, custom_data)
        return lead


class ActivitySerializer(LeadFixedOnUpdateMixin, serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username')

    class Meta:
        model = Activity
        fields = '__all__'
        read_only_fields = ['user']


class ReminderSerializer(LeadFixedOnUpdateMixin, serializers.ModelSerializer):
    lead_name = serializers.ReadOnlyField(source='lead.name')
    lead_stage_name = serializers.ReadOnlyField(source='lead.stage.name')

    class Meta:
        model = Reminder
        fields = '__all__'
        read_only_fields = ['user']

    def validate(self, data):
        lead = data.get('lead')
        if not lead and self.instance:
            lead = self.instance.lead
        if lead and lead.stage:
            stage_name = lead.stage.name.lower()
            if 'lost' in stage_name or 'intake' in stage_name:
                user = request_user(self)
                if not (is_lst_agent(user) or is_admin_or_manager(user)):
                    raise serializers.ValidationError("Next date / follow-up cannot be scheduled for leads in Lost or Next Intake stages.")
        return data


class LeadDocumentSerializer(LeadFixedOnUpdateMixin, serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username')
    file_name = serializers.CharField(required=False, allow_blank=True, max_length=255)

    class Meta:
        model = LeadDocument
        fields = '__all__'
        read_only_fields = ['user', 'file_size', 'uploaded_at']

    def validate_file(self, upload):
        ext = extension_of(upload.name)
        if ext not in ALLOWED_EXTENSIONS:
            allowed = ', '.join(sorted(e.lstrip('.') for e in ALLOWED_EXTENSIONS))
            raise serializers.ValidationError(f"File type '{ext or 'none'}' is not allowed. Allowed types: {allowed}.")
        content_type = (getattr(upload, 'content_type', '') or '').split(';')[0].strip().lower()
        if content_type in BLOCKED_CONTENT_TYPES:
            raise serializers.ValidationError(f"Files of type '{content_type}' are not allowed.")
        limit = max_upload_bytes()
        if upload.size > limit:
            raise serializers.ValidationError(f"File is too large ({upload.size // (1024 * 1024)} MB). The limit is {limit // (1024 * 1024)} MB.")
        return upload

    def validate(self, data):
        upload = data.get('file')
        if upload is not None:
            data['file_size'] = upload.size  # measured on the server, never trusted from the client
            data['file_name'] = (data.get('file_name') or upload.name or 'document')[:255]
        return data

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # A signed, short-lived link to the download view (openable without an auth header)
        data['file'] = document_url(instance, self.context.get('request')) if instance.file else None
        return data


class WorkflowSerializer(serializers.ModelSerializer):
    class Meta:
        model = Workflow
        fields = '__all__'


class WorkflowLogSerializer(serializers.ModelSerializer):
    workflow_name = serializers.ReadOnlyField(source='workflow.name')
    lead_name = serializers.ReadOnlyField(source='lead.name')

    class Meta:
        model = WorkflowLog
        fields = '__all__'


class InternalTaskSerializer(serializers.ModelSerializer):
    assigned_to_name = serializers.ReadOnlyField(source='assigned_to.username')
    created_by_name = serializers.ReadOnlyField(source='created_by.username')
    is_overdue = serializers.BooleanField(read_only=True)

    class Meta:
        model = InternalTask
        fields = '__all__'
        read_only_fields = ['created_by', 'rollover_count']
