"""Phase 12 tests: the API behind the Sales mobile app (My Day, targets, team view)."""
from datetime import timedelta

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from django.utils.dateparse import parse_datetime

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


class PhoneListTests(SalesAppBase):
    """A1: what the phone's Leads tab needs: the next follow-up per lead, one-tap lists and sorting."""

    def rows(self, user, query=''):
        r = self.as_user(user).get(f'/api/leads/?no_pagination=true{query}')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def ids(self, user, query=''):
        return [row['id'] for row in self.rows(user, query)]

    def test_each_lead_row_carries_its_next_follow_up(self):
        lead = self.make_lead('Asha', '9640000001', stage='S1', assigned_to=self.sales1)
        later = self.remind(lead, self.sales1, timedelta(days=5))
        sooner = self.remind(lead, self.sales1, timedelta(days=2))
        self.remind(lead, self.sales1, timedelta(days=1), status='completed')
        shown = parse_datetime(self.rows(self.sales1)[0]['next_followup_at'])
        self.assertEqual(shown, sooner.scheduled_at)
        self.assertNotEqual(shown, later.scheduled_at)

    def test_a_lead_with_no_follow_up_shows_none(self):
        self.make_lead('Bare', '9640000002', stage='S1', assigned_to=self.sales1)
        self.assertIsNone(self.rows(self.sales1)[0]['next_followup_at'])

    def test_an_overdue_follow_up_is_still_the_next_one(self):
        lead = self.make_lead('Late', '9640000003', stage='S1', assigned_to=self.sales1)
        late = self.remind(lead, self.sales1, timedelta(days=-2))
        self.remind(lead, self.sales1, timedelta(days=3))
        self.assertEqual(parse_datetime(self.rows(self.sales1)[0]['next_followup_at']), late.scheduled_at)
        self.assertEqual(self.ids(self.sales1, '&quick=overdue'), [lead.id])

    def test_quick_overdue_lists_only_leads_with_a_late_follow_up(self):
        late = self.make_lead('Late', '9640000004', stage='S1', assigned_to=self.sales1)
        ok = self.make_lead('Fine', '9640000005', stage='S1', assigned_to=self.sales1)
        done = self.make_lead('Done', '9640000006', stage='S1', assigned_to=self.sales1)
        self.remind(late, self.sales1, timedelta(days=-1))
        self.remind(ok, self.sales1, timedelta(days=4))
        self.remind(done, self.sales1, timedelta(days=-1), status='completed')
        self.assertEqual(self.ids(self.sales1, '&quick=overdue'), [late.id])

    def test_quick_today_lists_follow_ups_still_to_come_today(self):
        now = timezone.now()
        tonight = max(now + timedelta(minutes=1), period_start('day', now) + timedelta(hours=23, minutes=58))
        today = self.make_lead('Today', '9640000007', stage='S1', assigned_to=self.sales1)
        other = self.make_lead('Later', '9640000008', stage='S1', assigned_to=self.sales1)
        Reminder.objects.create(lead=today, user=self.sales1, scheduled_at=tonight, status='pending')
        self.remind(other, self.sales1, timedelta(days=3))
        self.assertEqual(self.ids(self.sales1, '&quick=today'), [today.id])

    def test_quick_never_called_and_no_follow_up(self):
        never = self.make_lead('Never', '9640000009', stage='S1', assigned_to=self.sales1)
        called = self.make_lead('Called', '9640000010', stage='S1', assigned_to=self.sales1, last_contacted_at=timezone.now())
        self.remind(never, self.sales1, timedelta(days=2))
        self.assertEqual(self.ids(self.sales1, '&quick=never_called'), [never.id])
        self.assertEqual(self.ids(self.sales1, '&quick=no_followup'), [called.id])

    def test_sorting_by_next_call_puts_the_soonest_first_and_leads_without_one_last(self):
        a = self.make_lead('A', '9640000011', stage='S1', assigned_to=self.sales1)
        b = self.make_lead('B', '9640000012', stage='S1', assigned_to=self.sales1)
        c = self.make_lead('C', '9640000013', stage='S1', assigned_to=self.sales1)
        self.remind(a, self.sales1, timedelta(days=5))
        self.remind(b, self.sales1, timedelta(days=1))
        self.assertEqual(self.ids(self.sales1, '&sort=next_call'), [b.id, a.id, c.id])

    def test_the_quick_lists_never_show_a_lead_the_person_may_not_see(self):
        # a Sales rep sees only the leads assigned to them (and the shared queue), whatever the filter says
        mine = self.make_lead('Mine', '9640000014', stage='S1', assigned_to=self.sales1)
        theirs = self.make_lead('Theirs', '9640000015', stage='S1', assigned_to=self.sales2)
        self.assertEqual(self.ids(self.sales1, '&quick=never_called'), [mine.id])
        self.assertNotIn(theirs.id, self.ids(self.sales1, f'&quick=never_called&assigned_to={self.sales2.id}'))

    def test_a_filter_does_not_add_queries_per_lead(self):
        for i in range(3):
            lead = self.make_lead(f'L{i}', f'96500000{i:02d}', stage='S1', assigned_to=self.sales1)
            self.remind(lead, self.sales1, timedelta(days=i - 1))
        def queries():
            with CaptureQueriesContext(connection) as ctx:
                self.rows(self.sales1, '&quick=overdue&sort=next_call')
            return len(ctx)
        base = queries()
        for i in range(5):
            lead = self.make_lead(f'M{i}', f'96600000{i:02d}', stage='S1', assigned_to=self.sales1)
            self.remind(lead, self.sales1, timedelta(days=-1))
        self.assertEqual(queries(), base)


class MyFollowUpsTests(SalesAppBase):
    def get(self, user):
        r = self.as_user(user).get('/api/my-followups/')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_three_lists_overdue_today_and_coming_up(self):
        lead = self.make_lead('Asha', '9660000001', stage='S1', assigned_to=self.sales1)
        now = timezone.now()
        tonight = max(now + timedelta(minutes=1), period_start('day', now) + timedelta(hours=23, minutes=58))
        late = self.remind(lead, self.sales1, timedelta(days=-2), note='call back')
        today = Reminder.objects.create(lead=lead, user=self.sales1, scheduled_at=tonight, status='pending')
        later = self.remind(lead, self.sales1, timedelta(days=4))
        self.remind(lead, self.sales1, timedelta(days=-5), status='completed')
        data = self.get(self.sales1)
        self.assertEqual([r['id'] for r in data['overdue']], [late.id])
        self.assertEqual(data['overdue'][0]['note'], 'call back')
        self.assertEqual([r['id'] for r in data['today']], [today.id])
        self.assertEqual([r['id'] for r in data['later']], [later.id])
        self.assertEqual(data['later_total'], 1)

    def test_only_my_own_follow_ups(self):
        lead = self.make_lead('Asha', '9660000002', stage='S1', assigned_to=self.sales1)
        self.remind(lead, self.sales2, timedelta(days=-1))
        self.remind(lead, self.sales2, timedelta(days=3))
        data = self.get(self.sales1)
        self.assertEqual((data['overdue'], data['today'], data['later']), ([], [], []))

    def test_a_lead_that_left_my_view_is_left_out(self):
        lead = self.make_lead('Handed', '9660000003', stage='S2', assigned_to=self.sales1)
        self.remind(lead, self.sales1, timedelta(days=3))
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        self.assertEqual(self.get(self.sales1)['later'], [])

    def test_signed_out_is_refused(self):
        from rest_framework.test import APIClient
        self.assertEqual(APIClient().get('/api/my-followups/').status_code, 401)


class WhatsAppAndNoteActivityTests(SalesAppBase):
    def log(self, user, lead, kind, note='x'):
        return self.as_user(user).post('/api/activities/', {'lead': lead.id, 'activity_type': kind, 'note': note}, format='json')

    def test_a_whatsapp_message_and_a_note_can_be_logged(self):
        lead = self.make_lead('Asha', '9670000001', stage='S1', assigned_to=self.sales1)
        self.assertEqual(self.log(self.sales1, lead, 'whatsapp', 'Message sent').status_code, 201)
        self.assertEqual(self.log(self.sales1, lead, 'note', 'Parents want a callback').status_code, 201)
        self.assertEqual(Activity.objects.filter(lead=lead).count(), 2)

    def test_a_whatsapp_message_does_not_count_as_a_call(self):
        lead = self.make_lead('Asha', '9670000002', stage='S1', assigned_to=self.sales1)
        self.assertEqual(self.log(self.sales1, lead, 'whatsapp').status_code, 201)
        lead.refresh_from_db()
        self.assertIsNone(lead.last_contacted_at)
        self.assertEqual(self.day(self.sales1)['calls_today'], 0)

    def test_an_unknown_type_is_still_refused(self):
        lead = self.make_lead('Asha', '9670000003', stage='S1', assigned_to=self.sales1)
        self.assertEqual(self.log(self.sales1, lead, 'carrier_pigeon').status_code, 400)


class CallLogTests(SalesAppBase):
    """A2: the structured call log: direction, answered or not, talk time and outcome, and the Recent calls list."""

    def log(self, user, lead, **fields):
        body = {'lead': lead.id, 'activity_type': 'call', 'note': 'called', **fields}
        return self.as_user(user).post('/api/activities/', body, format='json')

    def recent(self, user, query=''):
        return self.as_user(user).get(f'/api/recent-calls/{query}')

    def lead(self, phone='9680000001', owner=None, stage='S1'):
        return self.make_lead('Asha', phone, stage=stage, assigned_to=owner or self.sales1)

    def test_an_answered_call_keeps_its_details(self):
        r = self.log(self.sales1, self.lead(), call_outcome='interested', call_duration=180)
        self.assertEqual(r.status_code, 201, r.content)
        saved = Activity.objects.get(pk=r.json()['id'])
        self.assertEqual((saved.call_direction, saved.call_status, saved.call_duration, saved.call_outcome),
                         ('outgoing', 'connected', 180, 'interested'))

    def test_the_outcome_decides_whether_the_call_was_answered(self):
        lead = self.lead()
        cases = [({'call_outcome': 'no_answer'}, 'no_answer'), ({'call_outcome': 'busy'}, 'busy'),
                 ({'call_outcome': 'no_answer', 'call_direction': 'incoming'}, 'missed'),
                 ({'call_outcome': 'wrong_number'}, '')]
        for fields, expected in cases:
            r = self.log(self.sales1, lead, **fields)
            self.assertEqual((r.status_code, r.json()['call_status']), (201, expected), fields)

    def test_a_call_without_details_is_still_accepted(self):
        r = self.log(self.sales1, self.lead())
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['call_direction'], r.json()['call_status'], r.json()['call_duration']), ('', '', None))

    def test_details_that_contradict_each_other_are_refused(self):
        lead = self.lead()
        for fields in ({'call_outcome': 'no_answer', 'call_status': 'connected'},
                       {'call_outcome': 'busy', 'call_duration': 60},
                       {'call_status': 'no_answer', 'call_duration': 60},
                       {'call_duration': 7 * 60 * 60},
                       {'call_duration': -5},
                       {'call_outcome': 'sold'}):
            self.assertEqual(self.log(self.sales1, lead, **fields).status_code, 400, fields)
        self.assertEqual(self.log(self.sales1, lead, activity_type='note', call_duration=60).status_code, 400)
        self.assertFalse(Activity.objects.filter(lead=lead).exists())

    def test_an_edit_cannot_leave_talk_time_on_an_unanswered_call(self):
        lead = self.lead()
        pk = self.log(self.sales1, lead, call_outcome='interested', call_duration=60).json()['id']
        url = f'/api/activities/{pk}/'
        self.assertEqual(self.as_user(self.sales1).patch(url, {'call_outcome': 'no_answer'}, format='json').status_code, 400)
        r = self.as_user(self.sales1).patch(url, {'call_outcome': 'no_answer', 'call_duration': None}, format='json')
        self.assertEqual((r.status_code, r.json()['call_status']), (200, 'no_answer'), r.content)

    def test_logging_call_details_is_not_proof_for_a_stage_change(self):
        lead = self.lead()
        self.log(self.sales1, lead, call_outcome='interested', call_duration=600)
        self.assertEqual(self.patch(self.sales1, lead, stage=self.st['S2'].id).status_code, 400)

    def test_my_day_and_the_team_view_count_answered_calls_and_talk_time(self):
        lead = self.lead()
        self.log(self.sales1, lead, call_outcome='interested', call_duration=120)
        self.log(self.sales1, lead, call_outcome='needs_time', call_duration=60)
        self.log(self.sales1, lead, call_outcome='no_answer')
        day = self.day(self.sales1)
        self.assertEqual((day['calls_today'], day['answered_today'], day['talk_seconds_today']), (3, 2, 180))
        team = self.as_user(self.admin).get('/api/team-activity/').json()
        p = {x['username']: x for x in team['people']}
        self.assertEqual((p['sales1']['answered_today'], p['sales1']['talk_seconds_today']), (2, 180))
        self.assertEqual((p['sales2']['calls_today'], p['sales2']['talk_seconds_today']), (0, 0))

    def test_recent_calls_are_my_own_newest_first(self):
        lead = self.lead()
        first = self.log(self.sales1, lead, call_outcome='no_answer').json()['id']
        second = self.log(self.sales1, lead, call_outcome='interested', call_duration=90).json()['id']
        self.log(self.sales2, self.lead('9680000002', owner=self.sales2), call_outcome='interested')
        self.log(self.sales1, lead, activity_type='note')
        data = self.recent(self.sales1).json()
        self.assertEqual([c['id'] for c in data['calls']], [second, first])
        self.assertEqual(data['today'], {'calls': 2, 'answered': 1, 'talk_seconds': 90})

    def test_only_someone_who_sees_every_lead_gets_the_teams_calls(self):
        self.log(self.sales1, self.lead(), call_outcome='interested')
        self.log(self.sales2, self.lead('9680000002', owner=self.sales2), call_outcome='busy')
        self.assertEqual(self.recent(self.sales1, '?team=1').status_code, 403)
        self.assertEqual(len(self.recent(self.admin, '?team=1').json()['calls']), 2)
        self.assertEqual(self.recent(self.admin).json()['calls'], [])

    def test_a_lead_that_left_my_view_is_left_out_of_recent_calls(self):
        lead = self.lead(stage='S2')
        self.log(self.sales1, lead, call_outcome='interested')
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        data = self.recent(self.sales1).json()
        self.assertEqual(data['calls'], [])
        self.assertEqual(data['today']['calls'], 1)          # the work was still done

    def test_signed_out_is_refused(self):
        from rest_framework.test import APIClient
        self.assertEqual(APIClient().get('/api/recent-calls/').status_code, 401)

    def test_the_number_of_queries_does_not_grow_with_the_number_of_calls(self):
        lead = self.lead()
        def queries():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.recent(self.admin, '?team=1').status_code, 200)
            return len(ctx)
        self.log(self.sales1, lead)
        base = queries()
        for _ in range(5):
            self.log(self.sales1, lead)
        self.assertEqual(queries(), base)
