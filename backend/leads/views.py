import csv
import json
import logging
import os
import secrets
from datetime import datetime, time, timedelta

from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.db.models import ProtectedError
from django.db.models import (
    BooleanField, Case, Count, Exists, F, IntegerField, OuterRef, Q, Subquery, Sum, Value, When,
)
from django.http import FileResponse, Http404, HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import mixins, permissions, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView

from . import sales_app
from .models import (
    Lead, LeadStage, CustomField, LeadCustomFieldValue, Activity, Reminder, Campaign,
    LeadDocument, LeadAuditLog, Workflow, WorkflowLog, CallRecord, InternalTask, LeadHandoff, ImportBatch, Course, StudentAccount, Role, UserProfile,
    Pipeline, PipelineField, IncentiveAccrual, LibraryStage,
)
from .models_integrations import IntegrationSetting
from . import campaign_moves, pipeline_fields, pipelines, rbac, stage_library
from .permissions import AUTHENTICATED, AnyOf, HasPerm
from .rbac import (
    CLOSED_KINDS, EXIT_KINDS, can_work_on_lead, has_perm, is_admin, lead_scope, lead_scope_q,
)
from .serializers import (
    LeadSerializer, LeadStageSerializer, ActivitySerializer,
    ReminderSerializer, UserSerializer, CustomFieldSerializer, CampaignSerializer,
    LeadDocumentSerializer, IntegrationSettingSerializer, LeadAuditLogSerializer,
    WorkflowSerializer, WorkflowLogSerializer, CallRecordSerializer, InternalTaskSerializer,
    PipelineSerializer, PipelineFieldSerializer,
)
from .utils_automation import matching_workflows, process_workflows, summarize_lead_activities
from .utils_documents import (
    GATE_EXTENSIONS, INLINE_EXTENSIONS, NON_PROOF_CATEGORIES, extension_of, token_is_valid,
)
from . import incentives, utils_import
from .utils_phone import InvalidPhone, normalize_phone
from .utils_tasks import PRIORITY_RANK, rollover_tasks

logger = logging.getLogger(__name__)

MAX_BULK_IDS = 1000
PAID_MESSAGE = 'This lead has incentive or payment records, which are kept permanently, so it cannot be deleted.'
MAX_IMPORT_ROWS = 20000
IMPORT_CHUNK = 500
FILLER_VALUES = {'', 'na', 'n/a', 'none', 'null', '-'}
OPEN_REMINDER_STATUSES = ('pending', 'due', 'snoozed', 'rescheduled', 'missed')  # follow-ups still waiting to be done


# ─── Request parsing helpers (bad input → 400, never 500) ──────────────────────

def int_param(request, name):
    raw = request.query_params.get(name)
    if raw in (None, ''):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        raise ValidationError({name: 'Must be a whole number.'})


def date_param(request, *names):
    for name in names:
        raw = request.query_params.get(name)
        if raw:
            try:
                value = parse_date(raw)
            except ValueError:
                value = None
            if value is None:
                raise ValidationError({name: 'Use the YYYY-MM-DD format.'})
            return value
    return None


def filter_created_between(queryset, request, prefix=''):
    """Date filters as datetime ranges in local time (index-friendly, unlike __date)."""
    start = date_param(request, 'start_date', 'date_from')
    end = date_param(request, 'end_date', 'date_to')
    if start:
        queryset = queryset.filter(**{f'{prefix}created_at__gte': timezone.make_aware(datetime.combine(start, time.min))})
    if end:
        queryset = queryset.filter(**{f'{prefix}created_at__lt': timezone.make_aware(datetime.combine(end + timedelta(days=1), time.min))})
    return queryset


def id_list(value, name='ids'):
    if not isinstance(value, list) or not value:
        raise ValidationError({name: 'Send a non-empty list of ids.'})
    if len(value) > MAX_BULK_IDS:
        raise ValidationError({name: f'At most {MAX_BULK_IDS} ids per request.'})
    ids = []
    for item in value:
        if isinstance(item, bool):
            raise ValidationError({name: 'Every id must be a whole number.'})
        try:
            ids.append(int(item))
        except (TypeError, ValueError):
            raise ValidationError({name: 'Every id must be a whole number.'})
    return list(dict.fromkeys(ids))


def error_text(detail):
    if isinstance(detail, dict):
        parts = []
        for key, value in detail.items():
            text = error_text(value)
            parts.append(text if key in ('non_field_errors', 'detail') else f'{key}: {text}')
        return '; '.join(parts)
    if isinstance(detail, (list, tuple)):
        return ' '.join(error_text(item) for item in detail)
    return str(detail)


def csv_safe(value):
    """Stop spreadsheet apps from executing cell content as a formula (CSV injection)."""
    if value is None:
        return ''
    text = str(value)
    if text and text[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + text
    return text


def chunked(items, size):
    for start in range(0, len(items), size):
        yield items[start:start + size]


def stage_evidence(lead):
    """The proof that opens the stage / follow-up gate: ``(documents, calls)`` added since the
    lead's last stage change (or creation). Only BRD proof types count (recordings mp3/wav/m4a/ogg,
    proof jpg/png/pdf), and student certificates do not. Calls count only with a real recording
    or provider call id."""
    last_change = LeadAuditLog.objects.filter(lead=lead, action="Stage Changed").order_by('-timestamp').first()
    cutoff = last_change.timestamp if last_change else lead.created_at
    candidates = (LeadDocument.objects.filter(lead=lead, uploaded_at__gte=cutoff)
                  .exclude(category__in=NON_PROOF_CATEGORIES))
    documents = [d for d in candidates if extension_of(d.file.name) in GATE_EXTENSIONS]
    real_call = (Q(recording_url__isnull=False) & ~Q(recording_url='')) | (Q(sid__isnull=False) & ~Q(sid=''))
    calls = list(CallRecord.objects.filter(lead=lead, timestamp__gte=cutoff).filter(real_call))
    return documents, calls


def has_stage_evidence(lead):
    """True if valid proof was added since the lead's last stage change. Required before reps
    change stage or set follow-ups."""
    documents, calls = stage_evidence(lead)
    return bool(documents or calls)


def lead_source_for(user):
    """``(source, source_user)`` for a lead created by hand. A Marketer's leads earn them the
    lead-source share; Admin entries have no source owner (company pool)."""
    role = rbac.breakdown(user).get('role')
    if role is not None and role.key == 'marketer':
        return 'marketer', user
    if is_admin(user) or has_perm(user, 'leads.assign'):
        return 'admin_single', None
    return 'other', None


def assert_lead_open(user, lead):
    """A lead whose classes have started is closed: only Admin can still change it."""
    if lead is not None and lead.stage_id and lead.stage.kind == 'closed' and not is_admin(user):
        raise PermissionDenied("This admission is closed (classes have started). Only an Admin can change it.")


def log_follow_up(lead, user, old_when, new_when):
    """Audit row for a follow-up date set or changed, with the proof available at that moment."""
    row = LeadAuditLog.objects.create(
        lead=lead, user=user, action="Follow-up Date Set" if old_when is None else "Follow-up Date Changed",
        old_value=old_when.isoformat() if old_when else None, new_value=new_when.isoformat() if new_when else None)
    attach_evidence(row, *stage_evidence(lead))


def attach_evidence(audit_row, documents, calls):
    """Remember which proof a change was approved with, on the change's audit row."""
    if audit_row is not None:
        audit_row.evidence_documents.add(*documents)
        audit_row.evidence_calls.add(*calls)


class ThrottledTokenObtainPairView(TokenObtainPairView):
    """Login, limited per client IP (settings REST_FRAMEWORK.DEFAULT_THROTTLE_RATES['login'])."""
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'


class LeadPagination(PageNumberPagination):
    page_size = 10
    page_size_query_param = 'page_size'
    max_page_size = 500

    def get_page_size(self, request):
        page_size = request.query_params.get(self.page_size_query_param)
        if page_size and str(page_size).lower() in ['all', '-1', 'max']:
            return self.max_page_size
        return super().get_page_size(request)


class RBACViewMixin:
    """Every CRM endpoint is guarded by HasPerm + a perm_map ({action: requirement})."""
    permission_classes = [HasPerm]
    perm_map = {}


class LeadViewSet(RBACViewMixin, viewsets.ModelViewSet):
    serializer_class = LeadSerializer
    pagination_class = LeadPagination
    perm_map = {
        'list': 'leads.view',
        'retrieve': 'leads.view',
        'create': 'leads.create',
        'update': AnyOf('leads.edit', 'leads.change_stage'),
        'partial_update': AnyOf('leads.edit', 'leads.change_stage'),
        'destroy': 'leads.delete',
        'bulk_update': 'leads.bulk_actions',
        'bulk_delete': 'leads.delete',
        'marketer_analytics': 'reports.marketing',
        'check_phone': AnyOf('leads.create', 'leads.edit'),
        'bulk_import': 'leads.import',
        'import_file': 'leads.import',
        'import_template': 'leads.import',
        'claim': AnyOf('leads.edit', 'leads.change_stage'),
        'create_student_login': 'students.manage',
        'confirm_class_start': 'students.confirm_class_start',
        'pipeline_stats': AnyOf('dashboard.view', 'pipeline.view', 'reports.view'),
        'audit_logs': 'leads.view',
        'export_csv': 'leads.export',
        'change_pipeline': 'leads.change_pipeline', 'move_campaign': 'leads.change_pipeline',
    }

    # ── Querysets ─────────────────────────────────────────────────────────────
    def scoped_queryset(self):
        """Leads the current user may see: their role's data scope; Lost / Next-intake /
        Domestic leads only with leads.view_closed."""
        user = self.request.user
        queryset = Lead.objects.filter(lead_scope_q(user))
        if not has_perm(user, 'leads.view_closed'):
            queryset = queryset.exclude(stage__kind__in=EXIT_KINDS)
        return queryset

    def apply_filters(self, queryset):
        """Plain field filters from the query string (no annotations needed)."""
        request = self.request
        params = request.query_params

        campaign_id = int_param(request, 'campaign')
        if campaign_id is not None:
            queryset = queryset.filter(campaign_id=campaign_id)
        stage_id = int_param(request, 'stage')
        if stage_id is not None:
            queryset = queryset.filter(stage_id=stage_id)
        pipeline_id = int_param(request, 'pipeline_id')
        if pipeline_id is not None:
            queryset = queryset.filter(pipeline_id=pipeline_id)
        if params.get('assigned_to') == 'unassigned':
            queryset = queryset.filter(assigned_to__isnull=True)
        else:
            assigned_to_id = int_param(request, 'assigned_to')
            if assigned_to_id is not None:  # results stay within the user's scope
                queryset = queryset.filter(assigned_to_id=assigned_to_id)
        created_by_id = int_param(request, 'created_by')
        if created_by_id is not None:
            queryset = queryset.filter(created_by_id=created_by_id)
        if params.get('source'):   # where the lead came from (website, marketer, ...); an unknown value matches nothing
            queryset = queryset.filter(source=params['source'])

        queryset = filter_created_between(queryset, request)

        search_query = params.get('search')
        if search_query:
            search_q = Q(name__icontains=search_query) | Q(company__icontains=search_query)
            # Contact details are only searchable by users who may see them (not masked)
            if has_perm(request.user, 'leads.view_contact'):
                search_q |= Q(email__icontains=search_query) | Q(phone__icontains=search_query)
            queryset = queryset.filter(search_q)

        filter_age = params.get('age')
        if filter_age:
            try:
                queryset = queryset.filter(age=int(filter_age))
            except ValueError:
                pass
        if params.get('place'):
            queryset = queryset.filter(place__icontains=params['place'])
        if params.get('qualification'):
            queryset = queryset.filter(qualification__icontains=params['qualification'])

        # "Archive & Reports" module
        is_final = params.get('is_final')
        if is_final == 'true':
            queryset = queryset.filter(stage__is_final=True)
        elif is_final == 'false':
            queryset = queryset.filter(Q(stage__is_final=False) | Q(stage__isnull=True))
        if params.get('exclude_final') == 'true':
            queryset = queryset.filter(Q(stage__is_final=False) | Q(stage__isnull=True))

        # Archive: leads that left the pipeline without being won (final stages and
        # Lost / Next Intake / Domestic stages). `only_final` kept as an alias.
        archived = params.get('archived') or params.get('only_final')
        if archived == 'true':
            queryset = queryset.filter(Q(stage__is_final=True) | Q(stage__kind__in=EXIT_KINDS)).exclude(stage__kind='won')
        return queryset

    def get_queryset(self):
        params = self.request.query_params
        queryset = self.apply_filters(self.scoped_queryset())
        queryset = queryset.select_related(
            'stage', 'pipeline', 'campaign__default_pipeline', 'assigned_to__profile__role', 'last_contacted_by', 'created_by',
        ).prefetch_related('custom_values__field', 'call_records__user')

        # Follow-up state as correlated EXISTS subqueries: no joins, so no duplicated rows
        now = timezone.now()
        future_reminders = Reminder.objects.filter(
            lead=OuterRef('pk'), status__in=['pending', 'due', 'snoozed', 'rescheduled'], scheduled_at__gt=now)
        missed_reminders = Reminder.objects.filter(
            lead=OuterRef('pk'), status__in=['pending', 'due', 'missed'], scheduled_at__lt=now)
        scheduled_reminders = Reminder.objects.filter(
            lead=OuterRef('pk'), status__in=['pending', 'due'], scheduled_at__gte=now)
        any_future_reminder = Reminder.objects.filter(lead=OuterRef('pk'), scheduled_at__gt=now)
        # The sales phone app: what is due when, per lead (the same "today" as My Day: server local time)
        day_start = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
        open_reminders = Reminder.objects.filter(lead=OuterRef('pk'), status__in=OPEN_REMINDER_STATUSES)
        due_today_reminders = open_reminders.filter(scheduled_at__gte=now, scheduled_at__lt=day_start + timedelta(days=1))
        next_followup = open_reminders.order_by('scheduled_at')

        queryset = queryset.annotate(
            has_future_reminder=Exists(future_reminders),
            is_missed=Exists(missed_reminders),
            is_scheduled=Exists(scheduled_reminders),
            pending_reminder_flag=Exists(any_future_reminder),
            next_followup_at=Subquery(next_followup.values('scheduled_at')[:1]),
            is_overdue=Exists(open_reminders.filter(scheduled_at__lt=now)),
            is_due_today=Exists(due_today_reminders),
        ).annotate(
            # At risk: no active future reminder, excluding Lost / Next-intake leads
            is_at_risk=Case(
                When(
                    ~Q(stage__kind__in=CLOSED_KINDS) & Q(has_future_reminder=False),
                    then=Value(True)),
                default=Value(False),
                output_field=BooleanField(),
            )
        )

        if params.get('at_risk') == 'true':
            queryset = queryset.filter(is_at_risk=True)
        if params.get('missed_followups_only') == 'true':
            queryset = queryset.filter(is_missed=True)
        if params.get('pending_followups') == 'true':
            queryset = queryset.filter(Q(is_scheduled=True) | Q(is_missed=True))

        quick = params.get('quick')  # one-tap lists on the phone: overdue / today / never_called / no_followup
        if quick == 'overdue':
            queryset = queryset.filter(is_overdue=True)
        elif quick == 'today':
            queryset = queryset.filter(is_due_today=True)
        elif quick == 'never_called':
            queryset = queryset.filter(last_contacted_at__isnull=True)
        elif quick == 'no_followup':
            queryset = queryset.filter(is_at_risk=True)

        if params.get('sort') == 'next_call':  # soonest follow-up first, leads without one last
            return queryset.order_by(F('next_followup_at').asc(nulls_last=True), '-created_at')

        if params.get('user_priority_view') == 'true':
            return queryset.annotate(
                sort_order=Case(
                    When(is_missed=True, then=Value(1)),
                    When(is_scheduled=True, then=Value(2)),
                    When(last_contacted_at__isnull=True, then=Value(3)),
                    default=Value(4),
                    output_field=IntegerField(),
                )
            ).order_by('sort_order', '-created_at')

        # Leads without a next follow-up first, then by the next pending follow-up date
        next_pending = Reminder.objects.filter(lead=OuterRef('pk'), status='pending').order_by('scheduled_at')
        return queryset.annotate(
            next_schedule_date=Subquery(next_pending.values('scheduled_at')[:1])
        ).order_by(F('next_schedule_date').asc(nulls_first=True), '-created_at')

    def paginate_queryset(self, queryset):
        if self.request.query_params.get('no_pagination'):
            return None
        return super().paginate_queryset(queryset)

    # ── Writes ────────────────────────────────────────────────────────────────
    def perform_create(self, serializer):
        user = self.request.user
        # Without leads.assign a new lead stays unassigned and goes to an admin for assignment
        source, source_user = lead_source_for(user)
        if not has_perm(user, 'leads.assign'):
            lead = serializer.save(assigned_to=None, created_by=user, source=source, source_user=source_user)
        else:
            lead = serializer.save(created_by=user, source=source, source_user=source_user)
        LeadAuditLog.objects.create(lead=lead, user=user, action="Lead Created", new_value=f"Lead {lead.name} created")
        process_workflows(lead, trigger_type='lead_created', user=user)

    @transaction.atomic
    def perform_update(self, serializer):
        old_instance = serializer.instance
        old_stage = old_instance.stage

        user = self.request.user
        skip_rules = has_perm(user, 'leads.skip_stage_rules')
        works_closed = has_perm(user, 'leads.view_closed')
        assert_lead_open(user, old_instance)

        # Moving a lead to another campaign changes who works on it, so it needs leads.assign
        # (managers have it, reps don't) on top of leads.edit.
        if 'campaign' in serializer.validated_data:
            new_campaign = serializer.validated_data.get('campaign')
            if old_instance.campaign_id != getattr(new_campaign, 'pk', None) and not (
                    has_perm(user, 'leads.edit') and has_perm(user, 'leads.assign')):
                raise PermissionDenied("You do not have permission to change the campaign of a lead.")

        new_stage_value = serializer.validated_data.get('stage', old_stage)
        new_stage_obj = new_stage_value if hasattr(new_stage_value, 'id') else old_stage
        stage_changes = bool(new_stage_obj and old_stage and new_stage_obj != old_stage)

        if 'stage' in serializer.validated_data and new_stage_obj != old_stage and not has_perm(user, 'leads.change_stage'):
            raise PermissionDenied("You do not have permission to move leads between stages.")

        # A converted seat in the Paperwork pipeline needs the fee receipt on file
        if (stage_changes and new_stage_obj.kind == 'won' and new_stage_obj.pipeline == 'paperwork' and not skip_rules
                and not LeadDocument.objects.filter(lead=old_instance, category='fee_receipt').exists()):
            raise ValidationError("Upload the fee receipt (category: Fee receipt) before confirming the seat.")

        # Only Admin sends a lead back from Paperwork to Sales
        if stage_changes and old_stage.pipeline == 'paperwork' and new_stage_obj.pipeline == 'sales' and not is_admin(user):
            raise PermissionDenied("Only an Admin can send a lead back from Paperwork to Sales.")

        if stage_changes and old_stage.kind in CLOSED_KINDS and new_stage_obj.kind == 'next_intake' and not (skip_rules or works_closed):
            raise ValidationError("Leads in 'Lost' or 'Next Intake' stages cannot be moved to 'Next Intake'.")

        # Sequential order (bypassed by leads.skip_stage_rules and by closed-lead workers)
        if stage_changes and not (skip_rules or works_closed):
            # Exit stages (Lost / Next intake / Domestic) are always allowed
            if new_stage_obj.kind not in EXIT_KINDS:
                # Only the next stage of THIS pipeline (gaps in the numbering do not matter)
                expected = pipelines.next_open_stage(old_stage)
                if expected is None or new_stage_obj.pk != expected.pk:
                    allowed = f"'{expected.name}'" if expected else 'none (this is the last stage)'
                    raise ValidationError(
                        f"You can only move to the next stage. "
                        f"Current stage is '{old_stage.name}'. Next allowed stage is {allowed}."
                    )
        # Mandatory call/screenshot upload for every stage change
        evidence_documents, evidence_calls = stage_evidence(old_instance) if stage_changes else ([], [])
        if stage_changes and not skip_rules:
            if not (evidence_documents or evidence_calls):
                raise ValidationError(
                    f"Mandatory: You must upload a call recording (mp3, wav, m4a, ogg) or proof file (jpg, png, pdf) in the current stage '{old_stage.name}' before moving to '{new_stage_obj.name}'."
                )

        # The pre_save signal writes the audit trail (stage / deal value / assignment) with this user
        old_instance._audit_user = user
        new_instance = serializer.save()
        new_stage = new_instance.stage
        if stage_changes:
            attach_evidence(
                LeadAuditLog.objects.filter(lead=new_instance, action="Stage Changed").order_by('-timestamp', '-id').first(),
                evidence_documents, evidence_calls)

        if old_stage != new_stage:
            if new_stage is not None and new_stage.kind in EXIT_KINDS:
                why = f" Reason: {new_instance.lost_reason}" if new_instance.lost_reason else ""
            else:
                why = f" Note: {serializer.stage_note}" if serializer.stage_note else ""
            # Written BEFORE the handoff record below, so a Sales rep's move into the handoff stage
            # counts as Sales work, not as Paperwork work, when incentives look at who worked the lead.
            Activity.objects.create(
                lead=new_instance,
                user=user,
                activity_type='task',
                note=f"Lead moved from {old_stage.name if old_stage else 'New Lead'} to {new_stage.name if new_stage else 'New Lead'}.{why}"
            )

        if old_stage != new_stage and new_stage is not None and new_stage.kind == 'won':
            incentives.accrue(new_instance, actor=user)  # the split, in the same transaction as the stage change

        if old_stage != new_stage and new_stage is not None and new_stage.kind == 'handoff':
            # Sales hands the lead to Paperwork: record it and release the Sales owner. The handoff
            # stage belongs to the Paperwork pipeline, so Sales loses access immediately.
            LeadHandoff.objects.create(lead=new_instance, from_user=user, from_stage=old_stage, to_stage=new_stage)
            if new_instance.assigned_to_id is not None:
                new_instance._audit_user = user
                new_instance.assigned_to = None
                new_instance.save(update_fields=['assigned_to'])

        if old_stage != new_stage:
            # When moving to Lost or Next intake, automatically delete all pending reminders for this lead
            if new_stage is not None and new_stage.kind in CLOSED_KINDS:
                Reminder.objects.filter(lead=new_instance, status='pending').delete()

            process_workflows(new_instance, trigger_type='stage_change', trigger_value=str(new_stage.id) if new_stage else None, user=user)

    @action(detail=False, methods=['post'])
    def bulk_update(self, request):
        """Apply stage / assignee / lost reason to many leads, with exactly the same rules as a
        single PATCH per lead. Body: {"ids": [...], "stage"?, "assigned_to"?, "lost_reason"?}."""
        if not isinstance(request.data, dict):
            raise ValidationError({'detail': 'Send a JSON object.'})
        ids = id_list(request.data.get('ids'))
        payload = {key: request.data[key] for key in ('stage', 'assigned_to', 'lost_reason', 'lost_reason_ref', 'stage_note') if key in request.data}
        if not payload:
            raise ValidationError({'detail': 'Nothing to update: send stage, assigned_to and/or lost_reason.'})
        if 'assigned_to' in payload and not has_perm(request.user, 'leads.assign'):
            raise PermissionDenied('You do not have permission to assign leads.')
        if 'stage' in payload and not has_perm(request.user, 'leads.change_stage'):
            raise PermissionDenied('You do not have permission to move leads between stages.')

        leads = {lead.id: lead for lead in self.scoped_queryset().filter(id__in=ids).select_related('stage', 'campaign', 'assigned_to')}
        updated, errors = 0, []
        for lead_id in ids:
            lead = leads.get(lead_id)
            if lead is None:
                errors.append({'id': lead_id, 'error': 'Lead not found or you do not have access to it.'})
                continue
            serializer = self.get_serializer(lead, data=payload, partial=True)
            if not serializer.is_valid():
                errors.append({'id': lead_id, 'error': error_text(serializer.errors)})
                continue
            try:
                with transaction.atomic():
                    self.perform_update(serializer)
                updated += 1
            except (ValidationError, PermissionDenied) as exc:
                errors.append({'id': lead_id, 'error': error_text(exc.detail)})
        return Response({'updated': updated, 'errors': errors})

    @action(detail=False, methods=['post'])
    def bulk_delete(self, request):
        if not isinstance(request.data, dict):
            raise ValidationError({'detail': 'Send a JSON object.'})
        ids = id_list(request.data.get('ids'))
        try:
            with transaction.atomic():
                # Only leads the user can see (their data scope); ids outside it are ignored
                queryset = Lead.objects.filter(id__in=self.scoped_queryset().filter(id__in=ids).values('id'))
                deleted = queryset.count()
                queryset.delete()
        except ProtectedError:
            raise ValidationError({'detail': PAID_MESSAGE})
        return Response({'deleted': deleted})

    def perform_destroy(self, instance):
        try:
            with transaction.atomic():
                instance.delete()
        except ProtectedError:
            raise ValidationError(PAID_MESSAGE)

    # ── Reports ───────────────────────────────────────────────────────────────
    @action(detail=False, methods=['get'])
    def marketer_analytics(self, request):
        # Clean base: role scope + field filters only (no reminder joins that multiply rows)
        leads = self.apply_filters(self.scoped_queryset())
        brackets = leads.aggregate(
            under_18=Count('id', filter=Q(age__lt=18)),
            age_18_25=Count('id', filter=Q(age__gte=18, age__lte=25)),
            age_26_35=Count('id', filter=Q(age__gte=26, age__lte=35)),
            age_36_45=Count('id', filter=Q(age__gte=36, age__lte=45)),
            age_46_plus=Count('id', filter=Q(age__gt=45)),
            not_specified=Count('id', filter=Q(age__isnull=True)),
        )
        age_brackets = {
            'Under 18': brackets['under_18'],
            '18-25': brackets['age_18_25'],
            '26-35': brackets['age_26_35'],
            '36-45': brackets['age_36_45'],
            '46+': brackets['age_46_plus'],
            'Not Specified': brackets['not_specified'],
        }
        places = (leads.exclude(place__isnull=True).exclude(place='')
                  .values('place').annotate(count=Count('id')).order_by('-count')[:10])
        quals = (leads.exclude(qualification__isnull=True).exclude(qualification='')
                 .values('qualification').annotate(count=Count('id')).order_by('-count')[:10])
        return Response({
            'age_brackets': age_brackets,
            'top_places': [{'name': p['place'], 'count': p['count']} for p in places],
            'top_qualifications': [{'name': q['qualification'], 'count': q['count']} for q in quals],
        })

    @action(detail=False, methods=['get'])
    def check_phone(self, request):
        phone_input = request.query_params.get('phone')
        norm_phone = normalize_phone(phone_input)
        if not norm_phone:
            return Response({'is_duplicate': False})

        qs = Lead.objects.filter(phone=norm_phone).select_related('assigned_to', 'stage', 'campaign')
        lead_id = request.query_params.get('lead_id')
        if lead_id:
            try:
                qs = qs.exclude(pk=int(lead_id))
            except ValueError:
                pass

        existing = qs.first()
        if not existing:
            return Response({'is_duplicate': False})
        if can_work_on_lead(request.user, existing):
            return Response({
                'is_duplicate': True,
                'lead': {
                    'id': existing.id,
                    'name': existing.name,
                    'assigned_to': existing.assigned_to.username if existing.assigned_to else None,
                    'stage': existing.stage.name if existing.stage else None,
                },
            })
        # Still a duplicate, but do not reveal another counsellor's lead
        return Response({
            'is_duplicate': True,
            'lead': {'id': None, 'name': 'a lead you do not have access to', 'assigned_to': None, 'stage': None},
        })

    @action(detail=False, methods=['post'])
    def bulk_import(self, request):
        results = {'created': 0, 'updated': 0, 'skipped': 0, 'error_count': 0, 'errors': []}
        leads_data = request.data.get('leads', []) if isinstance(request.data, dict) else None
        if not isinstance(leads_data, list):
            raise ValidationError({'leads': 'Send a list of lead rows.'})
        if len(leads_data) > MAX_IMPORT_ROWS:
            raise ValidationError({'leads': f'At most {MAX_IMPORT_ROWS} rows per import. Split the file.'})
        strategy = request.data.get('strategy', 'skip')
        pipeline = self._pipeline_from(request)

        try:
            self._resync_sqlite_sequence()
            self._run_import(leads_data, strategy, results, pipeline=pipeline)
            return Response(results)
        except Exception:
            logger.exception('Bulk import failed (created=%s, updated=%s)', results['created'], results['updated'])
            return Response({
                'error': 'The import stopped because of a server error. Rows saved before the error were kept.',
                'created': results['created'], 'updated': results['updated'],
                'skipped': results['skipped'], 'error_count': results['error_count'] + 1,
                'errors': results['errors'],
            }, status=500)

    # ── Admin bulk upload from a .csv / .xlsx file (BRD 4.2) ─────────────────
    @action(detail=False, methods=['get'], url_path='import_template')
    def import_template(self, request):
        """The standard columns, as a CSV the Admin can fill in."""
        import csv as _csv
        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = 'attachment; filename="lead_import_template.csv"'
        writer = _csv.writer(response)
        writer.writerow([t['label'] for t in utils_import.TARGETS])
        writer.writerow(['Asha Nair', '9876543210', 'B.Sc Nursing', 'asha@example.com', 'Kochi', '12th', '18', ''])
        return response

    @action(detail=True, methods=['post'])
    def claim(self, request, pk=None):
        """Take a lead from the shared Sales queue (nobody owns it yet)."""
        lead = self.get_object()
        if lead.assigned_to_id is not None:
            raise ValidationError('Someone already owns this lead.')
        lead._audit_user = request.user
        lead.assigned_to = request.user
        lead.save(update_fields=['assigned_to'])
        return Response(LeadSerializer(lead, context=self.get_serializer_context()).data)

    @action(detail=True, methods=['post'], url_path='change_pipeline')
    def change_pipeline(self, request, pk=None):
        """Move a lead that has NO campaign to another pipeline (needs leads.change_pipeline, Admin by default). Body:
        ``{"pipeline_id", "reason", "stage"?}``. A lead with a campaign follows its campaign's pipeline: it moves with
        "move_campaign" instead. The lead lands on `stage` (a stage of the new pipeline), else on the stage with the same
        name and type, the same kind of exit stage, or the first stage. The old and new pipeline and the reason are written
        to its history. A converted lead (seat confirmed, commission calculated, student login) cannot move."""
        lead = self.get_object()
        try:
            target = Pipeline.objects.get(pk=request.data.get('pipeline_id'))
        except (Pipeline.DoesNotExist, TypeError, ValueError):
            raise ValidationError({'pipeline_id': 'Choose the pipeline to move this lead to.'})
        if target.pk == lead.pipeline_id:
            raise ValidationError({'pipeline_id': 'This lead is already in that pipeline.'})
        if lead.campaign_id and pipelines.campaign_pipeline(lead.campaign).pk != target.pk:
            raise ValidationError({'pipeline_id': (
                f"This lead belongs to campaign '{lead.campaign.name}', which uses the pipeline "
                f"'{pipelines.campaign_pipeline(lead.campaign).name}'. Use \"Move to another campaign\" to move the lead "
                "to a campaign that uses the pipeline you want.")})
        return self._move_lead(request, lead, target)

    @action(detail=True, methods=['post'], url_path='move_campaign')
    def move_campaign(self, request, pk=None):
        """Move a lead to another campaign, and into that campaign's pipeline (needs leads.change_pipeline, Admin by
        default). Body: ``{"campaign_id", "reason", "stage"?}``. Everything `change_pipeline` says applies."""
        lead = self.get_object()
        try:
            campaign = Campaign.objects.select_related('default_pipeline').get(pk=request.data.get('campaign_id'))
        except (Campaign.DoesNotExist, TypeError, ValueError):
            raise ValidationError({'campaign_id': 'Choose the campaign to move this lead to.'})
        target = pipelines.campaign_pipeline(campaign)
        if campaign.pk == lead.campaign_id and target.pk == lead.pipeline_id:
            raise ValidationError({'campaign_id': 'This lead is already in that campaign and its pipeline.'})
        return self._move_lead(request, lead, target, campaign)

    def _move_lead(self, request, lead, target, campaign=None):
        """The one place a lead changes pipeline and/or campaign by hand (see change_pipeline and move_campaign)."""
        if not can_work_on_lead(request.user, lead):
            raise PermissionDenied('You cannot work on this lead.')
        assert_lead_open(request.user, lead)
        reason = str(request.data.get('reason') or '').strip()
        if not reason:
            raise ValidationError({'reason': 'Write why this lead is moving.'})
        pipelines.active_pipeline_or_error(target)
        if not rbac.pipeline_allowed(request.user, target):
            raise ValidationError({'pipeline_id': f"You do not have access to the pipeline '{target.name}'."})

        old_stage, old_pipeline, old_campaign = lead.stage, lead.pipeline, lead.campaign
        if old_stage is not None and old_stage.kind in ('won', 'closed'):
            raise ValidationError('A converted lead stays in its pipeline and campaign: its seat and commission are already recorded.')
        if IncentiveAccrual.objects.filter(lead=lead, reversed_at__isnull=True).exists():
            raise ValidationError('Commission has been calculated for this lead, so it stays in its pipeline and campaign.')
        if hasattr(lead, 'student_account'):
            raise ValidationError('This student already has a login, so the lead stays in its pipeline and campaign.')

        moving = target.pk != lead.pipeline_id
        stage = old_stage
        if moving:
            raw_stage = request.data.get('stage')
            if raw_stage in (None, '', 'null'):
                stage = pipelines.stage_for_move(old_stage, target)
                if stage is None:
                    kind = old_stage.kind.replace('_', ' ') if old_stage is not None and old_stage.kind in EXIT_KINDS else 'starting'
                    raise ValidationError({'stage': f"Pipeline '{target.name}' has no {kind} stage to put this lead in. Add one in Settings first."})
            else:
                try:
                    stage = LeadStage.objects.filter(pk=int(raw_stage), pipeline_ref=target).first()
                except (TypeError, ValueError):
                    stage = None
                if stage is None:
                    raise ValidationError({'stage': f"Choose a stage of '{target.name}'."})
                if stage.kind in ('won', 'closed', 'handoff') or (
                        stage.kind in EXIT_KINDS and (old_stage is None or old_stage.kind != stage.kind)):
                    raise ValidationError({'stage': 'Choose an open stage. Converted, hand-off and Lost stages are reached the normal way.'})
        relinking = campaign is not None and campaign.pk != lead.campaign_id

        with transaction.atomic():
            lead._audit_user = request.user       # the pre_save signal writes the "Stage Changed" row
            lead.pipeline = target
            lead.stage = stage
            if relinking:
                lead.campaign = campaign
            lead.save(update_fields=['pipeline', 'stage', 'campaign', 'updated_at'])
            notes = []
            if moving:
                LeadAuditLog.objects.create(
                    lead=lead, user=request.user, action='Pipeline Changed',
                    old_value=f"{old_pipeline.name} / {old_stage.name if old_stage else 'No stage'}",
                    new_value=f"{target.name} / {stage.name}. Reason: {reason}")
                hidden = LeadCustomFieldValue.objects.filter(lead=lead).exclude(value='').exclude(
                    field_id__in=[spec.field.id for spec in pipeline_fields.specs_for(target.id)]).count()
                notes.append(f"Moved from pipeline '{old_pipeline.name}' to '{target.name}' (now in stage '{stage.name}')."
                             + (f" {hidden} saved detail(s) are kept but hidden, because the new pipeline does not use those fields." if hidden else ''))
            if relinking:
                LeadAuditLog.objects.create(
                    lead=lead, user=request.user, action='Campaign Changed',
                    old_value=old_campaign.name if old_campaign else 'None', new_value=f"{campaign.name}. Reason: {reason}")
                notes.append(f"Moved from campaign '{old_campaign.name if old_campaign else 'none'}' to '{campaign.name}'.")
            Activity.objects.create(lead=lead, user=request.user, activity_type='task',
                                    note=' '.join(notes) + f" Reason: {reason}")
        return Response(LeadSerializer(Lead.objects.get(pk=lead.pk), context=self.get_serializer_context()).data)

    @action(detail=True, methods=['post'], url_path='create_student_login')
    def create_student_login(self, request, pk=None):
        """Give the student a login: username = their phone number, password set now (or generated and shown once)."""
        lead = self.get_object()
        if not can_work_on_lead(request.user, lead):
            raise PermissionDenied('You cannot work on this lead.')
        if hasattr(lead, 'student_account'):
            raise ValidationError('This student already has a login.')
        phone = normalize_phone(lead.phone) if lead.phone else None
        if not phone or not phone.isdigit():
            raise ValidationError('This lead has no usable phone number. The login is the phone number.')
        if User.objects.filter(username=phone).exists():
            raise ValidationError('That phone number is already used by another login.')
        password = str(request.data.get('password') or '').strip()
        generated = not password
        if generated:
            password = secrets.token_urlsafe(9)
        else:
            from django.contrib.auth.password_validation import validate_password
            from django.core.exceptions import ValidationError as DjangoValidationError
            try:
                validate_password(password)
            except DjangoValidationError as exc:
                raise ValidationError({'password': list(exc.messages)})
        with transaction.atomic():
            user = User.objects.create_user(username=phone, password=password, first_name=lead.name[:150])
            UserProfile.objects.update_or_create(user=user, defaults={'role': Role.objects.get(key='student')})
            StudentAccount.objects.create(user=user, lead=lead, created_by=request.user)
            LeadAuditLog.objects.create(lead=lead, user=request.user, action='Student Login Created', new_value=f'Login: {phone}')
        return Response({'username': phone, 'password': password if generated else None, 'generated': generated}, status=201)

    @action(detail=True, methods=['post'], url_path='confirm_class_start', parser_classes=[MultiPartParser, FormParser])
    def confirm_class_start(self, request, pk=None):
        """Classes have started: needs proof. Moves the lead to the closed stage and locks it for everyone but Admin."""
        lead = self.get_object()
        if not can_work_on_lead(request.user, lead):
            raise PermissionDenied('You cannot work on this lead.')
        if lead.stage is None or lead.stage.kind != 'won':
            raise ValidationError('Only an admission whose seat is converted can be marked as "classes started".')
        upload = request.FILES.get('evidence')
        if upload is None:
            raise ValidationError({'evidence': 'Attach proof that classes have started (PDF, JPG or PNG).'})
        from .portal import validate_certificate
        validate_certificate(upload, 'evidence')
        target = LeadStage.objects.filter(kind='closed', pipeline_ref_id=lead.pipeline_id).order_by('order', 'id').first()
        if target is None:
            raise ValidationError('Add a "Class started" stage (kind: closed) to this lead\'s pipeline in Settings first.')
        with transaction.atomic():
            doc = LeadDocument.objects.create(lead=lead, user=request.user, file=upload, file_name=(upload.name or 'proof')[:255],
                                              file_size=upload.size, category='proof')
            old_stage = lead.stage
            lead._audit_user = request.user
            lead.stage = target
            lead.save(update_fields=['stage', 'updated_at'])
            attach_evidence(LeadAuditLog.objects.filter(lead=lead, action='Stage Changed').order_by('-timestamp', '-id').first(), [doc], [])
            note = str(request.data.get('note') or '').strip()
            Activity.objects.create(lead=lead, user=request.user, activity_type='task',
                                    note=f'Classes started. Moved from {old_stage.name} to {target.name}.' + (f' {note}' if note else ''))
        return Response(LeadSerializer(Lead.objects.get(pk=lead.pk), context=self.get_serializer_context()).data)

    @action(detail=False, methods=['post'], url_path='import_file', parser_classes=[MultiPartParser, FormParser])
    def import_file(self, request):
        """Preview (``mode=preview``, saves nothing) or commit (``mode=commit``) a lead file.

        Form fields: ``file``; ``mode``; ``mapping`` (JSON {field: column}, guessed when empty; custom
        fields are the keys ``custom_<id>``); ``assign`` (JSON {"mode": "none|user|round_robin", "user_ids": [...]});
        ``campaign`` (id, put on every lead); ``strategy`` (``skip`` = leave leads already in the CRM,
        ``overwrite`` = update them; Admin only)."""
        upload = request.FILES.get('file')
        if upload is None:
            raise ValidationError({'file': 'Choose a .csv or .xlsx file.'})
        mode = request.data.get('mode', 'preview')
        if mode not in ('preview', 'commit'):
            raise ValidationError({'mode': 'Use preview or commit.'})
        update_existing = self._update_existing_requested(request)
        campaign = self._campaign_from(request)
        pipeline = self._pipeline_from(request, campaign)
        try:
            headers, raw_rows = utils_import.read_rows(upload, MAX_IMPORT_ROWS)
        except utils_import.FileProblem as exc:
            raise ValidationError({'file': str(exc)})

        specs = pipeline_fields.specs_for(pipeline.id)
        targets = utils_import.TARGETS + [
            {'key': f'custom_{spec.field.id}', 'label': spec.field.label, 'required': spec.required and spec.from_stage is None}
            for spec in specs]
        chosen_labels = {spec.field.label.strip().lower() for spec in specs}
        other_labels = {label.strip().lower(): label for label in CustomField.objects.filter(is_archived=False)
                        .values_list('label', flat=True) if label.strip().lower() not in chosen_labels}
        other_pipeline_columns = [{'column': h, 'field': other_labels[h.strip().lower()]}
                                  for h in headers if h.strip().lower() in other_labels]
        mapping = self._json_field(request, 'mapping') or utils_import.guess_mapping(headers, targets)
        if not isinstance(mapping, dict):
            raise ValidationError({'mapping': 'Send the mapping as a JSON object.'})
        valid_keys = {t['key'] for t in targets}
        mapping = {k: v for k, v in mapping.items() if v in headers and k in valid_keys}
        missing = [t['label'] for t in targets if t['required'] and t['key'] not in mapping]
        classified = self._classify_rows(utils_import.apply_mapping(raw_rows, mapping)) if not missing else None

        if mode == 'preview' or missing:
            return Response({
                'headers': headers, 'mapping': mapping, 'targets': targets,
                'missing_columns': missing, 'total': len(raw_rows),
                'other_pipeline_columns': other_pipeline_columns,
                'pipeline_id': pipeline.id, 'pipeline_name': pipeline.name,
                'can_update_existing': is_admin(request.user),
                **(self._preview_payload(classified, update_existing) if classified else {}),
            })

        assign = self._assign_plan(request)
        sendable = ('ok', 'duplicate_db') if update_existing else ('ok',)
        new_rows = [r for r in classified if r['status'] in sendable]
        batch = ImportBatch.objects.create(
            user=request.user, file_name=upload.name[:255], assign_mode=assign['mode'], total_rows=len(raw_rows))
        leads_data = []
        # A typed course name that matches exactly ONE real course is linked to it (so its fee/commission is known)
        by_name = {}
        for course_id, course_name in Course.objects.filter(is_active=True).values_list('id', 'name'):
            by_name.setdefault(course_name.strip().lower(), []).append(course_id)
        new_seen = 0
        for row in new_rows:
            data = {'name': row['name'], 'phone': row['phone'], 'preferred_course_text': row['preferred_course']}
            matches = by_name.get(row['preferred_course'].strip().lower(), [])
            if len(matches) == 1:
                data['course'] = matches[0]
            for key in ('email', 'place', 'qualification', 'company'):
                if row.get(key):
                    data[key] = row[key]
            if row.get('age', '').isdigit():
                data['age'] = int(row['age'])
            if campaign:
                data['campaign'] = campaign.pk
            custom = {key[len('custom_'):]: value for key, value in row.items() if key.startswith('custom_') and value}
            if custom:
                data['custom_data'] = custom
            # Only brand-new leads are handed out; a lead that is being updated keeps its owner.
            if assign['user_ids'] and row['status'] == 'ok':
                data['assigned_to'] = assign['user_ids'][new_seen % len(assign['user_ids'])]
                new_seen += 1
            leads_data.append(data)

        results = {'created': 0, 'updated': 0, 'skipped': 0, 'error_count': 0, 'errors': []}
        self._import_defaults = {'source': 'admin_bulk', 'import_batch': batch}
        try:
            self._resync_sqlite_sequence()
            self._run_import(leads_data, 'overwrite' if update_existing else 'skip', results, pipeline=pipeline)
        finally:
            self._import_defaults = {}
        not_sent = [r for r in classified if r['status'] not in sendable]
        invalid = [r for r in not_sent if r['status'] == 'invalid']
        batch.created_count = results['created']
        batch.skipped_count = results['skipped'] + len(not_sent) - len(invalid)
        batch.error_count = results['error_count'] + len(invalid)
        batch.save(update_fields=['created_count', 'skipped_count', 'error_count'])
        return Response({
            'batch': batch.id, 'created': results['created'], 'updated': results['updated'], 'skipped': batch.skipped_count,
            'error_count': batch.error_count, 'errors': results['errors'][:50],
            'invalid': [r for r in classified if r['status'] == 'invalid'][:50],
        })

    @staticmethod
    def _update_existing_requested(request):
        """``strategy=overwrite`` updates leads that are already in the CRM; only an Admin may ask for it."""
        strategy = request.data.get('strategy') or 'skip'
        if strategy not in ('skip', 'overwrite'):
            raise ValidationError({'strategy': 'Use skip or overwrite.'})
        if strategy == 'overwrite' and not is_admin(request.user):
            raise PermissionDenied('Only an Administrator can update leads that are already in the CRM.')
        return strategy == 'overwrite'

    @staticmethod
    def _campaign_from(request):
        raw = request.data.get('campaign')
        if raw in (None, '', 'null'):
            return None
        try:
            return Campaign.objects.get(pk=int(raw))
        except (TypeError, ValueError, Campaign.DoesNotExist):
            raise ValidationError({'campaign': 'Choose a campaign from the list.'})

    @staticmethod
    def _pipeline_from(request, campaign=None):
        """The pipeline every new lead of an import goes to: the one chosen (`pipeline_id`), else the campaign's
        default, else the CRM's default pipeline."""
        raw = request.data.get('pipeline_id')
        explicit = None
        if raw not in (None, '', 'null'):
            try:
                explicit = Pipeline.objects.get(pk=int(raw))
            except (TypeError, ValueError, Pipeline.DoesNotExist):
                raise ValidationError({'pipeline_id': 'Choose a pipeline from the list.'})
        if campaign is not None and explicit is not None and explicit.pk != pipelines.campaign_pipeline(campaign).pk:
            raise ValidationError({'pipeline_id': (
                f"Campaign '{campaign.name}' uses the pipeline '{pipelines.campaign_pipeline(campaign).name}', so its leads "
                f"cannot go into '{explicit.name}'. Leave the pipeline empty or choose another campaign.")})
        pipeline = pipelines.resolve_pipeline(explicit, campaign)
        if not rbac.pipeline_allowed(request.user, pipeline):
            raise ValidationError({'pipeline_id': f"You do not have access to the pipeline '{pipeline.name}'."})
        return pipeline

    @staticmethod
    def _json_field(request, name):
        raw = request.data.get(name)
        if not raw:
            return None
        if isinstance(raw, (dict, list)):
            return raw
        try:
            return json.loads(raw)
        except (TypeError, ValueError):
            raise ValidationError({name: 'This must be valid JSON.'})

    def _assign_plan(self, request):
        plan = self._json_field(request, 'assign') or {}
        mode = plan.get('mode', 'none')
        if mode not in ('none', 'user', 'round_robin'):
            raise ValidationError({'assign': 'Unknown assignment mode.'})
        ids = []
        if mode != 'none':
            ids = id_list(plan.get('user_ids'))
            if not ids or (mode == 'user' and len(ids) != 1):
                raise ValidationError({'assign': 'Choose who the leads go to.'})
            valid = set(User.objects.filter(id__in=ids, is_active=True, profile__role__is_external=False)
                        .values_list('id', flat=True))
            if set(ids) - valid:
                raise ValidationError({'assign': 'Some chosen users are inactive or not staff.'})
        return {'mode': mode, 'user_ids': ids}

    @staticmethod
    def _classify_rows(rows):
        """Each mapped row gets a status: ok, invalid (with reasons), duplicate_db or duplicate_file."""
        cleaned = []
        for index, row in enumerate(rows):
            item = {'row': index + 2, **{k: (v or '').strip() for k, v in row.items()}, 'status': 'ok', 'problems': []}
            if not item.get('name'):
                item['problems'].append('Student name is missing.')
            if not item.get('preferred_course'):
                item['problems'].append('Preferred course is missing.')
            try:
                item['phone'] = normalize_phone(item.get('phone'), strict=True)
                if not item['phone']:
                    item['problems'].append('Phone number is missing.')
            except InvalidPhone as exc:
                item['problems'].append(str(exc))
            if item['problems']:
                item['status'] = 'invalid'
            cleaned.append(item)
        phones = sorted({r['phone'] for r in cleaned if r['status'] == 'ok'})
        existing = set()
        for chunk in chunked(phones, IMPORT_CHUNK):
            existing.update(Lead.objects.filter(phone__in=chunk).values_list('phone', flat=True))
        seen = set()
        for item in cleaned:
            if item['status'] != 'ok':
                continue
            if item['phone'] in existing:
                item['status'] = 'duplicate_db'
            elif item['phone'] in seen:
                item['status'] = 'duplicate_file'
            seen.add(item['phone'])
        return cleaned

    @staticmethod
    def _preview_payload(classified, update_existing=False):
        counts = {s: 0 for s in ('ok', 'invalid', 'duplicate_db', 'duplicate_file')}
        for item in classified:
            counts[item['status']] += 1
        shown = {'will_import': counts['ok'], 'invalid': counts['invalid'],
                 'duplicate_in_crm': counts['duplicate_db'], 'duplicate_in_file': counts['duplicate_file']}
        if update_existing:
            shown['will_update'] = counts['duplicate_db']  # these are updated instead of skipped
        return {
            'counts': shown,
            'sample': classified[:30],
            'problems': [r for r in classified if r['status'] != 'ok'][:100],
        }

    @staticmethod
    def _resync_sqlite_sequence():
        """SQLite only: resync the auto-increment counter (e.g. after a restored database)."""
        from django.db import connection
        if connection.vendor != 'sqlite':
            return
        try:
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute("SELECT MAX(id) FROM leads_lead")
                max_id = cursor.fetchone()[0] or 0
                cursor.execute("DELETE FROM sqlite_sequence WHERE name='leads_lead'")
                cursor.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('leads_lead', %s)", [max_id])
        except Exception as seq_error:
            logger.warning('Bulk import: could not resync sqlite_sequence: %s', seq_error)

    def _run_import(self, leads_data, strategy, results, pipeline=None):
        request, user = self.request, self.request.user
        pipeline = pipeline or pipelines.resolve_pipeline()

        def row_error(index, data, errors):
            results['error_count'] += 1
            results['errors'].append({'row': index + 1, 'data': data, 'errors': errors})

        # 1. Clean every row (phone normalisation, filler e-mails, import notes)
        rows = []
        for index, raw in enumerate(leads_data):
            if not isinstance(raw, dict):
                row_error(index, raw, {'detail': ['Each row must be an object.']})
                continue
            data = dict(raw)
            data.pop('id', None)  # never let a client choose primary keys
            notes = [f"Stage {n}: {data.pop(f'import_note_{n}')}" for n in (1, 2, 3)
                     if data.get(f'import_note_{n}')]
            for n in (1, 2, 3):
                data.pop(f'import_note_{n}', None)

            email = data.get('email')
            email = str(email).strip() if email is not None else None
            if email is not None and email.lower() in FILLER_VALUES:
                email = None
            if 'email' in data:
                data['email'] = email
            try:
                phone = normalize_phone(data.get('phone'), strict=True)
            except InvalidPhone as exc:
                row_error(index, data, {'phone': [str(exc)]})
                continue
            data['phone'] = phone
            rows.append((index, data, notes, phone, email))

        # 2. Load the existing leads these rows could duplicate, in a few queries
        phones = sorted({r[3] for r in rows if r[3]})
        emails = sorted({r[4] for r in rows if r[4]})
        by_phone, by_email = {}, {}
        for chunk in chunked(phones, IMPORT_CHUNK):
            for lead in Lead.objects.filter(phone__in=chunk):
                by_phone[lead.phone] = lead
        for chunk in chunked(emails, IMPORT_CHUNK):
            for lead in Lead.objects.filter(email__in=chunk).order_by('id'):
                by_email.setdefault(lead.email, lead)

        base_context = self.get_serializer_context()
        create_context = {
            **base_context,
            'skip_phone_duplicate_check': True,  # checked above against the database and the batch
            'known_custom_field_ids': set(CustomField.objects.values_list('id', flat=True)),
            'import_pipeline': pipeline,     # new leads start in this pipeline's first stage
        }

        # 3. Validate; overwrite existing leads one by one (keeps audit signals), queue new ones
        seen_phones, seen_emails, to_create = set(), set(), []
        unique_field_ids = {spec.field.id for spec in pipeline_fields.specs_for(pipeline.id) if spec.field.unique}
        seen_unique = set()      # (field id, value) of the rows queued so far: the database cannot see them yet
        for index, data, notes, phone, email in rows:
            if (phone and phone in seen_phones) or (email and email.lower() in seen_emails):
                results['skipped'] += 1  # duplicate within this file
                continue
            if phone:
                seen_phones.add(phone)
            if email:
                seen_emails.add(email.lower())

            existing = (by_email.get(email) if email else None) or (by_phone.get(phone) if phone else None)
            if existing:
                if strategy != 'overwrite':
                    results['skipped'] += 1
                    continue
                # No stage column → the lead keeps its current stage
                serializer = LeadSerializer(existing, data=data, partial=True, context=base_context)
                if not serializer.is_valid():
                    row_error(index, data, serializer.errors)
                    continue
                try:
                    with transaction.atomic():
                        existing._audit_user = user
                        lead = serializer.save()
                        Activity.objects.bulk_create([
                            Activity(lead=lead, user=user, activity_type='follow_up', note=note) for note in notes])
                    results['updated'] += 1
                except IntegrityError:
                    row_error(index, data, {'phone': ['This mobile number is already used by another lead.']})
                continue

            serializer = LeadSerializer(data=data, context=create_context)
            if not serializer.is_valid():
                row_error(index, data, serializer.errors)
                continue
            validated = dict(serializer.validated_data)
            custom_data = validated.pop('custom_data', {}) or {}
            repeated = {str(fid): 'Another row in this file already has this value.' for fid, value in custom_data.items()
                        if fid in unique_field_ids and value and (fid, str(value).lower()) in seen_unique}
            if repeated:
                row_error(index, data, {'custom_data': repeated})
                continue
            seen_unique.update((fid, str(value).lower()) for fid, value in custom_data.items() if fid in unique_field_ids and value)
            lead = Lead(**validated, created_by=user, **getattr(self, '_import_defaults', {}))
            lead.lead_score = lead.calculate_score()  # bulk_create skips Lead.save()
            to_create.append((index, lead, custom_data, notes, data))

        # 4. Insert new leads in chunks
        workflows = list(matching_workflows('lead_created'))
        created_leads = []
        for chunk in chunked(to_create, IMPORT_CHUNK):
            try:
                with transaction.atomic():
                    Lead.objects.bulk_create([item[1] for item in chunk])
                    self._after_import_create(chunk, user)
                created_leads.extend(item[1] for item in chunk)
            except IntegrityError:
                # Someone added one of these numbers meanwhile: save this chunk row by row
                for item in chunk:
                    lead = item[1]
                    lead.pk = None
                    lead._state.adding = True
                    try:
                        with transaction.atomic():
                            lead.save()
                            self._after_import_create([item], user)
                        created_leads.append(lead)
                    except IntegrityError:
                        row_error(item[0], item[4], {'phone': ['This mobile number is already used by another lead.']})
        results['created'] = len(created_leads)

        if workflows:
            for lead in created_leads:
                process_workflows(lead, trigger_type='lead_created', user=user, workflows=workflows)

    @staticmethod
    def _after_import_create(items, user):
        custom_values, audit_rows, activities = [], [], []
        for _index, lead, custom_data, notes, _data in items:
            for field_id, value in custom_data.items():
                if value is not None and str(value) != '':
                    custom_values.append(LeadCustomFieldValue(lead=lead, field_id=field_id, value=str(value)))
            audit_rows.append(LeadAuditLog(lead=lead, user=user, action='Lead Created',
                                           new_value=f'Lead {lead.name} created (bulk import)'))
            activities.extend(Activity(lead=lead, user=user, activity_type='follow_up', note=note) for note in notes)
        LeadCustomFieldValue.objects.bulk_create(custom_values)
        LeadAuditLog.objects.bulk_create(audit_rows)
        Activity.objects.bulk_create(activities)

    @action(detail=False, methods=['get'])
    def pipeline_stats(self, request):
        base_leads = filter_created_between(Lead.objects.filter(lead_scope_q(request.user)), request)
        pipeline_id = int_param(request, 'pipeline_id')
        campaign_id = int_param(request, 'campaign')
        stages_qs = LeadStage.objects.all()
        if pipeline_id is not None:
            base_leads = base_leads.filter(pipeline_id=pipeline_id)
            stages_qs = stages_qs.filter(pipeline_ref_id=pipeline_id)
        if campaign_id is not None:
            # Only this campaign's leads. Without a pipeline choice the stages shown are the campaign's own pipeline,
            # plus any other stage an older lead of the campaign still sits in
            base_leads = base_leads.filter(campaign_id=campaign_id)
            if pipeline_id is None:
                campaign_pipeline = Campaign.objects.filter(pk=campaign_id).values_list('default_pipeline_id', flat=True).first()
                stages_qs = stages_qs.filter(Q(pipeline_ref_id=campaign_pipeline) | Q(id__in=base_leads.values('stage_id')))

        per_stage = {
            row['stage']: row
            for row in base_leads.values('stage').annotate(count=Count('id'), value=Sum('deal_value'))
        }
        stage_breakdown, total_forecasted = [], 0
        for stage in stages_qs.order_by('pipeline_ref__order', 'order', 'id'):
            row = per_stage.get(stage.id, {})
            value = row.get('value') or 0
            forecasted = float((value * stage.probability) / 100)
            total_forecasted += forecasted
            stage_breakdown.append({
                'stage': stage.name,
                'count': row.get('count', 0),
                'value': value,
                'forecasted': forecasted,
                'probability': stage.probability,
                'color': stage.color,
            })

        sources = list(base_leads.values('lead_source').annotate(count=Count('id'), value=Sum('deal_value')).order_by('lead_source'))

        won_leads = base_leads.filter(stage__kind='won')
        total_leads_count = base_leads.count()
        won_count = won_leads.count()
        win_rate = round((won_count / total_leads_count * 100), 1) if total_leads_count > 0 else 0

        return Response({
            'stage_breakdown': stage_breakdown,
            'source_breakdown': sources,
            'total_forecasted_revenue': float(total_forecasted),
            'won_leads_count': won_count,
            'win_rate': win_rate,
        })

    @action(detail=True, methods=['get'])
    def audit_logs(self, request, pk=None):
        lead = self.get_object()
        logs = lead.audit_logs.select_related('user').prefetch_related('evidence_documents', 'evidence_calls')
        # The request goes in so the proof files show up (for people who may open documents).
        return Response(LeadAuditLogSerializer(logs, many=True, context=self.get_serializer_context()).data)

    @action(detail=False, methods=['get'])
    def export_csv(self, request):
        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = 'attachment; filename="leads_export.csv"'
        writer = csv.writer(response)
        # With ?pipeline_id= the sheet also carries that pipeline's own fields (one column each)
        pipeline_id = int_param(request, 'pipeline_id')
        specs = pipeline_fields.specs_for(pipeline_id) if pipeline_id is not None else []
        writer.writerow(['Name', 'Email', 'Phone', 'Company', 'Source', 'Pipeline', 'Stage', 'Deal Value', 'Created At']
                        + [csv_safe(spec.field.label) for spec in specs])
        from .serializers import mask_email, mask_phone
        show_contact = has_perm(request.user, 'leads.view_contact')
        leads = self.apply_filters(self.scoped_queryset()).select_related('stage', 'pipeline').order_by('-created_at')
        if specs:
            leads = leads.prefetch_related('custom_values')
        for lead in leads.iterator(chunk_size=2000):
            values = {v.field_id: v.value for v in lead.custom_values.all()} if specs else {}
            email = lead.email if show_contact else mask_email(lead.email)
            phone = lead.phone if show_contact else mask_phone(lead.phone)
            writer.writerow([csv_safe(v) for v in (
                lead.name, email, phone, lead.company, lead.lead_source,
                lead.pipeline.name, lead.stage.name if lead.stage else 'N/A', lead.deal_value,
                timezone.localtime(lead.created_at).strftime('%Y-%m-%d %H:%M:%S'),
            ) + tuple(values.get(spec.field.id, '') for spec in specs)])
        return response


SETTINGS_WRITE = ('create', 'update', 'partial_update', 'destroy')


def read_open_write(code, read=AUTHENTICATED):
    perm_map = {'list': read, 'retrieve': read}
    perm_map.update({action: code for action in SETTINGS_WRITE})
    return perm_map


class LeadStageViewSet(RBACViewMixin, viewsets.ModelViewSet):
    # Everyone reads stages (forms, boards); managing them needs settings.stages
    queryset = LeadStage.objects.all()
    serializer_class = LeadStageSerializer
    perm_map = {**read_open_write('settings.stages'), 'unlink_library': 'settings.stages'}

    def get_queryset(self):
        # `?pipeline_id=` lists one pipeline's stages (`pipeline` on a stage is the TEAM that works it)
        siblings = LeadStage.objects.filter(library_stage=OuterRef('library_stage')).values('library_stage').annotate(n=Count('pk')).values('n')
        queryset = (LeadStage.objects.select_related('pipeline_ref', 'library_stage')
                    .annotate(library_used_in=Subquery(siblings, output_field=IntegerField()))
                    .order_by('pipeline_ref__order', 'pipeline_ref_id', 'order', 'id'))
        allowed = rbac.pipeline_ids(self.request.user)
        if allowed is not None and not has_perm(self.request.user, 'settings.stages'):
            queryset = queryset.filter(pipeline_ref_id__in=allowed)
        pipeline_id = int_param(self.request, 'pipeline_id')
        return queryset.filter(pipeline_ref_id=pipeline_id) if pipeline_id is not None else queryset

    def perform_destroy(self, instance):
        needs = PipelineField.objects.filter(required_from_stage=instance).select_related('field')
        if needs.exists():
            names = ', '.join(f"'{link.field.label}'" for link in needs[:5])
            raise ValidationError(f"The field {names} is required from this stage. Change that requirement first, then delete the stage.")
        instance.delete()

    @action(detail=True, methods=['post'], url_path='unlink_library')
    def unlink_library(self, request, pk=None):
        """Stop following the Stage library: this stage stands on its own from now on (nothing about it changes)."""
        stage = self.get_object()
        if not rbac.pipeline_allowed(request.user, stage.pipeline_ref):
            raise ValidationError(f"You do not have access to the pipeline '{stage.pipeline_ref.name}'.")
        LeadStage.objects.filter(pk=stage.pk).update(library_stage=None)
        return Response(self.get_serializer(self.get_queryset().get(pk=stage.pk)).data)


class PipelineViewSet(RBACViewMixin, viewsets.ModelViewSet):
    """Pipelines. Everyone signed in can read them (the lead form and the board need the list); managing them
    needs settings.stages. A pipeline with leads is archived, never deleted."""
    serializer_class = PipelineSerializer
    pagination_class = None
    perm_map = {**read_open_write('settings.stages'), 'duplicate': 'settings.stages', 'health': 'settings.stages',
                'fields': AUTHENTICATED, 'add_stage': 'settings.stages'}

    def get_queryset(self):
        queryset = Pipeline.objects.annotate(stage_total=Count('stages', distinct=True)).prefetch_related('campaigns')
        if has_perm(self.request.user, 'settings.stages'):
            queryset = queryset.annotate(lead_total=Count('leads', distinct=True))
        else:
            allowed = rbac.pipeline_ids(self.request.user)
            if allowed is not None:
                queryset = queryset.filter(pk__in=allowed)
        return queryset.order_by('order', 'id')

    def perform_create(self, serializer):
        """``start_with_exit_stages: true`` gives the new pipeline its Lost, Next Intake and Domestic stages (from the Stage
        library), so it only needs its open stages added."""
        with transaction.atomic():
            pipeline = serializer.save()
            if str(self.request.data.get('start_with_exit_stages', '')).lower() in ('true', '1', 'yes'):
                stage_library.start_with_exit_stages(pipeline)

    @action(detail=True, methods=['post'], url_path='add_stage')
    def add_stage(self, request, pk=None):
        """Add a stage to this pipeline. Either ``{"library_stage_id", "name"?, "probability"?}`` (a copy of a Stage library entry,
        renamed or with another forecast % if wanted) or ``{"new_stage": {the stage's fields}, "save_to_library"?: true}`` (a brand-new
        stage, which by default is also put in the library). An open stage lands after the last open stage, another type before
        the Lost / Next Intake / Domestic stages, an exit stage at the end."""
        pipeline = self.get_object()
        if not rbac.pipeline_allowed(request.user, pipeline):
            raise ValidationError(f"You do not have access to the pipeline '{pipeline.name}'.")
        data = request.data
        if data.get('library_stage_id') not in (None, ''):
            try:
                entry = LibraryStage.objects.get(pk=data.get('library_stage_id'))
            except (LibraryStage.DoesNotExist, TypeError, ValueError):
                raise ValidationError({'library_stage_id': 'Choose a stage from the Stage library.'})
            stage = stage_library.add_copy(pipeline, entry, name=data.get('name'), probability=data.get('probability'))
        else:
            payload = data.get('new_stage')
            if not isinstance(payload, dict):
                raise ValidationError({'new_stage': 'Choose a stage from the Stage library, or describe a new stage.'})
            checked = LeadStageSerializer(data={**payload, 'pipeline_id': pipeline.id}, context=self.get_serializer_context())
            checked.is_valid(raise_exception=True)
            keep = str(data.get('save_to_library', 'true')).lower() not in ('false', '0', 'no')
            stage = stage_library.add_new(pipeline, checked.validated_data, save_to_library=keep)
        stage = LeadStage.objects.select_related('pipeline_ref', 'library_stage').get(pk=stage.pk)
        return Response(LeadStageSerializer(stage).data, status=201)

    def perform_destroy(self, instance):
        if instance.is_default:
            raise ValidationError('The default pipeline cannot be deleted. Make another pipeline the default first.')
        used = list(instance.campaigns.values_list('name', flat=True)[:3])
        if used:
            raise ValidationError('These campaigns use this pipeline: ' + ', '.join(used) + '. Change their pipeline first.')
        if instance.leads.exists():
            raise ValidationError('This pipeline has leads. Archive it instead of deleting it, so their history stays readable.')
        with transaction.atomic():
            instance.field_links.all().delete()
            instance.stages.all().delete()   # no leads, so nothing depends on these stages
            instance.delete()

    @action(detail=True, methods=['post'], url_path='copy')
    def duplicate(self, request, pk=None):
        """A new pipeline that starts as a copy of this one (its stages and fields). Body: ``{"name"}``, and optionally
        ``"stages": [{"id": a stage of this pipeline, "name"?: new name}, ...]`` to copy only some stages, in that order
        (Lost / Next intake / Domestic always come along)."""
        source = self.get_object()
        name = str(request.data.get('name') or '').strip()
        if not name:
            raise ValidationError({'name': 'Give the new pipeline a name.'})
        if Pipeline.objects.filter(name__iexact=name).exists():
            raise ValidationError({'name': 'A pipeline with this name already exists.'})
        with transaction.atomic():
            new = pipelines.copy_pipeline(source, name, description=request.data.get('description'), stages=request.data.get('stages'))
        return Response(self.get_serializer(Pipeline.objects.annotate(
            stage_total=Count('stages', distinct=True), lead_total=Count('leads', distinct=True)).get(pk=new.pk)).data, status=201)

    @action(detail=True, methods=['get'])
    def fields(self, request, pk=None):
        """The custom fields a lead of this pipeline carries, in form order (the lead form and the lead page use this)."""
        pipeline = self.get_object()
        return Response([pipeline_fields.spec_payload(spec) for spec in pipeline_fields.specs_for(pipeline.id)])

    @action(detail=True, methods=['get'])
    def health(self, request, pk=None):
        """Plain-words warnings: what this pipeline is missing for everything to work."""
        return Response(pipelines.health(self.get_object()))


class LeadChildViewSetMixin:
    """Shared scoping for records that belong to a lead (activities, documents, ...)."""
    order_field = '-id'

    def scoped(self, model):
        queryset = model.objects.filter(lead_scope_q(self.request.user, 'lead__'))
        lead_id = int_param(self.request, 'lead')
        if lead_id is not None:
            queryset = queryset.filter(lead_id=lead_id)
        return queryset

    def paginate_queryset(self, queryset):
        if self.request.query_params.get('no_pagination'):
            return None
        return super().paginate_queryset(queryset)


class ActivityViewSet(RBACViewMixin, LeadChildViewSetMixin, viewsets.ModelViewSet):
    serializer_class = ActivitySerializer
    perm_map = {
        'list': 'activities.view', 'retrieve': 'activities.view',
        'create': 'activities.create', 'update': 'activities.create', 'partial_update': 'activities.create',
        'destroy': 'activities.delete',
    }

    def get_queryset(self):
        return self.scoped(Activity).select_related('user').order_by('-timestamp')

    def create(self, request, *args, **kwargs):
        # A phone that retries (no signal, app closed half-way) sends the same call again: answer with the saved one
        key = str(request.data.get('device_call_id') or '') if hasattr(request.data, 'get') else ''
        if key:
            saved = self.scoped(Activity).filter(user=request.user, device_call_id=key).first()
            if saved is not None:
                return Response(self.get_serializer(saved).data)
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        user = self.request.user
        lead = serializer.validated_data.get('lead')
        if not can_work_on_lead(user, lead):
            raise PermissionDenied("You do not have access to this lead.")
        assert_lead_open(user, lead)

        activity = serializer.save(user=user)
        if activity.activity_type == 'call':
            sales_app.tick_call_lists(activity.lead, user)

        # Auto-update lead contact tracking
        if activity.activity_type in ['call', 'email', 'meeting']:
            lead = activity.lead
            lead.last_contacted_at = timezone.now()
            lead.last_contacted_by = user
            lead.save(update_fields=['last_contacted_at', 'last_contacted_by', 'updated_at'])

        # Update AI summary whenever a new activity is added
        summarize_lead_activities(activity.lead)


class ReminderViewSet(RBACViewMixin, LeadChildViewSetMixin, viewsets.ModelViewSet):
    serializer_class = ReminderSerializer
    perm_map = {
        'list': 'reminders.view', 'retrieve': 'reminders.view',
        'create': 'reminders.manage', 'update': 'reminders.manage', 'partial_update': 'reminders.manage',
        'destroy': 'reminders.delete',
    }

    def get_queryset(self):
        user = self.request.user
        queryset = self.scoped(Reminder).select_related('lead__stage')
        if self.request.query_params.get('lead') in (None, ''):
            # Follow-ups of Lost / Next-intake leads only for users who work closed leads
            if not has_perm(user, 'leads.view_closed'):
                queryset = queryset.exclude(lead__stage__kind__in=CLOSED_KINDS)
        if self.request.query_params.get('pending_only') == 'true':
            queryset = queryset.exclude(status='completed')
        return queryset.order_by('scheduled_at')

    def perform_create(self, serializer):
        user = self.request.user
        lead = serializer.validated_data.get('lead')

        works_closed = has_perm(user, 'leads.view_closed')
        skip_rules = has_perm(user, 'leads.skip_stage_rules')

        # Follow-ups on Lost / Next-intake leads only for users who work closed leads
        if lead and lead.stage and lead.stage.kind in CLOSED_KINDS and not works_closed:
            raise ValidationError("Next date / follow-up cannot be added to leads in Lost or Next Intake stages.")

        if not can_work_on_lead(user, lead):
            raise PermissionDenied("You do not have access to this lead.")
        assert_lead_open(user, lead)

        if not (skip_rules or works_closed):
            # Mandatory check: Must upload doc/call before scheduling any follow-up date
            if not has_stage_evidence(lead):
                raise ValidationError(
                    f"Mandatory: You must upload a call recording (mp3, wav, m4a, ogg) or proof file (jpg, png, pdf) for the current stage '{lead.stage.name if lead.stage else 'New Lead'}' before scheduling a follow-up date."
                )

        reminder = serializer.save(user=user)
        log_follow_up(lead, user, None, reminder.scheduled_at)

    def perform_update(self, serializer):
        user = self.request.user
        lead = serializer.instance.lead  # `lead` is read-only on update
        old_when = serializer.instance.scheduled_at
        assert_lead_open(user, lead)

        works_closed = has_perm(user, 'leads.view_closed')
        skip_rules = has_perm(user, 'leads.skip_stage_rules')

        if lead and lead.stage and lead.stage.kind in CLOSED_KINDS and not works_closed:
            raise ValidationError("Next date / follow-up cannot be scheduled or modified for leads in Lost or Next Intake stages.")

        # Completing a follow-up directly is part of the stage rules
        new_status = serializer.validated_data.get('status')
        if new_status == 'completed' and not skip_rules:
            raise ValidationError("Marking tasks as completed directly is disabled. Leads are progressed by uploading records and advancing stages.")

        if not skip_rules and not works_closed and not has_stage_evidence(lead):
            raise ValidationError(
                f"Mandatory: You must upload a call recording (mp3, wav, m4a, ogg) or proof file (jpg, png, pdf) for the current stage '{lead.stage.name if lead.stage else 'New Lead'}' before modifying a follow-up date."
            )

        reminder = serializer.save()
        if reminder.scheduled_at != old_when:
            log_follow_up(lead, user, old_when, reminder.scheduled_at)


class UserViewSet(RBACViewMixin, viewsets.ModelViewSet):
    """Everyone signed in can list users (assignee pickers, leaderboards) but only sees e-mail,
    overrides and effective permissions with users.view (or for themself). Writing role /
    role_id / permission_overrides needs roles.manage; other fields need users.create / users.edit."""
    queryset = User.objects.select_related('profile__role').prefetch_related(
        'profile__pipelines', 'profile__role__pipelines').order_by('id')
    serializer_class = UserSerializer
    allow_external = {'me'}  # outside users (partners, students) may read their own profile, nothing else here
    # The basic list (assignee pickers, campaign members, leaderboards)
    LIST_USERS = AnyOf('users.view', 'leads.assign', 'tasks.assign_others', 'tasks.view_all',
                       'campaigns.create', 'campaigns.edit', 'reports.view')
    perm_map = {
        'list': LIST_USERS, 'retrieve': AUTHENTICATED, 'me': AUTHENTICATED,
        'create': 'users.create',
        'update': AnyOf('users.edit', 'roles.manage'), 'partial_update': AnyOf('users.edit', 'roles.manage'),
        'destroy': 'users.delete',
        'effective_permissions': AUTHENTICATED,  # self or users.view, checked below
    }
    ROLE_FIELDS = ('_role', 'permission_overrides', 'pipeline_ids')

    def retrieve(self, request, *args, **kwargs):
        # Permission first, lookup second: otherwise 404 vs 403 tells anyone which user ids exist
        if str(kwargs.get('pk')) != str(request.user.pk) and not self.LIST_USERS.check(request.user):
            raise PermissionDenied('You do not have permission to view other users.')
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=False, methods=['get'])
    def me(self, request):
        data = self.get_serializer(request.user).data
        data['permissions'] = rbac.effective_permissions(request.user)
        return Response(data)

    @action(detail=True, methods=['get'])
    def effective_permissions(self, request, pk=None):
        if str(pk) != str(request.user.pk) and not has_perm(request.user, 'users.view'):
            raise PermissionDenied('You do not have permission to view this.')
        target = self.get_object()
        breakdown = rbac.resolve(target, include_inactive=True)
        role = breakdown['role']
        return Response({
            'role': {'id': role.id, 'key': role.key, 'name': role.name} if role else None,
            'lead_scope': breakdown['lead_scope'],
            'permissions': breakdown['permissions'],
            'from_role': breakdown['from_role'],
            'granted': breakdown['granted'],
            'revoked': breakdown['revoked'],
        })

    def _require(self, code, message):
        if not has_perm(self.request.user, code):
            raise PermissionDenied(message)

    def perform_create(self, serializer):
        data = serializer.validated_data
        if any(key in data for key in self.ROLE_FIELDS):
            self._require('roles.manage', 'You do not have permission to set roles or personal access exceptions.')
        if data.get('is_active') is False:
            self._require('users.edit', 'You do not have permission to deactivate users.')
        actor = self.request.user
        with transaction.atomic():
            user = serializer.save()
            profile = user.profile
            if '_role' in data:
                rbac.log_rbac(actor, 'role_assigned', 'user', user, user.username,
                              {'fields': {'role': [None, profile.role.key]}})
            if 'permission_overrides' in data:
                overrides = profile.permission_overrides
                rbac.log_rbac(actor, 'overrides_changed', 'user', user, user.username, {
                    'added': overrides['grant'], 'removed': overrides['revoke'],
                    'fields': {'grant': [[], overrides['grant']], 'revoke': [[], overrides['revoke']]}})

    def perform_update(self, serializer):
        actor, target = self.request.user, serializer.instance
        data = serializer.validated_data
        profile = target.profile
        old_role = profile.role
        old_overrides = {'grant': list((profile.permission_overrides or {}).get('grant') or []),
                         'revoke': list((profile.permission_overrides or {}).get('revoke') or [])}

        old_effective = rbac.resolve(target, profile=profile, include_inactive=True)['permissions']
        role_change = '_role' in data and data['_role'].pk != old_role.pk
        overrides_change = 'permission_overrides' in data and data['permission_overrides'] != old_overrides
        old_pipelines = sorted(p.pk for p in profile.pipelines.all())
        pipelines_change = 'pipeline_ids' in data and data['pipeline_ids'] != old_pipelines
        active_change = 'is_active' in data and data['is_active'] != target.is_active
        other_change = any(
            key not in ('_role', 'permission_overrides', 'pipeline_ids', 'is_active') and (
                key == 'password' or getattr(target, key, None) != value)
            for key, value in data.items())

        if role_change or overrides_change or pipelines_change:
            self._require('roles.manage', 'You do not have permission to change roles, pipelines or personal access exceptions.')
        if active_change or other_change:
            self._require('users.edit', 'You do not have permission to edit users.')
        if target == actor and (role_change or overrides_change or pipelines_change or active_change):
            raise ValidationError({'detail': 'You cannot change your own role, access exceptions or active status.'})

        with transaction.atomic():
            user = serializer.save()
            if role_change:
                rbac.log_rbac(actor, 'role_assigned', 'user', user, user.username,
                              {'fields': {'role': [old_role.key, data['_role'].key]}})
            if overrides_change:
                new = data['permission_overrides']
                new_effective = rbac.resolve(user, include_inactive=True)['permissions']
                rbac.log_rbac(actor, 'overrides_changed', 'user', user, user.username, {
                    # added / removed = change in the user's effective permissions
                    **rbac.diff_codes(old_effective, new_effective),
                    'fields': {'grant': [old_overrides['grant'], new['grant']],
                               'revoke': [old_overrides['revoke'], new['revoke']]},
                })
            if pipelines_change:
                rbac.log_rbac(actor, 'overrides_changed', 'user', user, user.username, {
                    'fields': {'pipelines': [old_pipelines, data['pipeline_ids']]}})
            if active_change:
                rbac.log_rbac(actor, 'user_activated' if user.is_active else 'user_deactivated',
                              'user', user, user.username, {'fields': {'is_active': [not user.is_active, user.is_active]}})
            if role_change or overrides_change or active_change:
                rbac.assert_role_manager_remains()

    def perform_destroy(self, instance):
        if instance == self.request.user:
            raise ValidationError("You cannot delete your own account.")
        try:
            with transaction.atomic():
                super().perform_destroy(instance)
                rbac.assert_role_manager_remains()
        except ProtectedError:
            raise ValidationError("This person has incentive or payment records, which are kept permanently. Turn the account off instead of deleting it.")


class CustomFieldViewSet(RBACViewMixin, viewsets.ModelViewSet):
    """The library of lead fields. Everyone signed in reads it (forms); `settings.custom_fields` manages it."""
    serializer_class = CustomFieldSerializer
    perm_map = read_open_write('settings.custom_fields')

    def get_queryset(self):
        return (CustomField.objects
                .annotate(usage_total=Count('leadcustomfieldvalue', filter=~Q(leadcustomfieldvalue__value='')))
                .prefetch_related('pipeline_links__pipeline').order_by('id'))

    def get_serializer_context(self):
        context = super().get_serializer_context()
        wanted = self.request.data.get('pipeline_ids') if isinstance(self.request.data, dict) else None
        context['attach_pipeline_ids'] = [int(i) for i in wanted if str(i).isdigit()] if isinstance(wanted, list) else []
        return context

    def perform_destroy(self, instance):
        if instance.leadcustomfieldvalue_set.exists():
            raise ValidationError('Leads already have values for this field. Archive it instead of deleting it, so nothing is lost.')
        instance.delete()


class PipelineFieldViewSet(RBACViewMixin, viewsets.ModelViewSet):
    """A library field attached to one pipeline (its place on the form, required, required from a stage)."""
    serializer_class = PipelineFieldSerializer
    pagination_class = None
    perm_map = {**read_open_write('settings.custom_fields'), 'reorder': 'settings.custom_fields'}

    def get_queryset(self):
        queryset = PipelineField.objects.select_related('field', 'required_from_stage', 'pipeline').order_by('order', 'id')
        pipeline_id = int_param(self.request, 'pipeline_id')
        return queryset.filter(pipeline_id=pipeline_id) if pipeline_id is not None else queryset

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        """Attach an existing field (`field_id`), or create a new field and attach it in one go (`new_field: {...}`)."""
        data = request.data
        new_field = data.get('new_field') if isinstance(data, dict) else None
        if new_field is not None:
            if not isinstance(new_field, dict):
                raise ValidationError({'new_field': 'Send the new field as an object.'})
            created = CustomFieldSerializer(data={**new_field, 'all_pipelines': False}, context=self.get_serializer_context())
            created.is_valid(raise_exception=True)
            field = created.save()
            data = {**{k: v for k, v in data.items() if k != 'new_field'}, 'field_id': field.id}
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=201)

    @action(detail=False, methods=['post'])
    def reorder(self, request):
        """Body ``{"pipeline_id", "ids": [link ids in the wanted order]}``."""
        pipeline_id = request.data.get('pipeline_id') if isinstance(request.data, dict) else None
        ids = id_list(request.data.get('ids')) if isinstance(request.data, dict) else []
        links = {link.id: link for link in PipelineField.objects.filter(pipeline_id=pipeline_id, id__in=ids)} if pipeline_id else {}
        if not ids or len(links) != len(ids):
            raise ValidationError({'ids': "Send the pipeline's field numbers in the order you want."})
        for position, link_id in enumerate(ids, start=1):
            PipelineField.objects.filter(pk=link_id).update(order=position)
        return Response(self.get_serializer(self.get_queryset().filter(pipeline_id=pipeline_id), many=True).data)


class CampaignViewSet(RBACViewMixin, viewsets.ModelViewSet):
    serializer_class = CampaignSerializer
    # Lead forms and filters list campaigns, so leads.view also allows reading them
    perm_map = {
        'list': AnyOf('campaigns.view', 'leads.view'), 'retrieve': AnyOf('campaigns.view', 'leads.view'),
        'create': 'campaigns.create', 'update': 'campaigns.edit', 'partial_update': 'campaigns.edit',
        'destroy': 'campaigns.delete',
        'change_pipeline': 'leads.change_pipeline',
    }

    def get_queryset(self):
        # Everyone can see campaigns (filters, lead forms); only admins manage them
        # (leads in another pipeline than their campaign's are counted with < and > because a negated join would split the count)
        elsewhere = Q(leads__pipeline_id__lt=F('default_pipeline_id')) | Q(leads__pipeline_id__gt=F('default_pipeline_id'))
        return (Campaign.objects.annotate(lead_total=Count('leads'), mismatch_total=Count('leads', filter=elsewhere))
                .select_related('default_pipeline')
                .prefetch_related('assigned_users__profile__role').order_by('id'))

    def perform_destroy(self, instance):
        # The lead's link to its campaign would be cut silently (and the lead would lose the pipeline it is locked to)
        total = instance.leads.count()
        if total:
            raise ValidationError({'detail': f"'{instance.name}' has {total} lead{'s' if total != 1 else ''}. "
                                             f"Mark the campaign Completed instead of deleting it."})
        instance.delete()

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['pipeline_stats'] = {
            'stages': dict(LeadStage.objects.values_list('pipeline_ref_id').annotate(n=Count('id'))),
            'campaigns': dict(Campaign.objects.values_list('default_pipeline_id').annotate(n=Count('id'))),
        }
        return context

    @action(detail=True, methods=['post'], url_path='change_pipeline')
    def change_pipeline(self, request, pk=None):
        """Connect the campaign to another pipeline and move its leads along (Admin by default). Body:
        ``{"pipeline_id", "reason", "dry_run"?}``. With ``dry_run`` nothing changes and the answer says what WOULD happen
        (how many leads move, from which stage to which, how many converted leads stay). Without it the campaign and its
        leads move in one step, all or nothing, with a history line on every lead. A campaign without leads is simply
        pointed at the pipeline."""
        campaign = self.get_object()
        try:
            target = Pipeline.objects.get(pk=request.data.get('pipeline_id'))
        except (Pipeline.DoesNotExist, TypeError, ValueError):
            raise ValidationError({'pipeline_id': 'Choose the pipeline for this campaign.'})
        if not rbac.pipeline_allowed(request.user, target):
            raise ValidationError({'pipeline_id': f"You do not have access to the pipeline '{target.name}'."})
        dry = str(request.data.get('dry_run', '')).lower() in ('true', '1', 'yes')
        summary = campaign_moves.preview(campaign, target)
        if dry:
            return Response(summary)
        if target.pk == campaign.default_pipeline_id and not summary['will_move']:
            raise ValidationError({'pipeline_id': 'This campaign already uses that pipeline and all its leads are in it.'})
        reason = str(request.data.get('reason') or '').strip()
        result = campaign_moves.apply(campaign, target, request.user, reason)
        campaign = self.get_queryset().get(pk=campaign.pk)
        return Response({**result, 'campaign': self.get_serializer(campaign).data})


class LeadDocumentViewSet(RBACViewMixin, LeadChildViewSetMixin, viewsets.ModelViewSet):
    """Evidence uploads. Changing or deleting them needs documents.delete. Files are
    downloaded through short-lived signed links (issued only to users who can list them)."""
    serializer_class = LeadDocumentSerializer
    perm_map = {
        'list': 'documents.view', 'retrieve': 'documents.view',
        'create': 'documents.upload',
        'update': 'documents.delete', 'partial_update': 'documents.delete', 'destroy': 'documents.delete',
    }

    def get_queryset(self):
        queryset = self.scoped(LeadDocument).select_related('user')
        if not has_perm(self.request.user, 'documents.view_certificates'):
            # 10th / 12th certificates are for Paperwork and Admin only
            queryset = queryset.exclude(category__in=NON_PROOF_CATEGORIES)
        return queryset.order_by('-uploaded_at')

    def perform_create(self, serializer):
        user = self.request.user
        if not can_work_on_lead(user, serializer.validated_data.get('lead')):
            raise PermissionDenied("You do not have access to this lead.")
        assert_lead_open(user, serializer.validated_data.get('lead'))
        serializer.save(user=user)

    @action(detail=True, methods=['get'], url_path='download', url_name='download',
            permission_classes=[AllowAny], authentication_classes=[])
    def download(self, request, pk=None):
        if not token_is_valid(pk, request.query_params.get('token')):
            return Response({'detail': 'This download link is invalid or has expired. Reload the page to get a new one.'}, status=403)
        doc = LeadDocument.objects.filter(pk=pk).first()
        if doc is None or not doc.file:
            raise Http404
        try:
            handle = doc.file.open('rb')
        except (FileNotFoundError, OSError):
            raise Http404
        inline = extension_of(doc.file.name) in INLINE_EXTENSIONS
        filename = doc.file_name or os.path.basename(doc.file.name)
        response = FileResponse(handle, as_attachment=not inline, filename=filename)
        response['X-Content-Type-Options'] = 'nosniff'
        response['Cache-Control'] = 'private, max-age=300'
        if not inline:
            response['Content-Security-Policy'] = 'sandbox'
        return response


ALL_ACTIONS = ('list', 'retrieve', 'create', 'update', 'partial_update', 'destroy')


class IntegrationViewSet(RBACViewMixin, viewsets.ModelViewSet):
    # Integration config holds secrets (e.g. the Sheets import token)
    queryset = IntegrationSetting.objects.all()
    serializer_class = IntegrationSettingSerializer
    perm_map = {**{a: 'settings.integrations' for a in ALL_ACTIONS}, 'toggle': 'settings.integrations'}
    lookup_field = 'provider'

    @action(detail=True, methods=['post'])
    def toggle(self, request, provider=None):
        integration, created = IntegrationSetting.objects.get_or_create(provider=provider)

        # If config_data is provided, we are "connecting"
        config_data = request.data.get('config_data') if isinstance(request.data, dict) else None
        if config_data:
            integration.config_data = config_data
            integration.is_connected = True
        else:
            # Simple toggle for disconnect or quick toggle
            integration.is_connected = not integration.is_connected

        integration.save()
        return Response({'status': 'success', 'connected': integration.is_connected})


class WorkflowViewSet(RBACViewMixin, viewsets.ModelViewSet):
    queryset = Workflow.objects.all()
    serializer_class = WorkflowSerializer
    perm_map = {a: 'settings.workflows' for a in ALL_ACTIONS}


class WorkflowLogViewSet(RBACViewMixin, viewsets.ReadOnlyModelViewSet):
    serializer_class = WorkflowLogSerializer
    perm_map = {'list': 'audit.view', 'retrieve': 'audit.view'}

    def get_queryset(self):
        queryset = WorkflowLog.objects.select_related('workflow', 'lead')
        lead_id = int_param(self.request, 'lead')
        if lead_id is not None:
            queryset = queryset.filter(lead_id=lead_id)
        return queryset.order_by('-timestamp')


class CallRecordViewSet(RBACViewMixin, LeadChildViewSetMixin, viewsets.ModelViewSet):
    serializer_class = CallRecordSerializer
    perm_map = {
        'list': 'calls.view', 'retrieve': 'calls.view', 'create': 'calls.log',
        'update': 'calls.delete', 'partial_update': 'calls.delete', 'destroy': 'calls.delete',
    }

    def get_queryset(self):
        user = self.request.user
        queryset = self.scoped(CallRecord).select_related('user')
        # Outside a lead page, users without the "all leads" scope see only their own calls
        if self.request.query_params.get('lead') in (None, '') and lead_scope(user) != 'all':
            queryset = queryset.filter(user=user)
        return queryset.order_by('-timestamp')

    def perform_create(self, serializer):
        user = self.request.user
        if not can_work_on_lead(user, serializer.validated_data.get('lead')):
            raise PermissionDenied("You do not have access to this lead.")
        assert_lead_open(user, serializer.validated_data.get('lead'))
        serializer.save(user=user)


class InternalTaskViewSet(RBACViewMixin, viewsets.ModelViewSet):
    serializer_class = InternalTaskSerializer
    perm_map = {
        'list': 'tasks.view', 'retrieve': 'tasks.view', 'create': 'tasks.create',
        'update': 'tasks.edit', 'partial_update': 'tasks.edit', 'destroy': 'tasks.delete',
        'daily_briefing': 'tasks.view', 'auto_rollover': 'tasks.view',
    }

    def get_queryset(self):
        user = self.request.user

        # tasks.view_all: everyone's tasks; otherwise only tasks assigned to the user
        if has_perm(user, 'tasks.view_all'):
            queryset = InternalTask.objects.all()
        else:
            queryset = InternalTask.objects.filter(assigned_to=user)
        queryset = queryset.select_related('assigned_to', 'created_by')

        params = self.request.query_params
        for name in ('status', 'priority', 'category'):
            if params.get(name):
                queryset = queryset.filter(**{name: params[name]})

        # "Archive & Reports" module
        if params.get('exclude_completed') == 'true':
            queryset = queryset.exclude(status='completed')
        if params.get('only_completed') == 'true':
            queryset = queryset.filter(status='completed')

        return queryset.order_by('-due_date')

    def _check_assignee(self, serializer):
        assignee = serializer.validated_data.get('assigned_to')
        if assignee is not None and assignee != self.request.user and not has_perm(self.request.user, 'tasks.assign_others'):
            raise PermissionDenied('You can only assign tasks to yourself.')

    def perform_create(self, serializer):
        self._check_assignee(serializer)
        serializer.save(created_by=self.request.user)

    def perform_update(self, serializer):
        if 'assigned_to' in serializer.validated_data and serializer.validated_data['assigned_to'] != serializer.instance.assigned_to:
            self._check_assignee(serializer)
        serializer.save()

    @action(detail=False, methods=['get'])
    def daily_briefing(self, request):
        now = timezone.localtime()
        hour = now.hour
        if 5 <= hour < 12:
            greeting = "Good morning"
        elif 12 <= hour < 17:
            greeting = "Good afternoon"
        elif 17 <= hour < 22:
            greeting = "Good evening"
        else:
            greeting = "Good night"

        # Pending/ongoing tasks assigned to the user, most urgent priority first
        tasks = (InternalTask.objects.filter(assigned_to=request.user, status__in=['pending', 'ongoing'])
                 .annotate(priority_rank=PRIORITY_RANK).order_by('-priority_rank', 'due_date'))

        task_count = tasks.count()
        if task_count == 0:
            return Response({
                'briefing': f"{greeting}, {request.user.username}! You have a clear schedule. This is a great opportunity to focus on long-term goals or clear your inbox.",
                'task_count': 0
            })

        main_task = tasks.first()
        seconds_left = (main_task.due_date - now).total_seconds()
        if seconds_left < 0:
            due_text = "overdue"
        elif seconds_left < 3600 * 3:
            due_text = "due in less than 3 hours"
        else:
            due_text = "due soon"

        briefing = f"{greeting}, {request.user.username}. You have {task_count} tasks assigned to you. "
        briefing += f"I recommend starting with **'{main_task.title}'** as it's a {main_task.priority} priority task and is {due_text}. "

        overdue_count = tasks.filter(due_date__lt=now).count()
        if overdue_count > 0:
            briefing += f"You have {overdue_count} overdue task(s) that should be addressed immediately to stay on track."
        else:
            briefing += "Your current timeline looks manageable if you tackle the top item first."

        return Response({
            'briefing': briefing,
            'task_count': task_count,
            'main_task_id': main_task.id
        })

    @action(detail=False, methods=['post'])
    def auto_rollover(self, request):
        """Rolls unfinished tasks due before today (local time) over to the end of today:
        the user's own tasks, or everyone's for admins/managers."""
        queryset = InternalTask.objects.all()
        if not has_perm(request.user, 'tasks.daily_sync'):
            queryset = queryset.filter(assigned_to=request.user)
        count = rollover_tasks(queryset)
        return Response({'status': 'success', 'rolled_over': count})


class LeadAuditLogViewSet(RBACViewMixin, LeadChildViewSetMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                          mixins.DestroyModelMixin, viewsets.GenericViewSet):
    """Lead audit trail, written by the system only and readable for the leads in the user's
    scope. Deleting entries is for superusers only (no catalog permission covers it)."""
    serializer_class = LeadAuditLogSerializer
    perm_map = {'list': 'leads.view', 'retrieve': 'leads.view', 'destroy': AUTHENTICATED}

    def perform_destroy(self, instance):
        if not self.request.user.is_superuser:
            raise PermissionDenied('Only superusers can delete audit entries.')
        instance.delete()

    def get_queryset(self):
        return self.scoped(LeadAuditLog).select_related('user').prefetch_related('evidence_documents', 'evidence_calls')


# ─── Google Sheets Auto-Import Endpoint ───────────────────────────────────────

class SheetImportView(APIView):
    """
    Called by Google Apps Script when a new row is added to the linked sheet.
    Authenticated via X-Import-Token header — no JWT needed. Rate limited per client IP.
    """
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'sheet_import'

    def post(self, request):
        data = request.data
        if not isinstance(data, dict):
            return Response({'error': 'Send one row as a JSON object.'}, status=400)

        # 1. Authenticate via token
        token = request.headers.get('X-Import-Token') or data.get('import_token')
        try:
            integration = IntegrationSetting.objects.get(provider='sheets')
        except IntegrationSetting.DoesNotExist:
            return Response({'error': 'Google Sheets integration not configured.'}, status=400)

        saved_token = (integration.config_data or {}).get('import_token')
        if not saved_token or not token or not secrets.compare_digest(str(token), str(saved_token)):
            return Response({'error': 'Invalid import token.'}, status=401)

        if not integration.is_connected:
            return Response({'error': 'Google Sheets integration is disabled.'}, status=403)

        # 2. Parse incoming row data
        name = str(data.get('Name', '') or '').strip()
        raw_phone = str(data.get('Phone', '') or data.get('phone', '') or '').strip()
        email = str(data.get('Email', '') or data.get('email', '') or '').strip()

        if not name:
            return Response({'status': 'skipped', 'reason': 'No name provided'}, status=200)

        # 3. Duplicate check (phone or email)
        if email.lower() in FILLER_VALUES:
            email = ''
        try:
            phone = normalize_phone(raw_phone, strict=True) or ''
        except InvalidPhone as exc:
            return Response({'error': f'Invalid phone: {exc}'}, status=400)

        existing = None
        if email:
            existing = Lead.objects.filter(email=email).first()
        if not existing and phone:
            existing = Lead.objects.filter(phone=phone).first()
        if existing:
            return Response({'status': 'duplicate', 'lead_id': existing.id}, status=200)

        # 4. Default stage: the configured stage, else the first stage of the configured pipeline, else of the default pipeline
        config = integration.config_data or {}
        default_stage_id = config.get('default_stage_id')
        stage = LeadStage.objects.filter(id=default_stage_id).first() if default_stage_id else None
        if stage is None:
            wanted = Pipeline.objects.filter(id=config.get('default_pipeline_id'), is_active=True).first() \
                if config.get('default_pipeline_id') else None
            stage = pipelines.first_stage(wanted or pipelines.resolve_pipeline())

        # 5. Create the lead
        def sheet_value(*keys):
            for key in keys:
                val = str(data.get(key, '') or '').strip()
                if val:
                    return val
            return ''

        age_text = sheet_value('Age', 'age')
        age_digits = ''.join(ch for ch in age_text if ch.isdigit())[:3]
        age = int(age_digits) if age_digits and 0 < int(age_digits) < 120 else None

        try:
            with transaction.atomic():
                lead = Lead.objects.create(
                    name=name[:255],
                    phone=phone or None,
                    email=email or None,
                    lead_source='Google Sheets / Meta Ads', source='integration',
                    stage=stage,
                    assigned_to=None,  # Left for admin to assign
                    age=age,
                    place=(sheet_value('District', 'Place', 'place') or None),
                    qualification=(sheet_value('Qualification', 'qualification') or None),
                )
        except IntegrityError:
            # Another row with the same phone arrived at the same moment
            dup = Lead.objects.filter(phone=phone).first() if phone else None
            return Response({'status': 'duplicate', 'lead_id': dup.id if dup else None}, status=200)

        # 6. Also keep the raw District, Qualification, Age as custom fields
        custom_field_map = {
            'District': ('district', 'text'),
            'Qualification': ('qualification', 'text'),
            'Age': ('age', 'text'),
        }
        for sheet_col, (slug, ftype) in custom_field_map.items():
            val = str(data.get(sheet_col, '') or '').strip()
            if not val:
                continue
            cf, made = CustomField.objects.get_or_create(
                name=slug, defaults={'label': sheet_col, 'field_type': ftype, 'all_pipelines': False})
            if made:   # a field this import creates is attached to the pipeline the lead went to (not to every form)
                PipelineField.objects.get_or_create(
                    pipeline_id=lead.pipeline_id, field=cf, defaults={'order': pipeline_fields.next_link_order(lead.pipeline_id)})
            LeadCustomFieldValue.objects.create(lead=lead, field=cf, value=val)

        # 7. Activity notes for the feedback columns (alternative spellings accepted)
        feedback_aliases = [
            (['Feedback 1(Initial Response)', 'Feedback 1', 'Feedback1'], 'call'),
            (['Feedback 2 (Call Response)', 'Feedback 2', 'Feedback2'], 'follow_up'),
            (['Final Feedback', 'FinalFeedback'], 'follow_up'),
        ]
        system_user = None
        for aliases, atype in feedback_aliases:
            note = next((str(data.get(a) or '').strip() for a in aliases if str(data.get(a) or '').strip()), None)
            if not note:
                continue
            if system_user is None:
                # First superuser is the author of imported notes
                system_user = User.objects.filter(is_superuser=True).order_by('id').first()
                if system_user is None:
                    break
            Activity.objects.create(lead=lead, user=system_user, activity_type=atype, note=f"[Sheet Import] {note}")

        # 8. Update last_sync timestamp
        integration.last_sync = timezone.now()
        integration.save(update_fields=['last_sync'])

        return Response({'status': 'created', 'lead_id': lead.id, 'name': lead.name}, status=201)

    def get(self, request):
        """Health check — for testing the endpoint is reachable."""
        return Response({'status': 'ok', 'message': 'Google Sheets import endpoint is active.'})
