"""Phase 3 data: incentive and finance permission codes for the built-in roles (frozen lists)."""
from django.db import migrations

NEW = ['incentives.view_own', 'incentives.view_all', 'incentives.configure', 'incentives.allocate',
       'finance.settle', 'finance.view_ledger']
GRANTS = {
    'admin': NEW,
    'finance': ['incentives.view_all', 'finance.settle', 'finance.view_ledger'],
    'sales': ['incentives.view_own'], 'agent': ['incentives.view_own'],
    'paperwork': ['incentives.view_own'], 'marketer': ['incentives.view_own'],
}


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
    dependencies = [('leads', '0036_incentives_finance')]
    operations = [migrations.RunPython(forwards, backwards)]
