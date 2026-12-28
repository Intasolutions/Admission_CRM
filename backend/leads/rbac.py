"""Roles & permissions: the permission catalog (single source of truth), lead data scopes,
effective-permission resolution and the role-management guard rails.

Effective permissions of a user = (role permissions ∪ override grants) − override revokes,
minus any code whose requirements are no longer met. Superusers and the locked `admin`
role always have every permission and scope `all`. Results are cached on the user object
for the duration of one request (see ``reset_request_cache``).
"""
from django.db.models import Q

# ── Catalog ──────────────────────────────────────────────────────────────────
# Shown to admins on the Roles & Permissions page, so labels and descriptions are plain
# language written from the point of view of the person who has the permission.
# (code, label, description, requires, danger)
CATALOG = [
    {'key': 'dashboard', 'label': 'Dashboard', 'description': 'The home screen with key numbers.', 'permissions': [
        ('dashboard.view', 'See the dashboard', 'Open the home screen with lead counts, follow-ups and charts.', [], False),
    ]},
    {'key': 'leads', 'label': 'Leads', 'description': 'Student enquiries and everything recorded about them.', 'permissions': [
        ('leads.view', 'See leads', "Open the leads list and lead pages. Which leads they see is set by the role's lead access.", [], False),
        ('leads.create', 'Add new leads', 'Create a lead by hand.', ['leads.view'], False),
        ('leads.edit', 'Edit lead details', "Change a lead's name, course, place and other details.", ['leads.view'], False),
        ('leads.delete', 'Delete leads', 'Permanently remove a lead and its history.', ['leads.view'], True),
        ('leads.assign', 'Assign leads to people', 'Choose or change who handles a lead, and move a lead to another campaign.', ['leads.view'], False),
        ('leads.change_stage', 'Move leads to another stage', "Update a lead's stage, for example from New to Contacted.", ['leads.view'], False),
        ('leads.skip_stage_rules', 'Skip stage rules', 'Move a lead to any stage without following the stage order or uploading proof first.', ['leads.change_stage'], True),
        ('leads.change_pipeline', 'Move a lead to another pipeline', "Move a lead from one pipeline to another (its stage changes to one of the new pipeline's stages). The reason is saved in the lead's history. Not possible once the seat is converted.", ['leads.change_stage'], True),
        ('leads.edit_deal_value', 'Change the fee amount', 'Edit the fee or deal amount recorded for a lead.', ['leads.edit'], False),
        ('leads.view_contact', 'See phone numbers and emails', 'Without this, contact details are partly hidden (like ••••••1234) and calling or WhatsApp is not available.', ['leads.view'], False),
        ('leads.view_closed', 'Work on lost and next-intake leads', 'See leads marked Lost, Next intake or Domestic, and bring them back into the pipeline.', ['leads.view'], False),
        ('leads.bulk_actions', 'Update many leads at once', 'Select several leads and change their stage or owner together.', ['leads.view'], False),
        ('leads.import', 'Import leads', 'Bring in leads from a spreadsheet or Google Sheets.', ['leads.create'], False),
        ('leads.export', 'Download leads', 'Save the lead list as a spreadsheet file.', ['leads.view'], True),
    ]},
    {'key': 'pipeline', 'label': 'Pipeline', 'description': 'The board that shows leads grouped by stage.', 'permissions': [
        ('pipeline.view', 'See the pipeline board', 'Open the board view of leads grouped by stage.', ['leads.view'], False),
    ]},
    {'key': 'activities', 'label': 'Notes & history', 'description': 'Notes and the record of what happened with each lead.', 'permissions': [
        ('activities.view', "See a lead's history", 'Read notes and past actions on a lead.', ['leads.view'], False),
        ('activities.create', 'Add notes', 'Write notes and record what was done with a lead.', ['activities.view'], False),
        ('activities.delete', 'Delete notes', "Remove entries from a lead's history.", ['activities.view'], True),
    ]},
    {'key': 'reminders', 'label': 'Follow-ups', 'description': 'Reminders to contact a lead again.', 'permissions': [
        ('reminders.view', 'See follow-ups', 'See scheduled follow-ups and reminders.', ['leads.view'], False),
        ('reminders.manage', 'Schedule follow-ups', 'Create and change follow-up reminders.', ['reminders.view'], False),
        ('reminders.delete', 'Delete follow-ups', 'Remove scheduled follow-ups.', ['reminders.view'], False),
    ]},
    {'key': 'documents', 'label': 'Documents', 'description': 'Files attached to leads, including proof for stage changes.', 'permissions': [
        ('documents.view', 'See and download documents', 'Open files attached to a lead.', ['leads.view'], False),
        ('documents.upload', 'Upload documents', 'Attach files such as certificates or call screenshots.', ['documents.view'], False),
        ('documents.delete', 'Delete documents', 'Remove files attached to a lead.', ['documents.view'], True),
        ('documents.view_certificates', 'See 10th and 12th certificates', 'Open the 10th and 12th mark sheets. Without this, certificates are hidden from the document list.', ['documents.view'], False),
    ]},
    {'key': 'vault', 'label': 'Lost leads vault', 'description': 'The Admin-only place where Lost leads are kept and audited.', 'permissions': [
        ('vault.view', 'Open the lost leads vault', 'See every lost lead with its reason and proof.', ['leads.view', 'leads.view_closed'], True),
        ('vault.restore', 'Restore lost leads', 'Bring a lost lead back into the pipeline, with a written reason.', ['vault.view', 'leads.change_stage'], True),
    ]},
    {'key': 'calls', 'label': 'Calls', 'description': 'Records of phone calls with leads.', 'permissions': [
        ('calls.view', 'See call records', 'See logged calls and recordings.', ['leads.view'], False),
        ('calls.log', 'Log calls', 'Record a call made to a lead.', ['calls.view'], False),
        ('calls.delete', 'Edit or delete call records', 'Change or remove logged calls.', ['calls.view'], True),
    ]},
    {'key': 'tasks', 'label': 'Team tasks', 'description': 'To-dos between team members.', 'permissions': [
        ('tasks.view', 'See their own tasks', 'See tasks given to them or created by them.', [], False),
        ('tasks.view_all', "See everyone's tasks", "See the whole team's tasks and workload.", ['tasks.view'], False),
        ('tasks.create', 'Create tasks', 'Add new tasks.', ['tasks.view'], False),
        ('tasks.assign_others', 'Give tasks to other people', 'Without this, they can only create tasks for themselves.', ['tasks.create'], False),
        ('tasks.edit', 'Update tasks', 'Change the status, notes and due date of tasks.', ['tasks.view'], False),
        ('tasks.delete', 'Delete tasks', 'Remove tasks.', ['tasks.view'], False),
        ('tasks.daily_sync', 'Run the daily task sync', "Move the whole team's unfinished tasks to the next day.", ['tasks.view_all'], False),
    ]},
    {'key': 'campaigns', 'label': 'Campaigns', 'description': 'Marketing campaigns and the people working on them.', 'permissions': [
        ('campaigns.view', 'See campaigns', 'Open the campaigns page.', [], False),
        ('campaigns.create', 'Create campaigns', 'Start a new campaign.', ['campaigns.view'], False),
        ('campaigns.edit', 'Edit campaigns', 'Change campaign details, budget and team members.', ['campaigns.view'], False),
        ('campaigns.delete', 'Delete campaigns', 'Remove a campaign.', ['campaigns.view'], True),
    ]},
    {'key': 'reports', 'label': 'Reports', 'description': 'Reports, rankings and analytics.', 'permissions': [
        ('reports.view', 'See reports', 'Open reports with stage, source and counsellor rankings.', [], False),
        ('reports.marketing', 'See marketing analytics', 'Open the marketing dashboard (age, place and qualification of leads).', [], False),
        ('reports.lost', 'See the lost & next-intake report', 'Open the report of lost and next-intake leads.', ['leads.view_closed'], False),
    ]},
    {'key': 'incentives', 'label': 'Incentives', 'description': 'Commission amounts, how they are split, and who earns what.', 'permissions': [
        ('incentives.view_own', 'See their own earnings', 'Open My earnings: what they are owed and what was paid.', [], False),
        ('incentives.view_all', "See everyone's incentives", 'See every balance and the company master dashboard.', [], True),
        ('incentives.configure', 'Set course amounts and split percentages', 'Choose the commissionable amount per course and how it is shared.', [], True),
        ('incentives.allocate', 'Decide who earns shared commissions', 'When several people worked a lead, choose who gets the Sales and Paperwork shares.', ['leads.view'], True),
    ]},
    {'key': 'students', 'label': 'Student portal', 'description': 'Student logins and the end of the admission journey.', 'permissions': [
        ('students.manage', 'Create student logins', "Give a student a login for the student portal (their phone number + a password).", ['leads.view'], False),
        ('students.confirm_class_start', 'Confirm that classes have started', 'Close a converted admission with proof that the student started classes. Locks the lead for everyone but Admin.', ['leads.view', 'leads.change_stage'], True),
    ]},
    {'key': 'targets', 'label': 'Sales targets', 'description': 'What each sales person is expected to reach (calls, follow-ups, hand-overs).', 'permissions': [
        ('targets.manage', 'Set sales targets', 'Choose the daily, weekly or monthly targets shown to sales people in the mobile app.', [], False),
        ('calllists.manage', 'Make call lists', 'Give a sales person a named list of leads to call, and follow its progress.', ['leads.view'], False),
    ]},
    {'key': 'catalog', 'label': 'Course catalog and website', 'description': 'Colleges, courses, fees and brochures shown on the public website.', 'permissions': [
        ('catalog.manage', 'Manage colleges, courses and brochures', 'Create, edit, publish and archive what the public website shows.', [], True),
    ]},
    {'key': 'admissions', 'label': 'Admissions and fees', 'description': 'Admitting students, the fee agreed and the money received.', 'permissions': [
        ('admissions.create', 'Admit students', 'Record an admission: batch, fee, first payment and admission number.', ['leads.view'], False),
        ('admissions.discount', 'Change the fee', 'Admit at a fee other than the course fee (a reason is required).', ['admissions.create'], True),
        ('fees.collect', 'Collect fees', 'Record further payments, see fee balances and cancel a wrong payment.', [], True),
    ]},
    {'key': 'finance', 'label': 'Finance', 'description': 'Paying commissions.', 'permissions': [
        ('finance.settle', 'Settle (mark paid) incentives', 'Pay a person and reset their payable balance to zero. Recorded permanently.', ['incentives.view_all'], True),
        ('finance.view_ledger', 'See the settlement ledger', 'Open the permanent record of every payment and download statements.', [], False),
    ]},
    {'key': 'audit', 'label': 'Change history', 'description': 'Records of who changed what.', 'permissions': [
        ('audit.view', 'See change history', 'See who changed what on a lead, and what automations did.', [], False),
    ]},
    {'key': 'users', 'label': 'Users', 'description': 'Staff accounts.', 'permissions': [
        ('users.view', 'See the user list', 'Open the users page.', [], False),
        ('users.create', 'Add users', 'Create accounts for new staff.', ['users.view'], False),
        ('users.edit', 'Edit users', 'Change user details, reset passwords, and turn accounts on or off.', ['users.view'], True),
        ('users.delete', 'Delete users', 'Remove staff accounts.', ['users.view'], True),
    ]},
    {'key': 'roles', 'label': 'Roles & access', 'description': 'Who can do what in the CRM.', 'permissions': [
        ('roles.view', 'See roles and access', 'Open this page without being able to change anything.', [], False),
        ('roles.manage', 'Manage roles and access', 'Create and change roles, give people roles, and set personal exceptions.', ['roles.view'], True),
    ]},
    {'key': 'settings', 'label': 'Settings', 'description': 'How the CRM is set up.', 'permissions': [
        ('settings.stages', 'Manage pipeline stages', 'Add, rename and reorder stages.', [], False),
        ('settings.lost_reasons', 'Manage lost reasons', 'Edit the standard list of reasons for marking a lead Lost.', [], False),
        ('settings.custom_fields', 'Manage custom fields', 'Add extra fields to lead records.', [], False),
        ('settings.workflows', 'Manage automations', 'Set up automatic actions, such as assigning or notifying.', [], False),
        ('settings.integrations', 'Manage integrations', 'Connect Google Sheets and other tools.', [], True),
    ]},
]

SCOPES = [
    {'key': 'all', 'label': 'All leads', 'description': 'Every lead in the CRM.'},
    {'key': 'team', 'label': "Their team's leads", 'description': 'Leads given to them, leads in campaigns they work on, and leads they added that nobody has taken yet.'},
    {'key': 'own', 'label': 'Only their own leads', 'description': 'Leads given to them, and leads they added that nobody has taken yet.'},
    {'key': 'created', 'label': 'Leads they added', 'description': 'Leads they added themselves (even after someone else takes them over) and leads in campaigns they work on.'},
    {'key': 'none', 'label': 'No leads', 'description': 'They cannot see any leads.'},
]
SCOPE_KEYS = [s['key'] for s in SCOPES]
PIPELINE_KEYS = ['all', 'sales', 'paperwork']
PIPELINES = [
    {'key': 'all', 'label': 'Every team', 'description': 'Leads in any stage, whichever team works them.'},
    {'key': 'sales', 'label': 'Sales team only', 'description': 'Only leads in the Sales stages. After a lead is handed to Paperwork they lose access to it.'},
    {'key': 'paperwork', 'label': 'Paperwork team only', 'description': 'Only leads in the Paperwork stages. They never see the Sales queue.'},
]

ALL_CODES = [p[0] for module in CATALOG for p in module['permissions']]
CODE_ORDER = {code: i for i, code in enumerate(ALL_CODES)}
REQUIRES = {p[0]: list(p[3]) for module in CATALOG for p in module['permissions']}

# Stage kinds (LeadStage.kind)
EXIT_KINDS = ('lost', 'next_intake', 'domestic')   # reason required; reps' exit moves always allowed
CLOSED_KINDS = ('lost', 'next_intake')             # follow-ups blocked without leads.view_closed


def catalog_payload():
    return {
        'modules': [{
            'key': m['key'], 'label': m['label'], 'description': m['description'],
            'permissions': [{'code': code, 'label': label, 'description': description, 'danger': danger,
                             'requires': list(req)}
                            for code, label, description, req, danger in m['permissions']],
        } for m in CATALOG],
        'scopes': [dict(s) for s in SCOPES],
        'pipelines': [dict(p) for p in PIPELINES],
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
    empty = {'role': None, 'from_role': [], 'granted': [], 'revoked': [], 'permissions': [], 'lead_scope': 'none',
             'pipeline_access': 'all', 'is_external': False, 'pipeline_ids': None}
    if user is None or not getattr(user, 'is_authenticated', False):
        return empty
    if not user.is_active and not include_inactive:
        return empty
    if profile is None:
        profile = _load_profile(user)
    role = profile.role if profile else None
    if user.is_superuser or (role is not None and role.is_locked):
        return {'role': role, 'profile': profile, 'from_role': list(ALL_CODES), 'granted': [], 'revoked': [],
                'permissions': list(ALL_CODES), 'lead_scope': 'all', 'pipeline_access': 'all',
                'is_external': False, 'pipeline_ids': None}
    if role is None:
        return empty
    overrides = profile.permission_overrides or {}
    from_role = sort_codes(c for c in (role.permissions or []) if c in REQUIRES)
    grant = [c for c in overrides.get('grant', []) if c in REQUIRES]
    revoke = [c for c in overrides.get('revoke', []) if c in REQUIRES]
    combined = (set(from_role) | set(grant)) - set(revoke)
    effective = without_dependents(combined, [])
    # Which pipelines they may work in: their own list, else the role's list, else every pipeline (None)
    own_pipelines = {p.pk for p in profile.pipelines.all()} if profile is not None else set()
    allowed = own_pipelines or {p.pk for p in role.pipelines.all()}
    return {
        'role': role,
        'profile': profile,
        'from_role': from_role,
        'granted': sort_codes(c for c in grant if c not in from_role),
        'revoked': sort_codes(c for c in revoke if c in from_role or c in grant),
        'permissions': effective,
        'lead_scope': role.lead_scope if role.lead_scope in SCOPE_KEYS else 'none',
        'pipeline_access': role.pipeline_access if role.pipeline_access in PIPELINE_KEYS else 'all',
        'is_external': bool(role.is_external),
        'pipeline_ids': frozenset(allowed) if allowed else None,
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


def pipeline_access(user):
    return _cached(user)['pipeline_access'] if user is not None else 'all'


def pipeline_ids(user):
    """The pipelines this person may work in: a set of ids, or None for every pipeline (Admin always)."""
    return _cached(user).get('pipeline_ids') if user is not None else None


def pipeline_allowed(user, pipeline):
    ids = pipeline_ids(user)
    return ids is None or getattr(pipeline, 'pk', pipeline) in ids


def is_external(user):
    return bool(user is not None and getattr(user, 'is_authenticated', False) and _cached(user)['is_external'])


def is_admin(user):
    """Superusers and holders of the locked Administrator role."""
    if user is None or not getattr(user, 'is_authenticated', False):
        return False
    if user.is_superuser:
        return True
    role = _cached(user).get('role')
    return bool(role is not None and role.is_locked)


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


def created_scope_q(user, prefix=''):
    """Leads they added (whoever works them now) or that belong to one of their campaigns."""
    from .models import Campaign
    my_campaigns = Campaign.objects.filter(assigned_users=user).values('pk')
    return Q(**{f'{prefix}created_by': user}) | Q(**{f'{prefix}campaign__in': my_campaigns})


def lead_scope_q(user, prefix=''):
    """THE single definition of "which leads may this user see". Every lead query (lists, search,
    pipeline, reports, exports, and child records such as documents, calls, activities and
    follow-ups via ``prefix='lead__'``) goes through here, so a rule added here cannot be bypassed:

    1. the role's lead access (all / team / own / none);
    2. Lost, Next-intake and Domestic leads only with ``leads.view_closed``;
    3. a Sales-only or Paperwork-only role never sees leads sitting in the other team's stages;
    4. a role or person limited to some pipelines never sees leads of the others (applied last).
    """
    scope = lead_scope(user)
    if scope == 'none':
        return Q(**{f'{prefix}pk__in': []})
    if scope == 'team':
        q = team_scope_q(user, prefix)
    elif scope == 'own':
        q = own_scope_q(user, prefix)
    elif scope == 'created':
        q = created_scope_q(user, prefix)
    else:
        q = Q()
    if not has_perm(user, 'leads.view_closed'):
        q &= ~Q(**{f'{prefix}stage__kind__in': EXIT_KINDS})
    access = pipeline_access(user)
    if access != 'all':
        q &= (Q(**{f'{prefix}stage__isnull': True})
              | Q(**{f'{prefix}stage__pipeline__in': [access, 'none']}))
    if access == 'sales' and scope in ('team', 'own'):
        # The shared Sales queue: nobody owns it yet, so every Sales user can see and claim it
        q |= (Q(**{f'{prefix}assigned_to__isnull': True, f'{prefix}stage__pipeline': 'sales'})
              & ~Q(**{f'{prefix}stage__kind__in': EXIT_KINDS}))
    allowed = pipeline_ids(user)
    if allowed is not None:
        # Last, so that nothing above (including the shared Sales queue) can show a lead of another pipeline
        q &= Q(**{f'{prefix}pipeline_id__in': sorted(allowed)})
    return q


def lead_is_visible(user, lead):
    """Python twin of the Lost and pipeline parts of ``lead_scope_q`` for one lead."""
    stage = lead.stage
    if stage is not None:
        if stage.kind in EXIT_KINDS and not has_perm(user, 'leads.view_closed'):
            return False
        access = pipeline_access(user)
        if access != 'all' and stage.pipeline not in (access, 'none'):
            return False
    return pipeline_allowed(user, lead.pipeline_id)


def can_work_on_lead(user, lead):
    if lead is None:
        return False
    scope = lead_scope(user)
    if scope == 'none' or not lead_is_visible(user, lead):
        return False
    if scope == 'all':
        return True
    if (pipeline_access(user) == 'sales' and scope in ('team', 'own') and lead.assigned_to_id is None
            and lead.stage is not None and lead.stage.pipeline == 'sales'):
        return True  # shared Sales queue
    if scope == 'created':
        return bool(lead.created_by_id == user.id
                    or (lead.campaign_id and lead.campaign.assigned_users.filter(pk=user.pk).exists()))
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
