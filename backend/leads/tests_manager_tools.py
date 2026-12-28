"""A3: call lists, the team and counsellor reports and the admissions target."""
from datetime import timedelta

from django.db import connection
from django.test.utils import CaptureQueriesContext

from .models import CallList, SalesTarget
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
