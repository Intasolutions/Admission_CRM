"""Phase 1 data: Paperwork / Finance / B2B Partner / Student roles, the new permission codes
for the Admin role, and the standard Lost reasons. Frozen lists on purpose (like 0030)."""
from django.db import migrations

NEW_CODES = ['vault.view', 'vault.restore', 'documents.view_certificates', 'settings.lost_reasons']

# Same working rights as a Sales Rep, plus certificates, on the Paperwork pipeline
PAPERWORK = [
    'dashboard.view',
    'leads.view', 'leads.edit', 'leads.change_stage', 'leads.view_contact',
    'pipeline.view',
    'activities.view', 'activities.create',
    'reminders.view', 'reminders.manage',
    'documents.view', 'documents.upload', 'documents.view_certificates',
    'calls.view', 'calls.log',
    'tasks.view', 'tasks.create', 'tasks.edit',
]
FINANCE = ['dashboard.view', 'tasks.view']

ROLES = [
    # key, name, description, color, scope, pipeline_access, external, permissions
    ('paperwork', 'Paperwork Team', 'Verifies certificates, submits applications and confirms seats for leads handed over by Sales.',
     '#0d9488', 'all', 'paperwork', False, PAPERWORK),
    ('finance', 'Finance Team', 'Pays commissions and marks them settled (payment screens arrive in a later phase).',
     '#ca8a04', 'none', 'all', False, FINANCE),
    ('b2b_partner', 'B2B Partner', 'Outside referral partner. Uses the partner portal only.',
     '#ea580c', 'none', 'all', True, []),
    ('student', 'Student', 'Student following their own admission. Uses the student portal only.',
     '#4f46e5', 'none', 'all', True, []),
]

REASONS = [
    ('Not interested', False), ('Fees too high', False), ('Joined another institute', False),
    ('Not eligible', False), ('Unreachable', False), ('Duplicate enquiry', False), ('Other', True),
]


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    LostReason = apps.get_model('leads', 'LostReason')
    for key, name, description, color, scope, pipeline, external, perms in ROLES:
        Role.objects.update_or_create(key=key, defaults={
            'name': name, 'description': description, 'color': color, 'is_system': True,
            'is_locked': False, 'lead_scope': scope, 'pipeline_access': pipeline,
            'is_external': external, 'permissions': list(perms)})
    admin = Role.objects.filter(key='admin').first()
    if admin:
        admin.permissions = list(admin.permissions) + [c for c in NEW_CODES if c not in admin.permissions]
        admin.save(update_fields=['permissions'])
    for order, (name, needs_note) in enumerate(REASONS, start=1):
        LostReason.objects.get_or_create(name=name, defaults={'requires_note': needs_note, 'order': order})


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    UserProfile = apps.get_model('leads', 'UserProfile')
    keys = [r[0] for r in ROLES]
    agent = Role.objects.filter(key='agent').first()
    if agent:
        UserProfile.objects.filter(role__key__in=keys).update(role=agent)
    Role.objects.filter(key__in=keys).delete()
    admin = Role.objects.filter(key='admin').first()
    if admin:
        admin.permissions = [c for c in admin.permissions if c not in NEW_CODES]
        admin.save(update_fields=['permissions'])
    apps.get_model('leads', 'LostReason').objects.filter(name__in=[r[0] for r in REASONS]).delete()


class Migration(migrations.Migration):
    dependencies = [('leads', '0032_pipelines_vault_evidence')]
    operations = [migrations.RunPython(forwards, backwards)]
