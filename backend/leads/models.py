from django.db import models
from django.contrib.auth.models import User
from django.utils import timezone
from django.db.models import Q
from django.db.models.functions import Lower
import os
import uuid


def lead_document_path(instance, filename):
    """Store uploads under a random name; the original name is kept in LeadDocument.file_name."""
    ext = os.path.splitext(filename)[1].lower()[:10]
    return f'lead_documents/{uuid.uuid4().hex}{ext}'

def default_pipeline_id():
    """The pipeline that takes a lead or stage created without saying which (the CRM's default).

    Also the safety net for old code and tests: creating a stage or a lead the old way still works. If there is no
    pipeline at all (a freshly wiped database) the standard one is made on the spot.
    """
    pk = Pipeline.objects.filter(is_default=True).values_list('pk', flat=True).first()
    if pk is None:
        pk = Pipeline.objects.order_by('order', 'id').values_list('pk', flat=True).first()
    if pk is None:
        pk = Pipeline.objects.create(name='Admissions', is_default=True).pk
    return pk


class Pipeline(models.Model):
    """A journey leads walk through. It owns an ordered list of stages (LeadStage.pipeline_ref).

    Not to be confused with the old LeadStage.pipeline field, which only says which TEAM works a stage
    (Sales / Paperwork / none) and is shown on screens as "Team". A lead belongs to one Pipeline for good.
    """
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True, default='')
    is_default = models.BooleanField(default=False)   # takes leads that do not name a pipeline; exactly one
    is_active = models.BooleanField(default=True)     # False = archived: hidden from pickers, its leads stay visible
    order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['order', 'id']

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.is_default:
            self.is_active = True  # the default pipeline can never be archived
        super().save(*args, **kwargs)
        if self.is_default:
            Pipeline.objects.exclude(pk=self.pk).filter(is_default=True).update(is_default=False)


class StageReasonRule:
    """Whether moving a lead into the stage needs a reason. Empty = the default of the type: exit stages yes, others no."""

    @property
    def needs_reason(self):
        if self.reason_required is None:
            return self.kind in ('lost', 'next_intake', 'domestic')
        return self.reason_required


class LeadStage(StageReasonRule, models.Model):
    name = models.CharField(max_length=100)
    # The real pipeline this stage belongs to (see Pipeline). `pipeline` just below is the TEAM that works the stage.
    pipeline_ref = models.ForeignKey('Pipeline', on_delete=models.PROTECT, related_name='stages', default=default_pipeline_id)
    color = models.CharField(max_length=7, default="#3b82f6")  # Hex color
    order = models.PositiveIntegerField(default=0)
    is_final = models.BooleanField(default=False)  # Mark as Won/Lost
    probability = models.PositiveIntegerField(default=50) # Probability of closing in this stage (0-100)
    # What the stage means to the business rules (never inferred from the name)
    KIND_CHOICES = [
        ('open', 'Open'),
        ('won', 'Won / Enrolled'),
        ('lost', 'Lost'),
        ('next_intake', 'Next intake'),
        ('domestic', 'Domestic'),
        ('handoff', 'Handoff to Paperwork'),
        ('closed', 'Class started (closed)'),
    ]
    kind = models.CharField(max_length=20, choices=KIND_CHOICES, default='open')
    # Which team works leads in this stage. 'none' = not tied to a team (visible to every role
    # whose lead access covers the lead), which is what every stage was before pipelines existed.
    PIPELINE_CHOICES = [
        ('none', 'Not tied to a team'),
        ('sales', 'Sales pipeline'),
        ('paperwork', 'Paperwork pipeline'),
    ]
    pipeline = models.CharField(max_length=10, choices=PIPELINE_CHOICES, default='none')
    # Plain words shown to outside users instead of the internal stage name. Empty = a sensible default.
    partner_label = models.CharField(max_length=60, blank=True, default='')
    student_label = models.CharField(max_length=60, blank=True, default='')
    # Which of the student's 7 tracker steps this stage shows (1-7). Empty = worked out from the stage's team and kind.
    student_step = models.PositiveSmallIntegerField(null=True, blank=True)
    reason_required = models.BooleanField(null=True, blank=True)  # see StageReasonRule
    # The Stage library entry this stage was taken from (Phase 11). A stage always belongs to ONE pipeline; the link only
    # lets the library say "used in 3 pipelines" and update the copies together. Empty = a stage of its own.
    library_stage = models.ForeignKey('LibraryStage', on_delete=models.SET_NULL, null=True, blank=True, related_name='copies')

    class Meta:
        ordering = ['order']
        constraints = [
            # the same library stage once per pipeline
            models.UniqueConstraint(fields=['pipeline_ref', 'library_stage'], condition=Q(library_stage__isnull=False),
                                    name='unique_library_stage_per_pipeline'),
        ]

    def __str__(self):
        return self.name


class LibraryStage(StageReasonRule, models.Model):
    """The Stage library: a stage that pipelines can take a copy of (Phase 11). Pipelines keep their own copy (their own
    order, forecast % and rules); the copy remembers this entry (LeadStage.library_stage). Changing an entry changes nothing
    in a pipeline until an Admin presses "Update pipelines" (and then never the type, team, order or forecast %)."""
    name = models.CharField(max_length=100)
    color = models.CharField(max_length=7, default='#3b82f6')
    probability = models.PositiveIntegerField(default=50)       # a suggestion: each pipeline sets its own
    is_final = models.BooleanField(default=False)
    kind = models.CharField(max_length=20, choices=LeadStage.KIND_CHOICES, default='open')
    team = models.CharField(max_length=10, choices=LeadStage.PIPELINE_CHOICES, default='none')
    partner_label = models.CharField(max_length=60, blank=True, default='')
    student_label = models.CharField(max_length=60, blank=True, default='')
    student_step = models.PositiveSmallIntegerField(null=True, blank=True)
    reason_required = models.BooleanField(null=True, blank=True)
    is_archived = models.BooleanField(default=False)            # hidden from search; copies already in pipelines keep working
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name', 'id']
        constraints = [
            models.UniqueConstraint(Lower('name'), 'kind', 'team', name='unique_library_stage_name_kind_team'),
        ]

    def __str__(self):
        return self.name


class Campaign(models.Model):
    STATUS_CHOICES = [
        ('active', 'Active'),
        ('paused', 'Paused'),
        ('completed', 'Completed'),
        ('planned', 'Planned')
    ]
    name = models.CharField(max_length=255)
    description = models.TextField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='planned')
    budget = models.DecimalField(max_digits=12, decimal_places=2, default=0.00)
    assigned_users = models.ManyToManyField(User, related_name='campaigns', blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    collect_demographics = models.BooleanField(default=True)
    # New leads of this campaign start in this pipeline unless the form says otherwise (empty = the default pipeline)
    # The campaign's pipeline: its leads live in it and use its stages and fields (several campaigns may share one).
    # The name says "default" for historical reasons only; the API still calls it default_pipeline_id.
    default_pipeline = models.ForeignKey('Pipeline', on_delete=models.SET_NULL, null=True, blank=True, related_name='campaigns')

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        # A campaign always has a pipeline; old code that does not name one gets the CRM's default pipeline
        if self.default_pipeline_id is None:
            self.default_pipeline_id = default_pipeline_id()
            update_fields = kwargs.get('update_fields')
            if update_fields is not None and 'default_pipeline' not in update_fields:
                kwargs['update_fields'] = list(update_fields) + ['default_pipeline']
        super().save(*args, **kwargs)

class Lead(models.Model):
    name = models.CharField(max_length=255)
    email = models.EmailField(null=True, blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    company = models.CharField(max_length=255, null=True, blank=True)
    lead_source = models.CharField(max_length=100, null=True, blank=True)
    campaign = models.ForeignKey(Campaign, on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    assigned_to = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='assigned_leads')
    stage = models.ForeignKey(LeadStage, on_delete=models.SET_NULL, null=True, related_name='leads')
    # The pipeline this lead belongs to, for good: its stage is always one of this pipeline's stages.
    # Only an Admin can change it (POST /api/leads/<id>/change_pipeline/).
    pipeline = models.ForeignKey('Pipeline', on_delete=models.PROTECT, related_name='leads', default=default_pipeline_id)
    lost_reason = models.TextField(null=True, blank=True)
    lost_reason_ref = models.ForeignKey('LostReason', on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    deal_value = models.DecimalField(max_digits=12, decimal_places=2, default=0.00)
    lead_score = models.IntegerField(default=0) # Calculated score
    ai_status_summary = models.TextField(null=True, blank=True) # AI generated status digest
    last_contacted_at = models.DateTimeField(null=True, blank=True)
    last_contacted_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='recent_contacts')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    external_id = models.CharField(max_length=100, unique=True, null=True, blank=True)
    age = models.IntegerField(null=True, blank=True)
    place = models.CharField(max_length=255, null=True, blank=True)
    qualification = models.CharField(max_length=255, null=True, blank=True)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_leads')
    # Where the lead came from (decides commission attribution later). Set by the server, never by clients.
    SOURCE_CHOICES = [
        ('website', 'Website'),
        ('marketer', 'Marketer'),
        ('admin_single', 'Admin (single)'),
        ('admin_bulk', 'Admin (bulk upload)'),
        ('b2b_partner', 'B2B partner'),
        ('whatsapp', 'WhatsApp'),
        ('integration', 'Google Sheets / ads'),
        ('other', 'Other'),
    ]
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES, null=True, blank=True, db_index=True)
    # The student agreed to WhatsApp messages (ticked on the website form, or by staff). No tick, no automatic message.
    whatsapp_opt_in = models.BooleanField(default=False)
    # The marketer / partner who earns the lead-source share. Empty = unallocated (company pool).
    source_user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='sourced_leads')
    import_batch = models.ForeignKey('ImportBatch', on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    preferred_course_text = models.CharField(max_length=255, null=True, blank=True)
    # The course this admission is for; its commissionable amount drives the incentive split
    course = models.ForeignKey('Course', on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    # Outside referral partner and tier (1 = phone only, 2 = with certificates); used from Phase 5
    b2b_partner = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='referred_leads')
    b2b_tier = models.PositiveSmallIntegerField(null=True, blank=True)
    incentive_settled_at = models.DateTimeField(null=True, blank=True)
    # What the student still has to do (documents needed, fee due): written by staff, read-only for the student
    pending_action_note = models.TextField(blank=True, default='')

    def __str__(self):
        return self.name

    # Set when the lead first reaches a won stage, for the admissions target and the team report. Credit goes to the
    # Sales person who handed the lead over, else to whoever owns it.
    admitted_at = models.DateTimeField(null=True, blank=True, db_index=True)
    admitted_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='admissions_credit')

    def _mark_admission(self):
        """Keep ``admitted_at`` in step with the stage. True when it changed."""
        kind = self.stage.kind
        if kind == 'won' and self.admitted_at is None:
            handoff = self.handoffs.order_by('created_at').first() if self.pk else None
            self.admitted_at = timezone.now()
            self.admitted_by_id = (handoff.from_user_id if handoff else None) or self.assigned_to_id
            return True
        if kind not in ('won', 'closed') and self.admitted_at is not None:
            self.admitted_at, self.admitted_by = None, None      # it went back: no longer an admission
            return True
        return False

    def calculate_score(self):
        """Rule-based score (0-100): contact details, deal value and stage probability."""
        score = 0
        if self.email: score += 10
        if self.phone: score += 10
        if self.company: score += 5

        deal_value = float(self.deal_value or 0)
        if deal_value > 50000: score += 30
        elif deal_value > 10000: score += 15

        if self.stage:
            if self.stage.probability >= 80: score += 40
            elif self.stage.probability >= 50: score += 20
            elif self.stage.probability >= 20: score += 10

        return min(score, 100)

    class Meta:
        indexes = [
            models.Index(fields=['created_at'], name='lead_created_at_idx'),
            models.Index(fields=['email'], name='lead_email_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['phone'],
                name='unique_lead_phone',
                condition=models.Q(phone__isnull=False) & ~models.Q(phone='')
            )
        ]

    def save(self, *args, **kwargs):
        # Normalize and clean phone
        if self.phone:
            from .utils_phone import normalize_phone
            self.phone = normalize_phone(self.phone)
        elif self.phone == '':
            self.phone = None

        fields = kwargs.get('update_fields')
        if (fields is None or 'stage' in fields) and self.stage_id and self._mark_admission() and fields is not None:
            kwargs['update_fields'] = list(fields) + ['admitted_at', 'admitted_by']

        # A lead's stage and pipeline always agree. On creation the stage wins (old code that only names a
        # stage keeps working); afterwards a stage of another pipeline is refused (use change_pipeline).
        update_fields = kwargs.get('update_fields')
        if self.stage_id and (self._state.adding or update_fields is None or {'stage', 'pipeline'} & set(update_fields)):
            stage_pipeline_id = self.stage.pipeline_ref_id
            if self._state.adding:
                self.pipeline_id = stage_pipeline_id
            elif stage_pipeline_id != self.pipeline_id:
                from django.core.exceptions import ValidationError as DjangoValidationError
                raise DjangoValidationError({'stage': 'This stage belongs to another pipeline. A lead stays in its own pipeline.'})

        # Auto-calculate score on every save (also for partial update_fields saves)
        self.lead_score = self.calculate_score()
        if update_fields is not None and 'lead_score' not in update_fields:
            kwargs['update_fields'] = list(update_fields) + ['lead_score']
        super().save(*args, **kwargs)

class LeadAuditLog(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='audit_logs')
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    action = models.CharField(max_length=255) # e.g. "Stage Changed", "Deal Value Updated"
    old_value = models.TextField(null=True, blank=True)
    new_value = models.TextField(null=True, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True)
    # The proof this change was approved with (kept even if the files are later hidden)
    evidence_documents = models.ManyToManyField('LeadDocument', blank=True, related_name='audit_rows')
    evidence_calls = models.ManyToManyField('CallRecord', blank=True, related_name='audit_rows')

    class Meta:
        ordering = ['-timestamp']

class CustomField(models.Model):
    FIELD_TYPES = [
        ('text', 'Text'),
        ('number', 'Number'),
        ('date', 'Date'),
        ('dropdown', 'Dropdown'),
        ('checkbox', 'Checkbox'),
        ('currency', 'Currency'),
        ('email', 'Email'),
        ('phone', 'Phone'),
        ('textarea', 'Textarea'),
    ]
    label = models.CharField(max_length=255)
    name = models.SlugField(max_length=255, unique=True)
    field_type = models.CharField(max_length=20, choices=FIELD_TYPES)
    # `required` applies to an "All pipelines" field; a field attached to pipelines is required per pipeline (PipelineField)
    required = models.BooleanField(default=False)
    unique = models.BooleanField(default=False)
    default_value = models.CharField(max_length=255, null=True, blank=True)
    options = models.JSONField(default=list, blank=True)      # the choices of a dropdown
    help_text = models.CharField(max_length=255, blank=True, default='')
    all_pipelines = models.BooleanField(default=True)         # shown on every pipeline's lead form
    is_archived = models.BooleanField(default=False)          # hidden from forms; its values are kept

    def __str__(self):
        return self.label


class PipelineField(models.Model):
    """A field of the library attached to ONE pipeline: its place on that pipeline's form and whether it is required there."""
    pipeline = models.ForeignKey(Pipeline, on_delete=models.CASCADE, related_name='field_links')
    field = models.ForeignKey(CustomField, on_delete=models.CASCADE, related_name='pipeline_links')
    order = models.PositiveIntegerField(default=0)
    section = models.CharField(max_length=100, blank=True, default='')
    required = models.BooleanField(default=False)
    # Empty = required from the start; otherwise required from the moment a lead enters this stage (or any later one)
    required_from_stage = models.ForeignKey('LeadStage', on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    on_website = models.BooleanField(default=False)           # asked on the website inquiry form (courses of this pipeline)

    class Meta:
        ordering = ['order', 'id']
        constraints = [models.UniqueConstraint(fields=['pipeline', 'field'], name='unique_pipeline_field')]

    def __str__(self):
        return f'{self.pipeline} / {self.field}'

class LeadCustomFieldValue(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='custom_values')
    field = models.ForeignKey(CustomField, on_delete=models.CASCADE)
    value = models.TextField(null=True, blank=True)

    class Meta:
        unique_together = ('lead', 'field')

class Activity(models.Model):
    ACTIVITY_TYPES = [
        ('call', 'Call'),
        ('email', 'Email'),
        ('meeting', 'Meeting'),
        ('task', 'Task'),
        ('follow_up', 'Follow-up'),
        ('whatsapp', 'WhatsApp'),
        ('note', 'Note'),
    ]
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='activities')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    activity_type = models.CharField(max_length=20, choices=ACTIVITY_TYPES)
    note = models.TextField()
    timestamp = models.DateTimeField(auto_now_add=True)

    # The structured call log: only for activity_type 'call', all optional (typed in by the person who called)
    CALL_DIRECTIONS = [('outgoing', 'Outgoing'), ('incoming', 'Incoming')]
    CALL_STATUSES = [('connected', 'Answered'), ('no_answer', 'No answer'), ('busy', 'Busy'), ('missed', 'Missed')]
    CALL_OUTCOMES = [
        ('interested', 'Spoke: interested'),
        ('needs_time', 'Spoke: needs time'),
        ('not_interested', 'Not interested'),
        ('no_answer', 'No answer'),
        ('busy', 'Busy: call later'),
        ('wrong_number', 'Wrong number'),
    ]
    call_direction = models.CharField(max_length=10, choices=CALL_DIRECTIONS, blank=True, default='')
    call_status = models.CharField(max_length=10, choices=CALL_STATUSES, blank=True, default='')
    call_duration = models.PositiveIntegerField(null=True, blank=True, help_text='Talk time in seconds')
    call_outcome = models.CharField(max_length=20, choices=CALL_OUTCOMES, blank=True, default='')
    # The phone's own id for a call read from its call log, so sending it twice saves it once
    device_call_id = models.CharField(max_length=64, blank=True, default='')

    class Meta:
        indexes = [models.Index(fields=['lead', 'timestamp'], name='activity_lead_ts_idx')]
        constraints = [models.UniqueConstraint(fields=['user', 'device_call_id'], condition=~models.Q(device_call_id=''),
                                               name='unique_device_call_per_person')]

class Reminder(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('due', 'Due'),
        ('completed', 'Completed'),
        ('missed', 'Missed'),
        ('snoozed', 'Snoozed'),
        ('rescheduled', 'Rescheduled'),
    ]
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='reminders')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    note = models.TextField(null=True, blank=True)
    scheduled_at = models.DateTimeField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=['status', 'scheduled_at'], name='reminder_status_sched_idx'),
            # The lead list asks, per lead, for "its next pending reminder". Without this index the database
            # walks every pending reminder for every lead (12 s for the first page at 50,000 leads).
            models.Index(fields=['lead', 'status', 'scheduled_at'], name='reminder_lead_status_idx'),
        ]


class Role(models.Model):
    """A bundle of permission codes (see leads/rbac.py) plus a lead data scope."""
    SCOPE_CHOICES = [
        ('all', 'All leads'),
        ('team', 'Team leads'),
        ('own', 'Own leads'),
        ('created', 'Leads they added'),
        ('none', 'No leads'),
    ]
    key = models.SlugField(max_length=64, unique=True)
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True, default='')
    color = models.CharField(max_length=7, default='#64748b')
    is_system = models.BooleanField(default=False)  # seeded: cannot be deleted
    is_locked = models.BooleanField(default=False)  # admin: always everything, cannot be edited
    lead_scope = models.CharField(max_length=10, choices=SCOPE_CHOICES, default='own')
    # Which team's pipeline stages the role can work in (on top of lead_scope)
    PIPELINE_ACCESS_CHOICES = [
        ('all', 'Every pipeline'),
        ('sales', 'Sales pipeline only'),
        ('paperwork', 'Paperwork pipeline only'),
    ]
    pipeline_access = models.CharField(max_length=10, choices=PIPELINE_ACCESS_CHOICES, default='all')
    # Which pipelines (see Pipeline) people in this role can work in. Empty = every pipeline.
    pipelines = models.ManyToManyField('Pipeline', blank=True, related_name='roles')
    # Outside users (B2B partners, students): portal APIs only, never the staff APIs
    is_external = models.BooleanField(default=False)
    permissions = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_roles')

    class Meta:
        ordering = ['id']

    def __str__(self):
        return self.name


class RoleAuditLog(models.Model):
    ACTION_CHOICES = [
        ('role_created', 'Role created'),
        ('role_updated', 'Role updated'),
        ('role_deleted', 'Role deleted'),
        ('role_cloned', 'Role cloned'),
        ('role_assigned', 'Role assigned'),
        ('overrides_changed', 'Overrides changed'),
        ('user_activated', 'User activated'),
        ('user_deactivated', 'User deactivated'),
    ]
    actor = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='rbac_actions')
    action = models.CharField(max_length=30, choices=ACTION_CHOICES)
    target_type = models.CharField(max_length=10, choices=[('role', 'Role'), ('user', 'User')])
    target_id = models.BigIntegerField(null=True, blank=True)
    target_label = models.CharField(max_length=255, blank=True, default='')
    changes = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['target_type', 'target_id'], name='rbac_audit_target_idx')]


class UserProfile(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='profile')
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name='profiles')
    # Per-user exceptions on top of the role: {"grant": [codes], "revoke": [codes]}
    permission_overrides = models.JSONField(default=dict, blank=True)
    # A personal list of pipelines. Empty = the role's list (and an empty role list = every pipeline).
    pipelines = models.ManyToManyField('Pipeline', blank=True, related_name='profiles')

    def __str__(self):
        return f"{self.user.username}'s Profile"

class LeadDocument(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='documents')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    file = models.FileField(upload_to=lead_document_path, max_length=255)
    file_name = models.CharField(max_length=255)
    file_size = models.PositiveIntegerField() # in bytes
    uploaded_at = models.DateTimeField(auto_now_add=True)
    CATEGORY_CHOICES = [
        ('other', 'Other'),
        ('proof', 'Proof (screenshot, receipt, slip)'),
        ('call_recording', 'Call recording'),
        ('cert_10th', '10th certificate'),
        ('cert_12th', '12th certificate'),
        ('offer_letter', 'Offer letter'),
        ('fee_receipt', 'Fee receipt'),
    ]
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, default='other')

    def __str__(self):
        return self.file_name

class Workflow(models.Model):
    TRIGGER_CHOICES = [
        ('stage_change', 'On Stage Change'),
        ('lead_created', 'On Lead Created'),
        ('no_activity', 'Inactivity (Days)'),
    ]
    ACTION_CHOICES = [
        ('update_stage', 'Update Stage'),
        ('create_task', 'Create Task/Reminder'),
        ('send_notification', 'Send Alert'),
    ]
    name = models.CharField(max_length=255)
    trigger_type = models.CharField(max_length=50, choices=TRIGGER_CHOICES)
    trigger_value = models.CharField(max_length=255, null=True, blank=True) # e.g., Stage ID or Days
    condition_logic = models.JSONField(default=dict, blank=True) # Additional rules
    action_type = models.CharField(max_length=50, choices=ACTION_CHOICES)
    action_data = models.JSONField(default=dict, blank=True) # e.g., { "stage_id": 5, "note": "Follow up" }
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

class WorkflowLog(models.Model):
    workflow = models.ForeignKey(Workflow, on_delete=models.CASCADE, related_name='logs')
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE)
    action_taken = models.CharField(max_length=255)
    timestamp = models.DateTimeField(auto_now_add=True)

class CallRecord(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='call_records')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    sid = models.CharField(max_length=100, unique=True, null=True, blank=True) # Twilio SID
    duration = models.IntegerField(help_text="Duration in seconds", default=0)
    recording_url = models.URLField(null=True, blank=True)
    summary = models.TextField(null=True, blank=True) # AI Generated Summary
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-timestamp']

class InternalTask(models.Model):
    PRIORITY_CHOICES = [
        ('low', 'Low'),
        ('medium', 'Medium'),
        ('high', 'High'),
        ('critical', 'Critical'),
    ]
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('ongoing', 'Ongoing'),
        ('completed', 'Completed'),
        ('overdue', 'Overdue'),
    ]
    CATEGORY_CHOICES = [
        ('finance', 'Finance'),
        ('hr', 'HR'),
        ('ops', 'Operations'),
        ('it', 'IT'),
        ('marketing', 'Marketing'),
        ('legal', 'Legal'),
        ('admin', 'General Admin'),
    ]

    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, null=True)
    assigned_to = models.ForeignKey(User, on_delete=models.CASCADE, related_name='assigned_internal_tasks')
    created_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='created_internal_tasks')
    priority = models.CharField(max_length=20, choices=PRIORITY_CHOICES, default='medium')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, default='admin')
    due_date = models.DateTimeField()
    rollover_count = models.PositiveIntegerField(default=0) # Track how many times this was moved to next day 
    notes = models.TextField(blank=True, null=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=['assigned_to', 'status', 'due_date'], name='task_assignee_status_due_idx')]

    @property
    def is_overdue(self):
        return self.status != 'completed' and bool(self.due_date) and self.due_date < timezone.now()

    def save(self, *args, **kwargs):
        # Auto-mark as overdue if pending and past due date
        if self.status != 'completed' and self.due_date and self.due_date < timezone.now():
            self.status = 'overdue'
        super().save(*args, **kwargs)

    def __str__(self):
        return self.title

from .models_integrations import IntegrationSetting
from .models_messaging import MessageLog, MessagingSettings  # noqa: E402,F401
from .models_catalog import CollegeImage, CourseFee, University  # noqa: E402,F401
from .models_fees import Admission, Batch, FeePayment  # noqa: E402,F401
from .models_sales import CallList, CallListItem, LeadApplication, SalesTarget  # noqa: E402,F401


class LostReason(models.Model):
    """The standard list of reasons a lead can be marked Lost (managed by Admin)."""
    name = models.CharField(max_length=100, unique=True)
    requires_note = models.BooleanField(default=False)  # e.g. "Other": a written note is mandatory
    is_active = models.BooleanField(default=True)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['order', 'id']

    def __str__(self):
        return self.name


class LeadHandoff(models.Model):
    """Written when a lead moves from the Sales pipeline into Paperwork."""
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='handoffs')
    from_user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='handoffs_made')
    from_stage = models.ForeignKey(LeadStage, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    to_stage = models.ForeignKey(LeadStage, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class ImportBatch(models.Model):
    """One bulk file upload by an Admin: who, what, and how it went."""
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='import_batches')
    file_name = models.CharField(max_length=255, blank=True, default='')
    assign_mode = models.CharField(max_length=20, blank=True, default='')
    total_rows = models.PositiveIntegerField(default=0)
    created_count = models.PositiveIntegerField(default=0)
    skipped_count = models.PositiveIntegerField(default=0)
    error_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


# ── Incentives & Finance (Phase 3) ──────────────────────────────────────────

PUBLISH_CHOICES = [('draft', 'Draft (not on the website)'), ('active', 'Active (on the website)'), ('archived', 'Archived')]


def _unique_slug(model, text, instance=None, fallback='item'):
    """A URL-safe slug that no other row of ``model`` uses."""
    from django.utils.text import slugify
    base = (slugify(text) or fallback)[:60]
    slug, n = base, 2
    others = model.objects.exclude(pk=instance.pk) if instance is not None and instance.pk else model.objects.all()
    while others.filter(slug=slug).exists():
        slug = f'{base}-{n}'
        n += 1
    return slug


class College(models.Model):
    """A college shown on the public website (Phase 4). Only ``status='active'`` is public."""
    name = models.CharField(max_length=255)
    slug = models.SlugField(max_length=80, unique=True, blank=True)
    city = models.CharField(max_length=100, blank=True, default='')
    state = models.CharField(max_length=100, blank=True, default='')
    country = models.CharField(max_length=100, blank=True, default='India')
    description = models.TextField(blank=True, default='')
    accreditation = models.CharField(max_length=255, blank=True, default='')
    website = models.URLField(blank=True, default='')
    address = models.TextField(blank=True, default='', max_length=500)
    map_link = models.URLField(blank=True, default='', max_length=500)
    established_year = models.PositiveSmallIntegerField(null=True, blank=True)
    facilities = models.TextField(blank=True, default='', max_length=2000)       # one per line
    hostel_details = models.TextField(blank=True, default='', max_length=2000)
    contact_person = models.CharField(max_length=100, blank=True, default='')    # staff only, never public
    contact_phone = models.CharField(max_length=30, blank=True, default='')      # staff only, never public
    status = models.CharField(max_length=10, choices=PUBLISH_CHOICES, default='draft', db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = _unique_slug(College, self.name, self, 'college')
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Course(models.Model):
    """A course with its commissionable amount (Phase 3) and, from Phase 4, its public catalog page.
    ``is_active`` = usable inside the CRM; ``status`` = published on the website (public only when 'active')."""
    name = models.CharField(max_length=255)
    commissionable_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # Catalog (Phase 4). Existing courses start as drafts, so nothing is published by accident.
    college = models.ForeignKey(College, on_delete=models.PROTECT, null=True, blank=True, related_name='courses')
    slug = models.SlugField(max_length=80, unique=True, null=True, blank=True)
    description = models.TextField(blank=True, default='')
    eligibility = models.TextField(blank=True, default='')
    duration = models.CharField(max_length=100, blank=True, default='')
    fee_total = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    fee_structure = models.TextField(blank=True, default='')
    university = models.ForeignKey('University', on_delete=models.PROTECT, null=True, blank=True, related_name='courses')
    duration_years = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    fee_period = models.CharField(max_length=10, choices=[('year', 'Per year'), ('semester', 'Per semester')], default='year')
    status = models.CharField(max_length=10, choices=PUBLISH_CHOICES, default='draft', db_index=True)
    # Website inquiries about this course start in this pipeline (empty = the default pipeline)
    pipeline = models.ForeignKey('Pipeline', on_delete=models.SET_NULL, null=True, blank=True, related_name='courses')
    # The course guide: what a counsellor says about the course. Staff only, never on the public website.
    sales_pitch = models.TextField(blank=True, default='', max_length=500)
    class_mode = models.CharField(max_length=100, blank=True, default='')
    timings = models.CharField(max_length=200, blank=True, default='')
    registration_fee = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    career_outcomes = models.TextField(blank=True, default='', max_length=2000)    # one per line
    faqs = models.TextField(blank=True, default='', max_length=5000)               # a question line, its answer, a blank line
    whatsapp_text = models.TextField(blank=True, default='', max_length=2000)      # empty = written from the fields above
    # Extra questions on the application form of an enquiry, one per line. A line starting with * must be answered.
    application_questions = models.TextField(blank=True, default='', max_length=3000)

    class Meta:
        ordering = ['name']

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = _unique_slug(Course, self.name, self, 'course')
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class CourseIntake(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='intakes')
    label = models.CharField(max_length=100)
    start_date = models.DateField(null=True, blank=True)
    application_deadline = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['start_date', 'id']


class Brochure(models.Model):
    """A PDF brochure for a college and/or a course. Public only while its college/course is."""
    title = models.CharField(max_length=200)
    file = models.FileField(upload_to='brochures/')
    college = models.ForeignKey(College, on_delete=models.CASCADE, null=True, blank=True, related_name='brochures')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, null=True, blank=True, related_name='brochures')
    uploaded_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class SplitRule(models.Model):
    """How a course amount is shared. ``course`` empty = the default rule for every course.
    Editing creates a NEW version (the old one is kept for past conversions)."""
    course = models.ForeignKey(Course, on_delete=models.CASCADE, null=True, blank=True, related_name='split_rules')
    version = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)
    marketer_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    sales_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    paperwork_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    admin_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # The partner's share of a B2B lead (replaces the marketer slot; any extra comes from Admin's)
    b2b_tier1_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    b2b_tier2_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class IncentiveAccrual(models.Model):
    """One conversion: the amount and rule used. At most one live accrual per lead."""
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='accruals')
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, related_name='+')
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    rule = models.ForeignKey(SplitRule, on_delete=models.PROTECT, related_name='accruals')
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    reversed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']
        constraints = [models.UniqueConstraint(
            fields=['lead'], condition=models.Q(reversed_at__isnull=True), name='one_live_accrual_per_lead')]


class IncentiveEntry(models.Model):
    ROLE_CHOICES = [('marketer', 'Marketer'), ('b2b_partner', 'B2B partner'), ('sales', 'Sales'),
                    ('paperwork', 'Paperwork'), ('admin', 'Admin / company')]
    STATUS_CHOICES = [
        ('awaiting_allocation', 'Waiting for Admin to choose who earns it'),
        ('payable', 'Payable'),
        ('settled', 'Paid'),
        ('reversed', 'Reversed'),
        ('company', 'Company share'),
    ]
    accrual = models.ForeignKey(IncentiveAccrual, on_delete=models.CASCADE, related_name='entries')
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='incentive_entries')
    beneficiary = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name='incentive_entries')
    role = models.CharField(max_length=20, choices=ROLE_CHOICES)
    percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)  # of the course amount
    amount = models.DecimalField(max_digits=12, decimal_places=2)  # may be negative (reversal of paid money)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, db_index=True)
    note = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['id']


class IncentiveAllocation(models.Model):
    """Admin's decision on who earns the Sales or Paperwork share of a lead. History is kept;
    the rows of the latest ``decision`` per lead and team are the live split."""
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='incentive_allocations')
    team = models.CharField(max_length=10, choices=[('sales', 'Sales'), ('paperwork', 'Paperwork')])
    user = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name='+')  # empty = company
    percent = models.DecimalField(max_digits=5, decimal_places=2)
    decision = models.PositiveIntegerField(default=1)
    auto = models.BooleanField(default=False)  # only one person worked it
    decided_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    reason = models.CharField(max_length=255, blank=True, default='')
    decided_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['lead_id', 'team', 'decision', 'id']


class ImmutableError(Exception):
    """Raised when something tries to change or delete a ledger record."""


class _AppendOnlyQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise ImmutableError('Ledger records cannot be changed.')

    def delete(self):
        raise ImmutableError('Ledger records cannot be deleted.')

    def bulk_update(self, *args, **kwargs):
        raise ImmutableError('Ledger records cannot be changed.')


class AppendOnlyModel(models.Model):
    """Rows can be added, never edited or removed (through the ORM, the API or the admin site)."""
    objects = _AppendOnlyQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ImmutableError('Ledger records cannot be changed.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ImmutableError('Ledger records cannot be deleted.')


class Settlement(AppendOnlyModel):
    """Finance paid one person: the receipt."""
    beneficiary = models.ForeignKey(User, on_delete=models.PROTECT, related_name='settlements')
    total = models.DecimalField(max_digits=12, decimal_places=2)
    reference = models.CharField(max_length=120)
    paid_on = models.DateField()
    notes = models.CharField(max_length=255, blank=True, default='')
    finance_user = models.ForeignKey(User, on_delete=models.PROTECT, related_name='settlements_made')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class LedgerEntry(AppendOnlyModel):
    """The immutable line per paid incentive (amount, seat reference, time, finance officer)."""
    settlement = models.ForeignKey(Settlement, on_delete=models.PROTECT, related_name='lines')
    entry = models.ForeignKey(IncentiveEntry, on_delete=models.PROTECT, related_name='ledger_lines')
    beneficiary = models.ForeignKey(User, on_delete=models.PROTECT, related_name='ledger_lines')
    lead_id_ref = models.PositiveIntegerField()  # kept even if the lead is later deleted
    lead_name = models.CharField(max_length=255)
    role = models.CharField(max_length=20)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    finance_user = models.ForeignKey(User, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class StudentAccount(models.Model):
    """A student's own login (username = their phone number), linked to exactly one lead."""
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='student_account')
    lead = models.OneToOneField(Lead, on_delete=models.CASCADE, related_name='student_account')
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
