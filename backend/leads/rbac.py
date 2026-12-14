"""Roles & permissions: the permission catalog (single source of truth), lead data scopes,
effective-permission resolution and the role-management guard rails.

Effective permissions of a user = (role permissions ∪ override grants) − override revokes,
minus any code whose requirements are no longer met. Superusers and the locked `admin`
role always have every permission and scope `all`. Results are cached on the user object
for the duration of one request (see ``reset_request_cache``).
"""
from django.db.models import Q

# ── Catalog ──────────────────────────────────────────────────────────────────
# (code, label, requires, danger)
CATALOG = [
    {'key': 'dashboard', 'label': 'Dashboard', 'description': 'The home dashboard.', 'permissions': [
        ('dashboard.view', 'View dashboard', [], False),
    ]},
    {'key': 'leads', 'label': 'Leads', 'description': 'Student enquiries and their data.', 'permissions': [
        ('leads.view', 'View leads (within data scope)', [], False),
        ('leads.create', 'Create leads', ['leads.view'], False),
        ('leads.edit', 'Edit lead details', ['leads.view'], False),
        ('leads.delete', 'Delete leads', ['leads.view'], True),
        ('leads.assign', 'Assign / reassign leads (owner and campaign)', ['leads.view'], False),
        ('leads.change_stage', 'Move leads between stages', ['leads.view'], False),
        ('leads.skip_stage_rules', 'Bypass stage rules (sequential order + evidence upload)', ['leads.change_stage'], True),
        ('leads.edit_deal_value', 'Edit deal value', ['leads.edit'], False),
        ('leads.view_contact', 'See phone & email (otherwise masked)', ['leads.view'], False),
        ('leads.view_closed', 'See & revive Lost / Next-intake / Domestic leads (replaces the "LST agent" flag)', ['leads.view'], False),
        ('leads.bulk_actions', 'Bulk stage change / assign', ['leads.view'], False),
        ('leads.import', 'Import leads (CSV / Google Sheets)', ['leads.create'], False),
        ('leads.export', 'Export leads to CSV', ['leads.view'], True),
    ]},
    {'key': 'pipeline', 'label': 'Pipeline', 'description': 'The stage board.', 'permissions': [
        ('pipeline.view', 'View pipeline board', ['leads.view'], False),
    ]},
    {'key': 'activities', 'label': 'Activities & notes', 'description': 'Lead timeline entries.', 'permissions': [
        ('activities.view', 'View activity timeline', ['leads.view'], False),
        ('activities.create', 'Add notes / log activities', ['activities.view'], False),
        ('activities.delete', 'Delete activities', ['activities.view'], True),
    ]},
    {'key': 'reminders', 'label': 'Follow-ups', 'description': 'Scheduled follow-ups on leads.', 'permissions': [
        ('reminders.view', 'View follow-ups', ['leads.view'], False),
        ('reminders.manage', 'Create & edit follow-ups', ['reminders.view'], False),
        ('reminders.delete', 'Delete follow-ups', ['reminders.view'], False),
    ]},
    {'key': 'documents', 'label': 'Documents & evidence', 'description': 'Uploaded files and stage evidence.', 'permissions': [
        ('documents.view', 'View & download documents', ['leads.view'], False),
        ('documents.upload', 'Upload documents / evidence', ['documents.view'], False),
        ('documents.delete', 'Delete documents', ['documents.view'], True),
    ]},
    {'key': 'calls', 'label': 'Call records', 'description': 'Logged calls and recordings.', 'permissions': [
        ('calls.view', 'View call records', ['leads.view'], False),
        ('calls.log', 'Log calls', ['calls.view'], False),
        ('calls.delete', 'Delete / edit call records', ['calls.view'], True),
    ]},
    {'key': 'tasks', 'label': 'Team tasks', 'description': 'Internal tasks between team members.', 'permissions': [
        ('tasks.view', 'View own tasks', [], False),
        ('tasks.view_all', "View everyone's tasks", ['tasks.view'], False),
        ('tasks.create', 'Create tasks', ['tasks.view'], False),
        ('tasks.assign_others', 'Assign tasks to other users', ['tasks.create'], False),
        ('tasks.edit', 'Edit tasks', ['tasks.view'], False),
        ('tasks.delete', 'Delete tasks', ['tasks.view'], False),
        ('tasks.daily_sync', 'Run daily sync / rollover', ['tasks.view_all'], False),
    ]},
    {'key': 'campaigns', 'label': 'Campaigns', 'description': 'Marketing campaigns and their team members.', 'permissions': [
        ('campaigns.view', 'View campaigns', [], False),
        ('campaigns.create', 'Create campaigns', ['campaigns.view'], False),
        ('campaigns.edit', 'Edit campaigns & members', ['campaigns.view'], False),
        ('campaigns.delete', 'Delete campaigns', ['campaigns.view'], True),
    ]},
    {'key': 'reports', 'label': 'Reports & analytics', 'description': 'Reports, leaderboards and analytics.', 'permissions': [
        ('reports.view', 'View reports & leaderboard', [], False),
        ('reports.marketing', 'View marketing analytics', [], False),
        ('reports.lost', 'View lost / next-intake report', ['leads.view_closed'], False),
    ]},
    {'key': 'audit', 'label': 'Audit', 'description': 'System audit trails.', 'permissions': [
        ('audit.view', 'View audit & workflow logs', [], False),
    ]},
    {'key': 'users', 'label': 'Users', 'description': 'User accounts.', 'permissions': [
        ('users.view', 'View user management', [], False),
        ('users.create', 'Create users', ['users.view'], False),
        ('users.edit', 'Edit users, reset passwords, activate/deactivate', ['users.view'], True),
        ('users.delete', 'Delete users', ['users.view'], True),
    ]},
    {'key': 'roles', 'label': 'Roles & permissions', 'description': 'Who can do what.', 'permissions': [
        ('roles.view', 'View roles & permissions', [], False),
        ('roles.manage', 'Create / edit / delete roles, assign roles, set user overrides', ['roles.view'], True),
    ]},
    {'key': 'settings', 'label': 'Settings', 'description': 'System configuration.', 'permissions': [
        ('settings.stages', 'Manage lead stages', [], False),
        ('settings.custom_fields', 'Manage custom fields', [], False),
        ('settings.workflows', 'Manage workflows', [], False),
        ('settings.integrations', 'Manage integrations', [], True),
    ]},
]

SCOPES = [
    {'key': 'all', 'label': 'All leads', 'description': 'Every lead in the CRM.'},
    {'key': 'team', 'label': 'Team leads', 'description': 'Leads assigned to them, leads in one of their campaigns, and leads they created that are still unassigned.'},
    {'key': 'own', 'label': 'Own leads', 'description': 'Leads assigned to them and leads they created that are still unassigned.'},
    {'key': 'none', 'label': 'No leads', 'description': 'No access to lead data.'},
]
SCOPE_KEYS = [s['key'] for s in SCOPES]

ALL_CODES = [p[0] for module in CATALOG for p in module['permissions']]
CODE_ORDER = {code: i for i, code in enumerate(ALL_CODES)}
REQUIRES = {p[0]: list(p[2]) for module in CATALOG for p in module['permissions']}

# Stage kinds (LeadStage.kind)
EXIT_KINDS = ('lost', 'next_intake', 'domestic')   # reason required; reps' exit moves always allowed
CLOSED_KINDS = ('lost', 'next_intake')             # follow-ups blocked without leads.view_closed


def catalog_payload():
    return {
        'modules': [{
            'key': m['key'], 'label': m['label'], 'description': m['description'],
            'permissions': [{'code': code, 'label': label, 'description': label, 'danger': danger, 'requires': list(req)}
                            for code, label, req, danger in m['permissions']],
        } for m in CATALOG],
        'scopes': [dict(s) for s in SCOPES],
    }


class UnknownPermission(ValueError):
    def __init__(self, codes):
        self.codes = sorted(codes)
        super().__init__(f"Unknown permission code(s): {', '.join(self.codes)}")


def sort_codes(codes):
    return sorted(set(codes), key=lambda c: CODE_ORDER.get(c, 10 ** 6))


def validate_codes(codes):
    if not isinstance(codes, (list, tuple, set)) or not all(isinstance(c, str) for c in codes):
        raise UnknownPermission(['<not a list of strings>'])
    unknown = set(codes) - set(ALL_CODES)
    if unknown:
        raise UnknownPermission(unknown)
    return list(codes)


def with_requirements(codes):
    """Add every (transitively) required code. Returns a sorted list."""
    result, pending = set(), list(codes)
    while pending:
        code = pending.pop()
        if code in result:
            continue
        result.add(code)
        pending.extend(REQUIRES.get(code, []))
    return sort_codes(result)


def without_dependents(codes, removed):
    """Remove ``removed`` and every code that (transitively) requires one of them."""
    result = set(codes) - set(removed)
    changed = True
    while changed:
        changed = False
        for code in list(result):
            if any(req not in result for req in REQUIRES.get(code, [])):
                result.discard(code)
                changed = True
    return sort_codes(result)


def normalize_overrides(value):
    if value in (None, ''):
        value = {}
    if not isinstance(value, dict) or set(value) - {'grant', 'revoke'}:
        raise UnknownPermission(['<overrides must be {"grant": [...], "revoke": [...]}>'])
    grant = with_requirements(validate_codes(value.get('grant') or []))
    revoke = sort_codes(validate_codes(value.get('revoke') or []))
    grant = [c for c in grant if c not in revoke]
    return {'grant': grant, 'revoke': revoke}


# ── Resolution ───────────────────────────────────────────────────────────────

def _load_profile(user):
    from .models import Role, UserProfile
    profile = UserProfile.objects.select_related('role').filter(user_id=user.pk).first()
    if profile is None:
        role = Role.objects.filter(key='admin' if user.is_superuser else 'agent').first()
        if role is None:
            return None
        profile, _ = UserProfile.objects.get_or_create(user=user, defaults={'role': role})
    return profile


def resolve(user, profile=None, include_inactive=False):
    """Compute the effective permission breakdown for ``user`` (no caching). ``profile`` may
    be passed in when it was just loaded (e.g. select_related in a list). A deactivated user
    has no permissions, unless ``include_inactive`` (for showing what they would have)."""
    empty = {'role': None, 'from_role': [], 'granted': [], 'revoked': [], 'permissions': [], 'lead_scope': 'none'}
    if user is None or not getattr(user, 'is_authenticated', False):
        return empty
    if not user.is_active and not include_inactive:
        return empty
    if profile is None:
        profile = _load_profile(user)
    role = profile.role if profile else None
    if user.is_superuser or (role is not None and role.is_locked):
        return {'role': role, 'profile': profile, 'from_role': list(ALL_CODES), 'granted': [], 'revoked': [],
                'permissions': list(ALL_CODES), 'lead_scope': 'all'}
    if role is None:
        return empty
    overrides = profile.permission_overrides or {}
    from_role = sort_codes(c for c in (role.permissions or []) if c in REQUIRES)
    grant = [c for c in overrides.get('grant', []) if c in REQUIRES]
    revoke = [c for c in overrides.get('revoke', []) if c in REQUIRES]
    combined = (set(from_role) | set(grant)) - set(revoke)
    effective = without_dependents(combined, [])
    return {
        'role': role,
        'profile': profile,
        'from_role': from_role,
        'granted': sort_codes(c for c in grant if c not in from_role),
        'revoked': sort_codes(c for c in revoke if c in from_role or c in grant),
        'permissions': effective,
        'lead_scope': role.lead_scope if role.lead_scope in SCOPE_KEYS else 'none',
    }


def _cached(user):
    data = getattr(user, '_rbac_cache', None)
    if data is None:
        data = resolve(user)
        data['permission_set'] = frozenset(data['permissions'])
        try:
            user._rbac_cache = data
        except AttributeError:
            pass
    return data


def breakdown(user):
    """The cached (per request) breakdown for a signed-in user: role, permissions, scope..."""
    return _cached(user)


def reset_request_cache(user):
    if user is not None and hasattr(user, '_rbac_cache'):
        try:
            del user._rbac_cache
        except AttributeError:
            pass


def effective_permissions(user):
    return list(_cached(user)['permissions']) if user is not None else []


def lead_scope(user):
    return _cached(user)['lead_scope'] if user is not None else 'none'


def has_perm(user, code):
    if user is None or not getattr(user, 'is_authenticated', False):
        return False
    return code in _cached(user)['permission_set']


def has_any(user, codes):
    return any(has_perm(user, c) for c in codes)


def has_all(user, codes):
    return all(has_perm(user, c) for c in codes)


# ── Lead data scope ──────────────────────────────────────────────────────────

def team_scope_q(user, prefix=''):
    """Assigned to them, in one of their campaigns (subquery, no duplicate rows), or created by
    them and still unassigned."""
    from .models import Campaign
    my_campaigns = Campaign.objects.filter(assigned_users=user).values('pk')
    return own_scope_q(user, prefix) | Q(**{f'{prefix}campaign__in': my_campaigns})


def own_scope_q(user, prefix=''):
    return (Q(**{f'{prefix}assigned_to': user})
            | Q(**{f'{prefix}created_by': user, f'{prefix}assigned_to__isnull': True}))


def lead_scope_q(user, prefix=''):
    scope = lead_scope(user)
    if scope == 'all':
        return Q()
    if scope == 'team':
        return team_scope_q(user, prefix)
    if scope == 'own':
        return own_scope_q(user, prefix)
    return Q(**{f'{prefix}pk__in': []})


def can_work_on_lead(user, lead):
    if lead is None:
        return False
    scope = lead_scope(user)
    if scope == 'all':
        return True
    if scope == 'none':
        return False
    if lead.assigned_to_id == user.id:
        return True
    if lead.assigned_to_id is None and lead.created_by_id == user.id:
        return True
    if scope == 'team':
        return bool(lead.campaign_id and lead.campaign.assigned_users.filter(pk=user.pk).exists())
    return False


def stage_kind(stage):
    return stage.kind if stage is not None else None


# ── Guard rails ──────────────────────────────────────────────────────────────

def role_managers_remaining():
    """Number of active users whose effective permissions include roles.manage (superusers
    count). Two queries, whatever the number of users."""
    from django.contrib.auth.models import User
    from .models import UserProfile
    count = User.objects.filter(is_active=True, is_superuser=True).count()
    profiles = (UserProfile.objects.select_related('role', 'user')
                .filter(user__is_active=True, user__is_superuser=False))
    for profile in profiles:
        if 'roles.manage' in resolve(profile.user, profile=profile)['permissions']:
            count += 1
    return count


def assert_role_manager_remains():
    from rest_framework.exceptions import ValidationError
    if role_managers_remaining() < 1:
        raise ValidationError({'detail': 'This change would leave no active user who can manage roles. '
                                         'Keep at least one active user with "roles.manage".'})


def log_rbac(actor, action, target_type, target, label, changes=None):
    from .models import RoleAuditLog
    RoleAuditLog.objects.create(
        actor=actor if getattr(actor, 'is_authenticated', False) else None,
        action=action, target_type=target_type,
        target_id=getattr(target, 'pk', target), target_label=str(label)[:255],
        changes=changes or {},
    )


def diff_codes(old, new):
    return {'added': sort_codes(set(new) - set(old)), 'removed': sort_codes(set(old) - set(new))}
