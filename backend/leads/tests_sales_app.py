"""Phase 12 tests: the API behind the Sales mobile app (My Day, targets, team view)."""
from datetime import timedelta

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from .models import Activity, LeadHandoff, Reminder, SalesTarget
from .sales_app import period_start
from .tests import make_user
from .tests_pipelines_vault import PipelineBase
from .testing import make_evidence


class SalesAppBase(PipelineBase):
    def remind(self, lead, user, delta, status='pending', note=''):
        return Reminder.objects.create(lead=lead, user=user, scheduled_at=timezone.now() + delta, status=status, note=note)

    def day(self, user):
        r = self.as_user(user).get('/api/my-day/')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()


class MyDayTests(SalesAppBase):
    def test_overdue_today_and_later_follow_ups_are_sorted_into_the_right_list(self):
        lead = self.make_lead('Asha', '9600000001', stage='S1', assigned_to=self.sales1)
        now = timezone.now()
        # keep "today" well inside the day so the test does not depend on the time it runs
        start = period_start('day', now)
        late = self.remind(lead, self.sales1, timedelta(days=-2), note='call back')
        due = Reminder.objects.create(lead=lead, user=self.sales1, scheduled_at=max(now + timedelta(minutes=1), start + timedelta(hours=23, minutes=58)), status='pending')
        later = self.remind(lead, self.sales1, timedelta(days=5))
        done = self.remind(lead, self.sales1, timedelta(days=-3), status='completed')
        d = self.day(self.sales1)
        self.assertEqual([r['id'] for r in d['overdue']], [late.id])
        self.assertEqual(d['overdue'][0]['note'], 'call back')
        self.assertEqual(d['overdue'][0]['lead_name'], 'Asha')
        self.assertEqual([r['id'] for r in d['today']], [due.id])
        self.assertEqual(d['upcoming_count'], 1)
        self.assertNotIn(done.id, [r['id'] for r in d['overdue']])
        self.assertNotIn(later.id, [r['id'] for r in d['today']])

    def test_only_the_signed_in_persons_own_follow_ups_show(self):
        lead = self.make_lead('Asha', '9600000002', stage='S1', assigned_to=self.sales1)
        self.remind(lead, self.sales2, timedelta(days=-1))
        self.assertEqual(self.day(self.sales1)['overdue'], [])

    def test_a_follow_up_on_a_lead_the_person_can_no_longer_see_is_left_out(self):
        lead = self.make_lead('Handed', '9600000003', stage='S2', assigned_to=self.sales1)
        self.remind(lead, self.sales1, timedelta(days=-1))
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        self.assertEqual(self.day(self.sales1)['overdue'], [])

    def test_fresh_leads_are_the_ones_nobody_has_called_yet(self):
        fresh = self.make_lead('Fresh', '9600000004', stage='S1', assigned_to=self.sales1)
        called = self.make_lead('Called', '9600000005', stage='S1', assigned_to=self.sales1, last_contacted_at=timezone.now())
        self.make_lead('Not mine', '9600000006', stage='S1', assigned_to=self.sales2)
        ids = [l['id'] for l in self.day(self.sales1)['new_leads']]
        self.assertEqual(ids, [fresh.id])
        self.assertNotIn(called.id, ids)

    def test_the_queue_counts_unassigned_sales_leads_only(self):
        self.make_lead('Q1', '9600000007', stage='S1')
        self.make_lead('Q2', '9600000008', stage='S1')
        self.make_lead('Owned', '9600000009', stage='S1', assigned_to=self.sales2)
        self.assertEqual(self.day(self.sales1)['queue'], 2)

    def test_phone_numbers_are_hidden_from_a_person_who_may_not_see_them(self):
        lead = self.make_lead('Masked', '9600000010', stage='S1', assigned_to=self.sales1)
        self.remind(lead, self.sales1, timedelta(days=-1))
        self.assertEqual(self.day(self.sales1)['overdue'][0]['phone'], '9600000010')
        hidden = make_user('hidden', 'sales', revoke=['leads.view_contact'])
        lead2 = self.make_lead('Masked2', '9600000011', stage='S1', assigned_to=hidden)
        self.remind(lead2, hidden, timedelta(days=-1))
        d = self.day(hidden)
        self.assertTrue(d['overdue'][0]['phone'].endswith('0011'))
        self.assertNotEqual(d['overdue'][0]['phone'], '9600000011')
        self.assertNotEqual(d['new_leads'][0]['phone'], '9600000011')

    def test_calls_today_counts_only_call_activities_of_this_person(self):
        lead = self.make_lead('Caller', '9600000012', stage='S1', assigned_to=self.sales1)
        Activity.objects.create(lead=lead, user=self.sales1, activity_type='call', note='spoke')
        Activity.objects.create(lead=lead, user=self.sales1, activity_type='email', note='mail')
        Activity.objects.create(lead=lead, user=self.sales2, activity_type='call', note='other')
        self.assertEqual(self.day(self.sales1)['calls_today'], 1)

    def test_the_person_who_cannot_see_leads_gets_403_and_outside_users_too(self):
        nobody = make_user('nobody_x', 'student')
        self.assertEqual(self.as_user(nobody).get('/api/my-day/').status_code, 403)
        self.assertEqual(APIClientNoAuth().get('/api/my-day/').status_code, 401)

    def test_the_number_of_queries_does_not_grow_with_the_number_of_leads(self):
        def queries():
            with CaptureQueriesContext(connection) as ctx:
                self.day(self.sales1)
            return len(ctx)
        base = queries()
        for i in range(12):
            lead = self.make_lead(f'L{i}', f'96100000{i:02d}', stage='S1', assigned_to=self.sales1)
            self.remind(lead, self.sales1, timedelta(days=-1))
        self.assertEqual(queries(), base)


class APIClientNoAuth:
    def get(self, url):
        from rest_framework.test import APIClient
        return APIClient().get(url)


class TargetTests(SalesAppBase):
    def set_target(self, actor, **body):
        return self.as_user(actor).post('/api/sales-targets/', body, format='json')

    def test_admin_sets_targets_and_nobody_else_can(self):
        r = self.set_target(self.admin, user=self.sales1.id, kind='calls', period='day', value=20)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['user_name'], 'sales1')
        for who in (self.sales1, self.manager, self.pw):
            self.assertEqual(self.as_user(who).get('/api/sales-targets/').status_code, 403, who.username)
            self.assertEqual(self.set_target(who, user=who.id, kind='calls', period='day', value=5).status_code, 403, who.username)

    def test_a_manager_who_is_given_the_right_can_set_them(self):
        boss = make_user('chief', 'manager', grant=['targets.manage'])
        self.assertEqual(self.set_target(boss, user=None, kind='calls', period='day', value=10).status_code, 201)

    def test_bad_values_are_refused(self):
        for body in ({'value': 0}, {'value': -3}, {'kind': 'dreams'}, {'period': 'decade'}):
            data = {'user': self.sales1.id, 'kind': 'calls', 'period': 'day', 'value': 5, **body}
            self.assertEqual(self.set_target(self.admin, **data).status_code, 400, body)
        outside = make_user('partner_x', 'b2b_partner')
        self.assertEqual(self.set_target(self.admin, user=outside.id, kind='calls', period='day', value=5).status_code, 400)

    def test_one_target_per_person_kind_and_period_and_one_default(self):
        self.assertEqual(self.set_target(self.admin, user=self.sales1.id, kind='calls', period='day', value=5).status_code, 201)
        self.assertEqual(self.set_target(self.admin, user=self.sales1.id, kind='calls', period='day', value=9).status_code, 400)
        self.assertEqual(self.set_target(self.admin, user=None, kind='calls', period='day', value=5).status_code, 201)
        self.assertEqual(self.set_target(self.admin, user=None, kind='calls', period='day', value=9).status_code, 400)
        self.assertEqual(SalesTarget.objects.count(), 2)

    def test_my_day_shows_progress_and_a_personal_target_beats_the_default(self):
        SalesTarget.objects.create(user=None, kind='calls', period='day', value=10)
        SalesTarget.objects.create(user=self.sales1, kind='calls', period='day', value=4)
        SalesTarget.objects.create(user=None, kind='followups', period='week', value=10)
        lead = self.make_lead('T', '9620000001', stage='S1', assigned_to=self.sales1)
        for _ in range(2):
            Activity.objects.create(lead=lead, user=self.sales1, activity_type='call', note='x')
        make_evidence(lead, self.sales1)
        r = self.as_user(self.sales1).post('/api/reminders/', {'lead': lead.id, 'scheduled_at': (timezone.now() + timedelta(days=1)).isoformat()}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        rows = {(t['kind'], t['period']): t for t in self.day(self.sales1)['targets']}
        self.assertEqual((rows['calls', 'day']['target'], rows['calls', 'day']['done'], rows['calls', 'day']['percent']), (4, 2, 50))
        self.assertEqual((rows['followups', 'week']['target'], rows['followups', 'week']['done']), (10, 1))
        # another rep gets the default of 10 for calls
        other = {(t['kind'], t['period']): t for t in self.day(self.sales2)['targets']}
        self.assertEqual(other['calls', 'day']['target'], 10)

    def test_progress_never_goes_over_100_percent(self):
        SalesTarget.objects.create(user=self.sales1, kind='calls', period='day', value=1)
        lead = self.make_lead('T2', '9620000002', stage='S1', assigned_to=self.sales1)
        for _ in range(3):
            Activity.objects.create(lead=lead, user=self.sales1, activity_type='call', note='x')
        self.assertEqual(self.day(self.sales1)['targets'][0]['percent'], 100)

    def test_handoffs_count_for_the_person_who_handed_over_this_month(self):
        SalesTarget.objects.create(user=self.sales1, kind='handoffs', period='month', value=5)
        lead = self.make_lead('H', '9620000003', stage='S2', assigned_to=self.sales1)
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        self.assertEqual(LeadHandoff.objects.filter(from_user=self.sales1).count(), 1)
        self.assertEqual(self.day(self.sales1)['targets'][0]['done'], 1)
        self.assertEqual(self.day(self.sales2)['targets'], [])

    def test_a_person_with_a_deleted_default_has_no_targets_and_no_error(self):
        self.assertEqual(self.day(self.sales1)['targets'], [])


class TeamActivityTests(SalesAppBase):
    def team(self, user):
        return self.as_user(user).get('/api/team-activity/')

    def test_managers_and_admin_see_every_sales_person_and_the_queue(self):
        lead = self.make_lead('A', '9630000001', stage='S1', assigned_to=self.sales1)
        self.make_lead('B', '9630000002', stage='S1', assigned_to=self.sales1, last_contacted_at=timezone.now())
        self.make_lead('Q', '9630000003', stage='S1')
        self.remind(lead, self.sales1, timedelta(days=-1))
        Activity.objects.create(lead=lead, user=self.sales1, activity_type='call', note='x')
        for who in (self.admin, self.manager):
            r = self.team(who)
            self.assertEqual(r.status_code, 200, r.content)
            data = r.json()
            people = {p['username']: p for p in data['people']}
            self.assertIn('sales1', people)
            self.assertNotIn('pw', people)           # Paperwork is not a sales person
            self.assertNotIn('admin', people)
            p = people['sales1']
            self.assertEqual((p['open_leads'], p['untouched_leads'], p['overdue_followups'], p['calls_today']), (2, 1, 1, 1))
            self.assertEqual(data['queue']['waiting'], 1)

    def test_a_sales_person_cannot_see_the_team(self):
        self.assertEqual(self.team(self.sales1).status_code, 403)
        self.assertEqual(self.team(self.pw).status_code, 403)

    def test_a_deactivated_person_is_not_listed(self):
        self.sales2.is_active = False
        self.sales2.save()
        names = {p['username'] for p in self.team(self.admin).json()['people']}
        self.assertNotIn('sales2', names)

    def test_the_team_view_carries_each_persons_target_progress(self):
        SalesTarget.objects.create(user=None, kind='calls', period='day', value=10)
        lead = self.make_lead('A', '9630000004', stage='S1', assigned_to=self.sales1)
        Activity.objects.create(lead=lead, user=self.sales1, activity_type='call', note='x')
        people = {p['username']: p for p in self.team(self.admin).json()['people']}
        self.assertEqual(people['sales1']['targets'][0]['done'], 1)
        self.assertEqual(people['sales2']['targets'][0]['done'], 0)

    def test_the_number_of_queries_does_not_grow_with_the_number_of_people(self):
        SalesTarget.objects.create(user=None, kind='calls', period='day', value=10)
        def queries():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.team(self.admin).status_code, 200)
            return len(ctx)
        base = queries()
        for i in range(5):
            make_user(f'extra{i}', 'sales')
        self.assertEqual(queries(), base)
