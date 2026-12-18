"""Phase 9 (P2) data: the "move a lead to another pipeline" permission goes to Admin."""
from django.db import migrations

NEW = ['leads.change_pipeline']
GRANTS = {'admin': NEW}


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for key, codes in GRANTS.items():
        role = Role.objects.filter(key=key).first()
        if role:
            role.permissions = list(role.permissions or []) + [c for c in codes if c not in (role.permissions or [])]
            role.save(update_fields=['permissions'])


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.all():
        kept = [c for c in (role.permissions or []) if c not in NEW]
        if kept != list(role.permissions or []):
            role.permissions = kept
            role.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0046_pipelines_required')]
    operations = [migrations.RunPython(forwards, backwards)]
