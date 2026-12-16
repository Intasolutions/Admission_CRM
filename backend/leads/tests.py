"""API tests for the CRM's business rules and permissions.

Run:  python manage.py test leads
"""
from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import resolve
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import (
    Lead, LeadStage, Reminder, Activity, LeadAuditLog, LeadDocument, UserProfile,
    Campaign, IntegrationSetting, CallRecord, Role, LostReason,
)
from .views import SheetImportView


LST_GRANT = ['leads.view_closed', 'reports.lost']


def reason_id(name='Not interested'):
    """A standard Lost reason (seeded by migration 0033). Marking Lost needs one from the list."""
    return LostReason.objects.get(name=name).id


def make_user(username, role, lst=False, grant=(), revoke=(), **extra):
    """A user with the given role key; ``lst`` = the old "LST agent" flag, now an override."""
    user = User.objects.create_user(username, f'{username}@example.com', 'pass12345', **extra)
    grants = list(grant) + (LST_GRANT if lst else [])
    from .rbac import normalize_overrides  # adds required codes, like the API does
    UserProfile.objects.update_or_create(user=user, defaults={
        'role': Role.objects.get(key=role),
        'permission_overrides': normalize_overrides({'grant': grants, 'revoke': list(revoke)})})
    return User.objects.select_related('profile__role').get(pk=user.pk)


class CRMTestCase(APITestCase):
    @classmethod
    def setUpTestData(cls):
        names = ['New Lead', 'Contacted', 'Qualified', 'Follow-up', 'Closed Won', 'Closed Lost', 'Next Intake', 'Domestic']
        kinds = {'Closed Won': 'won', 'Closed Lost': 'lost', 'Next Intake': 'next_intake', 'Domestic': 'domestic'}
        cls.st = {}
        for order, name in enumerate(names, start=1):
            cls.st[name] = LeadStage.objects.create(
                name=name, order=order, is_final=order >= 5, kind=kinds.get(name, 'open'),
                probability=100 if name == 'Closed Won' else 50)
        cls.superuser = User.objects.create_superuser('root', 'root@example.com', 'pass12345')
        cls.admin = make_user('boss', 'admin')
        cls.manager = make_user('mgr', 'manager')
        cls.sales1 = make_user('sales1', 'sales')
        cls.sales2 = make_user('sales2', 'sales')
        cls.lst = make_user('reviver', 'sales', lst=True)
        cls.marketer = make_user('mkt', 'marketer')

    def as_user(self, user):
        self.client.force_authenticate(user)
        return self.client

    def make_lead(self, name='Asha', phone='9876543210', stage='New Lead', **kw):
        return Lead.objects.create(name=name, phone=phone, stage=self.st[stage], **kw)

    def upload(self, user, lead, name='proof.png'):
        f = SimpleUploadedFile(name, b'fake-bytes', content_type='image/png')
        return self.as_user(user).post('/api/documents/', {'lead': lead.id, 'file': f, 'file_name': name, 'file_size': 10}, format='multipart')

    def future(self, days=1):
        return (timezone.now() + timedelta(days=days)).isoformat()


class UserAndRoleTests(CRMTestCase):
    def test_superuser_without_profile_is_reported_as_admin(self):
        UserProfile.objects.filter(user=self.superuser).delete()
        me = self.as_user(self.superuser).get('/api/users/me/').json()
        self.assertEqual(me['role'], 'admin')

    def test_new_users_get_profile_automatically(self):
        u = User.objects.create_user('plain', 'p@example.com', 'x')
        self.assertEqual(u.profile.role.key, 'agent')

    def test_admin_creates_user_with_role_and_lst_flag(self):
        r = self.as_user(self.admin).post('/api/users/', {
            'username': 'newrep', 'password': 'Passw0rd!x', 'email': 'n@example.com',
            'role': 'sales', 'permission_overrides': {'grant': ['leads.view_closed']}}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        profile = User.objects.get(username='newrep').profile
        self.assertEqual(profile.role.key, 'sales')
        # required codes are added on save (leads.view_closed requires leads.view)
        self.assertEqual(profile.permission_overrides, {'grant': ['leads.view', 'leads.view_closed'], 'revoke': []})
        self.assertIn('leads.view_closed', r.json()['effective_permissions'])

    def test_lst_is_an_explicit_flag_not_a_username_match(self):
        walsten = make_user('walsten', 'sales')
        self.assertNotIn('leads.view_closed', self.as_user(walsten).get('/api/users/me/').json()['permissions'])
        self.assertIn('leads.view_closed', self.as_user(self.lst).get('/api/users/me/').json()['permissions'])

    def test_non_admin_cannot_change_users(self):
        c = self.as_user(self.sales1)
        self.assertEqual(c.patch(f'/api/users/{self.sales1.id}/', {'role': 'admin'}, format='json').status_code, 403)
        self.assertEqual(c.patch(f'/api/users/{self.admin.id}/', {'password': 'hacked'}, format='json').status_code, 403)
        self.assertEqual(c.post('/api/users/', {'username': 'x', 'password': 'y'}, format='json').status_code, 403)
        self.assertEqual(c.delete(f'/api/users/{self.sales2.id}/').status_code, 403)
        self.sales1.profile.refresh_from_db()
        self.assertEqual(self.sales1.profile.role.key, 'sales')
        self.assertTrue(User.objects.get(pk=self.admin.pk).check_password('pass12345'))

    def test_everyone_can_list_users_for_pickers(self):
        self.assertEqual(self.as_user(self.sales1).get('/api/users/').status_code, 200)

    def test_admin_cannot_delete_self(self):
        self.assertEqual(self.as_user(self.admin).delete(f'/api/users/{self.admin.id}/').status_code, 400)


class AdminOnlySettingsTests(CRMTestCase):
    def test_settings_endpoints_are_read_only_for_non_admins(self):
        c = self.as_user(self.marketer)
        self.assertEqual(c.get('/api/stages/').status_code, 200)
        self.assertEqual(c.post('/api/stages/', {'name': 'Hacked', 'order': 99}, format='json').status_code, 403)
        self.assertEqual(c.post('/api/custom-fields/', {'label': 'X', 'name': 'x', 'field_type': 'text'}, format='json').status_code, 403)
        self.assertEqual(c.get('/api/campaigns/').status_code, 200)
        self.assertEqual(c.post('/api/campaigns/', {'name': 'C'}, format='json').status_code, 403)
        self.assertEqual(c.post('/api/workflows/', {'name': 'W', 'trigger_type': 'lead_created', 'action_type': 'create_task'}, format='json').status_code, 403)

    def test_integrations_hidden_from_non_admins(self):
        IntegrationSetting.objects.create(provider='sheets', is_connected=True, config_data={'import_token': 'secret'})
        self.assertEqual(self.as_user(self.sales1).get('/api/integrations/').status_code, 403)
        self.assertEqual(self.as_user(self.admin).get('/api/integrations/').status_code, 200)

    def test_admin_can_manage_settings(self):
        c = self.as_user(self.admin)
        self.assertEqual(c.post('/api/stages/', {'name': 'Visa', 'order': 20}, format='json').status_code, 201)
        r = c.post('/api/campaigns/', {'name': 'Walk-ins', 'status': 'active', 'assigned_users': []}, format='json')
        self.assertEqual(r.status_code, 201, r.content)  # campaign without team members is allowed

    def test_audit_log_delete_is_admin_only_and_list_is_scoped(self):
        lead = self.make_lead(assigned_to=self.sales1)
        other = self.make_lead('Other', '9000000002')
        log = LeadAuditLog.objects.create(lead=lead, action='Note')
        LeadAuditLog.objects.create(lead=other, action='Note')
        c = self.as_user(self.sales1)
        self.assertEqual(c.delete(f'/api/audit-logs/{log.id}/').status_code, 403)
        self.assertEqual({e['lead'] for e in c.get('/api/audit-logs/').json()}, {lead.id})
        self.assertEqual(c.post('/api/audit-logs/', {'lead': lead.id, 'action': 'x'}, format='json').status_code, 405)
        # deleting audit entries is superuser-only (the admin role is not enough)
        self.assertEqual(self.as_user(self.admin).delete(f'/api/audit-logs/{log.id}/').status_code, 403)
        self.assertEqual(self.as_user(self.superuser).delete(f'/api/audit-logs/{log.id}/').status_code, 204)

    def test_bulk_import_is_admin_or_manager_only(self):
        payload = {'leads': [{'name': 'Imp', 'phone': '9111111111'}]}
        self.assertEqual(self.as_user(self.sales1).post('/api/leads/bulk_import/', payload, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.manager).post('/api/leads/bulk_import/', payload, format='json').status_code, 200)


class LeadVisibilityTests(CRMTestCase):
    def ids(self, user, query=''):
        data = self.as_user(user).get('/api/leads/?no_pagination=true' + query).json()
        return {l['id'] for l in data}

    def test_role_scoping(self):
        camp = Campaign.objects.create(name='Meta')
        camp.assigned_users.add(self.sales2)
        mine = self.make_lead(assigned_to=self.sales1)
        camp_lead = self.make_lead('Camp', '9000000002', campaign=camp)
        demo = self.make_lead('Demo', '9000000003', age=19, place='Kochi')
        lost = self.make_lead('Lost', '9000000004', stage='Closed Lost', assigned_to=self.sales1, lost_reason='Budget')
        self.assertEqual(self.ids(self.sales1), {mine.id})
        self.assertEqual(self.ids(self.sales2), {camp_lead.id})
        # marketer: only leads they added or from their campaigns (BRD section 3), never closed ones
        self.assertEqual(self.ids(self.marketer), set())
        added = Lead.objects.create(name='Added', phone='9000000009', stage=self.st['New Lead'], created_by=self.marketer, assigned_to=self.sales1)
        self.assertEqual(self.ids(self.marketer), {added.id})
        self.assertEqual(self.ids(self.admin), {mine.id, camp_lead.id, demo.id, lost.id, added.id})

    def test_rep_keeps_access_to_own_lead_until_assigned(self):
        r = self.as_user(self.sales1).post('/api/leads/', {'name': 'Self', 'phone': '9000000001', 'stage': self.st['New Lead'].id, 'assigned_to': self.sales1.id}, format='json')
        self.assertEqual(r.status_code, 201)
        lead_id = r.json()['id']
        self.assertIsNone(r.json()['assigned_to'])  # still goes to admin for assignment
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{lead_id}/').status_code, 200)
        Lead.objects.filter(id=lead_id).update(assigned_to=self.sales2)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{lead_id}/').status_code, 404)

    def test_archive_filter_returns_only_exited_leads(self):
        active = self.make_lead(assigned_to=self.sales1)
        lost = self.make_lead('L', '9000000002', stage='Closed Lost', lost_reason='x')
        intake = self.make_lead('I', '9000000003', stage='Next Intake', lost_reason='x')
        won = self.make_lead('W', '9000000004', stage='Closed Won')
        archived = self.ids(self.admin, '&archived=true')
        self.assertEqual(archived, {lost.id, intake.id})
        self.assertEqual(self.ids(self.admin, '&only_final=true'), archived)
        self.assertNotIn(active.id, archived)
        self.assertNotIn(won.id, archived)


class StageRuleTests(CRMTestCase):
    def setUp(self):
        self.lead = self.make_lead(assigned_to=self.sales1)

    def patch(self, user, **data):
        return self.as_user(user).patch(f'/api/leads/{self.lead.id}/', data, format='json')

    def test_upload_required_before_stage_change_and_follow_up(self):
        self.assertEqual(self.patch(self.sales1, stage=self.st['Contacted'].id).status_code, 400)
        r = self.as_user(self.sales1).post('/api/reminders/', {'lead': self.lead.id, 'note': 'x', 'scheduled_at': self.future()}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.upload(self.sales1, self.lead).status_code, 201)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Contacted'].id).status_code, 200)
        # a new stage needs new evidence
        self.assertEqual(self.patch(self.sales1, stage=self.st['Qualified'].id).status_code, 400)

    def test_sequential_stages_for_reps(self):
        self.upload(self.sales1, self.lead)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Follow-up'].id).status_code, 400)
        self.assertEqual(self.patch(self.admin, stage=self.st['Follow-up'].id).status_code, 200)

    def test_empty_call_record_is_not_evidence(self):
        r = self.as_user(self.sales1).post('/api/call-records/', {'lead': self.lead.id, 'duration': 0}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Contacted'].id).status_code, 400)
        CallRecord.objects.create(lead=self.lead, user=self.sales1, recording_url='https://example.com/r.mp3')
        self.assertEqual(self.patch(self.sales1, stage=self.st['Contacted'].id).status_code, 200)

    def test_call_records_scoped_to_leads_user_works_on(self):
        r = self.as_user(self.sales2).post('/api/call-records/', {'lead': self.lead.id, 'duration': 5}, format='json')
        self.assertEqual(r.status_code, 403)
        CallRecord.objects.create(lead=self.lead, user=self.sales1)
        self.assertEqual(self.as_user(self.sales2).get(f'/api/call-records/?lead={self.lead.id}').json(), [])

    def test_stage_change_writes_one_audit_row_with_user(self):
        self.upload(self.sales1, self.lead)
        self.patch(self.sales1, stage=self.st['Contacted'].id)
        rows = LeadAuditLog.objects.filter(lead=self.lead, action='Stage Changed')
        self.assertEqual(rows.count(), 1)
        self.assertEqual(rows.first().user, self.sales1)
        self.assertTrue(Activity.objects.filter(lead=self.lead, note__contains='moved from New Lead to Contacted').exists())

    def test_lost_requires_reason_clears_follow_ups_and_hides_lead(self):
        self.upload(self.sales1, self.lead)
        Reminder.objects.create(lead=self.lead, user=self.sales1, scheduled_at=timezone.now() + timedelta(days=1))
        self.assertEqual(self.patch(self.sales1, stage=self.st['Closed Lost'].id).status_code, 400)
        self.assertEqual(self.patch(self.sales1, stage=self.st['Closed Lost'].id, lost_reason_ref=reason_id()).status_code, 200)
        self.assertFalse(Reminder.objects.filter(lead=self.lead, status='pending').exists())
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{self.lead.id}/').status_code, 404)

    def test_lst_agent_can_follow_up_and_revive_lost_lead(self):
        Lead.objects.filter(pk=self.lead.pk).update(stage=self.st['Closed Lost'], lost_reason='Budget', assigned_to=self.lst)
        c = self.as_user(self.lst)
        self.assertEqual(c.get(f'/api/leads/{self.lead.id}/').status_code, 200)
        r = c.post('/api/reminders/', {'lead': self.lead.id, 'note': 'revive', 'scheduled_at': self.future()}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.upload(self.lst, self.lead)
        self.assertEqual(c.patch(f'/api/leads/{self.lead.id}/', {'stage': self.st['New Lead'].id}, format='json').status_code, 200)

    def test_reps_cannot_complete_follow_ups_or_delete_leads(self):
        self.upload(self.sales1, self.lead)
        rem = self.as_user(self.sales1).post('/api/reminders/', {'lead': self.lead.id, 'note': 'x', 'scheduled_at': self.future()}, format='json').json()
        self.assertEqual(self.as_user(self.sales1).patch(f"/api/reminders/{rem['id']}/", {'status': 'completed'}, format='json').status_code, 400)
        self.assertEqual(self.as_user(self.sales1).delete(f'/api/leads/{self.lead.id}/').status_code, 403)


class LeadDataTests(CRMTestCase):
    def test_phone_normalised_and_duplicates_blocked(self):
        c = self.as_user(self.admin)
        r = c.post('/api/leads/', {'name': 'A', 'phone': '+91 98765-43210', 'stage': self.st['New Lead'].id}, format='json')
        self.assertEqual(r.json()['phone'], '9876543210')
        r = c.post('/api/leads/', {'name': 'B', 'phone': '09876543210', 'stage': self.st['New Lead'].id}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_lead_score_uses_single_formula(self):
        lead = self.make_lead(email='a@x.com', company='MBBS')
        self.assertEqual(lead.lead_score, 10 + 10 + 5 + 20)  # email, phone, company, stage probability 50
        lead.refresh_from_db()
        self.assertEqual(lead.lead_score, 45)

    def test_bulk_import_skip_and_notes(self):
        self.make_lead()
        rows = [{'name': 'Imp A', 'phone': '9111111111', 'import_note_1': 'Interested'},
                {'name': 'Imp A again', 'phone': '+91 9111111111'},
                {'name': 'Existing', 'phone': '9876543210'}]
        r = self.as_user(self.admin).post('/api/leads/bulk_import/', {'leads': rows, 'strategy': 'skip'}, format='json')
        self.assertEqual((r.json()['created'], r.json()['skipped']), (1, 2))
        imported = Lead.objects.get(name='Imp A')
        self.assertEqual(imported.created_by, self.admin)
        self.assertTrue(Activity.objects.filter(lead=imported, note='Stage 1: Interested').exists())

    def test_bulk_import_survives_sqlite_sequence_failure(self):
        """On PostgreSQL the sqlite_sequence table does not exist; import must still work."""
        from django.db.backends.utils import CursorWrapper
        from django.db import ProgrammingError
        original = CursorWrapper.execute

        def fake_execute(cursor, sql, params=None):
            if 'sqlite_sequence' in sql:
                raise ProgrammingError('relation "sqlite_sequence" does not exist')
            return original(cursor, sql, params)

        with mock.patch.object(CursorWrapper, 'execute', fake_execute):
            r = self.as_user(self.admin).post('/api/leads/bulk_import/', {'leads': [{'name': 'PG', 'phone': '9444444444'}]}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['created'], 1)


class SheetImportTests(CRMTestCase):
    def setUp(self):
        IntegrationSetting.objects.create(provider='sheets', is_connected=True,
                                          config_data={'import_token': 'tok123', 'default_stage_id': self.st['New Lead'].id})

    def post(self, payload, token='tok123'):
        self.client.force_authenticate(None)
        return self.client.post('/api/leads/sheet_import/', payload, format='json', HTTP_X_IMPORT_TOKEN=token)

    def test_url_reaches_import_view(self):
        self.assertIs(resolve('/api/leads/sheet_import/').func.view_class, SheetImportView)
        self.assertEqual(self.client.get('/api/leads/sheet_import/').status_code, 200)

    def test_token_required(self):
        self.assertEqual(self.post({'Name': 'X', 'Phone': '9333333333'}, token='bad').status_code, 401)

    def test_creates_lead_with_demographics_and_detects_duplicates(self):
        r = self.post({'Name': 'Sheet Lead', 'Phone': '9333333333', 'Age': '20', 'Qualification': 'Plus Two',
                       'District': 'Kollam', 'Feedback 1': 'Interested in MBBS'})
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(name='Sheet Lead')
        self.assertEqual((lead.age, lead.place, lead.qualification), (20, 'Kollam', 'Plus Two'))
        self.assertIsNone(lead.assigned_to)
        self.assertTrue(Activity.objects.filter(lead=lead, note__startswith='[Sheet Import]').exists())
        r = self.post({'Name': 'Dup', 'Phone': '+91 93333 33333'})
        self.assertEqual((r.status_code, r.json()['status']), (200, 'duplicate'))


class WorkflowAndTaskTests(CRMTestCase):
    def test_lead_created_workflow_creates_follow_up(self):
        self.as_user(self.admin).post('/api/workflows/', {'name': 'First call', 'trigger_type': 'lead_created', 'action_type': 'create_task',
                                                          'action_data': {'note': 'Call', 'delay_hours': 2}}, format='json')
        r = self.as_user(self.admin).post('/api/leads/', {'name': 'WF', 'phone': '9000000010', 'assigned_to': self.sales1.id,
                                                          'stage': self.st['New Lead'].id}, format='json')
        self.assertTrue(Reminder.objects.filter(lead_id=r.json()['id'], user=self.sales1).exists())

    def test_tasks_visible_to_assignee_only(self):
        self.as_user(self.admin).post('/api/internal-tasks/', {'title': 'Docs', 'assigned_to': self.sales1.id,
                                                              'due_date': self.future()}, format='json')
        self.assertEqual(len(self.as_user(self.sales1).get('/api/internal-tasks/').json()), 1)
        self.assertEqual(len(self.as_user(self.sales2).get('/api/internal-tasks/').json()), 0)


# ─── Security / correctness hardening ────────────────────────────────────────

import os
import subprocess
import sys
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.test import override_settings
from django.utils.http import urlencode

from .models import CustomField, InternalTask, LeadCustomFieldValue, Workflow
from .utils_documents import sign_document
from .utils_phone import normalize_phone, InvalidPhone


class SettingsTests(CRMTestCase):
    def test_tests_never_write_into_project_media(self):
        self.assertNotEqual(Path(settings.MEDIA_ROOT).resolve(), (Path(settings.BASE_DIR) / 'media').resolve())

    def test_production_settings_fail_closed_without_secret_key(self):
        env = {k: v for k, v in os.environ.items() if k not in ('DJANGO_SECRET_KEY', 'DJANGO_DEBUG', 'DB_PASSWORD')}
        env['PYTHONDONTWRITEBYTECODE'] = '1'
        proc = subprocess.run([sys.executable, '-c', 'import core.settings'], cwd=settings.BASE_DIR,
                              env=env, capture_output=True, text=True)
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn('DJANGO_SECRET_KEY', proc.stderr)
        self.assertFalse(settings.CORS_ALLOW_ALL_ORIGINS)


class RoleAllowListTests(CRMTestCase):
    def setUp(self):
        self.lead = self.make_lead(assigned_to=self.sales1, age=20, place='Kochi')
        self.dev = make_user('dev', 'developer')

    def test_role_without_lead_permission_has_no_lead_access(self):
        Role.objects.create(key='front-desk', name='Front desk', lead_scope='all', permissions=['tasks.view'])
        c = self.as_user(make_user('desk', 'front-desk'))
        self.assertEqual(c.get('/api/leads/?no_pagination=true').status_code, 403)
        self.assertEqual(c.delete(f'/api/leads/{self.lead.id}/').status_code, 403)
        self.assertTrue(Lead.objects.filter(pk=self.lead.pk).exists())

    def test_developer_is_read_only_with_masked_contact(self):
        c = self.as_user(self.dev)
        r = c.get(f'/api/leads/{self.lead.id}/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()['contact_masked'])
        self.assertEqual(c.patch(f'/api/leads/{self.lead.id}/', {'company': 'x'}, format='json').status_code, 403)
        self.assertEqual(c.delete(f'/api/leads/{self.lead.id}/').status_code, 403)
        self.assertEqual(c.get('/api/workflow-logs/').status_code, 200)

    def test_marketer_can_add_leads_but_not_edit_or_delete(self):
        c = self.as_user(self.marketer)
        self.assertEqual(c.get(f'/api/leads/{self.lead.id}/').status_code, 404)  # not theirs: not visible
        r = c.post('/api/leads/', {'name': 'M', 'phone': '9555555555'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        mine = r.json()['id']
        # they can see what they added (even after it is handed to Sales) but only read it
        Lead.objects.filter(pk=mine).update(assigned_to=self.sales1)
        self.assertEqual(c.get(f'/api/leads/{mine}/').status_code, 200)
        self.assertEqual(c.patch(f'/api/leads/{mine}/', {'deal_value': '9'}, format='json').status_code, 403)
        self.assertEqual(c.delete(f'/api/leads/{mine}/').status_code, 403)

    def test_manager_can_delete(self):
        self.assertEqual(self.as_user(self.manager).delete(f'/api/leads/{self.lead.id}/').status_code, 204)


class MassAssignmentTests(CRMTestCase):
    def test_rep_cannot_reassign_or_forge_fields(self):
        lead = self.make_lead(assigned_to=self.sales1)
        r = self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {
            'assigned_to': self.sales2.id, 'created_by': self.sales2.id, 'external_id': 'X1',
            'last_contacted_by': self.sales2.id, 'company': 'Allowed'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual((lead.assigned_to, lead.created_by, lead.external_id, lead.last_contacted_by, lead.company),
                         (self.sales1, None, None, None, 'Allowed'))

    def test_rep_created_lead_stays_unassigned(self):
        r = self.as_user(self.sales1).post('/api/leads/', {'name': 'S', 'phone': '9000000001', 'stage': self.st['New Lead'].id}, format='json')
        lead_id = r.json()['id']
        self.as_user(self.sales1).patch(f'/api/leads/{lead_id}/', {'assigned_to': self.sales1.id}, format='json')
        self.assertIsNone(Lead.objects.get(pk=lead_id).assigned_to)

    def test_child_records_cannot_move_to_another_lead(self):
        mine = self.make_lead(assigned_to=self.sales1)
        other = self.make_lead('Other', '9000000002', assigned_to=self.sales2)
        c = self.as_user(self.sales1)
        act = c.post('/api/activities/', {'lead': mine.id, 'activity_type': 'call', 'note': 'n'}, format='json').json()
        c.patch(f"/api/activities/{act['id']}/", {'lead': other.id}, format='json')
        self.assertEqual(Activity.objects.get(pk=act['id']).lead_id, mine.id)
        doc = self.upload(self.sales1, mine).json()
        self.assertEqual(c.patch(f"/api/documents/{doc['id']}/", {'lead': other.id}, format='json').status_code, 403)
        self.assertEqual(c.delete(f"/api/documents/{doc['id']}/").status_code, 403)
        rec = c.post('/api/call-records/', {'lead': mine.id, 'duration': 3}, format='json').json()
        self.assertEqual(c.patch(f"/api/call-records/{rec['id']}/", {'lead': other.id}, format='json').status_code, 403)
        self.assertEqual(CallRecord.objects.get(pk=rec['id']).lead_id, mine.id)

    def test_duplicate_phone_details_hidden_from_other_reps(self):
        self.make_lead('Secret', '9000000002', assigned_to=self.sales2)
        c = self.as_user(self.sales1)
        r = c.get('/api/leads/check_phone/?phone=9000000002').json()
        self.assertTrue(r['is_duplicate'])
        self.assertNotIn('Secret', str(r))
        r = c.post('/api/leads/', {'name': 'Dup', 'phone': '9000000002', 'stage': self.st['New Lead'].id}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertNotIn('Secret', str(r.json()))
        self.assertIn('Secret', str(self.as_user(self.admin).get('/api/leads/check_phone/?phone=9000000002').json()))

    def test_user_list_hides_other_users_permissions_for_reps(self):
        rows = {u['id']: u for u in self.as_user(self.sales1).get('/api/users/').json()}
        self.assertNotIn('effective_permissions', rows[self.admin.id])
        self.assertNotIn('permission_overrides', rows[self.admin.id])
        self.assertNotIn('email', rows[self.admin.id])
        self.assertIn('username', rows[self.admin.id])
        self.assertIn('effective_permissions', rows[self.sales1.id])  # self
        self.assertIn('permissions', self.as_user(self.sales1).get('/api/users/me/').json())
        self.assertIn('effective_permissions', {u['id']: u for u in self.as_user(self.admin).get('/api/users/').json()}[self.sales1.id])

    def test_export_csv_is_manager_only_and_escapes_formulas(self):
        self.make_lead('=HYPERLINK("http://x")')
        self.assertEqual(self.as_user(self.sales1).get('/api/leads/export_csv/').status_code, 403)
        body = self.as_user(self.admin).get('/api/leads/export_csv/').content.decode()
        self.assertIn("'=HYPERLINK", body)


class AuthHardeningTests(CRMTestCase):
    def test_weak_password_rejected(self):
        r = self.as_user(self.admin).post('/api/users/', {'username': 'weak', 'password': '1', 'role': 'sales'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('password', r.json())

    def test_login_is_throttled(self):
        cache.clear()
        self.client.force_authenticate(None)
        codes = [self.client.post('/api/token/', {'username': 'boss', 'password': f'bad{i}'}, format='json').status_code
                 for i in range(12)]
        cache.clear()
        self.assertEqual(codes[0], 401)
        self.assertEqual(codes[-1], 429)

    def test_login_still_works(self):
        cache.clear()
        r = self.client.post('/api/token/', {'username': 'boss', 'password': 'pass12345'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertIn('access', r.json())


class UploadTests(CRMTestCase):
    def setUp(self):
        self.lead = self.make_lead(assigned_to=self.sales1)

    def post_file(self, name, content=b'data', content_type='application/octet-stream', **extra):
        f = SimpleUploadedFile(name, content, content_type=content_type)
        payload = {'lead': self.lead.id, 'file': f, 'file_name': name, **extra}
        return self.as_user(self.sales1).post('/api/documents/', payload, format='multipart')

    def test_disallowed_types_rejected(self):
        self.assertEqual(self.post_file('x.html', b'<script>', 'text/html').status_code, 400)
        self.assertEqual(self.post_file('x.svg', b'<svg/>', 'image/svg+xml').status_code, 400)
        self.assertEqual(self.post_file('x.exe').status_code, 400)

    @override_settings(DOCUMENT_MAX_UPLOAD_MB=0)
    def test_size_limit(self):
        self.assertEqual(self.post_file('big.pdf', b'x' * 10).status_code, 400)

    def test_server_side_size_random_name_and_signed_download(self):
        r = self.post_file('call.m4a', b'0123456789', 'audio/mp4', file_size=1)
        self.assertEqual(r.status_code, 201, r.content)
        doc = LeadDocument.objects.get(pk=r.json()['id'])
        self.assertEqual(doc.file_size, 10)
        self.assertNotIn('call', doc.file.name)
        self.assertEqual(doc.file_name, 'call.m4a')
        url = r.json()['file']
        self.assertIn(f'/api/documents/{doc.id}/download/?token=', url)
        anon = self.client_class()
        resp = anon.get(url.replace('http://testserver', ''))
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(b''.join(resp.streaming_content), b'0123456789')
        self.assertEqual(anon.get(f'/api/documents/{doc.id}/download/?token=forged').status_code, 403)
        other_token = urlencode({'token': sign_document(doc.id + 1)})
        self.assertEqual(anon.get(f'/api/documents/{doc.id}/download/?{other_token}').status_code, 403)
        with override_settings(DOCUMENT_URL_MAX_AGE=-1):
            self.assertEqual(anon.get(url.replace('http://testserver', '')).status_code, 403)

    def test_admin_delete_removes_file(self):
        doc_id = self.post_file('p.png', b'img', 'image/png').json()['id']
        doc = LeadDocument.objects.get(pk=doc_id)
        path = doc.file.path
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.as_user(self.admin).delete(f'/api/documents/{doc_id}/').status_code, 204)
        self.assertFalse(os.path.exists(path))


class BulkEndpointTests(CRMTestCase):
    def setUp(self):
        self.a = self.make_lead('A', '9000000001', assigned_to=self.sales1)
        self.b = self.make_lead('B', '9000000002', assigned_to=self.sales1)
        self.other = self.make_lead('O', '9000000003', assigned_to=self.sales2)

    def bulk(self, user, **body):
        return self.as_user(user).post('/api/leads/bulk_update/', body, format='json')

    def test_rep_bulk_stage_change_follows_single_patch_rules(self):
        self.upload(self.sales1, self.a)  # evidence only for A
        r = self.bulk(self.sales1, ids=[self.a.id, self.b.id, self.other.id], stage=self.st['Contacted'].id)
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual(body['updated'], 1)
        self.assertEqual({e['id'] for e in body['errors']}, {self.b.id, self.other.id})
        self.a.refresh_from_db()
        self.assertEqual(self.a.stage, self.st['Contacted'])
        self.assertEqual(LeadAuditLog.objects.filter(lead=self.a, action='Stage Changed', user=self.sales1).count(), 1)
        # skipping a stage is refused like a single PATCH
        self.upload(self.sales1, self.a)
        r = self.bulk(self.sales1, ids=[self.a.id], stage=self.st['Closed Won'].id).json()
        self.assertEqual(r['updated'], 0)

    def test_lost_reason_required_and_assignment_manager_only(self):
        r = self.bulk(self.admin, ids=[self.a.id], stage=self.st['Closed Lost'].id).json()
        self.assertEqual(r['updated'], 0)
        self.assertIn('lost_reason', r['errors'][0]['error'])
        r = self.bulk(self.admin, ids=[self.a.id, self.b.id], stage=self.st['Closed Lost'].id, lost_reason_ref=reason_id()).json()
        self.assertEqual(r['updated'], 2)
        self.assertEqual(self.bulk(self.sales1, ids=[self.a.id], assigned_to=self.sales2.id).status_code, 403)
        r = self.bulk(self.manager, ids=[self.a.id, self.other.id], assigned_to=self.sales2.id).json()
        self.assertEqual(r['updated'], 2)
        self.assertEqual(Lead.objects.filter(assigned_to=self.sales2).count(), 2)

    def test_bulk_update_bad_input(self):
        self.assertEqual(self.bulk(self.admin, ids='x', stage=1).status_code, 400)
        self.assertEqual(self.bulk(self.admin, ids=[self.a.id]).status_code, 400)

    def test_bulk_delete_manager_only(self):
        c = self.as_user(self.sales1)
        self.assertEqual(c.post('/api/leads/bulk_delete/', {'ids': [self.a.id]}, format='json').status_code, 403)
        r = self.as_user(self.admin).post('/api/leads/bulk_delete/', {'ids': [self.a.id, self.b.id, 99999]}, format='json')
        self.assertEqual(r.json(), {'deleted': 2})
        self.assertEqual(Lead.objects.count(), 1)

    def test_reminders_pending_only(self):
        Reminder.objects.create(lead=self.a, user=self.admin, scheduled_at=timezone.now() + timedelta(days=1))
        Reminder.objects.create(lead=self.a, user=self.admin, scheduled_at=timezone.now() + timedelta(days=1), status='completed')
        c = self.as_user(self.admin)
        self.assertEqual(len(c.get('/api/reminders/?no_pagination=true').json()), 2)
        rows = c.get('/api/reminders/?pending_only=true&no_pagination=true').json()
        self.assertEqual([r['status'] for r in rows], ['pending'])


class BadInputTests(CRMTestCase):
    def test_bad_query_params_are_400(self):
        c = self.as_user(self.admin)
        for url in ['/api/leads/?campaign=abc', '/api/leads/?stage=abc', '/api/leads/?assigned_to=abc',
                    '/api/leads/?start_date=notadate', '/api/leads/?end_date=2024-13-40', '/api/activities/?lead=abc',
                    '/api/reminders/?lead=abc', '/api/documents/?lead=x', '/api/leads/pipeline_stats/?start_date=x']:
            self.assertEqual(c.get(url).status_code, 400, url)

    def test_date_filter_uses_local_days(self):
        lead = self.make_lead()
        today = timezone.localdate().isoformat()
        ids = {l['id'] for l in self.as_user(self.admin).get(f'/api/leads/?no_pagination=true&start_date={today}&end_date={today}').json()}
        self.assertEqual(ids, {lead.id})

    def test_custom_data_validated_atomically(self):
        c = self.as_user(self.admin)
        for custom in ({'9999': 'x'}, ['x'], {'abc': 'x'}):
            r = c.post('/api/leads/', {'name': 'CF', 'phone': '9100000001', 'stage': self.st['New Lead'].id, 'custom_data': custom}, format='json')
            self.assertEqual(r.status_code, 400, custom)
        self.assertFalse(Lead.objects.filter(name='CF').exists())
        field = CustomField.objects.create(label='District', name='district', field_type='text')
        r = c.post('/api/leads/', {'name': 'CF', 'phone': '9100000001', 'stage': self.st['New Lead'].id, 'custom_data': {str(field.id): 'Kollam'}}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()['custom_values'][0]['value'], 'Kollam')

    def test_invalid_phone_rejected(self):
        c = self.as_user(self.admin)
        for phone in ('9.87654E+09', '12345', '1234567890123456'):
            r = c.post('/api/leads/', {'name': 'P', 'phone': phone, 'stage': self.st['New Lead'].id}, format='json')
            self.assertEqual(r.status_code, 400, phone)

    def test_sheet_import_bad_bodies(self):
        IntegrationSetting.objects.create(provider='sheets', is_connected=True, config_data={'import_token': 't'})
        self.client.force_authenticate(None)
        r = self.client.post('/api/leads/sheet_import/', [{'Name': 'x'}], format='json', HTTP_X_IMPORT_TOKEN='t')
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/leads/sheet_import/', {'Name': 'x', 'Phone': '9.1E+09'}, format='json', HTTP_X_IMPORT_TOKEN='t')
        self.assertEqual(r.status_code, 400)


class PhoneNormalisationTests(APITestCase):
    def test_strict_normalisation(self):
        self.assertEqual(normalize_phone('+91 98765-43210', strict=True), '9876543210')
        self.assertEqual(normalize_phone('0091 98765 43210', strict=True), '9876543210')
        self.assertEqual(normalize_phone('+44 7911 123456', strict=True), '447911123456')
        self.assertIsNone(normalize_phone('n/a', strict=True))
        for bad in ('9.87654E+09', '12345', '1' * 16, 'abc'):
            with self.assertRaises(InvalidPhone):
                normalize_phone(bad, strict=True)


class ImportAndReportTests(CRMTestCase):
    def test_overwrite_keeps_stage_when_no_stage_column(self):
        lead = self.make_lead('Q', '9300000001', stage='Qualified')
        r = self.as_user(self.admin).post('/api/leads/bulk_import/', {'leads': [{'name': 'Q2', 'phone': '9300000001'}], 'strategy': 'overwrite'}, format='json')
        self.assertEqual(r.json()['updated'], 1)
        lead.refresh_from_db()
        self.assertEqual((lead.name, lead.stage), ('Q2', self.st['Qualified']))

    def test_import_audits_runs_workflows_and_reports_bad_rows(self):
        Workflow.objects.create(name='First call', trigger_type='lead_created', action_type='create_task',
                                action_data={'note': 'Call'})
        field = CustomField.objects.create(label='District', name='district', field_type='text')
        rows = [{'name': f'I{i}', 'phone': f'93000000{i:02d}', 'custom_data': {str(field.id): 'Kochi'}} for i in range(5)]
        rows += [{'name': 'Bad', 'phone': '9.1E+09'}, {'name': 'DupEmail', 'phone': '9300000099', 'email': 'a@x.com'},
                 {'name': 'DupEmail2', 'phone': '9300000098', 'email': 'A@x.com'}, 'not-a-row']
        r = self.as_user(self.admin).post('/api/leads/bulk_import/', {'leads': rows}, format='json').json()
        self.assertEqual((r['created'], r['skipped'], r['error_count']), (6, 1, 2), r)
        self.assertEqual(LeadAuditLog.objects.filter(action='Lead Created').count(), 6)
        self.assertEqual(Reminder.objects.filter(note='Call').count(), 6)
        self.assertEqual(LeadCustomFieldValue.objects.filter(field=field, value='Kochi').count(), 5)
        self.assertTrue(all(l.lead_score > 0 for l in Lead.objects.all()))

    def test_bulk_import_query_count_is_bounded(self):
        rows = [{'name': f'N{i}', 'phone': f'94000000{i:02d}', 'stage': self.st['New Lead'].id} for i in range(60)]
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection) as ctx:
            r = self.as_user(self.admin).post('/api/leads/bulk_import/', {'leads': rows}, format='json')
        self.assertEqual(r.json()['created'], 60)
        self.assertLess(len(ctx.captured_queries), 60 * 3)

    def test_rep_reports_are_not_double_counted(self):
        camp = Campaign.objects.create(name='Meta')
        camp.assigned_users.add(self.sales1, self.sales2, self.manager)
        lead = self.make_lead(assigned_to=self.sales1, campaign=camp, lead_source='Meta', deal_value=1000, place='Kochi', age=20)
        for d in range(3):
            Reminder.objects.create(lead=lead, user=self.admin, scheduled_at=timezone.now() + timedelta(days=d + 1))
        stats = self.as_user(self.sales1).get('/api/leads/pipeline_stats/').json()
        self.assertEqual(stats['source_breakdown'], [{'lead_source': 'Meta', 'count': 1, 'value': 1000.0}])
        places = self.as_user(self.admin).get('/api/leads/marketer_analytics/').json()['top_places']
        self.assertEqual(places, [{'name': 'Kochi', 'count': 1}])
        self.assertEqual(len(self.as_user(self.sales1).get('/api/leads/?no_pagination=true').json()), 1)

    def test_leads_list_query_count_does_not_grow_per_lead(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        field = CustomField.objects.create(label='X', name='x', field_type='text')

        def add(n, offset):
            for i in range(n):
                lead = self.make_lead(f'L{offset + i}', f'95{offset + i:08d}', assigned_to=self.sales1)
                LeadCustomFieldValue.objects.create(lead=lead, field=field, value='v')
                CallRecord.objects.create(lead=lead, user=self.sales1)

        def count():
            with CaptureQueriesContext(connection) as ctx:
                self.as_user(self.admin).get('/api/leads/?no_pagination=true')
            return len(ctx.captured_queries)

        add(5, 0)
        small = count()
        add(20, 100)
        self.assertEqual(count(), small)


class TaskTests(CRMTestCase):
    def test_rollover_moves_to_end_of_local_day(self):
        task = InternalTask.objects.create(title='old', assigned_to=self.sales1, created_by=self.admin,
                                           due_date=timezone.now() - timedelta(days=2))
        self.as_user(self.sales1).post('/api/internal-tasks/auto_rollover/')
        task.refresh_from_db()
        local_due = timezone.localtime(task.due_date)
        self.assertEqual((local_due.date(), local_due.hour, local_due.minute), (timezone.localdate(), 23, 59))
        self.assertEqual((task.status, task.rollover_count), ('pending', 1))

    def test_briefing_prefers_critical_and_flags_overdue(self):
        for p in ['medium', 'high', 'critical']:
            InternalTask.objects.create(title=p, priority=p, assigned_to=self.sales1, created_by=self.admin,
                                        due_date=timezone.now() + timedelta(days=2, hours=1))
        r = self.as_user(self.sales1).get('/api/internal-tasks/daily_briefing/').json()
        self.assertIn("'critical'", r['briefing'])
        self.assertIn('due soon', r['briefing'])
        rows = self.as_user(self.sales1).get('/api/internal-tasks/').json()
        self.assertIn('is_overdue', rows[0])
        self.assertFalse(rows[0]['is_overdue'])
