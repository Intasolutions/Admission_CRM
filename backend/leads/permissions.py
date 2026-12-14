"""Role helpers and DRF permission classes shared by all CRM endpoints.

Roles live on ``UserProfile.role``. A Django superuser is always treated as an admin,
even if their profile says otherwise or they have no profile.
"""
from django.db.models import Q
from rest_framework import permissions

SALES_ROLES = ('sales', 'agent')
MANAGER_ROLES = ('admin', 'manager')

# Stage names containing these words are "exit" stages with special rules.
EXIT_STAGE_WORDS = ('lost', 'intake', 'domestic')
# Leads in these stages are closed for regular reps (no follow-ups, hidden from them).
CLOSED_STAGE_WORDS = ('lost', 'intake')


def get_role(user):
    if not user or not user.is_authenticated:
        return None
    if user.is_superuser:
        return 'admin'
    profile = getattr(user, 'profile', None)
    return profile.role if profile else 'agent'


def is_admin(user):
    return get_role(user) == 'admin'


def is_admin_or_manager(user):
    return get_role(user) in MANAGER_ROLES


def is_sales_or_agent(user):
    return get_role(user) in SALES_ROLES


def is_marketer(user):
    return get_role(user) == 'marketer'


def is_lst_agent(user):
    """Lost-leads (LST) agent: set explicitly on the user's profile."""
    if not user or not user.is_authenticated:
        return False
    profile = getattr(user, 'profile', None)
    return bool(profile and profile.is_lst_agent)


def stage_name_q(words, prefix=''):
    q = Q()
    for word in words:
        q |= Q(**{f'{prefix}stage__name__icontains': word})
    return q


def stage_has_word(stage, words):
    name = (stage.name if stage else '').lower()
    return any(word in name for word in words)


def lead_work_scope_q(user, prefix=''):
    """Leads a non-admin user may work on: assigned to them, in one of their campaigns,
    or created by them and still waiting for an admin to assign.

    Campaign membership is a subquery (not a join), so querysets filtered with this never
    contain duplicate rows and need no .distinct(); counts and sums stay correct.
    """
    from .models import Campaign
    my_campaigns = Campaign.objects.filter(assigned_users=user).values('pk')
    return (
        Q(**{f'{prefix}assigned_to': user})
        | Q(**{f'{prefix}campaign__in': my_campaigns})
        | Q(**{f'{prefix}created_by': user, f'{prefix}assigned_to__isnull': True})
    )


def can_work_on_lead(user, lead):
    if is_admin_or_manager(user):
        return True
    if lead is None:
        return False
    if lead.assigned_to_id == user.id:
        return True
    if lead.assigned_to_id is None and lead.created_by_id == user.id:
        return True
    return bool(lead.campaign_id and lead.campaign.assigned_users.filter(pk=user.pk).exists())


class IsAdminRole(permissions.BasePermission):
    message = 'Only administrators can do this.'

    def has_permission(self, request, view):
        return is_admin(request.user)


class IsAdminOrManager(permissions.BasePermission):
    message = 'Only administrators and managers can do this.'

    def has_permission(self, request, view):
        return is_admin_or_manager(request.user)


class IsAdminOrReadOnly(permissions.BasePermission):
    """Any signed-in user can read; only admins can create, change or delete."""
    message = 'Only administrators can change this.'

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if request.method in permissions.SAFE_METHODS:
            return True
        return is_admin(request.user)


class LeadAccess(permissions.BasePermission):
    """Leads: admins/managers do everything, reps read and change the leads in their scope,
    marketers only read. Any other role has no lead access. Deleting is admin/manager only."""
    message = 'You do not have permission to do this.'

    def has_permission(self, request, view):
        role = get_role(request.user)
        if role in MANAGER_ROLES:
            return True
        if role == 'marketer':
            return request.method in permissions.SAFE_METHODS
        if role in SALES_ROLES:
            if getattr(view, 'action', None) == 'destroy':
                self.message = 'You do not have permission to delete leads.'
                return False
            return True
        return False


class ManagerCanModify(permissions.BasePermission):
    """Read/create for anyone allowed by the view; change and delete only for admins/managers.
    Used for evidence (documents, call recordings) so reps cannot remove or alter it."""
    message = 'Only administrators and managers can change or delete this.'

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if getattr(view, 'action', None) in ('update', 'partial_update', 'destroy'):
            return is_admin_or_manager(request.user)
        return True
