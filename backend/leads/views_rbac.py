"""Roles & permissions API: catalog, roles CRUD (+ clone / users / assign), the role ×
permission matrix and the RBAC audit log. Guard rails live here and in leads/rbac.py:

* the locked ``admin`` role cannot be edited, renamed or deleted;
* system roles cannot be deleted; a custom role with users needs ``?reassign_to=<id>``;
* nobody changes their own role (self-lockout);
* at least one active user must keep ``roles.manage`` (checked inside the transaction, so a
  change that breaks it is rolled back with a 400);
* unknown permission codes are a 400; required codes are added automatically;
* every change writes a RoleAuditLog row.
"""
from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count
from django.utils.text import slugify
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from . import rbac
from .models import Role, RoleAuditLog, UserProfile
from .permissions import AUTHENTICATED, HasPerm
from .serializers import RoleSerializer

LOCKED_MESSAGE = 'The Administrator role is locked: it always has every permission and cannot be edited, renamed or deleted.'


def unique_role_key(name):
    base = (slugify(name) or 'role')[:56]
    key, n = base, 2
    while Role.objects.filter(key=key).exists():
        key = f'{base}-{n}'
        n += 1
    return key


def role_snapshot(role):
    return {'name': role.name, 'description': role.description, 'color': role.color,
            'lead_scope': role.lead_scope, 'pipeline_access': role.pipeline_access,
            'pipeline_ids': sorted(p.pk for p in role.pipelines.all()),
            'is_external': role.is_external, 'permissions': list(role.permissions or [])}


def changed_fields(before, after):
    return {k: [before[k], after[k]] for k in ('name', 'description', 'color', 'lead_scope', 'pipeline_access', 'pipeline_ids', 'is_external') if before[k] != after[k]}


class RoleViewSet(viewsets.ModelViewSet):
    serializer_class = RoleSerializer
    permission_classes = [HasPerm]
    pagination_class = None
    perm_map = {
        'list': 'roles.view', 'retrieve': 'roles.view', 'users': 'roles.view',
        'create': 'roles.manage', 'update': 'roles.manage', 'partial_update': 'roles.manage',
        'destroy': 'roles.manage', 'clone': 'roles.manage', 'assign': 'roles.manage',
    }

    def get_queryset(self):
        return Role.objects.annotate(user_total=Count('profiles')).prefetch_related('pipelines').order_by('id')

    # ── Create / update ─────────────────────────────────────────────────────
    def perform_create(self, serializer):
        data = serializer.validated_data
        key = data.get('key') or unique_role_key(data['name'])
        with transaction.atomic():
            role = serializer.save(key=key, created_by=self.request.user, is_system=False, is_locked=False,
                                   permissions=data.get('permissions', []))
            after = role_snapshot(role)
            rbac.log_rbac(self.request.user, 'role_created', 'role', role, role.name, {
                'added': rbac.sort_codes(after['permissions']), 'removed': [],
                'fields': {k: [None, after[k]] for k in ('name', 'description', 'color', 'lead_scope', 'pipeline_access', 'pipeline_ids', 'is_external')},
            })

    def perform_update(self, serializer):
        role = serializer.instance
        if role.is_locked:
            raise ValidationError({'detail': LOCKED_MESSAGE})
        before = role_snapshot(role)
        with transaction.atomic():
            role = serializer.save()
            after = role_snapshot(role)
            changes = {**rbac.diff_codes(before['permissions'], after['permissions']),
                       'fields': changed_fields(before, after)}
            if changes['added'] or changes['removed'] or changes['fields']:
                rbac.log_rbac(self.request.user, 'role_updated', 'role', role, role.name, changes)
                rbac.assert_role_manager_remains()

    # ── Delete (optionally moving the users to another role) ──────────────────
    def destroy(self, request, *args, **kwargs):
        role = self.get_object()
        if role.is_locked:
            raise ValidationError({'detail': LOCKED_MESSAGE})
        if role.is_system:
            raise ValidationError({'detail': f"'{role.name}' is a built-in role and cannot be deleted. You can edit its permissions instead."})
        user_count = role.profiles.count()
        target = None
        raw = request.query_params.get('reassign_to')
        if raw not in (None, ''):
            try:
                target = Role.objects.get(pk=int(raw))
            except (TypeError, ValueError, Role.DoesNotExist):
                raise ValidationError({'detail': 'reassign_to must be the id of an existing role.'})
            if target.pk == role.pk:
                raise ValidationError({'detail': 'Choose a different role to move the users to.'})
        if user_count and target is None:
            # A plain Response: ValidationError would turn user_count into a string
            return Response({
                'detail': f"{user_count} user(s) still have the role '{role.name}'. Pass ?reassign_to=<role id> to move them to another role first.",
                'user_count': user_count,
            }, status=status.HTTP_400_BAD_REQUEST)
        actor = request.user
        if target is not None and role.profiles.filter(user=actor).exists():
            raise ValidationError({'detail': 'You cannot delete the role you have yourself: that would change your own role.'})
        with transaction.atomic():
            moved = []
            if target is not None:
                for profile in role.profiles.select_related('user'):
                    profile.role = target
                    profile.save(update_fields=['role'])
                    moved.append(profile.user)
                    rbac.log_rbac(actor, 'role_assigned', 'user', profile.user, profile.user.username,
                                  {'fields': {'role': [role.key, target.key]}})
            rbac.log_rbac(actor, 'role_deleted', 'role', role, role.name, {
                'added': [], 'removed': rbac.sort_codes(role.permissions or []),
                'fields': {'name': [role.name, None]},
                'reassigned_to': {'id': target.pk, 'key': target.key, 'name': target.name} if target else None,
                'user_count': len(moved),
            })
            role.delete()
            rbac.assert_role_manager_remains()
        return Response(status=status.HTTP_204_NO_CONTENT)

    # ── Extra actions ─────────────────────────────────────────────────────────
    @action(detail=True, methods=['post'])
    def clone(self, request, pk=None):
        source = self.get_object()
        name = request.data.get('name') if isinstance(request.data, dict) else None
        name = str(name or '').strip() or f'{source.name} (copy)'
        if Role.objects.filter(name__iexact=name).exists():
            raise ValidationError({'name': 'A role with this name already exists.'})
        if len(name) > 100:
            raise ValidationError({'name': 'At most 100 characters.'})
        permissions = list(rbac.ALL_CODES) if source.is_locked else rbac.with_requirements(
            c for c in (source.permissions or []) if c in rbac.REQUIRES)
        with transaction.atomic():
            role = Role.objects.create(
                key=unique_role_key(name), name=name, description=source.description, color=source.color,
                lead_scope=source.lead_scope, pipeline_access=source.pipeline_access,
                is_external=source.is_external, permissions=permissions, is_system=False, is_locked=False,
                created_by=request.user)
            role.pipelines.set(source.pipelines.all())
            rbac.log_rbac(request.user, 'role_cloned', 'role', role, role.name, {
                'added': permissions, 'removed': [],
                'fields': {'name': [None, role.name]},
                'source': {'id': source.pk, 'key': source.key, 'name': source.name},
            })
        role.user_total = 0
        return Response(self.get_serializer(role).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['get'])
    def users(self, request, pk=None):
        role = self.get_object()
        users = User.objects.filter(profile__role=role).order_by('username')
        return Response([{'id': u.id, 'username': u.username, 'first_name': u.first_name,
                          'last_name': u.last_name, 'is_active': u.is_active} for u in users])

    @action(detail=True, methods=['post'])
    def assign(self, request, pk=None):
        role = self.get_object()
        raw = request.data.get('user_ids') if isinstance(request.data, dict) else None
        if not isinstance(raw, list) or not raw or any(isinstance(i, bool) for i in raw):
            raise ValidationError({'user_ids': 'Send a non-empty list of user ids.'})
        try:
            ids = list(dict.fromkeys(int(i) for i in raw))
        except (TypeError, ValueError):
            raise ValidationError({'user_ids': 'Every id must be a whole number.'})
        if request.user.pk in ids:
            raise ValidationError({'detail': 'You cannot change your own role.'})
        users = {u.pk: u for u in User.objects.filter(pk__in=ids).select_related('profile__role')}
        missing = [i for i in ids if i not in users]
        if missing:
            raise ValidationError({'user_ids': f"Unknown user id(s): {', '.join(map(str, missing))}."})
        assigned = 0
        with transaction.atomic():
            for uid in ids:
                user = users[uid]
                profile = UserProfile.objects.filter(user=user).select_related('role').first()
                if profile is None:
                    UserProfile.objects.create(user=user, role=role)
                    old_key = None
                elif profile.role_id == role.pk:
                    continue
                else:
                    old_key = profile.role.key
                    profile.role = role
                    profile.save(update_fields=['role'])
                assigned += 1
                rbac.log_rbac(request.user, 'role_assigned', 'user', user, user.username,
                              {'fields': {'role': [old_key, role.key]}})
            rbac.assert_role_manager_remains()
        return Response({'assigned': assigned})


class CatalogView(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': AUTHENTICATED}

    def get(self, request):
        return Response(rbac.catalog_payload())


class AuditPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = 'page_size'
    max_page_size = 200


class RoleAuditLogSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()

    class Meta:
        model = RoleAuditLog
        fields = ['id', 'actor', 'action', 'target_type', 'target_id', 'target_label', 'changes', 'created_at']

    def get_actor(self, obj):
        return {'id': obj.actor_id, 'username': obj.actor.username} if obj.actor_id else None


class RoleAuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = RoleAuditLogSerializer
    permission_classes = [HasPerm]
    pagination_class = AuditPagination
    perm_map = {'list': 'roles.view', 'retrieve': 'roles.view'}

    def get_queryset(self):
        queryset = RoleAuditLog.objects.select_related('actor').order_by('-created_at', '-id')
        params = self.request.query_params
        target_type = params.get('target_type')
        if target_type:
            if target_type not in ('role', 'user'):
                raise ValidationError({'target_type': "Use 'role' or 'user'."})
            queryset = queryset.filter(target_type=target_type)
        for name in ('target_id', 'actor'):
            raw = params.get(name)
            if raw not in (None, ''):
                try:
                    value = int(raw)
                except (TypeError, ValueError):
                    raise ValidationError({name: 'Must be a whole number.'})
                queryset = queryset.filter(**{'target_id' if name == 'target_id' else 'actor_id': value})
        if params.get('action'):
            queryset = queryset.filter(action=params['action'])
        return queryset


def matrix_payload():
    roles = list(Role.objects.order_by('id'))
    grants = {code: [] for code in rbac.ALL_CODES}
    for role in roles:
        codes = rbac.ALL_CODES if role.is_locked else [c for c in (role.permissions or []) if c in grants]
        for code in codes:
            grants[code].append(role.pk)
    return {
        'roles': [{'id': r.pk, 'key': r.key, 'name': r.name, 'color': r.color, 'is_locked': r.is_locked} for r in roles],
        'grants': grants,
    }


class MatrixView(APIView):
    """GET the role × permission matrix; PATCH applies a list of cell changes atomically
    (requirements are added on grant and dependents removed on revoke)."""
    permission_classes = [HasPerm]
    perm_map = {'get': 'roles.view', 'patch': 'roles.manage'}

    def get(self, request):
        return Response(matrix_payload())

    @transaction.atomic
    def patch(self, request):
        """All changes or none: any invalid change (or a broken guard rail) rolls back all."""
        changes = request.data.get('changes') if isinstance(request.data, dict) else None
        if not isinstance(changes, list) or not changes:
            raise ValidationError({'changes': 'Send a non-empty list of {"role_id", "code", "granted"}.'})
        role_ids = {c.get('role_id') for c in changes if isinstance(c, dict) and isinstance(c.get('role_id'), int)
                    and not isinstance(c.get('role_id'), bool)}
        roles = {r.pk: r for r in Role.objects.select_for_update().filter(pk__in=role_ids)}
        planned = {}
        for index, change in enumerate(changes):
            if not isinstance(change, dict):
                raise ValidationError({'changes': f'Change #{index + 1} must be an object.'})
            role = roles.get(change.get('role_id'))
            code, granted = change.get('code'), change.get('granted')
            if role is None:
                raise ValidationError({'changes': f"Change #{index + 1}: unknown role {change.get('role_id')!r}."})
            if code not in rbac.REQUIRES:
                raise ValidationError({'changes': f'Change #{index + 1}: unknown permission code {code!r}.'})
            if not isinstance(granted, bool):
                raise ValidationError({'changes': f'Change #{index + 1}: "granted" must be true or false.'})
            if role.is_locked:
                raise ValidationError({'detail': LOCKED_MESSAGE})
            current = planned.get(role.pk, rbac.sort_codes(c for c in (role.permissions or []) if c in rbac.REQUIRES))
            planned[role.pk] = rbac.with_requirements(current + [code]) if granted else rbac.without_dependents(current, [code])
        for role_id, new_codes in planned.items():
            role = roles[role_id]
            diff = rbac.diff_codes(role.permissions or [], new_codes)
            if not (diff['added'] or diff['removed']):
                continue
            role.permissions = new_codes
            role.save(update_fields=['permissions', 'updated_at'])
            rbac.log_rbac(request.user, 'role_updated', 'role', role, role.name, {**diff, 'fields': {}, 'via': 'matrix'})
        rbac.assert_role_manager_remains()
        return Response(matrix_payload())
