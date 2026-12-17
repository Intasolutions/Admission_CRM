"""Phase 5 tests (docs/roadmap.md, TC5.x): the B2B partner portal."""
import json
from decimal import Decimal as D

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from . import incentives
from .models import IncentiveEntry, Lead, LeadAuditLog, LeadDocument, LeadStage
from .tests import make_user
from .tests_incentives import FinanceBase

PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 20
PDF = b'%PDF-1.4\n%%EOF'


def cert(name='tenth.png', content=PNG):
    return SimpleUploadedFile(name, content)


class PartnerBase(FinanceBase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.partner2 = make_user('partner2', 'b2b_partner')

    def setUp(self):
        cache.clear()

    def submit(self, user=None, phone='9811100001', name='Rohan Das', **files):
        body = {'name': name, 'phone': phone, **files}
        return self.as_user(user or self.partner).post('/api/partner/leads/', body, format='multipart')

    def portal(self, user, path):
        return self.as_user(user).get(f'/api/partner/{path}')


class SubmissionTests(PartnerBase):
    def test_phone_only_is_tier_1_in_the_sales_queue(self):                                    # TC5.1
        r = self.submit()
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['tier'], 1)
        lead = Lead.objects.get(phone='9811100001')
        self.assertEqual((lead.source, lead.source_user, lead.b2b_partner, lead.b2b_tier, lead.assigned_to),
                         ('b2b_partner', self.partner, self.partner, 1, None))
        self.assertEqual(lead.stage.kind, 'open')

    def test_both_certificates_make_tier_2_and_reach_paperwork(self):                           # TC5.2
        r = self.submit(certificate_10th=cert('10.png'), certificate_12th=cert('12.pdf', PDF))
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['tier'], 2)
        self.assertEqual(r.json()['certificates'], {'tenth': True, 'twelfth': True})
        lead = Lead.objects.get(phone='9811100001')
        self.assertEqual(set(lead.documents.values_list('category', flat=True)), {'cert_10th', 'cert_12th'})
        # Sales (no certificate permission) cannot see them; Paperwork and Admin can, once the lead reaches Paperwork
        lead.stage = self.st['Handoff']
        lead.save()
        pw_docs = self.as_user(self.pw).get(f'/api/documents/?lead={lead.id}&no_pagination=true').json()
        self.assertEqual({d['category'] for d in pw_docs}, {'cert_10th', 'cert_12th'})

    def test_one_certificate_is_tier_1_with_a_clear_message_and_can_be_completed_later(self):   # TC5.3
        r = self.submit(certificate_10th=cert())
        self.assertEqual((r.status_code, r.json()['tier']), (201, 1))
        self.assertIn('Tier 2', r.json()['message'])
        lead_id = r.json()['id']
        up = self.as_user(self.partner).post(f'/api/partner/leads/{lead_id}/certificates/', {'certificate_12th': cert('12.png')}, format='multipart')
        self.assertEqual((up.status_code, up.json()['tier']), (200, 2), up.content)
        self.assertEqual(up.json()['certificates'], {'tenth': True, 'twelfth': True})

    def test_bad_files_are_refused_and_nothing_is_created(self):
        bad = [cert('virus.exe', b'MZ\x90'), cert('fake.png', b'not an image'), cert('page.pdf', b'<html>'), cert('empty.png', b''),
               cert('doc.docx', PDF), cert('big.png', PNG + b'0' * (21 * 1024 * 1024))]
        for upload in bad:
            self.assertEqual(self.submit(certificate_10th=upload).status_code, 400, upload.name)
        self.assertFalse(Lead.objects.filter(phone='9811100001').exists())

    def test_bad_input_is_refused(self):
        for over in ({'phone': '123'}, {'phone': 'abcdefghij'}, {'phone': ''}, {'name': ''}, {'name': 'A'}, {'name': 'N' * 101}):
            body = {'name': 'Rohan', 'phone': '9811100002', **over}
            self.assertEqual(self.as_user(self.partner).post('/api/partner/leads/', body, format='multipart').status_code, 400, over)
        self.assertEqual(Lead.objects.filter(b2b_partner=self.partner).count(), 0)

    def test_duplicate_phone_is_refused_without_saying_who_owns_it(self):                       # TC5.8, R5.7
        self.make_lead('Owned', '9811100003', assigned_to=self.sales1)
        self.assertEqual(self.submit(phone='9811100004').status_code, 201)
        replies = []
        for other, phone in ((self.partner, '9811100003'), (self.partner2, '9811100004'), (self.partner, '+91 98111 00003')):
            r = self.submit(user=other, phone=phone)
            self.assertEqual(r.status_code, 400)
            replies.append(r.json())
        self.assertEqual(replies[0], replies[1])
        text = json.dumps(replies).lower()
        for leak in ('sales1', 'partner2', 'owned', 'assigned'):
            self.assertNotIn(leak, text)
        self.assertEqual(Lead.objects.filter(phone='9811100004').count(), 1)

    def test_only_partners_can_submit(self):
        for user in (self.sales1, self.admin, self.pw, self.finance, make_user('stud', 'student')):
            self.assertEqual(self.submit(user=user, phone='9811100009').status_code, 403, user.username)
        self.assertFalse(Lead.objects.filter(phone='9811100009').exists())

    def test_submission_is_audited(self):
        lead_id = self.submit().json()['id']
        self.assertTrue(LeadAuditLog.objects.filter(lead_id=lead_id, action='Partner Submission').exists())


class VisibilityTests(PartnerBase):
    def test_a_partner_only_ever_sees_their_own_leads(self):                                    # TC5.4
        mine = self.submit().json()['id']
        theirs = self.submit(user=self.partner2, phone='9811100005').json()['id']
        staff = self.make_lead('Staff lead', '9811100006', assigned_to=self.sales1)
        listing = {x['id'] for x in self.portal(self.partner, 'leads/').json()}
        self.assertEqual(listing, {mine})
        self.assertEqual(self.portal(self.partner, f'leads/{mine}/').status_code, 200)
        for other_id in (theirs, staff.id, 999999):
            self.assertEqual(self.portal(self.partner, f'leads/{other_id}/').status_code, 404)
        r = self.as_user(self.partner).post(f'/api/partner/leads/{theirs}/certificates/', {'certificate_10th': cert()}, format='multipart')
        self.assertEqual(r.status_code, 404)

    def test_the_response_has_only_the_agreed_fields_and_no_internal_data(self):               # TC5.5
        lead_id = self.submit().json()['id']
        Lead.objects.filter(pk=lead_id).update(assigned_to=self.sales1, deal_value=D('5000'), lost_reason='secret reason')
        LeadAuditLog.objects.create(lead_id=lead_id, user=self.sales1, action='Note', new_value='internal note')
        row = self.portal(self.partner, f'leads/{lead_id}/').json()
        self.assertEqual(set(row), {'id', 'name', 'phone', 'tier', 'status', 'submitted_at', 'certificates'})
        everything = json.dumps([row, self.portal(self.partner, 'leads/').json(), self.portal(self.partner, 'earnings/').json()]).lower()
        for leak in ('sales1', 'internal note', 'secret reason', '5000', 'assigned', 'stage_name', 'deal_value'):
            self.assertNotIn(leak, everything, leak)

    def test_partners_and_students_cannot_use_staff_apis_and_staff_cannot_use_the_portal(self):  # TC5.6
        student = make_user('stud', 'student')
        for who in (self.partner, student):
            c = self.as_user(who)
            for url in ('/api/leads/', '/api/documents/', '/api/incentives/my/', '/api/courses/', '/api/colleges/', '/api/stages/'):
                self.assertEqual(c.get(url).status_code, 403, f'{who.username} {url}')
        for who in (self.sales1, self.admin, self.finance, student):
            for path in ('leads/', 'earnings/'):
                self.assertEqual(self.portal(who, path).status_code, 403, f'{who.username} {path}')

    def test_anonymous_calls_are_refused(self):
        from rest_framework.test import APIClient
        for path in ('leads/', 'earnings/'):
            self.assertEqual(APIClient().get(f'/api/partner/{path}').status_code, 401)

    def test_statuses_are_plain_words_and_never_reveal_why(self):                               # R5.4
        lead_id = self.submit().json()['id']
        lead = Lead.objects.get(pk=lead_id)
        wanted = [('New Lead', 'In Sales Counseling'), ('Handoff', 'Under Paperwork'), ('DocCollection', 'Under Paperwork'),
                  ('Closed Won', 'Seat Converted'), ('Closed Lost', 'Closed'), ('Domestic', 'Closed'), ('Next Intake', 'Closed')]
        for stage_name, label in wanted:
            Lead.objects.filter(pk=lead.pk).update(stage=self.st[stage_name], lost_reason='too expensive')
            got = self.portal(self.partner, f'leads/{lead_id}/').json()['status']
            self.assertEqual(got, label, stage_name)
        stage = self.st['Closed Lost']
        stage.partner_label = 'Not proceeding'
        stage.save()
        Lead.objects.filter(pk=lead.pk).update(stage=stage)
        self.assertEqual(self.portal(self.partner, f'leads/{lead_id}/').json()['status'], 'Not proceeding')

    def test_admin_can_edit_the_portal_labels_on_a_stage(self):
        r = self.as_user(self.admin).patch(f"/api/stages/{self.st['S1'].id}/", {'partner_label': 'Counselling', 'student_label': 'Talking to a counselor'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['partner_label'], 'Counselling')
        self.assertEqual(self.as_user(self.sales1).patch(f"/api/stages/{self.st['S1'].id}/", {'partner_label': 'x'}, format='json').status_code, 403)


class AccountTests(PartnerBase):
    def test_admin_creates_a_partner_account_that_can_sign_in_and_see_only_itself(self):       # R5.1
        c = self.as_user(self.admin)
        r = c.post('/api/users/', {'username': 'newpartner', 'password': 'Str0ng-pass-99', 'role': 'b2b_partner'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        from rest_framework.test import APIClient
        login = APIClient().post('/api/token/', {'username': 'newpartner', 'password': 'Str0ng-pass-99'}, format='json')
        self.assertEqual(login.status_code, 200)
        api = APIClient()
        api.credentials(HTTP_AUTHORIZATION=f"Bearer {login.json()['access']}")
        me = api.get('/api/users/me/').json()
        self.assertEqual((me['username'], me['role']), ('newpartner', 'b2b_partner'))
        self.assertEqual(api.get('/api/partner/leads/').status_code, 200)
        self.assertEqual(api.get('/api/leads/').status_code, 403)

    def test_a_deactivated_partner_cannot_sign_in_but_their_leads_stay(self):                  # TC5.9
        lead_id = self.submit().json()['id']
        self.partner.is_active = False
        self.partner.save()
        from rest_framework.test import APIClient
        r = APIClient().post('/api/token/', {'username': 'partner', 'password': 'pass12345'}, format='json')
        self.assertEqual(r.status_code, 401)
        self.assertTrue(Lead.objects.filter(pk=lead_id, b2b_partner=self.partner).exists())
        self.assertEqual(self.as_user(self.admin).get(f'/api/leads/{lead_id}/').status_code, 200)


class MoneyTests(PartnerBase):
    def partner_lead(self, phone, tier_files):
        lead_id = self.submit(phone=phone, **tier_files).json()['id']
        lead = Lead.objects.get(pk=lead_id)
        lead.course = self.course
        lead.stage = self.st['Offer']
        lead.save()
        from .testing import make_evidence
        from .models import LeadHandoff
        make_evidence(lead, self.sales1)
        LeadHandoff.objects.create(lead=lead, from_user=self.sales1)
        make_evidence(lead, self.pw)
        return lead

    def test_tier_2_conversion_uses_the_tier_2_rate_and_tier_1_the_tier_1_rate(self):          # TC5.10
        t1 = self.partner_lead('9811100011', {})
        t2 = self.partner_lead('9811100012', {'certificate_10th': cert(), 'certificate_12th': cert('b.png')})
        self.convert(t1)
        self.convert(t2)
        got = lambda lead: IncentiveEntry.objects.get(lead=lead, role='b2b_partner').amount
        self.assertEqual(got(t1), D('10000.00'))     # rule: tier 1 = 10% of 100,000
        self.assertEqual(got(t2), D('20000.00'))     # tier 2 = 20%

    def test_when_finance_pays_the_lead_leaves_the_portal_but_the_history_stays(self):          # TC5.7, R5.5, R5.6
        lead = self.partner_lead('9811100013', {})
        other = self.partner_lead('9811100014', {})
        self.convert(lead)
        self.assertEqual({x['id'] for x in self.portal(self.partner, 'leads/').json()}, {lead.id, other.id})
        earnings = self.portal(self.partner, 'earnings/').json()
        self.assertEqual((earnings['payable'], earnings['paid']), ('10000.00', '0.00'))
        incentives.settle(self.partner.id, self.finance, 'UTR-P-1', timezone.localdate())
        self.assertEqual({x['id'] for x in self.portal(self.partner, 'leads/').json()}, {other.id})   # gone at once
        self.assertEqual(self.portal(self.partner, f'leads/{lead.id}/').status_code, 404)
        earnings = self.portal(self.partner, 'earnings/').json()
        self.assertEqual((earnings['payable'], earnings['paid']), ('0.00', '10000.00'))
        self.assertEqual(earnings['payments'][0]['reference'], 'UTR-P-1')
        self.assertEqual(self.as_user(self.finance).get('/api/incentives/ledger/').json()[0]['beneficiary_name'], 'partner')
        self.assertEqual(self.as_user(self.admin).get(f'/api/leads/{lead.id}/').status_code, 200)    # still in the CRM

    def test_a_partner_sees_only_their_own_money(self):
        mine = self.partner_lead('9811100015', {})
        self.convert(mine)
        other = self.portal(self.partner2, 'earnings/').json()
        self.assertEqual((other['payable'], other['entries'], other['payments']), ('0.00', [], []))
        self.assertNotIn('Seat', json.dumps(other))
        mine_rows = self.portal(self.partner, 'earnings/').json()['entries']
        self.assertEqual([e['student'] for e in mine_rows], [mine.name])
        self.assertEqual(set(mine_rows[0]), {'id', 'student', 'amount', 'status'})

    def test_unpaid_conversion_stays_visible_to_the_partner(self):
        lead = self.partner_lead('9811100016', {})
        self.convert(lead)
        row = self.portal(self.partner, f'leads/{lead.id}/').json()
        self.assertEqual(row['status'], 'Seat Converted')
