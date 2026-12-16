"""Phase 1 tests (docs/roadmap.md, TC1.x): pipelines, handoff, evidence, Lost vault, certificates,
closed-lead lock and external roles."""
from django.core.files.uploadedfile import SimpleUploadedFile

from .models import (
    Lead, LeadAuditLog, LeadHandoff, LeadStage, LostReason, Reminder, Role,
)
from .testing import make_evidence
from .tests import CRMTestCase, make_user, reason_id


class PipelineBase(CRMTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        # Sales-only role for this suite (the seeded Sales Rep role keeps "every team")
        Role.objects.filter(key='sales').update(pipeline_access='sales')
        specs = [  # name, order, pipeline, kind
            ('S1', 20, 'sales', 'open'), ('S2', 21, 'sales', 'open'),
            ('Handoff', 22, 'paperwork', 'handoff'), ('DocCollection', 23, 'paperwork', 'open'),
            ('ClassStarted', 24, 'paperwork', 'closed'),
        ]
        for name, order, pipeline, kind in specs:
            cls.st[name] = LeadStage.objects.create(name=name, order=order, pipeline=pipeline, kind=kind, probability=50)
        cls.pw = make_user('pw', 'paperwork')
        cls.pw2 = make_user('pw2', 'paperwork')

    def patch(self, user, lead, **data):
        return self.as_user(user).patch(f'/api/leads/{lead.id}/', data, format='json')

    def list_ids(self, user, url='/api/leads/?no_pagination=true'):
        rows = self.as_user(user).get(url).json()
        rows = rows.get('results', rows) if isinstance(rows, dict) else rows
        return {r['id'] for r in rows}

    def move(self, user, lead, stage_name, file='proof.png'):
        """Upload fresh proof, then move the lead (what the UI does)."""
        self.upload(user, lead, file)
        return self.patch(user, lead, stage=self.st[stage_name].id)


class PipelineVisibilityTests(PipelineBase):
    def test_handoff_removes_sales_access_and_gives_it_to_paperwork(self):
        lead = self.make_lead('H', '9555000001', stage='S2', assigned_to=self.sales1)
        make_evidence(lead, self.sales1)
        self.assertIn(lead.id, self.list_ids(self.sales1))
        self.assertNotIn(lead.id, self.list_ids(self.pw))
        r = self.move(self.sales1, lead, 'Handoff')
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertIsNone(lead.assigned_to)
        handoff = LeadHandoff.objects.get(lead=lead)
        self.assertEqual((handoff.from_user, handoff.to_stage), (self.sales1, self.st['Handoff']))
        # Sales: gone everywhere
        c = self.as_user(self.sales1)
        self.assertEqual(c.get(f'/api/leads/{lead.id}/').status_code, 404)
        self.assertNotIn(lead.id, self.list_ids(self.sales1))
        self.assertEqual(c.get(f'/api/documents/?lead={lead.id}&no_pagination=true').json(), [])
        self.assertEqual(c.get(f'/api/call-records/?lead={lead.id}&no_pagination=true').json(), [])
        self.assertEqual(c.get(f'/api/audit-logs/?lead={lead.id}&no_pagination=true').json(), [])
        self.assertEqual(self.patch(self.sales1, lead, name='x').status_code, 404)
        # Paperwork: now sees it
        self.assertIn(lead.id, self.list_ids(self.pw))
        self.assertEqual(self.as_user(self.pw).get(f'/api/leads/{lead.id}/').status_code, 200)

    def test_paperwork_never_sees_sales_stage_leads(self):
        lead = self.make_lead('S', '9555000002', stage='S1', assigned_to=self.sales1)
        self.assertNotIn(lead.id, self.list_ids(self.pw))
        self.assertEqual(self.as_user(self.pw).get(f'/api/leads/{lead.id}/').status_code, 404)
        self.assertEqual(self.as_user(self.pw).get('/api/leads/?search=S&no_pagination=true').json(), [])

    def test_admin_sees_every_pipeline(self):
        a = self.make_lead('A', '9555000003', stage='S1')
        b = self.make_lead('B', '9555000004', stage='DocCollection')
        self.assertTrue({a.id, b.id} <= self.list_ids(self.admin))

    def test_unpipelined_stages_stay_visible_to_restricted_roles(self):
        lead = self.make_lead('N', '9555000005', stage='New Lead', assigned_to=self.sales1)  # pipeline none
        self.assertIn(lead.id, self.list_ids(self.sales1))

    def test_paperwork_to_sales_only_by_admin(self):
        lead = self.make_lead('B', '9555000006', stage='DocCollection')
        self.upload(self.pw, lead)
        self.assertEqual(self.patch(self.pw, lead, stage=self.st['S1'].id).status_code, 403)
        self.assertEqual(self.patch(self.admin, lead, stage=self.st['S1'].id).status_code, 200)


class EvidenceTests(PipelineBase):
    def setUp(self):
        self.lead = self.make_lead('E', '9555000010', stage='S1', assigned_to=self.sales1)

    def test_only_brd_file_types_open_the_gate(self):
        self.upload(self.sales1, self.lead, 'notes.docx')  # allowed as a document, not as proof
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['S2'].id).status_code, 400)
        self.upload(self.sales1, self.lead, 'slip.pdf')
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['S2'].id).status_code, 200)

    def test_each_allowed_proof_type_works(self):
        for i, name in enumerate(['a.jpg', 'a.png', 'a.pdf', 'a.mp3', 'a.wav', 'a.m4a', 'a.ogg']):
            lead = self.make_lead(f'T{i}', f'95550001{i:02d}', stage='S1', assigned_to=self.sales1)
            self.assertEqual(self.move(self.sales1, lead, 'S2', name).status_code, 200, name)

    def test_certificates_do_not_count_as_proof(self):
        f = SimpleUploadedFile('c.pdf', b'x', content_type='application/pdf')
        r = self.as_user(self.sales1).post('/api/documents/', {'lead': self.lead.id, 'file': f, 'category': 'cert_10th'}, format='multipart')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['S2'].id).status_code, 400)

    def test_audit_row_keeps_the_file_it_was_approved_with(self):
        self.upload(self.sales1, self.lead, 'slip.pdf')
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['S2'].id).status_code, 200)
        row = LeadAuditLog.objects.get(lead=self.lead, action='Stage Changed')
        self.assertEqual([d.file_name for d in row.evidence_documents.all()], ['slip.pdf'])
        body = self.as_user(self.admin).get(f'/api/audit-logs/?lead={self.lead.id}&no_pagination=true').json()
        stage_row = next(r for r in body if r['action'] == 'Stage Changed')
        self.assertEqual(stage_row['evidence'][0]['name'], 'slip.pdf')
        self.assertIn('/download/?token=', stage_row['evidence'][0]['url'])

    def test_one_upload_cannot_approve_two_stage_changes(self):
        self.upload(self.sales1, self.lead)
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['S2'].id).status_code, 200)
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['Handoff'].id).status_code, 400)

    def test_follow_up_date_needs_proof_and_is_logged_with_it(self):
        body = {'lead': self.lead.id, 'note': 'call', 'scheduled_at': self.future()}
        self.assertEqual(self.as_user(self.sales1).post('/api/reminders/', body, format='json').status_code, 400)
        self.upload(self.sales1, self.lead, 'chat.png')
        r = self.as_user(self.sales1).post('/api/reminders/', body, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        row = LeadAuditLog.objects.get(lead=self.lead, action='Follow-up Date Set')
        self.assertEqual(row.user, self.sales1)
        self.assertEqual(row.evidence_documents.count(), 1)
        # changing the date again logs the old and new value
        rid = r.json()['id']
        r = self.as_user(self.sales1).patch(f'/api/reminders/{rid}/', {'scheduled_at': self.future(3)}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        changed = LeadAuditLog.objects.get(lead=self.lead, action='Follow-up Date Changed')
        self.assertTrue(changed.old_value and changed.new_value and changed.old_value != changed.new_value)


class LostVaultTests(PipelineBase):
    def setUp(self):
        self.lead = self.make_lead('L', '9555000020', stage='S1', assigned_to=self.sales1)

    def mark_lost(self, user, lead=None, **extra):
        lead = lead or self.lead
        self.upload(user, lead)
        return self.patch(user, lead, stage=self.st['Closed Lost'].id, **extra)

    def test_reason_from_the_list_is_required(self):
        r = self.mark_lost(self.sales1)
        self.assertEqual(r.status_code, 400)
        self.assertIn('lost_reason_ref', r.json())
        self.assertEqual(self.patch(self.sales1, self.lead, stage=self.st['Closed Lost'].id, lost_reason='free text').status_code, 400)

    def test_other_needs_a_note(self):
        other = LostReason.objects.get(name='Other').id
        self.assertEqual(self.mark_lost(self.sales1, lost_reason_ref=other).status_code, 400)
        r = self.patch(self.sales1, self.lead, stage=self.st['Closed Lost'].id, lost_reason_ref=other, lost_reason='went abroad')
        self.assertEqual(r.status_code, 200, r.content)
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.lost_reason, 'Other: went abroad')

    def test_lost_needs_proof_too(self):
        r = self.patch(self.sales1, self.lead, stage=self.st['Closed Lost'].id, lost_reason_ref=reason_id())
        self.assertEqual(r.status_code, 400)

    def test_lost_lead_vanishes_for_staff_and_appears_in_vault_for_admin(self):
        self.assertEqual(self.mark_lost(self.sales1, lost_reason_ref=reason_id()).status_code, 200)
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.lost_reason, 'Not interested')
        for user in (self.sales1, self.pw, self.marketer):
            self.assertNotIn(self.lead.id, self.list_ids(user))
            self.assertEqual(self.as_user(user).get(f'/api/leads/{self.lead.id}/').status_code, 404)
        vault = self.list_ids(self.admin, '/api/lost-vault/?no_pagination=true')
        self.assertIn(self.lead.id, vault)

    def test_vault_is_admin_only(self):
        self.mark_lost(self.sales1, lost_reason_ref=reason_id())
        for user in (self.sales1, self.pw, self.marketer, self.manager):
            self.assertEqual(self.as_user(user).get('/api/lost-vault/').status_code, 403, user.username)
            self.assertEqual(self.as_user(user).post(f'/api/lost-vault/{self.lead.id}/restore/', {}, format='json').status_code, 403)

    def test_restore_needs_reason_and_active_stage_and_is_audited(self):
        self.mark_lost(self.sales1, lost_reason_ref=reason_id())
        url = f'/api/lost-vault/{self.lead.id}/restore/'
        c = self.as_user(self.admin)
        self.assertEqual(c.post(url, {'stage': self.st['S1'].id}, format='json').status_code, 400)
        self.assertEqual(c.post(url, {'reason': 'student called back', 'stage': self.st['Closed Lost'].id}, format='json').status_code, 400)
        r = c.post(url, {'reason': 'student called back', 'stage': self.st['S1'].id}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.stage, self.st['S1'])
        self.assertIsNone(self.lead.lost_reason_ref)
        row = LeadAuditLog.objects.get(lead=self.lead, action='Restored from Lost Vault')
        self.assertEqual((row.user, row.new_value), (self.admin, 'student called back'))
        self.assertEqual(self.as_user(self.admin).get('/api/lost-vault/?no_pagination=true').json(), [])

    def test_lost_reasons_api(self):
        names = {r['name'] for r in self.as_user(self.sales1).get('/api/lost-reasons/').json()}
        self.assertIn('Fees too high', names)
        self.assertEqual(self.as_user(self.sales1).post('/api/lost-reasons/', {'name': 'X'}, format='json').status_code, 403)
        r = self.as_user(self.admin).post('/api/lost-reasons/', {'name': 'Moved city'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.as_user(self.admin).patch(f"/api/lost-reasons/{r.json()['id']}/", {'is_active': False}, format='json')
        self.assertNotIn('Moved city', {x['name'] for x in self.as_user(self.sales1).get('/api/lost-reasons/').json()})


class CertificateAndClosedTests(PipelineBase):
    def upload_cert(self, user, lead, category='cert_10th'):
        f = SimpleUploadedFile('mark.pdf', b'x', content_type='application/pdf')
        return self.as_user(user).post('/api/documents/', {'lead': lead.id, 'file': f, 'category': category}, format='multipart')

    def test_certificates_only_for_paperwork_and_admin(self):
        lead = self.make_lead('C', '9555000030', stage='DocCollection')
        self.assertEqual(self.upload_cert(self.pw, lead).status_code, 201)
        ids = lambda user: {d['id'] for d in self.as_user(user).get(f'/api/documents/?lead={lead.id}&no_pagination=true').json()}
        self.assertEqual(len(ids(self.pw)), 1)
        self.assertEqual(len(ids(self.admin)), 1)
        self.assertEqual(ids(self.manager), set())  # manager can open documents, but not certificates

    def test_closed_lead_is_locked_for_staff_but_not_admin(self):
        lead = self.make_lead('Z', '9555000031', stage='ClassStarted')
        self.assertEqual(self.patch(self.pw, lead, name='New name').status_code, 403)
        self.assertEqual(self.upload(self.pw, lead).status_code, 403)
        self.assertEqual(self.as_user(self.pw).post('/api/activities/', {'lead': lead.id, 'activity_type': 'task', 'note': 'x'}, format='json').status_code, 403)
        self.assertEqual(self.patch(self.admin, lead, name='New name').status_code, 200)

    def test_paperwork_can_move_a_lead_into_the_closed_stage(self):
        lead = self.make_lead('Y', '9555000032', stage='DocCollection')
        Lead.objects.filter(pk=lead.pk).update(stage=self.st['DocCollection'])
        self.upload(self.pw, lead)
        self.assertEqual(self.patch(self.pw, lead, stage=self.st['ClassStarted'].id).status_code, 200)


class RolesAndExternalTests(PipelineBase):
    def test_new_roles_are_seeded(self):
        roles = {r.key: r for r in Role.objects.all()}
        self.assertEqual(roles['paperwork'].pipeline_access, 'paperwork')
        self.assertIn('documents.view_certificates', roles['paperwork'].permissions)
        self.assertNotIn('documents.view_certificates', roles['sales'].permissions)
        self.assertTrue(roles['b2b_partner'].is_external and roles['student'].is_external)
        self.assertFalse(roles['finance'].is_external)
        self.assertIn('vault.view', roles['admin'].permissions)
        self.assertNotIn('vault.view', roles['manager'].permissions)

    def test_external_roles_cannot_use_staff_apis(self):
        partner = make_user('partner', 'b2b_partner')
        student = make_user('stud', 'student')
        for user in (partner, student):
            c = self.as_user(user)
            for url in ('/api/leads/', '/api/documents/', '/api/users/', '/api/stages/', '/api/lost-reasons/', '/api/rbac/catalog/'):
                self.assertEqual(c.get(url).status_code, 403, f'{user.username} {url}')
            # the one staff endpoint they may use: their OWN profile (the app needs it to sign in)
            me = c.get('/api/users/me/')
            self.assertEqual((me.status_code, me.json()['username']), (200, user.username))
            self.assertEqual(c.get(f'/api/users/{self.admin.id}/').status_code, 403)

    def test_role_pipeline_access_is_editable_validated_and_audited(self):
        role = Role.objects.get(key='marketer')
        c = self.as_user(self.admin)
        self.assertEqual(c.patch(f'/api/roles/{role.id}/', {'pipeline_access': 'bogus'}, format='json').status_code, 400)
        r = c.patch(f'/api/roles/{role.id}/', {'pipeline_access': 'sales'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['pipeline_access'], 'sales')
        audit = c.get('/api/rbac/audit/').json()
        audit = audit.get('results', audit)
        self.assertTrue(any('pipeline_access' in (a.get('changes') or {}).get('fields', a.get('changes') or {}) for a in audit))
        self.assertEqual(self.as_user(self.sales1).patch(f'/api/roles/{role.id}/', {'pipeline_access': 'all'}, format='json').status_code, 403)

    def test_stage_pipeline_and_kinds_are_editable_by_stage_managers(self):
        r = self.as_user(self.admin).patch(f"/api/stages/{self.st['S1'].id}/", {'pipeline': 'paperwork'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['pipeline'], 'paperwork')
