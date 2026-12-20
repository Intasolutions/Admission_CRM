from django.contrib.auth.models import User
from django.db import transaction
from django.db.models.signals import post_delete, post_save, pre_save
from django.dispatch import receiver
from .models import Lead, LeadAuditLog, LeadDocument, Role, StudentAccount, UserProfile


def _notify_stage_change(lead_id):
    from . import messaging   # imported here: messaging needs the models, which import this module's receivers
    messaging.on_stage_change(lead_id)


@receiver(pre_save, sender=Lead)
def track_lead_changes(sender, instance, **kwargs):
    """Single source of the lead audit trail (stage, deal value, assignment changes).

    Callers that know who made the change set ``lead._audit_user`` before saving.
    """
    if not instance.id:
        return
    try:
        old_instance = Lead.objects.get(id=instance.id)
    except Lead.DoesNotExist:
        return

    user = getattr(instance, '_audit_user', None)

    if old_instance.stage_id != instance.stage_id:
        LeadAuditLog.objects.create(
            lead=instance,
            user=user,
            action="Stage Changed",
            old_value=str(old_instance.stage) if old_instance.stage else "None",
            new_value=str(instance.stage) if instance.stage else "None"
        )

        # tell the student, if they agreed and Admin switched it on; after the change is saved, and never able to break it
        lead_id = instance.id
        transaction.on_commit(lambda: _notify_stage_change(lead_id))

    if old_instance.whatsapp_opt_in != instance.whatsapp_opt_in:
        LeadAuditLog.objects.create(
            lead=instance, user=user, action="WhatsApp Opt-in Changed",
            old_value='Yes' if old_instance.whatsapp_opt_in else 'No', new_value='Yes' if instance.whatsapp_opt_in else 'No')

    if old_instance.deal_value != instance.deal_value:
        LeadAuditLog.objects.create(
            lead=instance,
            user=user,
            action="Deal Value Updated",
            old_value=str(old_instance.deal_value),
            new_value=str(instance.deal_value)
        )

    if old_instance.assigned_to_id != instance.assigned_to_id:
        LeadAuditLog.objects.create(
            lead=instance,
            user=user,
            action="Assignment Updated",
            old_value=str(old_instance.assigned_to) if old_instance.assigned_to else "None",
            new_value=str(instance.assigned_to) if instance.assigned_to else "None"
        )


@receiver(post_save, sender=User)
def ensure_user_profile(sender, instance, created, raw=False, **kwargs):
    """Every user gets a CRM profile; superusers start as admins."""
    if created and not raw:
        role = Role.objects.filter(key='admin' if instance.is_superuser else 'agent').first()
        if role is None:  # roles are seeded by migration 0030; nothing to attach to yet
            return
        UserProfile.objects.get_or_create(user=instance, defaults={'role': role})


@receiver(post_delete, sender=LeadDocument)
def delete_document_file(sender, instance, **kwargs):
    """Remove the stored file once the document row is gone (also when its lead is deleted)."""
    if instance.file:
        name, storage = instance.file.name, instance.file.storage
        transaction.on_commit(lambda: storage.delete(name))


@receiver(post_delete, sender=StudentAccount)
def switch_off_orphan_student_login(sender, instance, **kwargs):
    """If a student's lead is deleted their login has nothing left to show: switch it off."""
    User.objects.filter(pk=instance.user_id, is_active=True).update(is_active=False)
