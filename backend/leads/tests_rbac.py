"""Tests for roles & permissions (RBAC) and stage kinds.

Run:  python manage.py test leads
"""
import importlib
from datetime import timedelta

from django.contrib.auth.models import User
from django.core.cache import cache
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from . import rbac
from .models import (
    Campaign, InternalTask, Lead, LeadAuditLog, Reminder, Role, RoleAuditLog, UserProfile,
)
from .tests import CRMTestCase, make_user, reason_id
from .urls import router

seed_migration = importlib.import_module('leads.migrations.0030_seed_roles_and_stage_kinds')


def set_overrides(user, grant=(), revoke=()):
    UserProfile.objects.filter(user=user).update(
        permission_overrides=rbac.normalize_overrides({'grant': list(grant), 'revoke': list(revoke)}))


class CatalogTests(CRMTestCase):
    def test_catalog_shape_and_access(self):
        r = self.as_user(self.marketer).get('/api/rbac/catalog/')
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual([s['key'] for s in body['scopes']], ['all', 'team', 'own', 'created', 'none'])
        codes = [p['code'] for m in body['modules'] for p in m['permissions']]
        self.assertEqual(len(codes), len(set(codes)))
        self.assertEqual(codes, rbac.ALL_CODES)
        self.assertIn('leads.skip_stage_rules', codes)
        perm = next(p for m in body['modules'] for p in m['permissions'] if p['code'] == 'reports.lost')
        self.assertEqual(set(perm), {'code', 'label', 'description', 'danger', 'requires'})
        self.assertEqual(perm['requires'], ['leads.view_closed'])
        self.assertTrue(next(p for m in body['modules'] for p in m['permissions'] if p['code'] == 'leads.delete')['danger'])
        for module in body['modules']:
            self.assertEqual(set(module), {'key', 'label', 'description', 'permissions'})
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get('/api/rbac/catalog/').status_code, 401)

    def test_requirements_are_known_codes(self):
        for code, reqs in rbac.REQUIRES.items():
            for req in reqs:
                self.assertIn(req, rbac.REQUIRES, code)

    def test_every_viewset_action_is_in_its_perm_map(self):
        for prefix, viewset, _basename in router.registry:
            actions = {'list', 'retrieve', 'create', 'update', 'partial_update', 'destroy'}
            actions = {a for a in actions if hasattr(viewset, a)}
            actions |= {a.__name__ for a in viewset.get_extra_actions()
                        if not a.kwargs.get('permission_classes')}  # download: signed-link view
            missing = actions - set(getattr(viewset, 'perm_map', {}))
            self.assertFalse(missing, f'{prefix}: {missing}')


class SeededRoleTests(CRMTestCase):
    EXPECTED_SCOPES = {'admin': 'all', 'manager': 'all', 'sales': 'team', 'agent': 'team',
                       'marketer': 'created', 'developer': 'all',
                       # added in Phase 1 (migration 0033)
                       'paperwork': 'all', 'finance': 'none', 'b2b_partner': 'none', 'student': 'none'}

    def test_seeded_roles(self):
        roles = {r.key: r for r in Role.objects.all()}
        self.assertEqual(set(roles), set(self.EXPECTED_SCOPES))
        for key, scope in self.EXPECTED_SCOPES.items():
            self.assertEqual(roles[key].lead_scope, scope, key)
            self.assertEqual(roles[key].is_system, key != 'developer', key)
            self.assertEqual(roles[key].is_locked, key == 'admin', key)
            perms = roles[key].permissions
            self.assertEqual(rbac.with_requirements(perms), rbac.sort_codes(perms), f'{key} not closed under requires')
            self.assertFalse(set(perms) - set(rbac.ALL_CODES), key)
        self.assertEqual(roles['sales'].permissions, roles['agent'].permissions)
        self.assertEqual(sorted(roles['admin'].permissions), sorted(rbac.ALL_CODES))
        manager = set(roles['manager'].permissions)
        self.assertFalse(manager & {'roles.manage', 'roles.view', 'users.create', 'users.edit', 'users.delete',
                                    'settings.stages', 'settings.integrations', 'campaigns.edit'})
        self.assertTrue({'leads.delete', 'leads.assign', 'leads.export', 'leads.import', 'leads.skip_stage_rules',
                         'leads.view_closed', 'tasks.view_all', 'tasks.daily_sync', 'audit.view'} <= manager)
        for key in ('marketer', 'developer'):
            self.assertNotIn('leads.view_contact', roles[key].permissions)
            self.assertFalse({'leads.edit', 'leads.change_stage', 'leads.delete'} & set(roles[key].permissions))
        self.assertIn('leads.create', roles['marketer'].permissions)  # Phase 2: marketers add leads
        self.assertNotIn('leads.create', roles['developer'].permissions)

    def test_endpoint_access_per_role(self):
        users = {'admin': self.admin, 'manager': self.manager, 'sales': self.sales1,
                 'agent': make_user('agent1', 'agent'), 'marketer': self.marketer,
                 'developer': make_user('dev1', 'developer')}
        A, M, S, G, K, D = 'admin', 'manager', 'sales', 'agent', 'marketer', 'developer'
        everyone = {A, M, S, G, K, D}
        reps_up = {A, M, S, G}
        cases = [
            ('get', '/api/leads/', everyone),
            ('post', '/api/leads/', reps_up | {K}),
            ('delete', 'LEAD', {A, M}),
            ('post', '/api/leads/bulk_import/', {A, M}),
            ('post', '/api/leads/bulk_delete/', {A, M}),
            ('get', '/api/leads/export_csv/', {A, M}),
            ('get', '/api/leads/marketer_analytics/', {A, M, K}),
            ('get', '/api/leads/pipeline_stats/', everyone),
            ('get', '/api/activities/', {A, M, S, G, D}),
            ('get', '/api/reminders/', reps_up),
            ('get', '/api/documents/', reps_up),
            ('get', '/api/call-records/', reps_up),
            ('get', '/api/internal-tasks/', everyone),
            ('get', '/api/campaigns/', everyone),
            ('post', '/api/campaigns/', {A}),
            ('get', '/api/stages/', everyone),
            ('post', '/api/stages/', {A}),
            ('get', '/api/custom-fields/', everyone),
            ('get', '/api/integrations/', {A}),
            ('get', '/api/workflows/', {A}),
            ('get', '/api/workflow-logs/', {A, M, D}),
            ('get', '/api/users/', everyone),
            ('post', '/api/users/', {A}),
            ('get', '/api/roles/', {A}),
            ('get', '/api/rbac/matrix/', {A}),
            ('get', '/api/rbac/audit/', {A}),
            ('get', '/api/rbac/catalog/', everyone),
        ]
        bodies = {
            '/api/leads/': lambda n: {'name': 'N', 'phone': f'97{n:08d}', 'stage': self.st['New Lead'].id},
            '/api/leads/bulk_import/': lambda n: {'leads': [{'name': 'I', 'phone': f'96{n:08d}'}]},
            '/api/leads/bulk_delete/': lambda n: {'ids': [999999]},
            '/api/campaigns/': lambda n: {'name': f'C{n}', 'status': 'active', 'assigned_users': []},
            '/api/stages/': lambda n: {'name': f'S{n}', 'order': 50 + n},
            '/api/users/': lambda n: {'username': f'u{n}', 'password': 'Sup3r-Secret-99', 'role': 'sales'},
        }
        n = 0
        for method, url, allowed in cases:
            for key, user in users.items():
                n += 1
                with self.subTest(method=method, url=url, role=key):
                    target = url
                    if url == 'LEAD':
                        target = f'/api/leads/{self.make_lead("Del", f"98{n:08d}").id}/'
                    body = bodies.get(url, lambda _n: {})(n) if method == 'post' else None
                    r = getattr(self.as_user(user), method)(target, body, format='json')
                    if key in allowed:
                        self.assertLess(r.status_code, 300, r.content[:300])
                    else:
                        self.assertEqual(r.status_code, 403, r.content[:300])

    def test_migration_stage_kind_mapping(self):
        class S:
            def __init__(self, name, probability=50):
                self.name, self.probability = name, probability
        cases = {'Closed Lost': 'lost', 'Next Intake': 'next_intake', 'Domestic': 'domestic',
                 'Closed Won': 'won', 'Enrolled': 'open', 'New Lead': 'open'}
        for name, kind in cases.items():
            self.assertEqual(seed_migration.stage_kind(S(name)), kind, name)
        self.assertEqual(seed_migration.stage_kind(S('Enrolled', 100)), 'won')
        self.assertEqual(seed_migration.stage_kind(S('Lost (100)', 100)), 'lost')


class RoleApiTests(CRMTestCase):
    def test_create_normalises_and_audits(self):
        c = self.as_user(self.admin)
        r = c.post('/api/roles/', {'name': 'Lost Recovery Team', 'lead_scope': 'own', 'color': '#123456',
                                   'permissions': ['reports.lost']}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual(body['key'], 'lost-recovery-team')
        self.assertEqual(body['permissions'], ['leads.view', 'leads.view_closed', 'reports.lost'])
        self.assertEqual((body['is_system'], body['is_locked'], body['user_count']), (False, False, 0))
        for field in ('id', 'key', 'name', 'description', 'color', 'is_system', 'is_locked', 'lead_scope',
                      'permissions', 'user_count', 'created_at', 'updated_at'):
            self.assertIn(field, body)
        log = RoleAuditLog.objects.get(action='role_created')
        self.assertEqual((log.actor, log.target_type, log.target_id), (self.admin, 'role', body['id']))
        self.assertEqual(log.changes['added'], body['permissions'])
        # same name → 400; unknown code → 400; bad scope → 400
        self.assertEqual(c.post('/api/roles/', {'name': 'Lost Recovery Team'}, format='json').status_code, 400)
        r = c.post('/api/roles/', {'name': 'X', 'permissions': ['leads.fly']}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('leads.fly', str(r.json()))
        self.assertEqual(c.post('/api/roles/', {'name': 'Y', 'lead_scope': 'galaxy'}, format='json').status_code, 400)
        self.assertEqual(c.post('/api/roles/', {'name': 'Z', 'color': 'red'}, format='json').status_code, 400)

    def test_update_key_read_only_and_audit(self):
        role = Role.objects.create(key='temp', name='Temp', permissions=['leads.view'])
        c = self.as_user(self.admin)
        r = c.patch(f'/api/roles/{role.id}/', {'key': 'hacked', 'name': 'Temporary', 'permissions': ['leads.edit_deal_value']}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['key'], 'temp')
        self.assertEqual(r.json()['permissions'], ['leads.view', 'leads.edit', 'leads.edit_deal_value'])
        log = RoleAuditLog.objects.get(action='role_updated', target_id=role.id)
        self.assertEqual(log.changes['added'], ['leads.edit', 'leads.edit_deal_value'])
        self.assertEqual(log.changes['fields'], {'name': ['Temp', 'Temporary']})

    def test_admin_role_is_locked(self):
        admin_role = Role.objects.get(key='admin')
        c = self.as_user(self.admin)
        for body in ({'name': 'Boss'}, {'permissions': ['leads.view']}, {'lead_scope': 'own'}):
            r = c.patch(f'/api/roles/{admin_role.id}/', body, format='json')
            self.assertEqual(r.status_code, 400)
            self.assertIn('locked', r.json()['detail'])
        self.assertEqual(c.delete(f'/api/roles/{admin_role.id}/').status_code, 400)
        admin_role.refresh_from_db()
        self.assertEqual(admin_role.name, 'Administrator')

    def test_system_roles_cannot_be_deleted(self):
        role = Role.objects.get(key='marketer')
        r = self.as_user(self.admin).delete(f'/api/roles/{role.id}/')
        self.assertEqual(r.status_code, 400)
        self.assertTrue(Role.objects.filter(pk=role.pk).exists())
        # developer is not a system role: deletable once empty
        dev = Role.objects.get(key='developer')
        self.assertEqual(self.as_user(self.admin).delete(f'/api/roles/{dev.id}/').status_code, 204)

    def test_delete_with_users_needs_reassign(self):
        role = Role.objects.create(key='temp', name='Temp', permissions=['leads.view'], lead_scope='own')
        u1, u2 = make_user('t1', 'temp'), make_user('t2', 'temp')
        c = self.as_user(self.admin)
        r = c.delete(f'/api/roles/{role.id}/')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['user_count'], 2)
        self.assertIn('detail', r.json())
        self.assertEqual(c.delete(f'/api/roles/{role.id}/?reassign_to={role.id}').status_code, 400)
        self.assertEqual(c.delete(f'/api/roles/{role.id}/?reassign_to=99999').status_code, 400)
        sales = Role.objects.get(key='sales')
        self.assertEqual(c.delete(f'/api/roles/{role.id}/?reassign_to={sales.id}').status_code, 204)
        self.assertFalse(Role.objects.filter(pk=role.pk).exists())
        self.assertEqual(set(UserProfile.objects.filter(user__in=[u1, u2]).values_list('role__key', flat=True)), {'sales'})
        log = RoleAuditLog.objects.get(action='role_deleted')
        self.assertEqual((log.target_label, log.changes['user_count']), ('Temp', 2))
        self.assertEqual(RoleAuditLog.objects.filter(action='role_assigned').count(), 2)

    def test_clone_users_and_assign(self):
        c = self.as_user(self.admin)
        admin_role = Role.objects.get(key='admin')
        r = c.post(f'/api/roles/{admin_role.id}/clone/', {'name': 'Deputy'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        clone = r.json()
        self.assertEqual((clone['is_locked'], clone['is_system'], clone['lead_scope']), (False, False, 'all'))
        self.assertEqual(sorted(clone['permissions']), sorted(rbac.ALL_CODES))
        self.assertEqual(c.post(f'/api/roles/{admin_role.id}/clone/', {'name': 'Deputy'}, format='json').status_code, 400)
        self.assertTrue(RoleAuditLog.objects.filter(action='role_cloned', target_id=clone['id']).exists())

        r = c.post(f"/api/roles/{clone['id']}/assign/", {'user_ids': [self.sales1.id, self.sales2.id]}, format='json')
        self.assertEqual(r.json(), {'assigned': 2})
        users = c.get(f"/api/roles/{clone['id']}/users/").json()
        self.assertEqual({u['username'] for u in users}, {'sales1', 'sales2'})
        self.assertEqual(set(users[0]), {'id', 'username', 'first_name', 'last_name', 'is_active'})
        self.assertEqual(c.get('/api/roles/').json()[-1]['user_count'], 2)
        # assigning yourself is refused; unknown ids are refused
        self.assertEqual(c.post(f"/api/roles/{clone['id']}/assign/", {'user_ids': [self.admin.id]}, format='json').status_code, 400)
        self.assertEqual(c.post(f"/api/roles/{clone['id']}/assign/", {'user_ids': [424242]}, format='json').status_code, 400)
        self.assertEqual(c.post(f"/api/roles/{clone['id']}/assign/", {'user_ids': 'x'}, format='json').status_code, 400)

    def test_non_managers_cannot_change_roles(self):
        role = Role.objects.get(key='sales')
        for user in (self.manager, self.sales1):
            c = self.as_user(user)
            self.assertEqual(c.get('/api/roles/').status_code, 403)
            self.assertEqual(c.post('/api/roles/', {'name': 'X'}, format='json').status_code, 403)
            self.assertEqual(c.patch(f'/api/roles/{role.id}/', {'name': 'X'}, format='json').status_code, 403)
            self.assertEqual(c.post(f'/api/roles/{role.id}/assign/', {'user_ids': [user.id]}, format='json').status_code, 403)
        viewer = make_user('viewer', 'sales', grant=['roles.view'])
        c = self.as_user(viewer)
        self.assertEqual(c.get('/api/roles/').status_code, 200)
        self.assertEqual(c.get('/api/rbac/matrix/').status_code, 200)
        self.assertEqual(c.patch('/api/rbac/matrix/', {'changes': [{'role_id': role.id, 'code': 'leads.delete', 'granted': True}]}, format='json').status_code, 403)
        self.assertEqual(c.post('/api/roles/', {'name': 'X'}, format='json').status_code, 403)


class GuardRailTests(CRMTestCase):
    def test_no_self_lockout(self):
        c = self.as_user(self.admin)
        sales = Role.objects.get(key='sales')
        for body in ({'role_id': sales.id}, {'role': 'sales'}, {'is_active': False},
                     {'permission_overrides': {'revoke': ['roles.manage']}}):
            r = c.patch(f'/api/users/{self.admin.id}/', body, format='json')
            self.assertEqual(r.status_code, 400, body)
        self.admin.profile.refresh_from_db()
        self.assertEqual(self.admin.profile.role.key, 'admin')
        # editing your own name is fine
        self.assertEqual(c.patch(f'/api/users/{self.admin.id}/', {'first_name': 'Big'}, format='json').status_code, 200)

    def test_last_role_manager_is_kept(self):
        User.objects.filter(pk=self.superuser.pk).update(is_active=False)
        Role.objects.create(key='security', name='Security', permissions=rbac.with_requirements(['roles.manage', 'users.edit']))
        sec = make_user('sec', 'security')
        security = Role.objects.get(key='security')
        c = self.as_user(sec)
        # sec deactivates the only admin: still one manager (sec) left
        self.assertEqual(c.patch(f'/api/users/{self.admin.id}/', {'is_active': False}, format='json').status_code, 200)
        self.assertTrue(RoleAuditLog.objects.filter(action='user_deactivated', target_id=self.admin.id).exists())
        # revoking roles.manage from sec's own role would leave nobody: refused, atomically
        before = list(security.permissions)
        r = c.patch('/api/rbac/matrix/', {'changes': [
            {'role_id': security.id, 'code': 'users.edit', 'granted': False},
            {'role_id': security.id, 'code': 'roles.manage', 'granted': False}]}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('roles.manage', r.json()['detail'])
        security.refresh_from_db()
        self.assertEqual(security.permissions, before)
        self.assertFalse(RoleAuditLog.objects.filter(action='role_updated').exists())
        r = c.patch(f'/api/roles/{security.id}/', {'permissions': ['users.view']}, format='json')
        self.assertEqual(r.status_code, 400)
        # reactivating the admin makes the change possible
        self.assertEqual(c.patch(f'/api/users/{self.admin.id}/', {'is_active': True}, format='json').status_code, 200)
        self.assertEqual(c.patch(f'/api/roles/{security.id}/', {'permissions': ['users.view']}, format='json').status_code, 200)

    def test_last_manager_cannot_be_deleted_or_demoted(self):
        User.objects.filter(pk=self.superuser.pk).update(is_active=False)
        Role.objects.create(key='security', name='Security', permissions=rbac.with_requirements(['roles.manage', 'users.delete', 'users.edit']))
        sec = make_user('sec', 'security')
        # the admin demotes sec: fine (admin remains)
        self.assertEqual(self.as_user(self.admin).patch(f'/api/users/{sec.id}/', {'role': 'sales'}, format='json').status_code, 200)
        UserProfile.objects.filter(user=sec).update(role=Role.objects.get(key='security'))
        User.objects.filter(pk=self.admin.pk).update(is_active=False)
        other = make_user('other', 'admin')
        User.objects.filter(pk=other.pk).update(is_active=False)
        # sec is the only manager: deleting them (by someone with users.delete) is refused
        deleter = make_user('deleter', 'sales', grant=['users.delete'])
        self.assertEqual(self.as_user(deleter).delete(f'/api/users/{sec.id}/').status_code, 400)
        self.assertTrue(User.objects.filter(pk=sec.pk).exists())


class OverrideTests(CRMTestCase):
    def test_grant_and_revoke(self):
        lead = self.make_lead(assigned_to=self.sales1, email='asha@example.com')
        set_overrides(self.sales1, grant=['leads.delete'])
        self.assertEqual(self.as_user(self.sales1).delete(f'/api/leads/{lead.id}/').status_code, 204)
        set_overrides(self.sales2, revoke=['leads.view'])
        me = self.as_user(self.sales2).get('/api/users/me/').json()
        self.assertFalse([p for p in me['permissions'] if p.startswith(('leads.', 'pipeline.', 'activities.', 'calls.'))])
        self.assertIn('tasks.view', me['permissions'])
        self.assertEqual(self.as_user(self.sales2).get('/api/leads/').status_code, 403)

    def test_effective_permissions_endpoint(self):
        set_overrides(self.sales1, grant=['leads.export'], revoke=['activities.delete'])
        r = self.as_user(self.admin).get(f'/api/users/{self.sales1.id}/effective_permissions/')
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body['role']['key'], 'sales')
        self.assertEqual(set(body['role']), {'id', 'key', 'name'})
        self.assertEqual(body['lead_scope'], 'team')
        self.assertEqual(body['granted'], ['leads.export'])
        self.assertEqual(body['revoked'], ['activities.delete'])
        self.assertIn('activities.delete', body['from_role'])
        self.assertIn('leads.export', body['permissions'])
        self.assertNotIn('activities.delete', body['permissions'])
        self.assertEqual(self.as_user(self.sales1).get(f'/api/users/{self.sales1.id}/effective_permissions/').status_code, 200)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/users/{self.sales2.id}/effective_permissions/').status_code, 403)

    def test_override_writes_validate_normalise_and_audit(self):
        c = self.as_user(self.admin)
        r = c.patch(f'/api/users/{self.sales1.id}/', {'permission_overrides': {'grant': ['tasks.daily_sync'], 'revoke': []}}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['permission_overrides']['grant'], ['tasks.view', 'tasks.view_all', 'tasks.daily_sync'])
        log = RoleAuditLog.objects.get(action='overrides_changed')
        self.assertEqual(log.changes['added'], ['tasks.view_all', 'tasks.daily_sync'])
        self.assertIn('grant', log.changes['fields'])
        self.assertEqual(c.patch(f'/api/users/{self.sales1.id}/', {'permission_overrides': {'grant': ['nope.x']}}, format='json').status_code, 400)
        self.assertEqual(c.patch(f'/api/users/{self.sales1.id}/', {'permission_overrides': ['x']}, format='json').status_code, 400)

    def test_writing_roles_needs_roles_manage(self):
        hr = make_user('hr', 'sales', grant=['users.edit'])
        c = self.as_user(hr)
        self.assertEqual(c.patch(f'/api/users/{self.sales2.id}/', {'first_name': 'Ok'}, format='json').status_code, 200)
        self.assertEqual(c.patch(f'/api/users/{self.sales2.id}/', {'role': 'manager'}, format='json').status_code, 403)
        self.assertEqual(c.patch(f'/api/users/{self.sales2.id}/', {'permission_overrides': {'grant': ['leads.delete']}}, format='json').status_code, 403)
        rm = make_user('rm', 'sales', grant=['roles.manage'])
        c = self.as_user(rm)
        manager = Role.objects.get(key='manager')
        r = c.patch(f'/api/users/{self.sales2.id}/', {'role_id': manager.id}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.json()['role'], r.json()['role_id'], r.json()['role_name']), ('manager', manager.id, 'Manager'))
        self.assertEqual(c.patch(f'/api/users/{self.sales2.id}/', {'first_name': 'No'}, format='json').status_code, 403)
        self.assertEqual(c.patch(f'/api/users/{self.sales2.id}/', {'role': 'ghost'}, format='json').status_code, 400)
        log = RoleAuditLog.objects.get(action='role_assigned')
        self.assertEqual(log.changes['fields']['role'], ['sales', 'manager'])


class ScopeTests(CRMTestCase):
    def setUp(self):
        self.camp = Campaign.objects.create(name='Meta')
        self.user = make_user('scoped', 'sales')
        self.camp.assigned_users.add(self.user)
        self.assigned = self.make_lead('Assigned', '9000000001', assigned_to=self.user)
        self.in_camp = self.make_lead('Camp', '9000000002', campaign=self.camp, assigned_to=self.sales2)
        self.created = self.make_lead('Created', '9000000003', created_by=self.user)
        self.created_taken = self.make_lead('Taken', '9000000004', created_by=self.user, assigned_to=self.sales2)
        self.other = self.make_lead('Other', '9000000005')

    def ids(self):
        r = self.as_user(self.user).get('/api/leads/?no_pagination=true')
        return {l['id'] for l in r.json()} if r.status_code == 200 else r.status_code

    def set_scope(self, scope):
        Role.objects.filter(key='sales').update(lead_scope=scope)

    def test_four_scopes(self):
        self.set_scope('all')
        self.assertEqual(self.ids(), {self.assigned.id, self.in_camp.id, self.created.id, self.created_taken.id, self.other.id})
        self.set_scope('team')
        self.assertEqual(self.ids(), {self.assigned.id, self.in_camp.id, self.created.id})
        self.set_scope('own')
        self.assertEqual(self.ids(), {self.assigned.id, self.created.id})
        self.assertEqual(self.as_user(self.user).get(f'/api/leads/{self.in_camp.id}/').status_code, 404)
        r = self.as_user(self.user).post('/api/activities/', {'lead': self.in_camp.id, 'activity_type': 'call', 'note': 'n'}, format='json')
        self.assertEqual(r.status_code, 403)
        self.set_scope('none')
        self.assertEqual(self.ids(), set())
        self.assertEqual(self.as_user(self.user).get('/api/users/me/').json()['lead_scope'], 'none')

    def test_scope_applies_to_child_records_and_stats(self):
        self.set_scope('own')
        Reminder.objects.create(lead=self.in_camp, user=self.sales2, scheduled_at=timezone.now() + timedelta(days=1))
        Reminder.objects.create(lead=self.assigned, user=self.user, scheduled_at=timezone.now() + timedelta(days=1))
        rows = self.as_user(self.user).get('/api/reminders/?no_pagination=true').json()
        self.assertEqual({r['lead'] for r in rows}, {self.assigned.id})
        stats = self.as_user(self.user).get('/api/leads/pipeline_stats/').json()
        self.assertEqual(sum(s['count'] for s in stats['stage_breakdown']), 2)


class MaskingTests(CRMTestCase):
    def setUp(self):
        self.lead = self.make_lead(assigned_to=self.sales1, email='asha@example.com')
        set_overrides(self.sales1, revoke=['leads.view_contact'])

    def test_masked_payload(self):
        body = self.as_user(self.sales1).get(f'/api/leads/{self.lead.id}/').json()
        self.assertEqual((body['phone'], body['email'], body['contact_masked']), ('••••••3210', 'a•••@example.com', True))
        body = self.as_user(self.admin).get(f'/api/leads/{self.lead.id}/').json()
        self.assertEqual((body['phone'], body['contact_masked']), ('9876543210', False))
        Lead.objects.filter(pk=self.lead.pk).update(created_by=self.marketer)  # marketers see the leads they added
        marketer_row = self.as_user(self.marketer).get('/api/leads/?no_pagination=true').json()[0]
        self.assertTrue(marketer_row['contact_masked'])

    def test_masked_values_never_written_back(self):
        c = self.as_user(self.sales1)
        r = c.patch(f'/api/leads/{self.lead.id}/', {'phone': '••••••3210', 'email': 'a•••@example.com', 'company': 'NewCo'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        r = c.patch(f'/api/leads/{self.lead.id}/', {'phone': '9123456789', 'email': 'x@y.com'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.lead.refresh_from_db()
        self.assertEqual((self.lead.phone, self.lead.email, self.lead.company), ('9876543210', 'asha@example.com', 'NewCo'))
        # a full user re-submitting a masked value does not overwrite either
        self.as_user(self.admin).patch(f'/api/leads/{self.lead.id}/', {'phone': '••••••3210'}, format='json')
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.phone, '9876543210')

    def test_masked_users_cannot_search_contact_or_export_it(self):
        c = self.as_user(self.sales1)
        self.assertEqual(c.get('/api/leads/?no_pagination=true&search=3210').json(), [])
        self.assertEqual(len(c.get('/api/leads/?no_pagination=true&search=Asha').json()), 1)
        set_overrides(self.manager, revoke=['leads.view_contact'])
        csv_body = self.as_user(self.manager).get('/api/leads/export_csv/').content.decode()
        self.assertNotIn('9876543210', csv_body)
        self.assertIn('3210', csv_body)


class StageRulePermissionTests(CRMTestCase):
    def setUp(self):
        self.lead = self.make_lead(assigned_to=self.sales1)

    def patch(self, user, **data):
        return self.as_user(user).patch(f'/api/leads/{self.lead.id}/', data, format='json')

    def test_skip_stage_rules_override(self):
        self.assertEqual(self.patch(self.sales1, stage=self.st['Follow-up'].id).status_code, 400)
        set_overrides(self.sales1, grant=['leads.skip_stage_rules'])
        self.assertEqual(self.patch(self.sales1, stage=self.st['Follow-up'].id).status_code, 200)  # no order, no evidence
        set_overrides(self.manager, revoke=['leads.skip_stage_rules', 'leads.view_closed'])
        self.assertEqual(self.patch(self.manager, stage=self.st['Contacted'].id).status_code, 400)  # needs evidence now

    def test_view_closed_override(self):
        lost = self.make_lead('Lost', '9000000002', stage='Closed Lost', lost_reason='x', assigned_to=self.sales1)
        ids = lambda u: {l['id'] for l in self.as_user(u).get('/api/leads/?no_pagination=true').json()}
        self.assertNotIn(lost.id, ids(self.sales1))
        self.assertIn(lost.id, ids(self.manager))
        set_overrides(self.manager, revoke=['leads.view_closed'])
        self.assertNotIn(lost.id, ids(self.manager))
        set_overrides(self.sales1, grant=['leads.view_closed'])
        self.assertIn(lost.id, ids(self.sales1))

    def test_change_stage_only_role_ignores_other_fields(self):
        Role.objects.create(key='mover', name='Mover', lead_scope='all',
                            permissions=['leads.view', 'leads.change_stage', 'leads.skip_stage_rules'])
        mover = make_user('mover', 'mover')
        r = self.patch(mover, stage=self.st['Contacted'].id, company='Ignored', name='Ignored')
        self.assertEqual(r.status_code, 200, r.content)
        self.lead.refresh_from_db()
        self.assertEqual((self.lead.stage, self.lead.name, self.lead.company), (self.st['Contacted'], 'Asha', None))
        editor = make_user('editor', 'sales', revoke=['leads.change_stage'])
        self.lead.assigned_to = editor
        self.lead.save()
        self.upload(editor, self.lead)
        self.patch(editor, stage=self.st['Qualified'].id, company='Kept')
        self.lead.refresh_from_db()
        self.assertEqual((self.lead.stage, self.lead.company), (self.st['Contacted'], 'Kept'))

    def test_renamed_stages_keep_their_rules(self):
        LeadStage = self.st['Closed Lost'].__class__
        LeadStage.objects.filter(pk=self.st['Closed Lost'].pk).update(name='Dropped out')
        LeadStage.objects.filter(pk=self.st['Contacted'].pk).update(name='Lost contact (retry)')
        self.upload(self.sales1, self.lead)
        # an "open" stage whose name says lost: normal sequential move, no reason needed
        self.assertEqual(self.patch(self.sales1, stage=self.st['Contacted'].id).status_code, 200)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{self.lead.id}/').json()['stage_kind'], 'open')
        # the renamed lost stage still needs a reason and hides the lead from reps
        self.upload(self.sales1, self.lead)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Closed Lost'].id).status_code, 400)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Closed Lost'].id, lost_reason_ref=reason_id()).status_code, 200)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{self.lead.id}/').status_code, 404)
        archived = {l['id'] for l in self.as_user(self.admin).get('/api/leads/?no_pagination=true&archived=true').json()}
        self.assertIn(self.lead.id, archived)

    def test_won_kind_drives_win_rate(self):
        self.make_lead('W', '9000000002', stage='Closed Won')
        self.st['Closed Won'].__class__.objects.filter(pk=self.st['Closed Won'].pk).update(name='Enrolled', probability=90)
        stats = self.as_user(self.admin).get('/api/leads/pipeline_stats/').json()
        self.assertEqual(stats['won_leads_count'], 1)

    def test_stage_kind_is_writable_with_settings_stages(self):
        stage = self.st['Domestic']
        r = self.as_user(self.admin).patch(f'/api/stages/{stage.id}/', {'kind': 'lost'}, format='json')
        self.assertEqual((r.status_code, r.json()['kind']), (200, 'lost'))
        self.assertEqual(self.as_user(self.admin).patch(f'/api/stages/{stage.id}/', {'kind': 'bogus'}, format='json').status_code, 400)
        self.assertEqual(self.as_user(self.manager).patch(f'/api/stages/{stage.id}/', {'kind': 'open'}, format='json').status_code, 403)
        self.assertIn('kind', self.as_user(self.sales1).get('/api/stages/').json()[0])


class MatrixAndAuditTests(CRMTestCase):
    def test_matrix_get(self):
        body = self.as_user(self.admin).get('/api/rbac/matrix/').json()
        self.assertEqual(set(body), {'roles', 'grants'})
        self.assertEqual(set(body['roles'][0]), {'id', 'key', 'name', 'color', 'is_locked'})
        admin_id = Role.objects.get(key='admin').id
        self.assertEqual(set(body['grants']), set(rbac.ALL_CODES))
        self.assertTrue(all(admin_id in ids for ids in body['grants'].values()))

    def test_matrix_patch(self):
        sales = Role.objects.get(key='sales')
        c = self.as_user(self.admin)
        r = c.patch('/api/rbac/matrix/', {'changes': [
            {'role_id': sales.id, 'code': 'reports.lost', 'granted': True},
            {'role_id': sales.id, 'code': 'activities.view', 'granted': False}]}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        sales.refresh_from_db()
        self.assertIn('leads.view_closed', sales.permissions)  # requirement added
        self.assertFalse({'activities.view', 'activities.create', 'activities.delete'} & set(sales.permissions))  # dependents removed
        self.assertIn(sales.id, r.json()['grants']['reports.lost'])
        log = RoleAuditLog.objects.get(action='role_updated', target_id=sales.id)
        self.assertEqual(set(log.changes['added']), {'leads.view_closed', 'reports.lost'})
        # atomic: one bad change → nothing applied
        before = list(sales.permissions)
        r = c.patch('/api/rbac/matrix/', {'changes': [
            {'role_id': sales.id, 'code': 'leads.delete', 'granted': True},
            {'role_id': sales.id, 'code': 'leads.teleport', 'granted': True}]}, format='json')
        self.assertEqual(r.status_code, 400)
        sales.refresh_from_db()
        self.assertEqual(sales.permissions, before)
        admin_role = Role.objects.get(key='admin')
        r = c.patch('/api/rbac/matrix/', {'changes': [{'role_id': admin_role.id, 'code': 'leads.delete', 'granted': False}]}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(c.patch('/api/rbac/matrix/', {'changes': []}, format='json').status_code, 400)

    def test_audit_endpoint(self):
        c = self.as_user(self.admin)
        role = c.post('/api/roles/', {'name': 'Temp'}, format='json').json()
        c.patch(f"/api/roles/{role['id']}/", {'color': '#000000'}, format='json')
        c.patch(f'/api/users/{self.sales1.id}/', {'is_active': False}, format='json')
        body = c.get('/api/rbac/audit/').json()
        self.assertEqual(set(body), {'count', 'next', 'previous', 'results'})
        self.assertEqual(body['count'], 3)
        first = body['results'][0]
        self.assertEqual(set(first), {'id', 'actor', 'action', 'target_type', 'target_id', 'target_label', 'changes', 'created_at'})
        self.assertEqual(first['actor'], {'id': self.admin.id, 'username': 'boss'})
        self.assertEqual(first['action'], 'user_deactivated')
        self.assertEqual(first['changes']['fields']['is_active'], [True, False])
        rows = c.get(f"/api/rbac/audit/?target_type=role&target_id={role['id']}").json()['results']
        self.assertEqual([r['action'] for r in rows], ['role_updated', 'role_created'])
        self.assertEqual(rows[0]['changes']['fields'], {'color': ['#64748b', '#000000']})
        self.assertEqual(c.get('/api/rbac/audit/?target_id=x').status_code, 400)
        self.assertEqual(self.as_user(self.manager).get('/api/rbac/audit/').status_code, 403)


class AccountTests(CRMTestCase):
    def test_deactivated_user_cannot_log_in(self):
        cache.clear()
        self.client.force_authenticate(None)
        self.assertEqual(self.client.post('/api/token/', {'username': 'sales1', 'password': 'pass12345'}, format='json').status_code, 200)
        token = self.client.post('/api/token/', {'username': 'sales1', 'password': 'pass12345'}, format='json').json()['access']
        self.assertEqual(self.as_user(self.admin).patch(f'/api/users/{self.sales1.id}/', {'is_active': False}, format='json').status_code, 200)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.post('/api/token/', {'username': 'sales1', 'password': 'pass12345'}, format='json').status_code, 401)
        self.assertEqual(self.client.get('/api/users/me/', HTTP_AUTHORIZATION=f'Bearer {token}').status_code, 401)
        cache.clear()

    def test_activation_needs_users_edit(self):
        self.assertEqual(self.as_user(self.manager).patch(f'/api/users/{self.sales1.id}/', {'is_active': False}, format='json').status_code, 403)
        rm = make_user('rm', 'sales', grant=['roles.manage'])
        self.assertEqual(self.as_user(rm).patch(f'/api/users/{self.sales2.id}/', {'is_active': False}, format='json').status_code, 403)

    def test_users_me(self):
        me = self.as_user(self.sales1).get('/api/users/me/').json()
        self.assertEqual(me['permissions'], rbac.with_requirements(Role.objects.get(key='sales').permissions))
        self.assertIsInstance(me['permissions'], list)
        self.assertEqual((me['role'], me['role_name'], me['lead_scope'], me['is_superuser']), ('sales', 'Sales Rep', 'team', False))
        self.assertTrue(me['role_color'].startswith('#'))
        self.assertNotIn('is_lst_agent', me)
        root = self.as_user(self.superuser).get('/api/users/me/').json()
        self.assertEqual((root['is_superuser'], root['lead_scope']), (True, 'all'))
        self.assertEqual(sorted(root['permissions']), sorted(rbac.ALL_CODES))

    def test_superuser_with_any_role_has_everything(self):
        UserProfile.objects.filter(user=self.superuser).update(role=Role.objects.get(key='marketer'))
        self.assertEqual(self.as_user(self.superuser).delete(f'/api/leads/{self.make_lead().id}/').status_code, 204)


class ContractTests(CRMTestCase):
    def test_stage_kind_in_lead_and_reminder_payloads(self):
        lead = self.make_lead(stage='Next Intake', lost_reason='x', assigned_to=self.manager)
        Reminder.objects.create(lead=lead, user=self.manager, scheduled_at=timezone.now() + timedelta(days=1))
        self.assertEqual(self.as_user(self.manager).get(f'/api/leads/{lead.id}/').json()['stage_kind'], 'next_intake')
        rows = self.as_user(self.manager).get('/api/reminders/?no_pagination=true').json()
        self.assertEqual(rows[0]['lead_stage_kind'], 'next_intake')

    def test_changing_campaign_needs_leads_assign(self):
        lead = self.make_lead(assigned_to=self.sales1)
        camp = Campaign.objects.create(name='Meta')
        url = f'/api/leads/{lead.id}/'
        # Reps (no leads.assign) can edit the lead but not move it to another campaign
        self.assertEqual(self.as_user(self.sales1).patch(url, {'campaign': camp.id}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.sales1).patch(url, {'company': 'Same campaign is fine'}, format='json').status_code, 200)
        # Managers keep the ability they had before RBAC
        self.assertEqual(self.as_user(self.manager).patch(url, {'campaign': camp.id}, format='json').status_code, 200)
        set_overrides(self.sales1, grant=['leads.assign'])
        self.assertEqual(self.as_user(self.sales1).patch(url, {'campaign': None}, format='json').status_code, 200)
        self.assertEqual(self.as_user(self.admin).patch(url, {'campaign': None}, format='json').status_code, 200)

    def test_export_needs_leads_export(self):
        self.assertEqual(self.as_user(self.sales1).get('/api/leads/export_csv/').status_code, 403)
        set_overrides(self.sales1, grant=['leads.export'])
        self.assertEqual(self.as_user(self.sales1).get('/api/leads/export_csv/').status_code, 200)

    def test_user_list_access_and_fields(self):
        Role.objects.create(key='viewer', name='Viewer', permissions=['dashboard.view'])
        plain = make_user('plain', 'viewer')
        self.assertEqual(self.as_user(plain).get('/api/users/').status_code, 403)
        self.assertEqual(self.as_user(plain).get(f'/api/users/{self.admin.id}/').status_code, 403)
        self.assertEqual(self.as_user(plain).get(f'/api/users/{plain.id}/').status_code, 200)
        set_overrides(plain, grant=['leads.assign'])
        rows = {u['id']: u for u in self.as_user(plain).get('/api/users/').json()}
        row = rows[self.sales1.id]
        for field in ('id', 'username', 'first_name', 'last_name', 'role_name', 'role_color'):
            self.assertIn(field, row)
        for field in ('email', 'effective_permissions', 'permission_overrides'):
            self.assertNotIn(field, row)
        set_overrides(plain, grant=['users.view'])
        row = {u['id']: u for u in self.as_user(plain).get('/api/users/').json()}[self.sales1.id]
        self.assertEqual(row['email'], 'sales1@example.com')
        self.assertIn('leads.view', row['effective_permissions'])
        self.assertEqual(row['permission_overrides'], {'grant': [], 'revoke': []})
        self.assertEqual(row['lead_scope'], 'team')

    def test_tasks_assign_others(self):
        set_overrides(self.sales1, revoke=['tasks.assign_others'])
        c = self.as_user(self.sales1)
        r = c.post('/api/internal-tasks/', {'title': 'x', 'assigned_to': self.sales2.id, 'due_date': self.future()}, format='json')
        self.assertEqual(r.status_code, 403)
        r = c.post('/api/internal-tasks/', {'title': 'x', 'assigned_to': self.sales1.id, 'due_date': self.future()}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(InternalTask.objects.count(), 1)

    def test_user_list_query_count_is_flat(self):
        def count():
            with CaptureQueriesContext(connection) as ctx:
                self.as_user(self.admin).get('/api/users/')
            return len(ctx.captured_queries)
        small = count()
        for i in range(10):
            make_user(f'bulk{i}', 'sales')
        self.assertEqual(count(), small)

    def test_audit_entries_survive_actor_deletion(self):
        temp = make_user('tempadmin', 'admin')
        self.as_user(temp).post('/api/roles/', {'name': 'Temp'}, format='json')
        self.as_user(self.admin).delete(f'/api/users/{temp.id}/')
        row = self.as_user(self.admin).get('/api/rbac/audit/').json()['results'][-1]
        self.assertIsNone(row['actor'])
        self.assertEqual(LeadAuditLog.objects.count(), 0)
