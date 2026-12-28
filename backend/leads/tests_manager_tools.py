"""A3: call lists, the team and counsellor reports and the admissions target."""
from datetime import timedelta

from django.db import connection
from django.test.utils import CaptureQueriesContext

from .models import CallList, Role, SalesTarget
from .tests_sales_app import SalesAppBase
from .testing import make_evidence


class ManagerBase(SalesAppBase):
    def lead(self, n, owner=None, stage='S1', **extra):
        return self.make_lead(f'L{n}', f'969000{n:04d}', stage=stage, assigned_to=owner, **extra)

    def make_list(self, user=None, **body):
        body = {'name': 'Morning calls', 'assigned_to': self.sales1.id, **body}
        return self.as_user(user or self.admin).post('/api/call-lists/', body, format='json')

    def call(self, user, lead, **fields):
        r = self.as_user(user).post('/api/activities/', {'lead': lead.id, 'activity_type': 'call', 'note': 'called', **fields}, format='json')
        self.assertEqual(r.status_code, 201, r.content)


class CallListTests(ManagerBase):
    def test_a_list_of_named_leads_holds_only_what_the_person_may_open(self):
        mine, theirs = self.lead(1, self.sales1), self.lead(2, self.sales2)
        r = self.make_list(lead_ids=[mine.id, theirs.id])
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['total'], r.json()['skipped']), (1, 1))

    def test_picking_never_called_leads(self):
        fresh = self.lead(1, self.sales1)
        called = self.lead(2, self.sales1)
        self.call(self.sales1, called)
        r = self.make_list(pick='never_called')
        items = self.as_user(self.sales1).get(f"/api/call-lists/{r.json()['id']}/").json()['items']
        self.assertEqual([i['lead_id'] for i in items], [fresh.id])

    def test_a_call_ticks_the_lead_off_and_it_can_be_unticked(self):
        lead = self.lead(1, self.sales1)
        pk = self.make_list(lead_ids=[lead.id]).json()['id']
        self.call(self.sales1, lead, call_outcome='no_answer')
        data = self.as_user(self.sales1).get(f'/api/call-lists/{pk}/').json()
        self.assertEqual((data['done'], data['total']), (1, 1))
        url = f"/api/call-lists/{pk}/items/{data['items'][0]['id']}/"
        self.assertIsNone(self.as_user(self.sales1).post(url, {'done': False}, format='json').json()['done_at'])
        self.assertIsNotNone(self.as_user(self.sales1).post(url, {}, format='json').json()['done_at'])

    def test_someone_elses_call_does_not_tick_it(self):
        lead = self.lead(1, self.sales1)
        pk = self.make_list(lead_ids=[lead.id]).json()['id']
        self.call(self.admin, lead)
        self.assertEqual(self.as_user(self.admin).get('/api/call-lists/').json()[0]['done'], 0)
        self.assertEqual(CallList.objects.get(pk=pk).items.filter(done_at__isnull=False).count(), 0)

    def test_a_person_sees_only_their_own_lists(self):
        pk = self.make_list(lead_ids=[self.lead(1, self.sales1).id]).json()['id']
        self.assertEqual(self.as_user(self.sales2).get('/api/call-lists/').json(), [])
        self.assertEqual(self.as_user(self.sales2).get(f'/api/call-lists/{pk}/').status_code, 404)
        self.assertEqual(self.as_user(self.sales1).delete(f'/api/call-lists/{pk}/').status_code, 403)
        self.assertEqual(self.as_user(self.admin).delete(f'/api/call-lists/{pk}/').status_code, 204)

    def test_bad_requests_are_refused(self):
        self.lead(1, self.sales1)
        for body in ({'name': ''}, {'pick': 'everything'}, {'pick': 'all_open', 'assigned_to': self.partner.id if hasattr(self, 'partner') else 0},
                     {'lead_ids': 'x'}, {'lead_ids': [999999]}):
            self.assertEqual(self.make_list(**body).status_code, 400, body)
        self.assertFalse(CallList.objects.exists())


class ReportTests(ManagerBase):
    def admit(self, lead):
        """Sales hands over, Paperwork's side reaches a won stage (written directly: the rules are tested elsewhere)."""
        from .models import LeadStage
        won, _ = LeadStage.objects.get_or_create(name='Seat won', defaults={'order': 25, 'pipeline': 'paperwork', 'kind': 'won', 'probability': 100})
        lead.stage = won
        lead.save(update_fields=['stage'])
        lead.refresh_from_db()

    def test_reaching_a_won_stage_counts_as_an_admission_for_the_person_who_handed_over(self):
        lead = self.lead(1, self.sales1, stage='S2')
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        self.admit(lead)
        self.assertEqual(lead.admitted_by, self.sales1)
        self.assertIsNotNone(lead.admitted_at)
        SalesTarget.objects.create(user=None, kind='admissions', period='month', value=4)
        progress = [t for t in self.day(self.sales1)['targets'] if t['kind'] == 'admissions'][0]
        self.assertEqual((progress['done'], progress['target']), (1, 4))
        report = self.as_user(self.admin).get('/api/team-report/').json()
        row = {p['username']: p for p in report['people']}['sales1']
        self.assertEqual((row['admissions'], row['admission_target'], report['admitted']), (1, 4, 1))

    def test_going_back_takes_the_admission_away(self):
        lead = self.lead(1, self.sales1)
        self.admit(lead)
        lead.stage = self.st['S1']
        lead.save(update_fields=['stage'])
        lead.refresh_from_db()
        self.assertIsNone(lead.admitted_at)

    def test_the_counsellor_report_counts_reached_calls_and_talk_time(self):
        a, b = self.lead(1, self.sales1), self.lead(2, self.sales1)
        self.call(self.sales1, a, call_outcome='interested', call_duration=200)
        self.call(self.sales1, a, call_outcome='no_answer')
        self.call(self.sales1, b, call_outcome='busy')
        data = self.as_user(self.admin).get(f'/api/team-report/{self.sales1.id}/').json()
        self.assertEqual((data['open_leads'], data['reached'], data['not_reached']), (2, 1, 1))
        self.assertEqual((data['calls'], data['answered'], data['answered_percent'], data['talk_seconds']), (3, 1, 33, 200))
        self.assertEqual(data['longest_calls'][0]['call_duration'], 200)
        self.assertEqual(len(data['recent_calls']), 3)

    def test_another_month_is_empty(self):
        self.call(self.sales1, self.lead(1, self.sales1), call_outcome='interested')
        data = self.as_user(self.admin).get('/api/team-report/?month=2001-01').json()
        self.assertEqual((data['month'], data['calls']), ('2001-01', 0))

    def test_reports_are_for_people_who_see_every_lead(self):
        self.assertEqual(self.as_user(self.sales1).get('/api/team-report/').status_code, 403)
        self.assertEqual(self.as_user(self.admin).get('/api/team-report/999999/').status_code, 404)

    def test_queries_do_not_grow_with_the_people_or_calls(self):
        def queries():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.as_user(self.admin).get('/api/team-report/').status_code, 200)
            return len(ctx)
        base = queries()
        from .tests import make_user
        for i in range(4):
            person = make_user(f'more{i}', 'sales')
            self.call(person, self.lead(10 + i, person))
        self.assertEqual(queries(), base)


class ApplicationFormTests(ManagerBase):
    """A5: the application form of an enquiry."""

    def url(self, lead):
        return f'/api/leads/{lead.id}/application/'

    def make(self, questions=''):
        from .models import Course
        course = Course.objects.create(name='BBA', application_questions=questions)
        lead = self.lead(1, self.sales1, course=course)
        data = self.as_user(self.sales1).post(self.url(lead), {}, format='json').json()
        return lead, data, '/api/public/application/' + data['link'].rstrip('/').split('/')[-1] + '/'

    FULL = {'date_of_birth': '2007-01-02', 'parent_name': 'P', 'parent_phone': '9000000000', 'address': 'Here', 'qualification': '12th'}

    def test_the_student_fills_it_in_once_from_the_link(self):
        from rest_framework.test import APIClient
        lead, data, link = self.make('*Preferred batch\nHostel needed?')
        self.assertEqual([q['label'] for q in data['questions']][-2:], ['Preferred batch', 'Hostel needed?'])
        page = APIClient().get(link)
        self.assertContains(page, 'Preferred batch')
        self.assertNotContains(page, lead.phone)
        self.assertContains(APIClient().post(link, self.FULL), 'Please answer: Preferred batch', status_code=400)
        self.assertContains(APIClient().post(link, {**self.FULL, 'q:Preferred batch': '<b>July</b>'}), 'Thank you')
        APIClient().post(link, {**self.FULL, 'q:Preferred batch': 'changed'})
        state = self.as_user(self.sales1).get(self.url(lead)).json()
        self.assertEqual((state['filled_by'], state['answers']['q:Preferred batch']), ('the student (link)', '<b>July</b>'))

    def test_staff_can_fill_it_in(self):
        lead, _, _ = self.make()
        self.assertEqual(self.as_user(self.sales1).post(self.url(lead), {'answers': {}}, format='json').status_code, 400)
        r = self.as_user(self.sales1).post(self.url(lead), {'answers': self.FULL}, format='json')
        self.assertEqual((r.status_code, r.json()['filled_by']), (200, 'sales1'))

    def test_only_people_who_may_open_the_lead(self):
        lead, _, _ = self.make()
        self.assertEqual(self.as_user(self.pw).get(self.url(lead)).status_code, 404)
        from rest_framework.test import APIClient
        self.assertEqual(APIClient().get('/api/public/application/nonsense/').status_code, 404)


class AdmissionTests(ManagerBase):
    """A7: admitting a student and the money."""

    def setUp(self):
        from .models import Batch, Course
        # Sales does not admit by default; this gives the rep the permission so the fee rules can be tried as one
        role = Role.objects.get(key='sales')
        role.permissions = list(role.permissions) + ['admissions.create']
        role.save(update_fields=['permissions'])
        self.course = Course.objects.create(name='BBA', fee_total=100000)
        self.batch = Batch.objects.create(course=self.course, name='Morning', capacity=1)
        self.student = self.lead(1, self.sales1, course=self.course)

    def url(self, lead=None):
        return f'/api/leads/{(lead or self.student).id}/admission/'

    def admit(self, user=None, lead=None, **body):
        body = {'academic_note': 'Mornings', **body}
        return self.as_user(user or self.sales1).post(self.url(lead), body, format='json')

    def test_admitting_gives_a_number_a_receipt_and_a_balance(self):
        r = self.admit(batch=self.batch.id, payment={'amount': '25000', 'mode': 'upi', 'reference': 'T1'})
        self.assertEqual(r.status_code, 201, r.content)
        a = r.json()['admission']
        self.assertTrue(a['number'].startswith('ADM-'))
        self.assertEqual((a['agreed_fee'], a['paid'], a['balance']), ('100000.00', '25000.00', '75000.00'))
        receipt = self.as_user(self.sales1).get(f"/api/payments/{a['payments'][0]['id']}/receipt/")
        self.assertContains(receipt, a['payments'][0]['receipt_number'])

    def test_admitting_does_not_move_the_stage(self):
        stage = self.student.stage_id
        self.admit()
        self.student.refresh_from_db()
        self.assertEqual(self.student.stage_id, stage)

    def test_only_a_manager_changes_the_fee_and_must_say_why(self):
        self.assertEqual(self.admit(agreed_fee='90000', discount_reason='sibling').status_code, 403)
        self.assertEqual(self.admit(self.admin, agreed_fee='90000').status_code, 400)
        self.assertEqual(self.admit(self.admin, agreed_fee='90000', discount_reason='sibling').status_code, 201)

    def test_bad_admissions_are_refused_and_leave_nothing(self):
        from .models import Admission
        for body in ({'academic_note': ''}, {'payment': {'amount': '200000', 'mode': 'cash'}}, {'payment': {'amount': '10', 'mode': 'gold'}},
                     {'balance_due_date': '2027-13-40'}, {'batch': 999999}, {'payment': {'amount': '10', 'mode': 'cash', 'paid_on': '2999-01-01'}}):
            self.assertEqual(self.admit(**body).status_code, 400, body)
        self.assertFalse(Admission.objects.exists())

    def test_once_only_and_a_full_batch_refuses(self):
        self.assertEqual(self.admit(batch=self.batch.id).status_code, 201)
        self.assertEqual(self.admit().status_code, 400)
        other = self.lead(2, self.sales1, course=self.course)
        self.assertEqual(self.admit(lead=other, batch=self.batch.id).status_code, 400)

    def test_payments_balances_and_cancelling(self):
        pk = self.admit(balance_due_date='2001-01-01').json()['admission']['id']
        url = f'/api/admissions/{pk}/payments/'
        self.assertEqual(self.as_user(self.sales1).post(url, {'amount': '1', 'mode': 'cash'}, format='json').status_code, 403)
        r = self.as_user(self.admin).post(url, {'amount': '40000', 'mode': 'cash'}, format='json')
        self.assertEqual(r.json()['balance'], '60000.00')
        rows = self.as_user(self.admin).get('/api/admissions/?overdue=1').json()
        self.assertEqual((len(rows), rows[0]['balance'], rows[0]['overdue']), (1, '60000.00', True))
        payment = r.json()['payments'][0]['id']
        cancel = f'/api/payments/{payment}/cancel/'
        self.assertEqual(self.as_user(self.admin).post(cancel, {}, format='json').status_code, 400)
        self.assertEqual(self.as_user(self.admin).post(cancel, {'reason': 'wrong'}, format='json').json()['balance'], '100000.00')
        self.assertEqual(self.as_user(self.admin).post(cancel, {'reason': 'again'}, format='json').status_code, 400)

    def test_a_lead_with_an_admission_cannot_be_deleted(self):
        from .models import Admission
        self.admit()
        r = self.as_user(self.admin).delete(f'/api/leads/{self.student.id}/')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertTrue(Admission.objects.exists())

    def test_someone_who_cannot_open_the_lead_sees_nothing(self):
        a = self.admit(payment={'amount': '5', 'mode': 'cash'}).json()['admission']
        self.assertEqual(self.as_user(self.pw).get(self.url()).status_code, 404)
        self.assertEqual(self.as_user(self.pw).get(f"/api/payments/{a['payments'][0]['id']}/receipt/").status_code, 404)


class DeviceCallTests(ManagerBase):
    """A6: calls read from the phone's call log."""

    def test_the_same_device_call_is_saved_once(self):
        lead = self.lead(1, self.sales1)
        body = {'lead': lead.id, 'activity_type': 'call', 'note': 'called', 'device_call_id': 'log-7', 'call_duration': 30, 'call_status': 'connected'}
        first = self.as_user(self.sales1).post('/api/activities/', body, format='json')
        again = self.as_user(self.sales1).post('/api/activities/', body, format='json')
        self.assertEqual((first.status_code, again.status_code, first.json()['id']), (201, 200, again.json()['id']))
        self.assertEqual(lead.activities.count(), 1)
        other = self.as_user(self.admin).post('/api/activities/', body, format='json')      # another phone's log-7
        self.assertEqual(other.status_code, 201)

    def test_numbers_are_matched_only_to_leads_the_person_may_open(self):
        mine, theirs = self.lead(1, self.sales1), self.lead(2, self.sales2)
        numbers = ['+91 ' + mine.phone[-10:], theirs.phone, '12', 'abc']
        data = self.as_user(self.sales1).post('/api/match-phones/', {'numbers': numbers}, format='json').json()
        self.assertEqual([v['lead_id'] for v in data.values()], [mine.id])
        self.assertEqual(self.as_user(self.sales1).post('/api/match-phones/', {}, format='json').status_code, 400)
