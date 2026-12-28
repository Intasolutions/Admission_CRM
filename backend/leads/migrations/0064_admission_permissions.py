"""A7 data: who may admit, change the fee and collect money."""
from django.db import migrations

GRANTS = {
    'admin': ['admissions.create', 'admissions.discount', 'fees.collect'],
    'manager': ['admissions.create', 'admissions.discount'],
    'paperwork': ['admissions.create', 'fees.collect'],
    'finance': ['fees.collect'],
}
ALL = {c for codes in GRANTS.values() for c in codes}


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.filter(key__in=GRANTS):
        role.permissions = list(role.permissions or []) + [c for c in GRANTS[role.key] if c not in (role.permissions or [])]
        role.save(update_fields=['permissions'])


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.all():
        if ALL & set(role.permissions or []):
            role.permissions = [c for c in role.permissions if c not in ALL]
            role.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0063_admissions')]
    operations = [migrations.RunPython(forwards, backwards)]
