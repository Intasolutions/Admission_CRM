"""Phase 6 tests (docs/roadmap.md, TC6.x): the student portal and the end of the journey (classes started)."""
import json

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from . import portal
from .models import Brochure, College, Course, Lead, LeadAuditLog, LeadStage, StudentAccount
from .testing import MigrationTestCase
from .tests import make_user
from .tests_incentives import FinanceBase

PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 20
PDF = b'%PDF-1.4\n%%EOF'


class StudentBase(FinanceBase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.college = College.objects.create(name='Green Valley', city='Pune', status='active')
        cls.nursing = Course.objects.create(name='B.Sc Nursing', college=cls.college, status='active')
        cls.other_course = Course.objects.create(name='MBA', college=cls.college, status='active')
        cls.other_college = College.objects.create(name='Other College', status='active')
        cls.own_brochure = Brochure.objects.create(title='Nursing prospectus', file=SimpleUploadedFile('n.pdf', PDF), course=cls.nursing)
        cls.college_brochure = Brochure.objects.create(title='Campus guide', file=SimpleUploadedFile('c.pdf', PDF), college=cls.college)
        cls.foreign_brochure = Brochure.objects.create(title='MBA prospectus', file=SimpleUploadedFile('m.pdf', PDF), course=cls.other_course)
        cls.far_brochure = Brochure.objects.create(title='Other college', file=SimpleUploadedFile('o.pdf', PDF), college=cls.other_college)
        cls.st['Seat'].student_step = None
        cls.st['ClassStarted'].student_step = None

    def setUp(self):
        cache.clear()

    def lead_in(self, stage, phone='9822200001', **extra):
        return self.make_lead('Kiran Rao', phone, stage=stage, course=self.nursing, **extra)

    def login_for(self, lead, user=None, password=None):
        body = {'password': password} if password else {}
        r = self.as_user(user or self.pw).post(f'/api/leads/{lead.id}/create_student_login/', body, format='json')
        return r

    def student_client(self, lead):
        r = self.login_for(lead, self.admin, 'Str0ng-pass-99')
        assert r.status_code == 201, r.content
        api = APIClient()
        token = api.post('/api/token/', {'username': r.json()['username'], 'password': 'Str0ng-pass-99'}, format='json').json()['access']
        api.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
        return api

    def confirm(self, user, lead, evidence=True, **extra):
        body = dict(extra)
        if evidence:
            body['evidence'] = SimpleUploadedFile('class.png', PNG)
        return self.as_user(user).post(f'/api/leads/{lead.id}/confirm_class_start/', body, format='multipart')


class TrackerTests(StudentBase):
    def states(self, stage_name, **stage_changes):
        stage = self.st[stage_name]
        for key, value in stage_changes.items():
            setattr(stage, key, value)
        return portal.student_tracker(stage)

    def test_automatic_steps_follow_the_team_and_the_outcome(self):
        cases = [('S1', 1, False), ('Handoff', 3, False), ('DocCollection', 3, False)]
        for name, step, completed in cases:
            t = self.states(name)
            self.assertEqual((t['current'], t['completed'], t['on_hold']), (step, completed, False), name)
            self.assertEqual([s['state'] for s in t['steps']].count('current'), 1)

    def test_a_converted_seat_shows_the_fee_step_done_and_classes_next(self):
        t = self.states('Seat')
        self.assertEqual([s['state'] for s in t['steps']], ['done'] * 6 + ['current'])
        self.assertEqual(t['steps'][5]['name'], 'Fee / Seat Confirmed')
        self.assertFalse(t['completed'])

    def test_classes_started_is_completed(self):
        t = self.states('ClassStarted')
        self.assertTrue(t['completed'])
        self.assertEqual({s['state'] for s in t['steps']}, {'done'})
        self.assertIn('complete', t['message'].lower())

    def test_admin_chosen_steps_win_over_the_automatic_ones(self):
        t = self.states('S2', student_step=4)
        self.assertEqual((t['current'], [s['state'] for s in t['steps']][:4]), (4, ['done', 'done', 'done', 'current']))

    def test_lost_next_intake_and_domestic_are_neutral_and_never_say_why(self):                 # TC6.6
        for name in ('Closed Lost', 'Next Intake', 'Domestic'):
            t = self.states(name)
            self.assertTrue(t['on_hold'], name)
            self.assertIn('contact your counselor', t['message'])
            self.assertEqual({s['state'] for s in t['steps']}, {'upcoming'})
            self.assertNotIn('lost', json.dumps(t).lower())

    def test_admin_can_set_a_stage_step_but_only_from_1_to_7(self):
        api = self.as_user(self.admin)
        stage = self.st['S2']
        self.assertEqual(api.patch(f'/api/stages/{stage.id}/', {'student_step': 4}, format='json').status_code, 200)
        self.assertEqual(api.patch(f'/api/stages/{stage.id}/', {'student_step': None}, format='json').status_code, 200)
        for bad in (0, 8, 99):
            self.assertEqual(api.patch(f'/api/stages/{stage.id}/', {'student_step': bad}, format='json').status_code, 400, bad)

    def test_a_missing_stage_is_the_first_step(self):
        self.assertEqual(portal.student_tracker(None)['current'], 1)

    def test_student_labels_can_be_customised(self):
        stage = self.st['S1']
        stage.student_label = 'We are talking to you'
        self.assertEqual(portal.student_tracker(stage)['label'], 'We are talking to you')


class StudentLoginTests(StudentBase):
    def test_paperwork_and_admin_create_a_login_with_the_phone_as_username(self):             # R6.1
        lead = self.lead_in('Seat', '9822200002')
        r = self.login_for(lead, self.pw, 'Str0ng-pass-99')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['username'], r.json()['generated'], r.json()['password']), ('9822200002', False, None))
        account = StudentAccount.objects.get(lead=lead)
        self.assertEqual((account.user.username, account.user.profile.role.key, account.created_by), ('9822200002', 'student', self.pw))
        login = APIClient().post('/api/token/', {'username': '9822200002', 'password': 'Str0ng-pass-99'}, format='json')
        self.assertEqual(login.status_code, 200)
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Student Login Created').exists())

    def test_without_a_password_one_is_generated_and_shown_once(self):
        lead = self.lead_in('Seat', '9822200003')
        r = self.login_for(lead, self.admin)
        self.assertTrue(r.json()['generated'])
        password = r.json()['password']
        self.assertGreaterEqual(len(password), 10)
        self.assertEqual(APIClient().post('/api/token/', {'username': '9822200003', 'password': password}, format='json').status_code, 200)
        self.assertNotIn(password, json.dumps(self.as_user(self.admin).get(f'/api/leads/{lead.id}/').json()))

    def test_only_one_login_per_lead_and_per_phone(self):
        lead = self.lead_in('Seat', '9822200004')
        self.assertEqual(self.login_for(lead, self.admin).status_code, 201)
        self.assertEqual(self.login_for(lead, self.admin).status_code, 400)
        make_user('9822200005', 'sales')                                    # the number is already someone's username
        self.assertEqual(self.login_for(self.lead_in('Seat', '9822200005'), self.admin).status_code, 400)

    def test_bad_requests_and_weak_passwords_are_refused(self):
        lead = self.lead_in('Seat', '9822200006')
        for weak in ('123', 'password', '12345678'):
            self.assertEqual(self.login_for(lead, self.admin, weak).status_code, 400, weak)
        self.assertFalse(StudentAccount.objects.filter(lead=lead).exists())
        no_phone = self.make_lead('No Phone', None, stage='Seat')
        self.assertEqual(self.login_for(no_phone, self.admin).status_code, 400)

    def test_people_without_the_permission_cannot(self):
        lead = self.lead_in('Seat', '9822200007')
        for user in (self.sales1, self.manager, self.finance, self.marketer, self.partner):
            self.assertEqual(self.login_for(lead, user).status_code, 403, user.username)
        self.assertFalse(StudentAccount.objects.exists())

    def test_the_login_is_switched_off_if_the_lead_is_deleted(self):
        lead = self.lead_in('Seat', '9822200008')
        self.login_for(lead, self.admin)
        user = StudentAccount.objects.get(lead=lead).user
        self.assertEqual(self.as_user(self.admin).delete(f'/api/leads/{lead.id}/').status_code, 204)
        user.refresh_from_db()
        self.assertFalse(user.is_active)


class StudentPortalTests(StudentBase):
    def test_a_student_reads_only_their_own_journey(self):                                      # TC6.1
        lead = self.lead_in('Seat', '9822200010', assigned_to=self.sales1, deal_value=5000)
        Lead.objects.filter(pk=lead.pk).update(pending_action_note='Please upload your marksheet', lost_reason='internal')
        LeadAuditLog.objects.create(lead=lead, user=self.sales1, action='Note', new_value='secret staff note')
        other = self.lead_in('Seat', '9822200011')
        api = self.student_client(lead)
        r = api.get('/api/student/me/')
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(set(body), {'name', 'course', 'tracker', 'pending_action', 'brochures'})
        self.assertEqual(body['pending_action'], 'Please upload your marksheet')
        self.assertEqual(body['course'], {'name': 'B.Sc Nursing', 'college': 'Green Valley'})
        text = json.dumps(body).lower()
        for leak in ('sales1', 'secret staff note', '5000', 'internal', other.phone, 'assigned', 'incentive', 'commission'):
            self.assertNotIn(leak, text, leak)

    def test_a_student_sees_only_the_brochures_of_their_course_and_college(self):                # TC6.7, R6.4
        api = self.student_client(self.lead_in('Seat', '9822200012'))
        titles = {b['title'] for b in api.get('/api/student/me/').json()['brochures']}
        self.assertEqual(titles, {'Nursing prospectus', 'Campus guide'})
        for brochure in (self.own_brochure, self.college_brochure):
            d = api.get(f'/api/student/brochures/{brochure.id}/download/')
            self.assertEqual((d.status_code, d['Content-Type'], d['X-Content-Type-Options']), (200, 'application/pdf', 'nosniff'))
        for brochure in (self.foreign_brochure, self.far_brochure):
            self.assertEqual(api.get(f'/api/student/brochures/{brochure.id}/download/').status_code, 404)

    def test_a_student_still_gets_their_brochure_after_the_course_is_taken_off_the_website(self):
        api = self.student_client(self.lead_in('Seat', '9822200013'))
        Course.objects.filter(pk=self.nursing.pk).update(status='archived')
        self.assertEqual(api.get(f'/api/student/brochures/{self.own_brochure.id}/download/').status_code, 200)

    def test_each_student_is_limited_to_their_own_lead(self):                                    # TC6.2
        a = self.student_client(self.lead_in('Seat', '9822200014'))
        b_lead = self.make_lead('Other Student', '9822200015', stage='S1', course=self.other_course)
        b = self.student_client(b_lead)
        self.assertEqual(a.get('/api/student/me/').json()['name'], 'Kiran Rao')
        self.assertEqual(b.get('/api/student/me/').json()['name'], 'Other Student')
        self.assertEqual(b.get('/api/student/me/').json()['tracker']['current'], 1)
        self.assertEqual(a.get('/api/student/me/').json()['tracker']['current'], 7)

    def test_walls_between_students_staff_and_partners(self):                                   # TC6.3
        api = self.student_client(self.lead_in('Seat', '9822200016'))
        for url in ('/api/leads/', '/api/documents/', '/api/incentives/my/', '/api/courses/', '/api/stages/', '/api/partner/leads/', '/api/users/'):
            self.assertEqual(api.get(url).status_code, 403, url)
        self.assertEqual(api.get('/api/users/me/').json()['role'], 'student')
        for who in (self.sales1, self.admin, self.partner, self.finance):
            self.assertEqual(self.as_user(who).get('/api/student/me/').status_code, 403, who.username)
        self.assertEqual(APIClient().get('/api/student/me/').status_code, 401)

    def test_a_student_account_without_a_lead_link_gets_nothing(self):
        orphan = make_user('orphan', 'student')
        self.assertEqual(self.as_user(orphan).get('/api/student/me/').status_code, 403)

    def test_a_student_cannot_change_anything(self):
        lead = self.lead_in('Seat', '9822200017')
        api = self.student_client(lead)
        for method, url in (('post', '/api/student/me/'), ('patch', '/api/student/me/'), ('delete', '/api/student/me/')):
            self.assertEqual(getattr(api, method)(url, {'pending_action': 'x'}, format='json').status_code, 405, method)
        self.assertEqual(api.patch(f'/api/leads/{lead.id}/', {'name': 'Hacked'}, format='json').status_code, 403)

    def test_lost_leads_show_a_neutral_message(self):                                           # TC6.6
        lead = self.lead_in('Seat', '9822200018')
        api = self.student_client(lead)
        Lead.objects.filter(pk=lead.pk).update(stage=self.st['Closed Lost'], lost_reason='cannot afford')
        t = api.get('/api/student/me/').json()['tracker']
        self.assertTrue(t['on_hold'])
        self.assertNotIn('afford', json.dumps(api.get('/api/student/me/').json()).lower())

    def test_pending_action_is_written_by_staff_who_may_edit_and_is_read_only_for_everyone_else(self):   # R6.3
        lead = self.lead_in('Seat', '9822200019')
        r = self.as_user(self.pw).patch(f'/api/leads/{lead.id}/', {'pending_action_note': 'Pay the second instalment'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.student_client(lead).get('/api/student/me/').json()['pending_action'], 'Pay the second instalment')
        self.assertEqual(self.as_user(self.marketer).patch(f'/api/leads/{lead.id}/', {'pending_action_note': 'x'}, format='json').status_code, 403)


class ClassStartTests(StudentBase):
    def test_confirming_with_proof_closes_the_lead_and_completes_the_journey(self):             # TC6.4
        lead = self.lead_in('Seat', '9822200020')
        api = self.student_client(lead)
        r = self.confirm(self.pw, lead, note='First day attended')
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['ClassStarted'])
        self.assertTrue(api.get('/api/student/me/').json()['tracker']['completed'])
        audit = LeadAuditLog.objects.filter(lead=lead, action='Stage Changed').order_by('-id').first()
        self.assertEqual(audit.evidence_documents.count(), 1)                              # the proof is on the record
        self.assertEqual(lead.documents.filter(category='proof').count(), 1)

    def test_the_proof_shows_in_the_lead_history_for_people_who_may_open_documents(self):
        lead = self.lead_in('Seat', '9822200026')
        self.confirm(self.pw, lead)
        rows = self.as_user(self.pw).get(f'/api/leads/{lead.id}/audit_logs/').json()
        change = next(r for r in rows if r['action'] == 'Stage Changed' and r['new_value'] == self.st['ClassStarted'].name)
        self.assertEqual([e['name'] for e in change['evidence']], ['class.png'])
        self.assertIn('token=', change['evidence'][0]['url'])
        # someone who may see the lead but not open documents still sees the history, without the files
        viewer = make_user('no_docs', 'paperwork', revoke=['documents.view'])
        r = self.as_user(viewer).get(f'/api/leads/{lead.id}/audit_logs/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json())
        self.assertTrue(all(row['evidence'] == [] for row in r.json()))

    def test_afterwards_everyone_but_admin_is_locked_out(self):
        lead = self.lead_in('Seat', '9822200021')
        self.confirm(self.pw, lead)
        self.assertEqual(self.as_user(self.pw).patch(f'/api/leads/{lead.id}/', {'name': 'Changed'}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.pw).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Offer'].id}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.admin).patch(f'/api/leads/{lead.id}/', {'name': 'Fixed by admin'}, format='json').status_code, 200)

    def test_it_is_refused_without_proof_or_with_bad_proof(self):                              # TC6.5
        lead = self.lead_in('Seat', '9822200022')
        self.assertEqual(self.confirm(self.pw, lead, evidence=False).status_code, 400)
        for name, content in (('x.exe', b'MZ'), ('fake.png', b'not an image'), ('e.png', b'')):
            r = self.as_user(self.pw).post(f'/api/leads/{lead.id}/confirm_class_start/', {'evidence': SimpleUploadedFile(name, content)}, format='multipart')
            self.assertEqual(r.status_code, 400, name)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['Seat'])
        self.assertEqual(lead.documents.count(), 0)

    def test_only_a_converted_seat_can_be_closed(self):
        for stage in ('S1', 'Offer', 'ClassStarted'):
            lead = self.lead_in(stage, f'98222001{len(stage)}0')
            self.assertEqual(self.confirm(self.admin, lead).status_code, 400, stage)

    def test_it_needs_a_closed_stage_to_exist(self):
        LeadStage.objects.filter(kind='closed').delete()
        lead = self.lead_in('Seat', '9822200023')
        r = self.confirm(self.admin, lead)
        self.assertEqual(r.status_code, 400)
        self.assertIn('Class started', json.dumps(r.json()))

    def test_only_people_with_the_permission_can_confirm(self):
        lead = self.lead_in('Seat', '9822200024')
        for user in (self.sales1, self.manager, self.finance, self.marketer):
            self.assertEqual(self.confirm(user, lead).status_code, 403, user.username)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['Seat'])

    def test_paperwork_cannot_confirm_a_lead_they_cannot_see(self):
        sales_lead = self.lead_in('S1', '9822200025')
        self.assertEqual(self.confirm(self.pw, sales_lead).status_code, 404)


class StudentPortalMigrationTests(MigrationTestCase):
    def test_standard_stages_get_tracker_steps_roles_get_permissions_and_rollback_is_clean(self):
        apps = self.migrate([('leads', '0040_stage_portal_labels')])
        apps.get_model('leads', 'Role').objects.get_or_create(key='admin', defaults={'name': 'Administrator', 'permissions': [], 'lead_scope': 'all', 'is_locked': True, 'is_system': True})
        apps.get_model('leads', 'Role').objects.get_or_create(key='paperwork', defaults={'name': 'Paperwork', 'permissions': [], 'lead_scope': 'all', 'is_system': True})
        Stage = apps.get_model('leads', 'LeadStage')
        Stage.objects.create(name='Offer Letter Received', order=1)
        Stage.objects.create(name='My Custom Stage', order=2)
        apps = self.migrate([('leads', '0042_student_permissions_steps')])
        Stage = apps.get_model('leads', 'LeadStage')
        self.assertEqual(Stage.objects.get(name='Offer Letter Received').student_step, 5)
        self.assertIsNone(Stage.objects.get(name='My Custom Stage').student_step)           # custom stages stay automatic
        for key in ('admin', 'paperwork'):
            self.assertIn('students.manage', apps.get_model('leads', 'Role').objects.get(key=key).permissions)
        apps = self.migrate([('leads', '0040_stage_portal_labels')])
        self.assertNotIn('students.manage', apps.get_model('leads', 'Role').objects.get(key='admin').permissions)
        self.migrate([('leads', '0042_student_permissions_steps')])
