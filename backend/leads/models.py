from django.db import models
from django.contrib.auth.models import User
from django.utils import timezone
from django.db.models import Q
import os
import uuid


def lead_document_path(instance, filename):
    """Store uploads under a random name; the original name is kept in LeadDocument.file_name."""
    ext = os.path.splitext(filename)[1].lower()[:10]
    return f'lead_documents/{uuid.uuid4().hex}{ext}'

class LeadStage(models.Model):
    name = models.CharField(max_length=100)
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

    class Meta:
        ordering = ['order']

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

    def __str__(self):
        return self.name

class Lead(models.Model):
    name = models.CharField(max_length=255)
    email = models.EmailField(null=True, blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    company = models.CharField(max_length=255, null=True, blank=True)
    lead_source = models.CharField(max_length=100, null=True, blank=True)
    campaign = models.ForeignKey(Campaign, on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    assigned_to = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='assigned_leads')
    stage = models.ForeignKey(LeadStage, on_delete=models.SET_NULL, null=True, related_name='leads')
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
    # The marketer / partner who earns the lead-source share. Empty = unallocated (company pool).
    source_user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='sourced_leads')
    import_batch = models.ForeignKey('ImportBatch', on_delete=models.SET_NULL, null=True, blank=True, related_name='leads')
    preferred_course_text = models.CharField(max_length=255, null=True, blank=True)

    def __str__(self):
        return self.name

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
            
        # Auto-calculate score on every save (also for partial update_fields saves)
        self.lead_score = self.calculate_score()
        update_fields = kwargs.get('update_fields')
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
    required = models.BooleanField(default=False)
    unique = models.BooleanField(default=False)
    default_value = models.CharField(max_length=255, null=True, blank=True)

    def __str__(self):
        return self.label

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
    ]
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name='activities')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    activity_type = models.CharField(max_length=20, choices=ACTIVITY_TYPES)
    note = models.TextField()
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=['lead', 'timestamp'], name='activity_lead_ts_idx')]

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
        indexes = [models.Index(fields=['status', 'scheduled_at'], name='reminder_status_sched_idx')]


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
