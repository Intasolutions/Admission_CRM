"""DRF permission classes for the CRM, driven by the permission catalog in leads/rbac.py.

Every view uses ``HasPerm`` with a ``perm_map`` of ``{action: requirement}``:
  * a code string               — the user needs that permission
  * a list of codes             — the user needs all of them
  * ``AnyOf('a', 'b')``         — the user needs at least one
  * ``None`` / ``AUTHENTICATED`` — any signed-in, active user
Actions missing from the map are refused (fail closed).
"""
from rest_framework import permissions

from .rbac import (  # noqa: F401  (re-exported helpers)
    has_perm, has_any, has_all, is_admin, is_external, lead_scope, lead_scope_q, can_work_on_lead, effective_permissions,
    reset_request_cache, EXIT_KINDS, CLOSED_KINDS,
)

AUTHENTICATED = None


class AnyOf:
    def __init__(self, *codes):
        self.codes = codes

    def check(self, user):
        return has_any(user, self.codes)

    def __repr__(self):
        return f"AnyOf{self.codes}"


def requirement_met(user, requirement):
    if requirement is None:
        return True
    if isinstance(requirement, AnyOf):
        return requirement.check(user)
    if isinstance(requirement, str):
        return has_perm(user, requirement)
    return has_all(user, requirement)


class HasPerm(permissions.BasePermission):
    message = 'You do not have permission to do this.'

    @staticmethod
    def _external_ok(view, action):
        """``allow_external`` is True (whole view) or a set of action names (e.g. {'me'})."""
        allowed = getattr(view, 'allow_external', False)
        if allowed is True:
            return True
        return bool(allowed) and action in allowed

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active):
            return False
        # Effective permissions are cached on the user for one request only
        if not getattr(request, '_rbac_fresh', False):
            reset_request_cache(user)
            request._rbac_fresh = True
        action = getattr(view, 'action', None)
        if action == 'metadata' or (action is None and request.method == 'OPTIONS'):
            return True
        if action is None and hasattr(view, 'action_map'):
            return True  # a viewset method with no action: the view answers 405, nothing runs

        # Outside users (B2B partners, students) only ever use their own portal APIs, which opt in
        # with `allow_external = True`. Every staff endpoint refuses them.
        if is_external(user) and not self._external_ok(view, action):
            self.message = 'This account can only use its own portal.'
            return False

        perm_map = getattr(view, 'perm_map', {})
        key = action if action is not None else request.method.lower()
        if key not in perm_map:
            return False
        return requirement_met(user, perm_map[key])
