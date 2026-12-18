import re

from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.utils import timezone
from rest_framework import serializers

from .models import (
    Lead, LeadStage, CustomField, LeadCustomFieldValue,
    Activity, Reminder, Campaign, LeadDocument, LeadAuditLog,
    Workflow, WorkflowLog, CallRecord, InternalTask, Role, UserProfile, LostReason, Pipeline,
)
from .models_integrations import IntegrationSetting
from . import rbac, pipelines
from .rbac import has_perm, can_work_on_lead, EXIT_KINDS, CLOSED_KINDS
from .utils_documents import (
    ALLOWED_EXTENSIONS, BLOCKED_CONTENT_TYPES, GATE_RECORDING_EXTENSIONS, document_url, extension_of, max_upload_bytes,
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


def profile_of(user):
    """The user's CRM profile (created with the default role if it is missing)."""
    try:
        return user.profile
    except UserProfile.DoesNotExist:
        role = Role.objects.filter(key='admin' if user.is_superuser else 'agent').first()
        profile, _ = UserProfile.objects.get_or_create(user=user, defaults={'role': role})
        return profile


class UserSerializer(serializers.ModelSerializer):
    """Users. Everyone can read the basic fields (assignee pickers); e-mail, overrides and
    effective permissions only for the user themself or viewers with users.view. Writing
    role / role_id / permission_overrides needs roles.manage (checked in the view)."""
    password = serializers.CharField(write_only=True, required=False)
    role = serializers.CharField(write_only=True, required=False)
    role_id = serializers.IntegerField(write_only=True, required=False)
    permission_overrides = serializers.JSONField(write_only=True, required=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'password', 'is_active',
                  'role', 'role_id', 'permission_overrides']

    def to_representation(self, instance):
        viewer = request_user(self)
        is_self = viewer is not None and viewer.pk == instance.pk and instance.is_active
        profile = profile_of(instance)
        if is_self:
            # The viewer's own data: the same (fresh, per-request) resolution that guards the API
            breakdown = rbac.breakdown(viewer)
            role = breakdown['role']
        else:
            breakdown = None
            role = profile.role if profile else None
        data = {
            'id': instance.id,
            'username': instance.username,
            'first_name': instance.first_name,
            'last_name': instance.last_name,
            'is_active': instance.is_active,
            'role': 'admin' if instance.is_superuser and role is None else (role.key if role else None),
            'role_id': role.id if role else None,
            'role_name': role.name if role else None,
            'role_color': role.color if role else None,
        }
        if viewer is None or viewer.pk == instance.pk or has_perm(viewer, 'users.view'):
            if breakdown is None:
                breakdown = rbac.resolve(instance, profile=profile, include_inactive=True)
            overrides = breakdown['profile'].permission_overrides if breakdown.get('profile') else (
                profile.permission_overrides if profile else {})
            data.update({
                'email': instance.email,
                'is_superuser': instance.is_superuser,
                'permission_overrides': normalize_stored_overrides(overrides),
                'effective_permissions': breakdown['permissions'],
                'lead_scope': breakdown['lead_scope'],
            })
        return data

    def validate(self, attrs):
        role_key, role_id = attrs.pop('role', None), attrs.pop('role_id', None)
        if role_key is not None or role_id is not None:
            role = None
            if role_id is not None:
                role = Role.objects.filter(pk=role_id).first()
                if role is None:
                    raise serializers.ValidationError({'role_id': 'Unknown role.'})
            if role_key is not None:
                by_key = Role.objects.filter(key=role_key).first()
                if by_key is None:
                    raise serializers.ValidationError({'role': f"Unknown role '{role_key}'."})
                if role is not None and role.pk != by_key.pk:
                    raise serializers.ValidationError({'role': 'role and role_id point to different roles.'})
                role = by_key
            attrs['_role'] = role
        if 'permission_overrides' in attrs:
            try:
                attrs['permission_overrides'] = rbac.normalize_overrides(attrs['permission_overrides'])
            except rbac.UnknownPermission as exc:
                raise serializers.ValidationError({'permission_overrides': str(exc)})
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

    @staticmethod
    def _apply_profile(user, role, overrides):
        profile = profile_of(user)
        if role is not None:
            profile.role = role
        if overrides is not None:
            profile.permission_overrides = overrides
        profile.save()
        user.profile = profile
        rbac.reset_request_cache(user)

    def create(self, validated_data):
        role = validated_data.pop('_role', None)
        overrides = validated_data.pop('permission_overrides', None)
        password = validated_data.pop('password', None)
        user = super().create(validated_data)
        if password:
            user.set_password(password)
            user.save()
        self._apply_profile(user, role, overrides)
        return user

    def update(self, instance, validated_data):
        role = validated_data.pop('_role', None)
        overrides = validated_data.pop('permission_overrides', None)
        password = validated_data.pop('password', None)
        user = super().update(instance, validated_data)
        if password:
            user.set_password(password)
            user.save()
        self._apply_profile(user, role, overrides)
        return user


def normalize_stored_overrides(value):
    value = value if isinstance(value, dict) else {}
    return {'grant': list(value.get('grant') or []), 'revoke': list(value.get('revoke') or [])}


HEX_COLOR = re.compile(r'^#[0-9a-fA-F]{6}$')


class RoleSerializer(serializers.ModelSerializer):
    key = serializers.SlugField(max_length=64, required=False)
    permissions = serializers.JSONField(required=False)
    user_count = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ['id', 'key', 'name', 'description', 'color', 'is_system', 'is_locked', 'lead_scope',
                  'pipeline_access', 'is_external', 'permissions', 'user_count', 'created_at', 'updated_at']
        read_only_fields = ['is_system', 'is_locked', 'created_at', 'updated_at']

    def get_fields(self):
        fields = super().get_fields()
        if isinstance(self.instance, models.Model):
            fields['key'].read_only = True  # the key never changes after creation
        return fields

    def get_user_count(self, obj):
        annotated = getattr(obj, 'user_total', None)
        return annotated if annotated is not None else obj.profiles.count()

    def validate_permissions(self, value):
        try:
            return rbac.with_requirements(rbac.validate_codes(value or []))
        except rbac.UnknownPermission as exc:
            raise serializers.ValidationError(str(exc))

    def validate_color(self, value):
        if not HEX_COLOR.match(value or ''):
            raise serializers.ValidationError('Use a hex colour like #2563eb.')
        return value

    def validate_key(self, value):
        if Role.objects.filter(key=value).exists():
            raise serializers.ValidationError('A role with this key already exists.')
        return value

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['permissions'] = list(rbac.ALL_CODES) if instance.is_locked else rbac.sort_codes(
            c for c in (instance.permissions or []) if c in rbac.REQUIRES)
        return data


class PipelineSerializer(serializers.ModelSerializer):
    stage_count = serializers.SerializerMethodField()
    lead_count = serializers.SerializerMethodField()

    class Meta:
        model = Pipeline
        fields = ['id', 'name', 'description', 'is_default', 'is_active', 'order', 'created_at', 'stage_count', 'lead_count']
        read_only_fields = ['created_at']

    def get_stage_count(self, obj):
        annotated = getattr(obj, 'stage_total', None)
        return annotated if annotated is not None else obj.stages.count()

    def get_lead_count(self, obj):
        request = self.context.get('request')
        if request is not None and not rbac.has_perm(request.user, 'settings.stages'):
            return None          # lead counts are for the people who manage pipelines
        annotated = getattr(obj, 'lead_total', None)
        return annotated if annotated is not None else obj.leads.count()

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError('Give the pipeline a name.')
        clash = Pipeline.objects.filter(name__iexact=value)
        if self.instance:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError('A pipeline with this name already exists.')
        return value

    def validate(self, data):
        instance = self.instance
        if instance is not None:
            if instance.is_default and data.get('is_default') is False:
                raise serializers.ValidationError({'is_default': 'There must always be a default pipeline: make another pipeline the default instead.'})
            if instance.is_default and data.get('is_active') is False:
                raise serializers.ValidationError({'is_active': 'The default pipeline cannot be archived: make another pipeline the default first.'})
        if data.get('is_default') and data.get('is_active') is False:
            raise serializers.ValidationError({'is_active': 'The default pipeline cannot be archived.'})
        return data


class LeadStageSerializer(serializers.ModelSerializer):
    # `pipeline` (inherited name) is the TEAM that works the stage; the real pipeline is pipeline_id / pipeline_name
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline_ref', queryset=Pipeline.objects.all(), required=False)
    pipeline_name = serializers.ReadOnlyField(source='pipeline_ref.name')

    class Meta:
        model = LeadStage
        exclude = ['pipeline_ref']

    def validate(self, data):
        target = data.get('pipeline_ref')
        if target is not None:
            if self.instance is not None and self.instance.pipeline_ref_id != target.id and self.instance.leads.exists():
                raise serializers.ValidationError({'pipeline_id': 'This stage has leads. A stage cannot move to another pipeline while leads are in it.'})
        return data

    def validate_student_step(self, value):
        from .portal import STUDENT_STEPS
        if value is not None and not 1 <= value <= len(STUDENT_STEPS):
            raise serializers.ValidationError(f'Choose a step from 1 to {len(STUDENT_STEPS)}, or leave it automatic.')
        return value


class CampaignSerializer(serializers.ModelSerializer):
    assigned_users_details = UserSerializer(source='assigned_users', many=True, read_only=True)
    lead_count = serializers.SerializerMethodField()
    default_pipeline_id = serializers.PrimaryKeyRelatedField(
        source='default_pipeline', queryset=Pipeline.objects.all(), required=False, allow_null=True)
    default_pipeline_name = serializers.ReadOnlyField(source='default_pipeline.name', default=None)

    class Meta:
        model = Campaign
        exclude = ['default_pipeline']

    def validate_default_pipeline_id(self, value):
        if value is not None and not value.is_active and not (self.instance and self.instance.default_pipeline_id == value.id):
            raise serializers.ValidationError('This pipeline is archived. Choose an active pipeline.')
        return value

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
    evidence = serializers.SerializerMethodField()

    class Meta:
        model = LeadAuditLog
        fields = ['id', 'lead', 'user', 'user_name', 'action', 'old_value', 'new_value', 'timestamp', 'evidence']

    def get_evidence(self, obj):
        """The proof this change was approved with (files only for users who may open documents)."""
        request = self.context.get('request')
        out = []
        if request is not None and has_perm(request.user, 'documents.view'):
            show_certs = has_perm(request.user, 'documents.view_certificates')
            for doc in obj.evidence_documents.all():
                if doc.category in ('cert_10th', 'cert_12th') and not show_certs:
                    continue
                out.append({'type': 'document', 'id': doc.id, 'name': doc.file_name, 'url': document_url(doc, request)})
        for call in obj.evidence_calls.all():
            out.append({'type': 'call', 'id': call.id, 'name': 'Call recording', 'url': call.recording_url or None})
        return out


class CallRecordSerializer(LeadFixedOnUpdateMixin, serializers.ModelSerializer):
    user_name = serializers.ReadOnlyField(source='user.username')

    class Meta:
        model = CallRecord
        fields = '__all__'
        read_only_fields = ['user']


MASK_CHAR = '•'


def mask_phone(value):
    if not value:
        return value
    digits = ''.join(ch for ch in str(value) if ch.isdigit())
    return MASK_CHAR * 6 + digits[-4:]


def mask_email(value):
    if not value or '@' not in str(value):
        return MASK_CHAR * 3 if value else value
    local, domain = str(value).split('@', 1)
    return f"{local[:1]}{MASK_CHAR * 3}@{domain}"


class LeadSerializer(serializers.ModelSerializer):
    # Need leads.assign; without it these are read-only (silently ignored)
    ASSIGN_FIELDS = ('assigned_to', 'external_id', 'last_contacted_at', 'last_contacted_by')
    # Writable with leads.change_stage even without leads.edit
    STAGE_FIELDS = ('stage', 'lost_reason', 'lost_reason_ref')

    stage_name = serializers.ReadOnlyField(source='stage.name')
    stage_kind = serializers.ReadOnlyField(source='stage.kind', default=None)
    # Chosen when the lead is created, then fixed (an Admin can move it with change_pipeline)
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline', queryset=Pipeline.objects.all(), required=False)
    pipeline_name = serializers.ReadOnlyField(source='pipeline.name')
    campaign_name = serializers.ReadOnlyField(source='campaign.name')
    course_name = serializers.ReadOnlyField(source='course.name', default=None)
    source_label = serializers.CharField(source='get_source_display', read_only=True, default=None)
    source_user_name = serializers.ReadOnlyField(source='source_user.username', default=None)
    lost_reason_ref = serializers.PrimaryKeyRelatedField(
        queryset=LostReason.objects.filter(is_active=True), required=False, allow_null=True)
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
    has_student_login = serializers.SerializerMethodField()

    class Meta:
        model = Lead
        fields = [
            'id', 'name', 'email', 'phone', 'company', 'lead_source', 'campaign', 'campaign_name',
            'assigned_to', 'assigned_to_name', 'assigned_to_is_lst', 'stage', 'stage_name', 'stage_kind', 'is_final',
            'pipeline_id', 'pipeline_name',
            'probability', 'lost_reason', 'lost_reason_ref', 'deal_value', 'forecasted_value', 'lead_score',
            'ai_status_summary', 'last_contacted_at', 'last_contacted_by', 'last_contacted_by_name',
            'created_at', 'updated_at', 'external_id', 'age', 'place', 'qualification',
            'created_by', 'created_by_name', 'custom_values', 'custom_data', 'call_records',
            'has_pending_reminder', 'is_at_risk', 'collect_demographics',
            'source', 'source_label', 'source_user', 'source_user_name', 'preferred_course_text',
            'course', 'course_name', 'b2b_partner', 'b2b_tier', 'pending_action_note', 'has_student_login',
        ]
        read_only_fields = ['created_by', 'created_at', 'updated_at', 'source', 'source_user', 'b2b_partner', 'b2b_tier']
        extra_kwargs = {
            'phone': {'validators': []},
        }

    def get_fields(self):
        fields = super().get_fields()
        user = request_user(self)
        if user is None:
            return fields  # internal use (e.g. bulk import builds its own context)
        is_update = isinstance(self.instance, models.Model)
        if not has_perm(user, 'leads.assign'):
            for name in self.ASSIGN_FIELDS:
                fields[name].read_only = True
        if not has_perm(user, 'leads.edit_deal_value'):
            fields['deal_value'].read_only = True
        if is_update:
            if not has_perm(user, 'leads.edit'):
                for name, field in fields.items():
                    if name not in self.STAGE_FIELDS:
                        field.read_only = True
            if not has_perm(user, 'leads.change_stage'):
                fields['stage'].read_only = True
                if not has_perm(user, 'leads.edit'):
                    fields['lost_reason'].read_only = True
                    fields['lost_reason_ref'].read_only = True
            if not has_perm(user, 'leads.view_contact'):
                # They only ever saw masked values: never write those back
                fields['phone'].read_only = True
                fields['email'].read_only = True
        return fields

    def to_internal_value(self, data):
        # A masked value sent back (e.g. a whole lead object re-submitted) is not a new value
        if hasattr(data, 'copy'):
            data = data.copy()
            for key in ('phone', 'email'):
                value = data.get(key)
                if isinstance(value, str) and MASK_CHAR in value:
                    data.pop(key, None)
        return super().to_internal_value(data)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        viewer = request_user(self)
        masked = viewer is not None and not has_perm(viewer, 'leads.view_contact')
        if masked:
            data['phone'] = mask_phone(data.get('phone'))
            data['email'] = mask_email(data.get('email'))
        data['contact_masked'] = masked
        return data

    def get_has_student_login(self, obj):
        # Only on the single-lead page (the list would need an extra query per row)
        view = self.context.get('view')
        if getattr(view, 'action', None) not in ('retrieve', 'partial_update', 'update'):
            return None
        return hasattr(obj, 'student_account')

    def get_assigned_to_is_lst(self, obj):
        """Whether the assignee may work closed leads (leads.view_closed). Cached per response."""
        if not obj.assigned_to_id:
            return False
        cache = self.context.setdefault('_view_closed_cache', {})
        if obj.assigned_to_id not in cache:
            assignee = obj.assigned_to
            profile = getattr(assignee, 'profile', None)  # select_related by the lead list
            cache[obj.assigned_to_id] = 'leads.view_closed' in rbac.resolve(assignee, profile=profile)['permissions']
        return cache[obj.assigned_to_id]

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

    def _check_pipeline_and_stage(self, data):
        """A lead's stage always belongs to the lead's pipeline.

        New lead: the stage decides the pipeline when only a stage is sent (old clients); otherwise the pipeline is
        the chosen one, else the campaign's default, else the CRM default, and the stage defaults to its first stage.
        Existing lead: the pipeline cannot be changed here, and a stage must be one of its pipeline's stages.
        """
        instance = self.instance
        stage = data.get('stage')
        if instance is None:
            explicit = data.get('pipeline') or self.context.get('import_pipeline')
            if explicit is None and stage is not None:
                pipeline = stage.pipeline_ref
            else:
                pipeline = pipelines.resolve_pipeline(explicit, data.get('campaign'), data.get('course'))
                if stage is None:
                    stage = pipelines.first_stage(pipeline)
                    if stage is None:
                        raise serializers.ValidationError({'pipeline_id': f"Pipeline '{pipeline.name}' has no stages yet. Add a stage first."})
                    data['stage'] = stage
            data['pipeline'] = pipeline
            if stage is not None and stage.pipeline_ref_id != pipeline.id:
                raise serializers.ValidationError({'stage': f"The stage '{stage.name}' is not in pipeline '{pipeline.name}'."})
            return
        wanted = data.pop('pipeline', None)
        if wanted is not None and wanted.id != instance.pipeline_id:
            raise serializers.ValidationError({'pipeline_id': 'A lead stays in its pipeline. An Admin can move it with "Change pipeline".'})
        if stage is not None and stage.pipeline_ref_id != instance.pipeline_id:
            raise serializers.ValidationError({'stage': f"The stage '{stage.name}' is not in this lead's pipeline ({instance.pipeline.name})."})

    def validate(self, data):
        self._check_pipeline_and_stage(data)
        stage = data.get('stage')
        if not stage and self.instance:
            stage = self.instance.stage

        lost_reason = data.get('lost_reason')
        if not lost_reason and self.instance:
            lost_reason = data.get('lost_reason', self.instance.lost_reason)

        # Lost uses the standard reason list (Admin-managed); a note is the free text beside it.
        reason_ref = data.get('lost_reason_ref')
        becomes_lost = bool(stage and stage.kind == 'lost' and (
            self.instance is None or self.instance.stage_id != stage.id))
        if becomes_lost and LostReason.objects.filter(is_active=True).exists():
            if reason_ref is None:
                raise serializers.ValidationError({"lost_reason_ref": "Choose a reason from the list when marking a lead Lost."})
        if reason_ref is not None:
            note = str(data.get('lost_reason') or '').strip()
            if reason_ref.requires_note and not note:
                raise serializers.ValidationError({"lost_reason": f"Please write a note for the reason '{reason_ref.name}'."})
            lost_reason = data['lost_reason'] = f"{reason_ref.name}: {note}" if note else reason_ref.name

        if stage and stage.kind in EXIT_KINDS:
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
    lead_stage_kind = serializers.ReadOnlyField(source='lead.stage.kind', default=None)

    class Meta:
        model = Reminder
        fields = '__all__'
        read_only_fields = ['user']

    def validate(self, data):
        lead = data.get('lead')
        if not lead and self.instance:
            lead = self.instance.lead
        if lead and lead.stage and lead.stage.kind in CLOSED_KINDS:
            if not has_perm(request_user(self), 'leads.view_closed'):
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
            if 'category' not in data:  # sensible default when the uploader did not choose one
                data['category'] = 'call_recording' if extension_of(upload.name) in GATE_RECORDING_EXTENSIONS else 'proof'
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
