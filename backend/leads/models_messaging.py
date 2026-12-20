"""Phase 8A foundation: Admin's switches and wording for automatic WhatsApp messages, and the log of every message.
Secrets (the Meta access token and phone-number id) are NEVER stored here: they are server settings (see leads/messaging.py)."""
from django.contrib.auth.models import User
from django.db import models

DEFAULT_WELCOME = ('Hello {name}, thank you for your interest in {course}. {fees} '
                   'Our admission team will contact you soon.')
DEFAULT_STAGE = 'Hello {name}, an update on your admission: {stage}.'


class MessagingSettings(models.Model):
    """One row (pk=1). Everything starts OFF."""
    PROVIDER_CHOICES = [
        ('practice', 'Practice mode (nothing is sent)'),
        ('meta', 'WhatsApp (Meta)'),
    ]
    whatsapp_enabled = models.BooleanField(default=False)
    provider = models.CharField(max_length=20, choices=PROVIDER_CHOICES, default='practice')
    welcome_enabled = models.BooleanField(default=True)          # the welcome after a website inquiry
    stage_updates_enabled = models.BooleanField(default=True)    # the note when a lead enters a stage with words for students
    welcome_text = models.TextField(default=DEFAULT_WELCOME, max_length=1000)
    stage_text = models.TextField(default=DEFAULT_STAGE, max_length=1000)
    # WhatsApp only lets a business start a chat with a message template Meta has approved: the names go here
    meta_welcome_template = models.CharField(max_length=100, blank=True, default='')
    meta_stage_template = models.CharField(max_length=100, blank=True, default='')
    meta_language = models.CharField(max_length=10, default='en')
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')

    def __str__(self):
        return f"Messaging ({'on' if self.whatsapp_enabled else 'off'}, {self.provider})"


class MessageLog(models.Model):
    """Every automatic or test message, sent or not, with the exact words and the reason when it was not sent."""
    EVENT_CHOICES = [
        ('welcome', 'Welcome after a website inquiry'),
        ('stage_update', 'Stage update'),
        ('test', 'Test message'),
    ]
    STATUS_CHOICES = [('sent', 'Sent'), ('failed', 'Failed'), ('skipped', 'Skipped')]
    lead = models.ForeignKey('Lead', null=True, blank=True, on_delete=models.SET_NULL, related_name='message_logs')
    event = models.CharField(max_length=20, choices=EVENT_CHOICES)
    channel = models.CharField(max_length=20, default='whatsapp')
    provider = models.CharField(max_length=20, default='practice')
    to_phone = models.CharField(max_length=20, blank=True, default='')
    body = models.TextField(blank=True, default='')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES)
    detail = models.CharField(max_length=255, blank=True, default='')          # why it was skipped / what went wrong
    provider_message_id = models.CharField(max_length=100, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at', '-id']

    def __str__(self):
        return f'{self.event} to {self.to_phone or "?"}: {self.status}'
