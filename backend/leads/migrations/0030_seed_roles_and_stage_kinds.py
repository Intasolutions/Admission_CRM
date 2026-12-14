"""Seed the system roles, convert old role strings / LST flags, and set stage kinds.

Permission sets are frozen here (they reproduce what each role could do before RBAC) so
later catalog edits do not change what this migration does.
"""
from django.db import migrations

ALL = [
    'dashboard.view',
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete', 'leads.assign', 'leads.change_stage',
    'leads.skip_stage_rules', 'leads.edit_deal_value', 'leads.view_contact', 'leads.view_closed',
    'leads.bulk_actions', 'leads.import', 'leads.export',
    'pipeline.view',
    'activities.view', 'activities.create', 'activities.delete',
    'reminders.view', 'reminders.manage', 'reminders.delete',
    'documents.view', 'documents.upload', 'documents.delete',
    'calls.view', 'calls.log', 'calls.delete',
    'tasks.view', 'tasks.view_all', 'tasks.create', 'tasks.assign_others', 'tasks.edit', 'tasks.delete', 'tasks.daily_sync',
    'campaigns.view', 'campaigns.create', 'campaigns.edit', 'campaigns.delete',
    'reports.view', 'reports.marketing', 'reports.lost',
    'audit.view',
    'users.view', 'users.create', 'users.edit', 'users.delete',
    'roles.view', 'roles.manage',
    'settings.stages', 'settings.custom_fields', 'settings.workflows', 'settings.integrations',
]
ADMIN_ONLY = {
    'roles.view', 'roles.manage', 'users.view', 'users.create', 'users.edit', 'users.delete',
    'settings.stages', 'settings.custom_fields', 'settings.workflows', 'settings.integrations',
    'campaigns.view', 'campaigns.create', 'campaigns.edit', 'campaigns.delete',
}
OWN_TASKS = ['tasks.view', 'tasks.create', 'tasks.assign_others', 'tasks.edit', 'tasks.delete']
REP = [
    'dashboard.view',
    'leads.view', 'leads.create', 'leads.edit', 'leads.change_stage', 'leads.edit_deal_value',
    'leads.view_contact', 'leads.bulk_actions',
    'pipeline.view',
    'activities.view', 'activities.create', 'activities.delete',
    'reminders.view', 'reminders.manage', 'reminders.delete',
    'documents.view', 'documents.upload',
    'calls.view', 'calls.log',
    'reports.view',
] + OWN_TASKS

ROLES = [
    # key, name, description, color, is_system, is_locked, scope, permissions
    ('admin', 'Administrator', 'Full access to everything. This role cannot be edited.', '#dc2626', True, True, 'all', ALL),
    ('manager', 'Manager', 'Runs the team: all leads, assignment, imports and exports.', '#7c3aed', True, False, 'all',
     [c for c in ALL if c not in ADMIN_ONLY]),
    ('sales', 'Sales Rep', 'Works their own and their campaigns\' leads.', '#2563eb', True, False, 'team', REP),
    ('agent', 'Agent', 'Works their own and their campaigns\' leads.', '#0891b2', True, False, 'team', REP),
    ('marketer', 'Marketer', 'Read-only access to leads and marketing analytics; contact details hidden.', '#db2777', True, False, 'all',
     ['dashboard.view', 'leads.view', 'pipeline.view', 'campaigns.view', 'reports.view', 'reports.marketing'] + OWN_TASKS),
    ('developer', 'Developer', 'Read-only access for troubleshooting; contact details hidden.', '#475569', False, False, 'all',
     ['dashboard.view', 'leads.view', 'pipeline.view', 'activities.view', 'reports.view', 'audit.view'] + OWN_TASKS),
]
LST_GRANT = ['leads.view_closed', 'reports.lost']


def stage_kind(stage):
    name = (stage.name or '').lower()
    if 'lost' in name:
        return 'lost'
    if 'intake' in name:
        return 'next_intake'
    if 'domestic' in name:
        return 'domestic'
    if 'won' in name or stage.probability == 100:
        return 'won'
    return 'open'


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    UserProfile = apps.get_model('leads', 'UserProfile')
    LeadStage = apps.get_model('leads', 'LeadStage')
    User = apps.get_model('auth', 'User')

    roles = {}
    for key, name, description, color, is_system, is_locked, scope, perms in ROLES:
        role, _ = Role.objects.update_or_create(key=key, defaults={
            'name': name, 'description': description, 'color': color, 'is_system': is_system,
            'is_locked': is_locked, 'lead_scope': scope, 'permissions': list(perms),
        })
        roles[key] = role

    for user in User.objects.all():
        profile = UserProfile.objects.filter(user=user).first()
        if profile is None:
            profile = UserProfile(user=user, role='admin' if user.is_superuser else 'agent')
        old = profile.role if profile.role in roles else 'agent'
        profile.role_ref = roles[old]
        overrides = {'grant': [], 'revoke': []}
        if profile.is_lst_agent and old not in ('admin', 'manager'):
            overrides['grant'] = list(LST_GRANT)
        profile.permission_overrides = overrides
        profile.save()

    for stage in LeadStage.objects.all():
        stage.kind = stage_kind(stage)
        stage.save(update_fields=['kind'])


OLD_ROLE_KEYS = ('admin', 'manager', 'agent', 'sales', 'developer', 'marketer')


def backwards(apps, schema_editor):
    """Back to role strings + the LST flag (custom roles map to 'agent'; other overrides are
    lost). Roles themselves are dropped by reversing 0029."""
    UserProfile = apps.get_model('leads', 'UserProfile')
    for profile in UserProfile.objects.select_related('role_ref'):
        key = profile.role_ref.key if profile.role_ref_id else 'agent'
        profile.role = key if key in OLD_ROLE_KEYS else 'agent'
        grants = (profile.permission_overrides or {}).get('grant') or []
        profile.is_lst_agent = 'leads.view_closed' in grants
        profile.save()


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0029_rbac_and_stage_kinds'),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
