"""A3 data: "make call lists" goes to Admin and Manager, and leads already admitted are dated."""
from django.db import migrations

CODE = 'calllists.manage'


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.filter(key__in=['admin', 'manager']):
        if CODE not in (role.permissions or []):
            role.permissions = list(role.permissions or []) + [CODE]
            role.save(update_fields=['permissions'])
    # Older admissions: the exact day was not recorded, so the last change to the lead stands in for it
    Lead = apps.get_model('leads', 'Lead')
    LeadHandoff = apps.get_model('leads', 'LeadHandoff')
    for lead in Lead.objects.filter(stage__kind__in=['won', 'closed'], admitted_at__isnull=True).iterator():
        handoff = LeadHandoff.objects.filter(lead=lead).order_by('created_at').first()
        Lead.objects.filter(pk=lead.pk).update(
            admitted_at=lead.updated_at, admitted_by_id=(handoff.from_user_id if handoff else None) or lead.assigned_to_id)


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.all():
        if CODE in (role.permissions or []):
            role.permissions = [c for c in role.permissions if c != CODE]
            role.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0059_manager_tools')]
    operations = [migrations.RunPython(forwards, backwards)]
