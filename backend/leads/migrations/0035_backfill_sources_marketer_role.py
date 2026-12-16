"""Phase 2 data: best-effort lead source for existing leads, and the Marketer role may add leads
and now sees the leads they added plus their campaigns' (BRD section 3)."""
from django.db import migrations


def forwards(apps, schema_editor):
    Lead = apps.get_model('leads', 'Lead')
    Role = apps.get_model('leads', 'Role')
    UserProfile = apps.get_model('leads', 'UserProfile')
    unset = Lead.objects.filter(source__isnull=True)
    unset.filter(lead_source__icontains='website').update(source='website')
    for word in ('sheet', 'meta', 'ads'):
        Lead.objects.filter(source__isnull=True, lead_source__icontains=word).update(source='integration')
    marketer_ids = list(UserProfile.objects.filter(role__key='marketer').values_list('user_id', flat=True))
    for uid in marketer_ids:
        Lead.objects.filter(source__isnull=True, created_by_id=uid).update(source='marketer', source_user_id=uid)

    marketer = Role.objects.filter(key='marketer').first()
    if marketer:
        marketer.lead_scope = 'created'
        perms = list(marketer.permissions or [])
        if 'leads.create' not in perms:
            perms.append('leads.create')
        marketer.permissions = perms
        marketer.save(update_fields=['lead_scope', 'permissions'])


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    marketer = Role.objects.filter(key='marketer').first()
    if marketer:
        marketer.lead_scope = 'all'
        marketer.permissions = [c for c in (marketer.permissions or []) if c != 'leads.create']
        marketer.save(update_fields=['lead_scope', 'permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0034_lead_sources_import_batch')]
    operations = [migrations.RunPython(forwards, backwards)]
