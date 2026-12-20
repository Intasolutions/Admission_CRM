"""Phase 12 (Sales mobile app): what Admin expects from a rep. A target is a number to reach in a day, a week or a month.
It only measures and shows; it never blocks or changes a lead."""
from django.contrib.auth.models import User
from django.db import models


class SalesTarget(models.Model):
    KIND_CHOICES = [
        ('calls', 'Calls logged'),
        ('followups', 'Follow-ups set'),
        ('handoffs', 'Leads handed to Paperwork'),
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
