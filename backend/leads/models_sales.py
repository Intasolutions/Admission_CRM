"""Phase 12 (Sales mobile app): what Admin expects from a rep. A target is a number to reach in a day, a week or a month.
It only measures and shows; it never blocks or changes a lead."""
from django.contrib.auth.models import User
from django.db import models


class SalesTarget(models.Model):
    KIND_CHOICES = [
        ('calls', 'Calls logged'),
        ('followups', 'Follow-ups set'),
        ('handoffs', 'Leads handed to Paperwork'),
        ('admissions', 'Admissions'),
    ]
    PERIOD_CHOICES = [('day', 'Per day'), ('week', 'Per week'), ('month', 'Per month')]

    # Empty person = the default for every sales person who has no target of their own for this kind and period
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.CASCADE, related_name='sales_targets')
    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    period = models.CharField(max_length=10, choices=PERIOD_CHOICES, default='day')
    value = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['kind', 'period', 'user_id']
        constraints = [
            models.UniqueConstraint(fields=['user', 'kind', 'period'], name='unique_target_per_person'),
            # a database treats two empty persons as different, so "one default per kind and period" is a second rule
            models.UniqueConstraint(fields=['kind', 'period'], condition=models.Q(user__isnull=True), name='unique_default_target'),
        ]

    def __str__(self):
        who = self.user.username if self.user_id else 'everyone'
        return f'{who}: {self.value} {self.get_kind_display()} {self.get_period_display().lower()}'


class CallList(models.Model):
    """A named list of leads a manager asks one person to call. It never changes who owns a lead."""
    name = models.CharField(max_length=120)
    note = models.CharField(max_length=300, blank=True, default='')
    assigned_to = models.ForeignKey(User, on_delete=models.CASCADE, related_name='call_lists')
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']


class CallListItem(models.Model):
    call_list = models.ForeignKey(CallList, on_delete=models.CASCADE, related_name='items')
    lead = models.ForeignKey('Lead', on_delete=models.CASCADE, related_name='call_list_items')
    done_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['id']
        constraints = [models.UniqueConstraint(fields=['call_list', 'lead'], name='unique_lead_per_call_list')]


class LeadApplication(models.Model):
    """The application form of one enquiry: a private link the student fills in, or staff fill in for them."""
    lead = models.OneToOneField('Lead', on_delete=models.CASCADE, related_name='application')
    token = models.CharField(max_length=64, unique=True)
    answers = models.JSONField(default=dict, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    # Empty once submitted = the student filled it in from the link
    filled_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
