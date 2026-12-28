import re

from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers

from .models import (
    Lead, LeadStage, CustomField, LeadCustomFieldValue,
    Activity, Reminder, Campaign, LeadDocument, LeadAuditLog,
    Workflow, WorkflowLog, CallRecord, InternalTask, Role, UserProfile, LostReason, Pipeline, PipelineField,
    default_pipeline_id,
)
from .models_integrations import IntegrationSetting
from . import pipeline_fields, pipelines, rbac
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
    # A personal list of pipelines; empty = the role's list. Needs roles.manage (checked in the view).
    pipeline_ids = serializers.ListField(child=serializers.IntegerField(), write_only=True, required=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'password', 'is_active',
                  'role', 'role_id', 'permission_overrides', 'pipeline_ids']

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
                'pipeline_ids': sorted(p.pk for p in profile.pipelines.all()) if profile else [],
                'effective_pipeline_ids': None if breakdown.get('pipeline_ids') is None else sorted(breakdown['pipeline_ids']),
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
        if 'pipeline_ids' in attrs:
            ids = sorted(set(attrs['pipeline_ids']))
            found = set(Pipeline.objects.filter(pk__in=ids).values_list('pk', flat=True))
            if set(ids) - found:
                raise serializers.ValidationError({'pipeline_ids': 'Choose pipelines from the list.'})
            attrs['pipeline_ids'] = ids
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
    def _apply_profile(user, role, overrides, pipeline_ids=None):
        profile = profile_of(user)
        if role is not None:
            profile.role = role
        if overrides is not None:
            profile.permission_overrides = overrides
        profile.save()
        if pipeline_ids is not None:
            profile.pipelines.set(pipeline_ids)
        user.profile = profile
        rbac.reset_request_cache(user)

    def create(self, validated_data):
        role = validated_data.pop('_role', None)
        overrides = validated_data.pop('permission_overrides', None)
        pipeline_ids = validated_data.pop('pipeline_ids', None)
        password = validated_data.pop('password', None)
        user = super().create(validated_data)
        if password:
            user.set_password(password)
            user.save()
        self._apply_profile(user, role, overrides, pipeline_ids)
        return user

    def update(self, instance, validated_data):
        role = validated_data.pop('_role', None)
        overrides = validated_data.pop('permission_overrides', None)
        pipeline_ids = validated_data.pop('pipeline_ids', None)
        password = validated_data.pop('password', None)
        user = super().update(instance, validated_data)
        if password:
            user.set_password(password)
            user.save()
        self._apply_profile(user, role, overrides, pipeline_ids)
        return user


def normalize_stored_overrides(value):
    value = value if isinstance(value, dict) else {}
    return {'grant': list(value.get('grant') or []), 'revoke': list(value.get('revoke') or [])}


HEX_COLOR = re.compile(r'^#[0-9a-fA-F]{6}$')


class RoleSerializer(serializers.ModelSerializer):
    key = serializers.SlugField(max_length=64, required=False)
    permissions = serializers.JSONField(required=False)
    user_count = serializers.SerializerMethodField()
    # Empty = people in this role may work in every pipeline
    pipeline_ids = serializers.PrimaryKeyRelatedField(source='pipelines', many=True, queryset=Pipeline.objects.all(), required=False)

    class Meta:
        model = Role
        fields = ['id', 'key', 'name', 'description', 'color', 'is_system', 'is_locked', 'lead_scope',
                  'pipeline_access', 'pipeline_ids', 'is_external', 'permissions', 'user_count', 'created_at', 'updated_at']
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
    campaign_count = serializers.SerializerMethodField()
    campaigns = serializers.SerializerMethodField()

    class Meta:
        model = Pipeline
        fields = ['id', 'name', 'description', 'is_default', 'is_active', 'order', 'created_at', 'stage_count', 'lead_count',
                  'campaign_count', 'campaigns']
        read_only_fields = ['created_at']

    def get_campaigns(self, obj):
        # the campaigns that use this pipeline ("used by 3 campaigns"); names are readable by anyone who sees campaigns
        return [{'id': c.id, 'name': c.name} for c in obj.campaigns.all()]

    def get_campaign_count(self, obj):
        return len(obj.campaigns.all())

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
            if data.get('is_active') is False and instance.is_active:
                used = list(instance.campaigns.values_list('name', flat=True)[:3])
                if used:
                    raise serializers.ValidationError({'is_active': 'These campaigns use this pipeline: ' + ', '.join(used)
                                                       + '. Change their pipeline first, then archive it.'})
        if data.get('is_default') and data.get('is_active') is False:
            raise serializers.ValidationError({'is_active': 'The default pipeline cannot be archived.'})
        return data


class LeadStageSerializer(serializers.ModelSerializer):
    # `pipeline` (inherited name) is the TEAM that works the stage; the real pipeline is pipeline_id / pipeline_name
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline_ref', queryset=Pipeline.objects.all(), required=False)
    pipeline_name = serializers.ReadOnlyField(source='pipeline_ref.name')
    # The Stage library entry this stage was taken from (Phase 11); changed only through the library routes
    library_stage_name = serializers.ReadOnlyField(source='library_stage.name', default=None)
    library_used_in = serializers.SerializerMethodField()

    class Meta:
        model = LeadStage
        exclude = ['pipeline_ref']
        read_only_fields = ['library_stage']
        # DRF would turn the "one library stage per pipeline" constraint into a required pipeline_id; the library routes check it
        validators = []

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data['reason_required'] = obj.needs_reason
        return data

    def get_library_used_in(self, obj):
        if hasattr(obj, 'library_used_in'):            # the stage list counts them in one query
            return obj.library_used_in
        return LeadStage.objects.filter(library_stage_id=obj.library_stage_id).count() if obj.library_stage_id else None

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
    pipeline_stage_count = serializers.SerializerMethodField()
    pipeline_campaign_count = serializers.SerializerMethodField()
    mismatched_lead_count = serializers.SerializerMethodField()

    class Meta:
        model = Campaign
        exclude = ['default_pipeline']

    def validate_default_pipeline_id(self, value):
        if value is not None and not value.is_active and not (self.instance and self.instance.default_pipeline_id == value.id):
            raise serializers.ValidationError('This pipeline is archived. Choose an active pipeline.')
        return value

    def validate(self, data):
        if 'default_pipeline' not in data:
            return data
        wanted = data['default_pipeline'] or Pipeline.objects.get(pk=default_pipeline_id())
        instance = self.instance
        changed = instance is None or wanted.id != instance.default_pipeline_id
        if changed:
            user = request_user(self)
            if user is not None and not rbac.pipeline_allowed(user, wanted):
                raise serializers.ValidationError({'default_pipeline_id': f"You do not have access to the pipeline '{wanted.name}'."})
            if instance is not None and instance.leads.exists():
                raise serializers.ValidationError({'default_pipeline_id': (
                    'This campaign already has leads. Use "Change pipeline" on the campaign (Admin) so its leads move to '
                    'the new pipeline together with the campaign.')})
        return data

    def get_lead_count(self, obj):
        annotated = getattr(obj, 'lead_total', None)
        return annotated if annotated is not None else obj.leads.count()

    def get_pipeline_stage_count(self, obj):
        stats = self.context.get('pipeline_stats')
        if stats is not None:
            return stats['stages'].get(obj.default_pipeline_id, 0)
        return LeadStage.objects.filter(pipeline_ref_id=obj.default_pipeline_id).count()

    def get_pipeline_campaign_count(self, obj):
        # how many campaigns (this one included) use the same pipeline: "shared with N-1 other campaigns"
        stats = self.context.get('pipeline_stats')
        if stats is not None:
            return stats['campaigns'].get(obj.default_pipeline_id, 0)
        return Campaign.objects.filter(default_pipeline_id=obj.default_pipeline_id).count()

    def get_mismatched_lead_count(self, obj):
        annotated = getattr(obj, 'mismatch_total', None)
        if annotated is not None:
            return annotated
        return obj.leads.exclude(pipeline_id=obj.default_pipeline_id).count() if obj.default_pipeline_id else 0


def normalize_options(value):
    """Dropdown choices as a clean list. The screen used to send one comma-separated string; both work."""
    if value in (None, ''):
        return []
    if isinstance(value, str):
        value = re.split(r'[,\n]', value)
    if not isinstance(value, (list, tuple)):
        raise serializers.ValidationError('Send the choices as a list.')
    out, seen = [], set()
    for item in value:
        text = str(item).strip()
        if text and text.lower() not in seen:
            seen.add(text.lower())
            out.append(text)
    if len(out) > 100 or any(len(o) > 100 for o in out):
        raise serializers.ValidationError('Use at most 100 choices of up to 100 characters each.')
    return out


class CustomFieldSerializer(serializers.ModelSerializer):
    options = serializers.JSONField(required=False)
    usage_count = serializers.SerializerMethodField()
    pipelines = serializers.SerializerMethodField()

    class Meta:
        model = CustomField
        fields = ['id', 'label', 'name', 'field_type', 'required', 'unique', 'default_value', 'options', 'help_text',
                  'all_pipelines', 'is_archived', 'usage_count', 'pipelines']
        extra_kwargs = {'name': {'required': False}}

    def get_usage_count(self, obj):
        annotated = getattr(obj, 'usage_total', None)
        return annotated if annotated is not None else obj.leadcustomfieldvalue_set.exclude(value='').count()

    def get_pipelines(self, obj):
        if obj.all_pipelines:
            return []
        return [{'id': link.pipeline_id, 'name': link.pipeline.name} for link in obj.pipeline_links.all()]

    def validate_options(self, value):
        return normalize_options(value)

    def validate(self, data):
        instance = self.instance
        label = data.get('label', instance.label if instance else '')
        if not str(label).strip():
            raise serializers.ValidationError({'label': 'Give the field a name.'})
        if instance is None and not data.get('name'):
            base = slugify(label)[:200] or 'field'
            name, n = base, 2
            while CustomField.objects.filter(name=name).exists():
                name, n = f'{base}-{n}', n + 1
            data['name'] = name
        field_type = data.get('field_type', instance.field_type if instance else None)
        if instance is not None and field_type != instance.field_type and instance.leadcustomfieldvalue_set.exclude(value='').exists():
            raise serializers.ValidationError({'field_type': 'Leads already have values for this field, so its type cannot change. Archive it and add a new field instead.'})
        options = data.get('options', instance.options if instance else [])
        if field_type == 'dropdown' and not options and (instance is None or 'options' in data or 'field_type' in data):
            raise serializers.ValidationError({'options': 'Add at least one choice to a dropdown.'})
        default = data.get('default_value', instance.default_value if instance else None)
        if default not in (None, '') and ('default_value' in data or 'field_type' in data or 'options' in data):
            try:
                data['default_value'] = pipeline_fields.clean_value(CustomField(field_type=field_type, options=options), default)
            except ValueError as exc:
                raise serializers.ValidationError({'default_value': str(exc)})
        return data

    @transaction.atomic
    def update(self, instance, validated_data):
        was_everywhere = instance.all_pipelines
        field = super().update(instance, validated_data)
        if was_everywhere and not field.all_pipelines:
            # Narrowing a field must not make it vanish where it is used: keep it on every pipeline that holds values
            used = set(LeadCustomFieldValue.objects.filter(field=field).exclude(value='').values_list('lead__pipeline_id', flat=True))
            wanted = used | set(self.context.get('attach_pipeline_ids') or [])
            for pipeline_id in sorted(wanted):
                PipelineField.objects.get_or_create(
                    pipeline_id=pipeline_id, field=field, defaults={'order': pipeline_fields.next_link_order(pipeline_id)})
        elif not was_everywhere and field.all_pipelines:
            field.pipeline_links.all().delete()          # "All pipelines": per-pipeline settings no longer apply
        return field


class PipelineFieldSerializer(serializers.ModelSerializer):
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline', queryset=Pipeline.objects.all())
    field_id = serializers.PrimaryKeyRelatedField(source='field', queryset=CustomField.objects.all())
    required_from_stage_id = serializers.PrimaryKeyRelatedField(
        source='required_from_stage', queryset=LeadStage.objects.all(), required=False, allow_null=True)
    required_from_stage_name = serializers.ReadOnlyField(source='required_from_stage.name')
    label = serializers.ReadOnlyField(source='field.label')
    name = serializers.ReadOnlyField(source='field.name')
    field_type = serializers.ReadOnlyField(source='field.field_type')
    options = serializers.ReadOnlyField(source='field.options')
    help_text = serializers.ReadOnlyField(source='field.help_text')
    is_archived = serializers.ReadOnlyField(source='field.is_archived')

    class Meta:
        model = PipelineField
        fields = ['id', 'pipeline_id', 'field_id', 'order', 'section', 'required', 'required_from_stage_id',
                  'required_from_stage_name', 'on_website', 'label', 'name', 'field_type', 'options', 'help_text', 'is_archived']
        extra_kwargs = {'order': {'required': False}}

    def validate(self, data):
        instance = self.instance
        pipeline = data.get('pipeline', instance.pipeline if instance else None)
        field = data.get('field', instance.field if instance else None)
        if instance is not None and (pipeline.id != instance.pipeline_id or field.id != instance.field_id):
            raise serializers.ValidationError('A field cannot be moved to another pipeline. Remove it and add it there.')
        if instance is None:
            if field.all_pipelines:
                raise serializers.ValidationError({'field_id': f"'{field.label}' is set to All pipelines, so it is already on every form. Change it to specific pipelines first."})
            if field.is_archived:
                raise serializers.ValidationError({'field_id': f"'{field.label}' is archived. Un-archive it first."})
            if PipelineField.objects.filter(pipeline=pipeline, field=field).exists():
                raise serializers.ValidationError({'field_id': f"'{field.label}' is already on this pipeline."})
        required = data.get('required', instance.required if instance else False)
        stage = data.get('required_from_stage', instance.required_from_stage if instance else None)
        if stage is not None:
            if stage.pipeline_ref_id != pipeline.id:
                raise serializers.ValidationError({'required_from_stage_id': 'Choose a stage of this pipeline.'})
            if stage.kind in EXIT_KINDS:
                raise serializers.ValidationError({'required_from_stage_id': 'Lost, Next intake and Domestic stages never block a lead. Choose another stage.'})
            if data.get('required') is False:
                stage = None                       # "not required" clears the stage too
            else:
                required = True                    # choosing a stage means it is required from there
        data['required'] = required
        data['required_from_stage'] = stage if required else None
        if instance is None and 'order' not in data:
            data['order'] = pipeline_fields.next_link_order(pipeline.id)
        data['section'] = str(data.get('section', instance.section if instance else '')).strip()[:100]
        return data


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
    STAGE_FIELDS = ('stage', 'lost_reason', 'lost_reason_ref', 'stage_note')

    stage_name = serializers.ReadOnlyField(source='stage.name')
    # The note or reason written while moving the lead; kept in its history (for exit stages it is the reason)
    stage_note = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=2000)
    stage_kind = serializers.ReadOnlyField(source='stage.kind', default=None)
    # Chosen when the lead is created, then fixed (an Admin can move it with change_pipeline)
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline', queryset=Pipeline.objects.all(), required=False)
    pipeline_name = serializers.ReadOnlyField(source='pipeline.name')
    campaign_name = serializers.ReadOnlyField(source='campaign.name')
    # The campaign's pipeline decides the lead's pipeline; a lead whose own pipeline differs (older data) is flagged
    campaign_pipeline_id = serializers.ReadOnlyField(source='campaign.default_pipeline_id', default=None)
    campaign_pipeline_name = serializers.ReadOnlyField(source='campaign.default_pipeline.name', default=None)
    pipeline_matches_campaign = serializers.SerializerMethodField()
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
    next_followup_at = serializers.SerializerMethodField()
    is_at_risk = serializers.BooleanField(read_only=True)
    collect_demographics = serializers.ReadOnlyField(source='campaign.collect_demographics', default=True)
    created_by_name = serializers.ReadOnlyField(source='created_by.username')
    has_student_login = serializers.SerializerMethodField()
    missing_required = serializers.SerializerMethodField()

    class Meta:
        model = Lead
        fields = [
            'id', 'name', 'email', 'phone', 'company', 'lead_source', 'campaign', 'campaign_name',
            'assigned_to', 'assigned_to_name', 'assigned_to_is_lst', 'stage', 'stage_name', 'stage_kind', 'is_final',
            'pipeline_id', 'pipeline_name', 'campaign_pipeline_id', 'campaign_pipeline_name', 'pipeline_matches_campaign',
            'probability', 'lost_reason', 'lost_reason_ref', 'stage_note', 'deal_value', 'forecasted_value', 'lead_score',
            'ai_status_summary', 'last_contacted_at', 'last_contacted_by', 'last_contacted_by_name',
            'created_at', 'updated_at', 'external_id', 'age', 'place', 'qualification',
            'created_by', 'created_by_name', 'custom_values', 'custom_data', 'call_records',
            'has_pending_reminder', 'next_followup_at', 'is_at_risk', 'collect_demographics',
            'source', 'source_label', 'source_user', 'source_user_name', 'preferred_course_text',
            'course', 'course_name', 'b2b_partner', 'b2b_tier', 'pending_action_note', 'has_student_login',
            'missing_required', 'whatsapp_opt_in',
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

    def get_next_followup_at(self, obj):
        """When the lead's next follow-up is due (it may be in the past = overdue); None when there is none."""
        if hasattr(obj, 'next_followup_at'):
            return obj.next_followup_at  # the lead list computes it for every row in one query
        reminder = obj.reminders.filter(status__in=['pending', 'due', 'snoozed', 'rescheduled', 'missed']).order_by('scheduled_at').first()
        return reminder.scheduled_at if reminder else None

    def get_missing_required(self, obj):
        return pipeline_fields.missing_required(obj, self.context.setdefault('_field_specs', {}))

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

    def get_pipeline_matches_campaign(self, obj):
        campaign = obj.campaign
        return campaign is None or campaign.default_pipeline_id is None or campaign.default_pipeline_id == obj.pipeline_id

    def _check_pipeline_and_stage(self, data):
        """A lead's stage always belongs to the lead's pipeline, and a lead with a campaign is in its campaign's pipeline.

        New lead with a campaign: the pipeline is the campaign's (a different one chosen on the form is refused).
        New lead without a campaign: the chosen pipeline (or the stage's), else the course's, else the CRM default, and the
        stage defaults to its first stage. Existing lead: the pipeline cannot be changed here (an Admin can move it with
        "Move to another campaign" / "Change pipeline"), a new campaign must use the lead's pipeline, and a stage must be
        one of the lead's pipeline's stages. Older leads that do not match their campaign are never blocked for other edits.
        """
        instance = self.instance
        stage = data.get('stage')
        user = request_user(self)
        if instance is None:
            explicit = data.get('pipeline') or self.context.get('import_pipeline')
            campaign = data.get('campaign')
            if campaign is not None:
                pipeline = pipelines.active_pipeline_or_error(pipelines.campaign_pipeline(campaign), 'campaign')
                if explicit is not None and explicit.id != pipeline.id:
                    raise serializers.ValidationError({'pipeline_id': (
                        f"Campaign '{campaign.name}' uses the pipeline '{pipeline.name}', so this lead cannot be put in "
                        f"'{explicit.name}'. Choose another campaign or leave the pipeline empty.")})
                if stage is None:
                    stage = pipelines.first_stage(pipeline)
                    if stage is None:
                        raise serializers.ValidationError({'pipeline_id': f"Pipeline '{pipeline.name}' has no stages yet. Add a stage first."})
                    data['stage'] = stage
            else:
                if explicit is None and stage is not None:
                    pipeline = stage.pipeline_ref
                else:
                    pipeline = pipelines.resolve_pipeline(explicit, None, data.get('course'))
                    if explicit is None and user is not None and not rbac.pipeline_allowed(user, pipeline):
                        # the CRM default points at a pipeline this person cannot use: start in their own
                        mine = Pipeline.objects.filter(pk__in=rbac.pipeline_ids(user), is_active=True).order_by('order', 'id')
                        pipeline = next((p for p in mine if pipelines.first_stage(p) is not None), pipeline)
                    if stage is None:
                        stage = pipelines.first_stage(pipeline)
                        if stage is None:
                            raise serializers.ValidationError({'pipeline_id': f"Pipeline '{pipeline.name}' has no stages yet. Add a stage first."})
                        data['stage'] = stage
            if user is not None and not rbac.pipeline_allowed(user, pipeline):
                raise serializers.ValidationError({'pipeline_id': f"You do not have access to the pipeline '{pipeline.name}'."})
            data['pipeline'] = pipeline
            if stage is not None and stage.pipeline_ref_id != pipeline.id:
                raise serializers.ValidationError({'stage': f"The stage '{stage.name}' is not in pipeline '{pipeline.name}'."})
            return
        wanted = data.pop('pipeline', None)
        if wanted is not None and wanted.id != instance.pipeline_id:
            raise serializers.ValidationError({'pipeline_id': 'A lead stays in its pipeline. An Admin can move it with "Move to another campaign".'})
        new_campaign = data.get('campaign')
        if new_campaign is not None and new_campaign.id != instance.campaign_id:
            theirs = pipelines.campaign_pipeline(new_campaign)
            if theirs.id != instance.pipeline_id:
                raise serializers.ValidationError({'campaign': (
                    f"Campaign '{new_campaign.name}' uses the pipeline '{theirs.name}' and this lead is in "
                    f"'{instance.pipeline.name}'. An Admin can move the lead to that campaign with \"Move to another campaign\".")})
        if stage is not None and stage.pipeline_ref_id != instance.pipeline_id:
            raise serializers.ValidationError({'stage': f"The stage '{stage.name}' is not in this lead's pipeline ({instance.pipeline.name})."})

    def _check_custom_values(self, data):
        """Custom field values follow the lead's pipeline: only its fields, valid types, required / unique rules."""
        instance = self.instance
        creating = instance is None
        pipeline = data.get('pipeline') if creating else instance.pipeline
        stage = data.get('stage') or (instance.stage if instance else None)
        stage_changed = creating or ('stage' in data and data['stage'] != instance.stage)
        if not (creating or 'custom_data' in data or stage_changed):
            return
        user = request_user(self)
        data['custom_data'] = pipeline_fields.validate_custom_values(
            pipeline_id=pipeline.id, incoming=data.get('custom_data'), instance=instance, stage=stage,
            creating=creating, stage_changed=stage_changed,
            skip_stage_rules=bool(user is not None and has_perm(user, 'leads.skip_stage_rules')),
            cache=self.context.setdefault('_field_specs', {}))

    def validate(self, data):
        self._check_pipeline_and_stage(data)
        self._check_custom_values(data)
        stage = data.get('stage')
        if not stage and self.instance:
            stage = self.instance.stage

        note = str(data.pop('stage_note', '') or '').strip()
        self.stage_note = note
        entering = bool(stage and (self.instance is None or self.instance.stage_id != stage.id))
        exit_stage = bool(stage and stage.kind in EXIT_KINDS)
        typed = str(data.get('lost_reason') or '').strip()
        if exit_stage and entering:
            typed = typed or note

        # Lost uses the standard reason list (Admin-managed); a note is the free text beside it.
        reason_ref = data.get('lost_reason_ref')
        if (entering and stage.kind == 'lost' and stage.needs_reason and reason_ref is None
                and LostReason.objects.filter(is_active=True).exists()):
            raise serializers.ValidationError({"lost_reason_ref": "Choose a reason from the list when marking a lead Lost."})
        if reason_ref is not None:
            if reason_ref.requires_note and not typed:
                raise serializers.ValidationError({"lost_reason": f"Please write a note for the reason '{reason_ref.name}'."})
            typed = data['lost_reason'] = f"{reason_ref.name}: {typed}" if typed else reason_ref.name

        if exit_stage and entering:
            # Each move needs its own reason: one left over from an earlier move does not count
            if stage.needs_reason and not typed:
                raise serializers.ValidationError({"lost_reason": "A reason must be provided when moving to this stage."})
            data['lost_reason'], data['lost_reason_ref'] = typed or None, reason_ref
        elif exit_stage and stage.needs_reason and 'lost_reason' in data and not typed:
            raise serializers.ValidationError({"lost_reason": "A reason must be provided for a lead in this stage."})
        elif entering and self.instance is not None and stage.needs_reason and not note:
            raise serializers.ValidationError({"stage_note": f"Write a reason to move the lead to '{stage.name}'."})

        return data

    @staticmethod
    def _save_custom_values(lead, custom_data):
        for field_id, value in custom_data.items():
            if value is None:
                continue
            if str(value) == '':
                LeadCustomFieldValue.objects.filter(lead=lead, field_id=field_id).delete()   # cleared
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
        validators = []   # "one device call once" is answered by the view (the same call again is not an error)

    CALL_FIELDS = ('call_direction', 'call_status', 'call_duration', 'call_outcome', 'device_call_id')
    MAX_CALL_SECONDS = 6 * 60 * 60

    def validate(self, data):
        data = super().validate(data)
        get = lambda name: data[name] if name in data else getattr(self.instance, name, None)
        if not any(get(name) not in (None, '') for name in self.CALL_FIELDS):
            return data
        if get('activity_type') != 'call':
            raise serializers.ValidationError('Call details can only be saved on a call.')

        direction = get('call_direction') or 'outgoing'
        data['call_direction'] = direction
        outcome, status = get('call_outcome'), get('call_status')
        # What the outcome says about whether the call was answered (a wrong number says nothing about the lead)
        implied = {'interested': 'connected', 'needs_time': 'connected', 'not_interested': 'connected',
                   'busy': 'busy', 'no_answer': 'missed' if direction == 'incoming' else 'no_answer'}.get(outcome)
        if implied:
            if data.get('call_status') and data['call_status'] != implied:
                raise serializers.ValidationError({'call_status': 'This does not match how the call went.'})
            data['call_status'] = status = implied

        duration = get('call_duration')
        if duration and status and status != 'connected':
            raise serializers.ValidationError({'call_duration': 'A call that was not answered has no talk time.'})
        if duration and duration > self.MAX_CALL_SECONDS:
            raise serializers.ValidationError({'call_duration': 'Talk time cannot be more than 6 hours.'})
        return data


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
