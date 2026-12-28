"""Phase 7 tests (docs/roadmap.md, TC7.x): role dashboards, reports, query counts, compliance rules
through every entry point, and the permission sweep over every API route."""
import json
import re
from datetime import timedelta
from decimal import Decimal as D

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import get_resolver
from django.utils import timezone
from rest_framework.test import APIClient

from .models import (
    CallRecord, Lead, LeadAuditLog, LeadDocument, LeadStage, LostReason, Reminder, Role, Settlement, UserProfile,
)
from .testing import MigrationTestCase, make_evidence
from .tests import make_user
from .tests_incentives import FinanceBase


class DashBase(FinanceBase):
    """Leads in many places, so every role has something different to see."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.sales_lead = cls.mk('Sales Mine', '9700000001', 'S1', assigned_to=cls.sales1, source='website')
        cls.sales_other = cls.mk('Sales Theirs', '9700000002', 'S2', assigned_to=cls.sales2, source='marketer', source_user=cls.marketer, created_by=cls.marketer)
        cls.queue_lead = cls.mk('In Queue', '9700000003', 'S1', source='website')
        cls.pw_lead = cls.mk('Paperwork One', '9700000004', 'DocCollection', source='marketer', source_user=cls.marketer, created_by=cls.marketer)
        cls.won_lead = cls.mk('Converted', '9700000005', 'Seat', source='website')
        cls.lost_lead = cls.mk('Gone', '9700000006', 'Closed Lost', source='website', lost_reason_ref=LostReason.objects.get(name='Fees too high'))

    @classmethod
    def mk(cls, name, phone, stage, **kw):
        return Lead.objects.create(name=name, phone=phone, stage=cls.st[stage], **kw)

    def overview(self, user):
        r = self.as_user(user).get('/api/dashboard/overview/')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()


class OverviewTests(DashBase):
    def test_admin_sees_everything_in_one_place(self):                                             # T7.1
        d = self.overview(self.admin)
        self.assertEqual(d['kind'], 'admin')
        self.assertEqual(d['leads']['total'], 6)
        self.assertEqual((d['leads']['converted'], d['leads']['lost']), (1, 1))
        self.assertEqual(d['leads']['open'], 4)
        self.assertEqual(d['leads']['conversion_rate'], round(100 / 6, 1))
        self.assertEqual({r['stage'] for r in d['by_stage']}, {'S1', 'S2', 'DocCollection', 'Seat', 'Closed Lost'})
        self.assertEqual(sum(r['count'] for r in d['by_stage']), 6)
        for section in ('money', 'partners', 'team', 'earnings'):
            self.assertIn(section, d, section)

    def test_each_role_gets_its_own_view_of_the_same_database(self):
        kinds = {'admin': self.admin, 'sales': self.sales1, 'paperwork': self.pw, 'finance': self.finance,
                 'marketer': self.marketer, 'manager': self.manager}
        for kind, user in kinds.items():
            self.assertEqual(self.overview(user)['kind'], kind, user.username)

    def test_sales_sees_own_work_and_the_shared_queue_never_paperwork_or_lost(self):
        d = self.overview(self.sales1)
        self.assertEqual(d['mine']['open'], 1)
        self.assertEqual(d['queue'], 1)
        names = {r['stage'] for r in d['by_stage']}
        self.assertTrue(names <= {'S1', 'S2'}, names)
        self.assertEqual(d['leads']['lost'], 0)
        self.assertEqual(d['leads']['converted'], 0)
        for hidden in ('money', 'partners', 'team'):
            self.assertNotIn(hidden, d, hidden)

    def test_paperwork_sees_only_paperwork_stages(self):
        d = self.overview(self.pw)
        self.assertEqual({r['stage'] for r in d['by_stage']}, {'DocCollection', 'Seat'})
        self.assertEqual(d['queue'], 0)
        self.assertNotIn('money', d)

    def test_marketer_sees_leads_they_brought_and_their_own_earnings_only(self):
        d = self.overview(self.marketer)
        self.assertEqual(d['leads']['total'], 2)
        self.assertEqual(d['earnings'], {'payable': '0.00', 'paid': '0.00'})
        self.assertNotIn('money', d)
        self.assertNotIn('team', d)

    def test_finance_sees_money_not_leads(self):
        d = self.overview(self.finance)
        self.assertEqual(d['leads']['total'], 0)
        self.assertEqual(d['money']['payable'], '0.00')
        self.assertEqual(d['by_stage'], [])

    def test_money_numbers_follow_the_ledger(self):
        lead = self.converted_lead('9700000020')
        self.assertEqual(self.convert(lead).status_code, 200)
        d = self.overview(self.finance)
        self.assertEqual(d['money']['payable'], '50000.00')                      # sales 30% + paperwork 20%
        self.assertEqual(d['money']['people_owed'], 2)
        self.assertEqual(self.overview(self.sales1)['earnings']['payable'], '30000.00')
        self.as_user(self.finance).post('/api/incentives/settle/', {'user': self.sales1.id, 'reference': 'UTR-1', 'paid_on': str(timezone.localdate())}, format='json')
        d = self.overview(self.finance)
        self.assertEqual((d['money']['payable'], d['money']['paid_total'], d['money']['paid_30d']), ('20000.00', '30000.00', '30000.00'))
        self.assertEqual(self.overview(self.sales1)['earnings'], {'payable': '0.00', 'paid': '30000.00'})

    def test_followups_count_only_my_own_reminders(self):
        now = timezone.now()
        Reminder.objects.create(lead=self.sales_lead, user=self.sales1, scheduled_at=now - timedelta(hours=3), status='pending')
        Reminder.objects.create(lead=self.sales_lead, user=self.sales1, scheduled_at=now + timedelta(days=3), status='pending')
        Reminder.objects.create(lead=self.sales_lead, user=self.sales1, scheduled_at=now - timedelta(days=1), status='completed')
        Reminder.objects.create(lead=self.sales_other, user=self.sales2, scheduled_at=now - timedelta(hours=1), status='pending')
        f = self.overview(self.sales1)['followups']
        self.assertEqual((f['overdue'], f['next_7d']), (1, 1))
        self.assertEqual(self.overview(self.sales2)['followups']['overdue'], 1)

    def test_stuck_leads_are_open_ones_nobody_touched_for_a_week(self):
        Lead.objects.filter(pk=self.sales_lead.pk).update(updated_at=timezone.now() - timedelta(days=9))
        Lead.objects.filter(pk=self.won_lead.pk).update(updated_at=timezone.now() - timedelta(days=30))
        self.assertEqual(self.overview(self.admin)['leads']['stuck'], 1)

    def test_new_leads_windows(self):
        Lead.objects.filter(pk=self.sales_lead.pk).update(created_at=timezone.now() - timedelta(days=20))
        Lead.objects.filter(pk=self.sales_other.pk).update(created_at=timezone.now() - timedelta(days=60))
        d = self.overview(self.admin)['leads']
        self.assertEqual((d['new_7d'], d['new_30d']), (4, 5))

    def test_an_empty_system_is_all_zeros_not_an_error(self):
        Lead.objects.all().delete()
        d = self.overview(self.admin)
        self.assertEqual((d['leads']['total'], d['leads']['conversion_rate'], d['by_stage']), (0, 0, []))

    def test_who_may_ask(self):
        self.assertEqual(self.as_user(self.partner).get('/api/dashboard/overview/').status_code, 403)
        student = make_user('student0', 'student')
        self.assertEqual(self.as_user(student).get('/api/dashboard/overview/').status_code, 403)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get('/api/dashboard/overview/').status_code, 401)
        self.assertEqual(self.as_user(self.admin).post('/api/dashboard/overview/', {}, format='json').status_code, 403)   # read-only

    def test_nothing_in_the_overview_leaks_other_peoples_names(self):
        text = json.dumps(self.overview(self.sales1))
        for secret in ('Sales Theirs', 'Paperwork One', 'Gone', 'sales2', 'boss'):
            self.assertNotIn(secret, text, secret)
        self.assertIn('"queue"', text)

    def test_admin_team_table_counts_per_person(self):
        team = {r['user']: r for r in self.overview(self.admin)['team']}
        self.assertEqual((team['sales1']['open'], team['sales2']['open']), (1, 1))


class FunnelTests(DashBase):
    def funnel(self, user, pipeline):
        r = self.as_user(user).get(f'/api/reports/funnel/?pipeline={pipeline}')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_sales_funnel_counts_leads_at_or_beyond_each_step(self):
        d = self.funnel(self.admin, 'sales')
        steps = {s['stage']: s for s in d['steps']}
        # S1: 2 now (Sales Mine, In Queue); S2: 1; and 2 leads already moved on to Paperwork / converted
        self.assertEqual((steps['S1']['now_here'], steps['S2']['now_here']), (2, 1))
        self.assertEqual((steps['S1']['reached'], steps['S2']['reached']), (5, 3))
        self.assertEqual(steps['S2']['percent_of_first'], 60.0)
        self.assertEqual(d['dropped'], {'lost': 1})

    def test_paperwork_funnel(self):
        d = self.funnel(self.admin, 'paperwork')
        steps = {s['stage']: s for s in d['steps']}
        self.assertEqual(steps['DocCollection']['now_here'], 1)
        self.assertEqual(steps['Offer']['reached'], 1)                              # the converted lead is beyond it
        self.assertEqual(steps['Handoff']['reached'], 2)

    def test_bad_pipeline_and_permissions(self):
        self.assertEqual(self.as_user(self.admin).get('/api/reports/funnel/?pipeline=nope').status_code, 400)
        for user in (self.pw, self.finance, self.partner):
            self.assertEqual(self.as_user(user).get('/api/reports/funnel/').status_code, 403, user.username)

    def test_a_sales_rep_never_sees_dropped_leads_in_the_funnel(self):
        self.assertEqual(self.funnel(self.sales1, 'sales')['dropped'], {})


class SourceAndLostReportTests(DashBase):
    def test_source_performance(self):
        rows = {r['source']: r for r in self.as_user(self.admin).get('/api/reports/sources/').json()['sources']}
        self.assertEqual(rows['website']['leads'], 4)
        self.assertEqual((rows['website']['converted'], rows['website']['lost'], rows['website']['open']), (1, 1, 2))
        self.assertEqual(rows['website']['conversion_rate'], 25.0)
        self.assertEqual(rows['marketer']['leads'], 2)
        self.assertEqual(rows['website']['label'], 'Website')

    def test_leads_with_no_source_are_listed_as_not_recorded(self):
        self.mk('Old lead', '9700000040', 'S1')
        rows = {r['source']: r for r in self.as_user(self.admin).get('/api/reports/sources/').json()['sources']}
        self.assertEqual(rows['unknown']['label'], 'Not recorded')

    def test_lost_reasons_need_the_lost_permission(self):
        d = self.as_user(self.admin).get('/api/reports/lost-reasons/').json()
        self.assertEqual(d['reasons'], [{'reason': 'Fees too high', 'count': 1}])
        self.assertEqual(d['by_kind'], {'lost': 1})
        for user in (self.sales1, self.pw, self.finance, self.marketer, self.partner):
            self.assertEqual(self.as_user(user).get('/api/reports/lost-reasons/').status_code, 403, user.username)
        self.assertEqual(self.as_user(self.lst).get('/api/reports/lost-reasons/').status_code, 200)

    def test_source_report_respects_the_users_scope(self):
        rows = self.as_user(self.marketer).get('/api/reports/sources/').json()['sources']
        self.assertEqual({r['source']: r['leads'] for r in rows}, {'marketer': 2})      # only the leads they brought
        sales = self.as_user(self.sales1).get('/api/reports/sources/').json()['sources']
        self.assertEqual(sum(r['leads'] for r in sales), 2)                              # own lead + the shared queue


class PayoutReportTests(DashBase):
    def test_monthly_and_per_person_totals(self):
        lead = self.converted_lead('9700000050')
        self.convert(lead)
        for user in (self.sales1, self.pw):
            self.as_user(self.finance).post('/api/incentives/settle/', {'user': user.id, 'reference': f'UTR-{user.id}', 'paid_on': str(timezone.localdate())}, format='json')
        d = self.as_user(self.finance).get('/api/reports/payouts/').json()
        self.assertEqual(d['by_month'], [{'month': timezone.localdate().strftime('%Y-%m'), 'total': '50000.00', 'payments': 2}])
        self.assertEqual({r['user']: r['total'] for r in d['by_person']}, {'sales1': '30000.00', 'pw': '20000.00'})
        self.assertEqual(len(d['recent']), 2)
        self.assertEqual(self.as_user(self.admin).get('/api/reports/payouts/').status_code, 200)

    def test_only_people_who_see_the_ledger(self):
        for user in (self.sales1, self.manager, self.pw, self.marketer, self.partner):
            self.assertEqual(self.as_user(user).get('/api/reports/payouts/').status_code, 403, user.username)
        self.assertEqual(Settlement.objects.count(), 0)


class EvidenceReportTests(DashBase):
    def test_completeness_by_person_and_the_list_of_gaps(self):
        with_proof = self.mk('Proven', '9700000060', 'S1', assigned_to=self.sales1)
        no_proof = self.mk('Unproven', '9700000061', 'S1', assigned_to=self.sales1)
        row_a = LeadAuditLog.objects.create(lead=with_proof, user=self.sales1, action='Stage Changed', old_value='S1', new_value='S2')
        row_a.evidence_documents.add(make_evidence(with_proof, self.sales1))
        row_c = LeadAuditLog.objects.create(lead=with_proof, user=self.sales1, action='Stage Changed', old_value='S2', new_value='Handoff')
        row_c.evidence_calls.add(make_evidence(with_proof, self.sales1, kind='call'))
        LeadAuditLog.objects.create(lead=no_proof, user=self.admin, action='Stage Changed', old_value='S1', new_value='S2')
        LeadAuditLog.objects.create(lead=no_proof, user=self.admin, action='Note', old_value='', new_value='not a stage change')
        d = self.as_user(self.admin).get('/api/reports/evidence/').json()
        self.assertEqual((d['changes'], d['with_proof'], d['percent_with_proof']), (3, 2, 66.7))
        by = {r['user']: r for r in d['by_user']}
        self.assertEqual((by['sales1']['changes'], by['sales1']['without_proof'], by['sales1']['percent_with_proof']), (2, 0, 100.0))
        self.assertEqual((by['boss']['changes'], by['boss']['without_proof']), (1, 1))
        self.assertEqual([(g['lead_name'], g['user'], g['to']) for g in d['without_proof']], [('Unproven', 'boss', 'S2')])

    def test_one_change_with_two_proofs_is_counted_once(self):
        lead = self.mk('Double', '9700000062', 'S1')
        row = LeadAuditLog.objects.create(lead=lead, user=self.sales1, action='Stage Changed', old_value='S1', new_value='S2')
        row.evidence_documents.add(make_evidence(lead, self.sales1), make_evidence(lead, self.sales1))
        row.evidence_calls.add(make_evidence(lead, self.sales1, kind='call'))
        d = self.as_user(self.admin).get('/api/reports/evidence/').json()
        self.assertEqual((d['changes'], d['with_proof']), (1, 1))

    def test_window_and_bad_input(self):
        lead = self.mk('Old', '9700000063', 'S1')
        old = LeadAuditLog.objects.create(lead=lead, user=self.admin, action='Stage Changed', old_value='a', new_value='b')
        LeadAuditLog.objects.filter(pk=old.pk).update(timestamp=timezone.now() - timedelta(days=45))
        self.assertEqual(self.as_user(self.admin).get('/api/reports/evidence/').json()['changes'], 0)
        self.assertEqual(self.as_user(self.admin).get('/api/reports/evidence/?days=90').json()['changes'], 1)
        self.assertEqual(self.as_user(self.admin).get('/api/reports/evidence/?days=abc').json()['days'], 30)
        self.assertEqual(self.as_user(self.admin).get('/api/reports/evidence/?days=99999').json()['days'], 365)

    def test_a_gap_on_a_lead_you_cannot_see_is_not_listed(self):
        LeadAuditLog.objects.create(lead=self.pw_lead, user=self.admin, action='Stage Changed', old_value='a', new_value='b')
        self.assertEqual(self.as_user(self.admin).get('/api/reports/evidence/').json()['changes'], 1)
        for user in (self.sales1, self.pw, self.marketer, self.finance):
            self.assertEqual(self.as_user(user).get('/api/reports/evidence/').status_code, 403, user.username)

    def test_empty_is_one_hundred_percent_not_a_division_error(self):
        d = self.as_user(self.admin).get('/api/reports/evidence/').json()
        self.assertEqual((d['changes'], d['percent_with_proof']), (0, 100))


class QueryCountTests(DashBase):
    """TC7.2: the number of database queries must not grow with the number of leads."""

    # (url, who may open it): each endpoint is measured for a person who may, so every one answers 200
    ENDPOINTS = [('/api/leads/', ('admin', 'sales1')), ('/api/leads/pipeline_stats/', ('admin', 'sales1')),
                 ('/api/dashboard/overview/', ('admin', 'sales1', 'pw', 'finance')),
                 ('/api/reports/funnel/?pipeline=sales', ('admin', 'sales1')), ('/api/reports/funnel/?pipeline=paperwork', ('admin',)),
                 ('/api/reports/sources/', ('admin', 'sales1')), ('/api/reports/lost-reasons/', ('admin',)),
                 ('/api/reports/evidence/', ('admin',)), ('/api/reports/payouts/', ('admin', 'finance')),
                 ('/api/incentives/my/', ('sales1', 'pw'))]

    def count_queries(self, user, url):
        self.as_user(user)
        self.client.get(url)                                           # warm caches (content types, permissions)
        with CaptureQueriesContext(connection) as ctx:
            r = self.client.get(url)
        self.assertEqual(r.status_code, 200, f'{url}: {r.content[:200]}')
        return len(ctx)

    def grow(self, n):
        stages = [self.st[s] for s in ('S1', 'S2', 'DocCollection', 'Seat', 'Closed Lost', 'Offer')]
        base = Lead.objects.count()
        Lead.objects.bulk_create([
            Lead(name=f'Bulk {i}', phone=f'96{base + i:08d}', stage=stages[i % len(stages)],
                 assigned_to=[self.sales1, self.sales2, None][i % 3], source=['website', 'marketer', 'admin_bulk'][i % 3])
            for i in range(n)])
        users = [self.admin, self.sales1]
        for lead in list(Lead.objects.order_by('-id')[:n:7]):
            LeadAuditLog.objects.create(lead=lead, user=users[lead.id % 2], action='Stage Changed', old_value='a', new_value='b')

    def test_query_counts_are_flat(self):
        who = {'admin': self.admin, 'sales1': self.sales1, 'pw': self.pw, 'finance': self.finance}
        measure = lambda: {(u, name): self.count_queries(who[name], u) for u, names in self.ENDPOINTS for name in names}  # noqa: E731
        before = measure()
        self.grow(300)
        after = measure()
        # A related-user prefetch is skipped when no lead on the page has that relation, so the count may
        # drop; what must never happen is that it grows with the number of leads (a per-lead query).
        grew = {k: (before[k], after[k]) for k in before if after[k] > before[k]}
        self.assertEqual(grew, {}, f'query count grew with the number of leads: {grew}')
        self.assertTrue(all(n <= 12 for n in after.values()), f'a page needs too many queries: {after}')

    def test_lead_list_page_is_one_bounded_page(self):
        self.grow(150)
        d = self.as_user(self.admin).get('/api/leads/').json()
        self.assertLessEqual(len(d['results']), 50)
        self.assertEqual(d['count'], Lead.objects.count())


class LostAndProofThroughEveryDoorTests(DashBase):
    """TC7.3: the two golden rules (Lost isolation, proof before a stage change) hold at every entry point."""

    def setUp(self):
        lead = self.lost_lead
        self.doc = make_evidence(lead, self.admin)
        self.call = make_evidence(lead, self.admin, kind='call')
        from .models import Activity
        Activity.objects.create(lead=lead, user=self.admin, activity_type='note', note='secret note')
        Reminder.objects.create(lead=lead, user=self.sales1, scheduled_at=timezone.now(), status='pending')
        LeadAuditLog.objects.create(lead=lead, user=self.admin, action='Note', new_value='secret audit')

    def find(self, user, url):
        r = self.as_user(user).get(url)
        self.assertIn(r.status_code, (200, 403, 404), f'{url} -> {r.status_code}')
        return r

    def test_a_sales_rep_cannot_see_a_lost_lead_anywhere(self):
        lead = self.lost_lead
        for url in [f'/api/leads/{lead.id}/', f'/api/leads/{lead.id}/audit_logs/', '/api/leads/?search=Gone', '/api/leads/?no_pagination=true',
                    f'/api/documents/?lead={lead.id}', '/api/documents/?no_pagination=true', f'/api/documents/{self.doc.id}/',
                    f'/api/call-records/?lead={lead.id}', '/api/call-records/?no_pagination=true',
                    f'/api/activities/?lead={lead.id}', '/api/activities/?no_pagination=true',
                    '/api/reminders/?no_pagination=true', f'/api/audit-logs/?lead={lead.id}', '/api/audit-logs/',
                    '/api/leads/export_csv/', '/api/leads/pipeline_stats/', '/api/dashboard/overview/',
                    '/api/reports/sources/', '/api/lost-vault/']:
            r = self.find(self.sales1, url)
            text = r.content.decode('utf-8', 'ignore') if r.status_code == 200 else ''
            for secret in ('Gone', 'secret note', 'secret audit', 'proof.png', 'Fees too high'):
                self.assertNotIn(secret, text, f'{secret!r} leaked through {url}')

    def test_numbers_exclude_lost_leads_for_people_who_may_not_see_them(self):
        self.assertEqual(self.overview(self.sales1)['leads']['lost'], 0)
        self.assertEqual(self.overview(self.admin)['leads']['lost'], 1)
        stats = self.as_user(self.sales1).get('/api/leads/pipeline_stats/').json()
        self.assertNotIn('Closed Lost', {r['stage'] for r in stats['stage_breakdown'] if r['count']})

    def test_lost_leads_do_not_appear_in_the_funnels_of_people_without_permission(self):
        self.assertEqual(self.as_user(self.admin).get('/api/reports/funnel/?pipeline=sales').json()['dropped'], {'lost': 1})
        self.assertEqual(self.as_user(self.sales1).get('/api/reports/funnel/?pipeline=sales').json()['dropped'], {})

    def test_without_proof_a_stage_cannot_change_by_any_route(self):
        lead = self.mk('Needs Proof', '9700000070', 'S1', assigned_to=self.sales1)
        stage = self.st['S2'].id
        api = self.as_user(self.sales1)
        self.assertEqual(api.patch(f'/api/leads/{lead.id}/', {'stage': stage}, format='json').status_code, 400)
        self.assertEqual(api.put(f'/api/leads/{lead.id}/', {'name': lead.name, 'phone': lead.phone, 'stage': stage}, format='json').status_code, 400)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['S1'])
        self.assertEqual(api.post(f'/api/leads/{lead.id}/confirm_class_start/', {}, format='json').status_code, 403)
        bulk = api.post('/api/leads/bulk_update/', {'ids': [lead.id], 'stage': stage}, format='json').json()
        self.assertEqual(bulk['updated'], 0)
        self.assertEqual(len(bulk['errors']), 1)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['S1'])

    def test_one_proof_is_good_for_one_change_not_forever(self):
        lead = self.mk('One Proof', '9700000071', 'S1', assigned_to=self.sales1)
        self.upload(self.sales1, lead)
        api = self.as_user(self.sales1)
        self.assertEqual(api.patch(f'/api/leads/{lead.id}/', {'stage': self.st['S2'].id}, format='json').status_code, 200)
        self.assertEqual(api.patch(f'/api/leads/{lead.id}/', {'stage': self.st['Handoff'].id}, format='json').status_code, 400)


# ── T7.3: the permission sweep ────────────────────────────────────────────────

# Routes that are open on purpose (no login). Everything else must refuse anonymous callers.
PUBLIC = {'public-application', 'token_obtain_pair', 'token_refresh', 'token_blacklist', 'sheet-import', 'document-download', 'public-colleges', 'public-college',
          'public-courses', 'public-course', 'public-compare', 'public-cities', 'public-brochure', 'public-sitemap',
          'public-universities', 'public-college-image',
          'public-inquiry'}
# Staff routes any signed-in staff member may open without a special permission (lists the UI needs everywhere).
OPEN_TO_SIGNED_IN_STAFF = {
    ('GET', 'user-me'), ('GET', 'lost-reason-list'), ('GET', 'lost-reason-detail'), ('GET', 'rbac-catalog'),
    # pick-lists every screen needs (a course list shows no money unless Finance/Admin asks)
    ('GET', 'leadstage-list'), ('GET', 'leadstage-detail'), ('GET', 'pipeline-list'), ('GET', 'pipeline-detail'), ('GET', 'pipeline-fields'), ('GET', 'pipeline-field-list'), ('GET', 'pipeline-field-detail'), ('GET', 'customfield-list'), ('GET', 'customfield-detail'),
    ('GET', 'course-list'), ('GET', 'course-detail'),
    # these answer after their own check inside the view (superusers only / yourself only)
    ('DELETE', 'audit-log-detail'),
}
# Portal routes: the only people (by role key) who may use them.
PORTAL_ROLE = {'partner-leads': 'b2b_partner', 'partner-lead': 'b2b_partner', 'partner-certificates': 'b2b_partner',
               'partner-earnings': 'b2b_partner', 'student-me': 'student', 'student-brochure': 'student'}


def all_api_routes():
    """[(url_name, url, methods, view_class)] for every route under /api/, found by walking the URL table."""
    out = []

    def walk(patterns, prefix):
        for p in patterns:
            route = prefix + str(p.pattern).lstrip('^').rstrip('$')
            if hasattr(p, 'url_patterns'):
                walk(p.url_patterns, route)
                continue
            if not route.startswith('api/'):
                continue
            if '(?P<format>' in route or p.name in (None, 'api-root'):
                continue
            cb = p.callback
            actions = getattr(cb, 'actions', None)
            methods = [m.upper() for m in (actions or {}) ] if actions else [
                m.upper() for m in getattr(cb.cls, 'http_method_names', []) if m != 'options' and hasattr(cb.cls, m)]
            url = re.sub(r'\(\?P<\w+>[^)]+\)', '999999', route)
            url = re.sub(r'<(?:\w+:)?\w+>', '999999', url)
            url = url.replace('\\.', '.')
            out.append((p.name, '/' + url, [m for m in methods if m != 'HEAD'], cb.cls))

    walk(get_resolver().url_patterns, '')
    return out


class PermissionSweepTests(DashBase):
    """Fails when someone adds a route and forgets to protect it."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        Role.objects.create(key='nobody', name='Nobody', permissions=[], lead_scope='none', is_system=False)
        cls.nobody = make_user('nobody', 'nobody')
        cls.student_plain = make_user('student0', 'student')           # a student role without a linked lead
        cls.routes = all_api_routes()

    def call(self, user, method, url):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        return getattr(client, method.lower())(url, {}, format='json')

    def test_the_sweep_actually_finds_the_routes(self):
        names = {n for n, *_ in self.routes}
        self.assertGreater(len(self.routes), 60)
        for must in ('lead-list', 'lead-detail', 'dashboard-overview', 'report-funnel', 'student-me', 'partner-leads', 'public-inquiry', 'incentive-settle'):
            self.assertIn(must, names, must)

    def test_everyone_not_signed_in_is_turned_away_except_the_public_routes(self):
        open_routes = []
        for name, url, methods, _view in self.routes:
            if name in PUBLIC:
                continue
            for method in methods:
                r = self.call(None, method, url)
                if r.status_code != 401:
                    open_routes.append((method, url, r.status_code))
        self.assertEqual(open_routes, [], 'These routes answer people who are not signed in (declare them PUBLIC only if intended)')

    def test_a_signed_in_member_of_staff_with_no_permissions_can_do_nothing_new(self):
        """Default deny: a role with zero permissions gets 403 everywhere unless the route is declared open to all signed-in staff."""
        leaked = []
        for name, url, methods, _view in self.routes:
            if name in PUBLIC or name in PORTAL_ROLE:
                continue
            for method in methods:
                if (method, name) in OPEN_TO_SIGNED_IN_STAFF:
                    continue
                r = self.call(self.nobody, method, url)
                if r.status_code != 403:
                    leaked.append((method, url, r.status_code))
        self.assertEqual(leaked, [], 'Routes without a declared permission rule: add `perm_map` entries or list them as open on purpose')

    def test_outside_users_only_reach_their_own_portal(self):
        for user, role in ((self.partner, 'b2b_partner'), (self.student_plain, 'student')):
            reached = []
            for name, url, methods, _view in self.routes:
                if name in PUBLIC or PORTAL_ROLE.get(name) == role:
                    continue
                for method in methods:
                    if (method, name) == ('GET', 'user-me'):
                        continue                                   # an outside user may read their own profile
                    r = self.call(user, method, url)
                    if r.status_code != 403:
                        reached.append((method, url, r.status_code))
            self.assertEqual(reached, [], f'{role} reached staff or another portal')

    def test_the_other_portal_is_closed_to_each_outside_role(self):
        for name, url, methods, _view in self.routes:
            wanted = PORTAL_ROLE.get(name)
            if wanted is None:
                continue
            outsider = self.student_plain if wanted == 'b2b_partner' else self.partner
            for method in methods:
                self.assertEqual(self.call(outsider, method, url).status_code, 403, f'{method} {url}')
                self.assertEqual(self.call(self.sales1, method, url).status_code, 403, f'{method} {url} as staff')

    def test_there_is_no_route_with_two_unsafe_surprises(self):
        """Every route the sweep found answers a normal request without a server error, for staff roles with real permissions."""
        errors = []
        for name, url, methods, _view in self.routes:
            if name in PUBLIC or name in PORTAL_ROLE or 'sheet' in name:
                continue
            for method in methods:
                if method not in ('GET',):
                    continue
                r = self.call(self.admin, method, url)
                if r.status_code >= 500:
                    errors.append((method, url, r.status_code))
        self.assertEqual(errors, [])


# What each role may do on the routes that matter most. A = allowed (anything but 401/403), D = refused (403).
MATRIX = [
    # method, url,                                   admin manager sales pw  fin mkt  partner
    ('GET',  '/api/leads/',                          'A', 'A', 'A', 'A', 'D', 'A', 'D'),
    ('POST', '/api/leads/',                          'A', 'A', 'A', 'D', 'D', 'A', 'D'),
    ('GET',  '/api/leads/export_csv/',               'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('POST', '/api/leads/import_file/',              'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/stages/',                         'A', 'A', 'A', 'A', 'A', 'A', 'D'),
    ('POST', '/api/stages/',                         'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/users/',                          'A', 'A', 'A', 'D', 'D', 'A', 'D'),
    ('POST', '/api/users/',                          'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/roles/',                          'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/lost-vault/',                     'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/courses/',                        'A', 'A', 'A', 'A', 'A', 'A', 'D'),
    ('POST', '/api/courses/',                        'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('POST', '/api/split-rules/',                    'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/incentives/my/',                  'A', 'D', 'A', 'A', 'D', 'A', 'D'),
    ('GET',  '/api/incentives/master/',              'A', 'D', 'D', 'D', 'A', 'D', 'D'),
    ('POST', '/api/incentives/settle/',              'A', 'D', 'D', 'D', 'A', 'D', 'D'),
    ('POST', '/api/incentives/allocate/',            'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/incentives/ledger/',              'A', 'D', 'D', 'D', 'A', 'D', 'D'),
    ('GET',  '/api/colleges/',                       'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('POST', '/api/brochures/',                      'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/universities/',                   'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('POST', '/api/college-images/',                 'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/dashboard/overview/',             'A', 'A', 'A', 'A', 'A', 'A', 'D'),
    ('GET',  '/api/reports/funnel/',                 'A', 'A', 'A', 'D', 'D', 'A', 'D'),
    ('GET',  '/api/reports/sources/',                'A', 'A', 'A', 'D', 'D', 'A', 'D'),
    ('GET',  '/api/reports/lost-reasons/',           'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/reports/payouts/',                'A', 'D', 'D', 'D', 'A', 'D', 'D'),
    ('GET',  '/api/reports/evidence/',               'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/my-day/',                         'A', 'A', 'A', 'A', 'D', 'A', 'D'),
    ('GET',  '/api/my-followups/',                   'A', 'A', 'A', 'A', 'D', 'D', 'D'),
    ('GET',  '/api/recent-calls/',                    'A', 'A', 'A', 'A', 'D', 'D', 'D'),
    ('GET',  '/api/team-activity/',                  'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/team-report/',                  'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/call-lists/',                     'A', 'A', 'A', 'A', 'D', 'A', 'D'),
    ('GET',  '/api/admissions/',                     'A', 'D', 'D', 'A', 'A', 'D', 'D'),
    ('GET',  '/api/batches/',                        'A', 'A', 'A', 'A', 'D', 'A', 'D'),
    ('POST', '/api/batches/',                        'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('POST', '/api/match-phones/',                   'A', 'A', 'A', 'A', 'D', 'D', 'D'),
    ('POST', '/api/call-lists/',                     'A', 'A', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/sales-targets/',                  'A', 'D', 'D', 'D', 'D', 'D', 'D'),
    ('GET',  '/api/partner/leads/',                  'D', 'D', 'D', 'D', 'D', 'D', 'A'),
    ('GET',  '/api/student/me/',                     'D', 'D', 'D', 'D', 'D', 'D', 'D'),
]


class RoleMatrixTests(DashBase):
    """TC7.1: the declared route x role table, checked against the real API."""

    def test_the_table_matches_reality(self):
        who = [self.admin, self.manager, self.sales1, self.pw, self.finance, self.marketer, self.partner]
        wrong = []
        for method, url, *expected in MATRIX:
            for user, want in zip(who, expected):
                client = APIClient()
                client.force_authenticate(user)
                status = getattr(client, method.lower())(url, {}, format='json').status_code
                ok = status == 403 if want == 'D' else status not in (401, 403) and status < 500
                if not ok:
                    wrong.append(f'{method} {url} as {user.username}: wanted {want}, got {status}')
        self.assertEqual(wrong, [], '\n'.join(wrong))


class SecurityReviewTests(DashBase):
    """T7.6: findings from the review of what outside and low-privilege users can learn."""

    def test_user_ids_cannot_be_enumerated_by_staff_without_permission(self):
        Role.objects.get_or_create(key='nobody', defaults={'name': 'Nobody', 'permissions': [], 'lead_scope': 'none'})
        nobody = make_user('nobody2', 'nobody')
        api = self.as_user(nobody)
        real, missing = self.admin.id, 9999999
        for path in ('', 'effective_permissions/'):
            a, b = api.get(f'/api/users/{real}/{path}'), api.get(f'/api/users/{missing}/{path}')
            self.assertEqual((a.status_code, b.status_code), (403, 403), path)      # same answer: nothing to learn
        self.assertEqual(api.get(f'/api/users/{nobody.id}/').status_code, 200)         # your own profile still works
        self.assertEqual(api.get(f'/api/users/{nobody.id}/effective_permissions/').status_code, 200)
        # people who may view users still get a normal 404 for an id that does not exist
        self.assertEqual(self.as_user(self.admin).get(f'/api/users/{missing}/').status_code, 404)

    def test_outside_roles_cannot_use_login_or_lead_apis_with_a_valid_token_of_another_role(self):
        for url in ('/api/leads/', '/api/dashboard/overview/', '/api/reports/sources/', '/api/incentives/my/'):
            self.assertEqual(self.as_user(self.partner).get(url).status_code, 403, url)

    def test_public_inquiry_gives_the_same_answer_for_a_new_and_a_known_phone(self):
        body = {'name': 'Visitor', 'phone': '9811100001', 'message': 'Hello'}
        first = APIClient().post('/api/public/inquiries/', body, format='json')
        second = APIClient().post('/api/public/inquiries/', body, format='json')
        self.assertEqual((first.status_code, first.json()), (second.status_code, second.json()))

    def test_error_pages_do_not_reveal_internals(self):
        r = self.as_user(self.admin).get('/api/leads/not-a-number/')
        self.assertEqual(r.status_code, 404)
        self.assertNotIn('Traceback', r.content.decode())

    def test_my_earnings_does_not_run_a_query_per_waiting_share(self):
        made = []

        def waiting(n):
            for _ in range(n):
                made.append(len(made))
                lead = self.converted_lead(f'97001{made[-1]:05d}', sales=[self.sales1, self.sales2])
                self.assertEqual(self.convert(lead).status_code, 200)
        def cost():
            counts = {}
            for who, url in ((self.sales1, '/api/incentives/my/'), (self.admin, '/api/incentives/needs-allocation/')):
                self.as_user(who).get(url)                           # warm up
                with CaptureQueriesContext(connection) as ctx:
                    r = self.client.get(url)
                self.assertEqual(r.status_code, 200, url)
                counts[url] = (len(ctx), r.json())
            return counts

        waiting(2)
        self.as_user(self.admin)
        small = cost()
        waiting(8)
        big = cost()
        self.assertEqual(big['/api/incentives/my/'][1]['waiting_for_allocation'], 10)
        self.assertEqual(len(big['/api/incentives/needs-allocation/'][1]), 10)
        for url in small:
            self.assertLessEqual(big[url][0], small[url][0] + 2, f'{url}: {small[url][0]} queries for 2 waiting shares, {big[url][0]} for 10')


class FullJourneyTests(DashBase):
    """TC7.4: the roadmap's end-to-end scenarios, through the real API as each person would use it."""

    PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 20

    def setUp(self):
        # the first stage is where website inquiries and partner referrals land (a Sales-team stage)
        LeadStage.objects.filter(pk=self.st['New Lead'].pk).update(pipeline='sales')
        # Without the skip permission people move one stage at a time, so number the journey consecutively
        chain = ['New Lead', 'S1', 'S2', 'Handoff', 'DocCollection', 'Offer', 'Seat', 'ClassStarted']
        for order, name in enumerate(chain, start=1):
            LeadStage.objects.filter(pk=self.st[name].pk).update(order=order)
        for order, stage in enumerate(LeadStage.objects.exclude(name__in=chain).order_by('id'), start=100):
            LeadStage.objects.filter(pk=stage.pk).update(order=order)
        from django.core.cache import cache
        cache.clear()

    def stage(self, user, lead_id, name):
        self.upload_proof(user, lead_id)
        r = self.as_user(user).patch(f'/api/leads/{lead_id}/', {'stage': self.st[name].id}, format='json')
        return r

    def upload_proof(self, user, lead_id, category=None):
        body = {'lead': lead_id, 'file': SimpleUploadedFile('proof.png', self.PNG, content_type='image/png')}
        if category:
            body['category'] = category
        r = self.as_user(user).post('/api/documents/', body, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)

    def test_website_inquiry_to_completed_student_journey(self):
        # 1. a visitor asks a question on the website: a lead appears in the shared Sales queue
        r = APIClient().post('/api/public/inquiries/', {'name': 'Meera Nair', 'phone': '9811100099', 'message': 'B.Sc Nursing fees?'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(phone='9811100099')
        self.assertEqual((lead.source, lead.assigned_to), ('website', None))
        self.assertIn(lead.id, {x['id'] for x in self.as_user(self.sales1).get('/api/leads/?no_pagination=true').json()})
        self.assertNotIn(lead.id, {x['id'] for x in self.as_user(self.pw).get('/api/leads/?no_pagination=true').json()})
        # 2. Sales claims it and picks the course
        self.assertEqual(self.as_user(self.sales1).post(f'/api/leads/{lead.id}/claim/').status_code, 200)
        self.assertEqual(self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {'course': self.course.id}, format='json').status_code, 200)
        # 3. every move needs proof first, then the handoff releases the lead to Paperwork
        self.assertEqual(self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {'stage': self.st['S1'].id}, format='json').status_code, 400)
        for name in ('S1', 'S2', 'Handoff'):
            self.assertEqual(self.stage(self.sales1, lead.id, name).status_code, 200, name)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{lead.id}/').status_code, 404)
        self.assertEqual(self.as_user(self.pw).get(f'/api/leads/{lead.id}/').status_code, 200)
        # 4. Paperwork collects certificates, gets the offer, takes the fee and converts the seat
        self.upload_proof(self.pw, lead.id, 'cert_10th')
        self.upload_proof(self.pw, lead.id, 'cert_12th')
        for name in ('DocCollection', 'Offer'):
            self.assertEqual(self.stage(self.pw, lead.id, name).status_code, 200, name)
        self.assertEqual(self.stage(self.pw, lead.id, 'Seat').status_code, 400)                  # no fee receipt yet
        self.upload_proof(self.pw, lead.id, 'fee_receipt')
        self.assertEqual(self.stage(self.pw, lead.id, 'Seat').status_code, 200)
        # 5. the money is split: Sales 30%, Paperwork 20%; Finance pays Sales
        d = self.overview(self.finance)['money']
        self.assertEqual((d['payable'], d['people_owed']), ('50000.00', 2))
        self.assertEqual(self.as_user(self.finance).post('/api/incentives/settle/', {'user': self.sales1.id, 'reference': 'UTR-J1', 'paid_on': str(timezone.localdate())}, format='json').status_code, 201)
        self.assertEqual(self.overview(self.sales1)['earnings'], {'payable': '0.00', 'paid': '30000.00'})
        # 6. Paperwork gives the student a login; the student follows the journey
        r = self.as_user(self.pw).post(f'/api/leads/{lead.id}/create_student_login/', {'password': 'Str0ng-pass-99'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        student = APIClient()
        token = student.post('/api/token/', {'username': r.json()['username'], 'password': 'Str0ng-pass-99'}, format='json').json()['access']
        student.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
        tracker = student.get('/api/student/me/').json()['tracker']
        self.assertEqual((tracker['current'], tracker['completed']), (7, False))
        # 7. classes start (with proof): the admission closes, the journey is Completed, the lead is locked
        proof = SimpleUploadedFile('class.png', self.PNG, content_type='image/png')
        self.assertEqual(self.as_user(self.pw).post(f'/api/leads/{lead.id}/confirm_class_start/', {'evidence': proof}, format='multipart').status_code, 200)
        self.assertTrue(student.get('/api/student/me/').json()['tracker']['completed'])
        self.assertEqual(self.as_user(self.pw).patch(f'/api/leads/{lead.id}/', {'name': 'x'}, format='json').status_code, 403)
        # 8. the reports saw all of it
        self.assertEqual(self.overview(self.admin)['leads']['converted'], 2)                       # the fixture's seat + this one
        proof_report = self.as_user(self.admin).get('/api/reports/evidence/').json()
        self.assertEqual(proof_report['without_proof'], [])

    def test_partner_referral_is_paid_and_then_disappears_from_the_partner_list(self):
        api = self.as_user(self.partner)
        r = api.post('/api/partner/leads/', {'name': 'Ravi Kumar', 'phone': '9811100098'}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(phone='9811100098')
        self.assertEqual((lead.b2b_partner, lead.b2b_tier, lead.source), (self.partner, 1, 'b2b_partner'))
        self.as_user(self.sales1).post(f'/api/leads/{lead.id}/claim/')
        self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {'course': self.course.id}, format='json')
        for name in ('S1', 'S2', 'Handoff'):
            self.assertEqual(self.stage(self.sales1, lead.id, name).status_code, 200, name)
        for name in ('DocCollection', 'Offer'):
            self.assertEqual(self.stage(self.pw, lead.id, name).status_code, 200, name)
        self.upload_proof(self.pw, lead.id, 'fee_receipt')
        self.assertEqual(self.stage(self.pw, lead.id, 'Seat').status_code, 200)
        status = self.as_user(self.partner).get('/api/partner/leads/').json()
        self.assertEqual([x['status'] for x in status if x['name'] == 'Ravi Kumar'], ['Seat Converted'])
        earnings = self.as_user(self.partner).get('/api/partner/earnings/').json()
        self.assertEqual(earnings['payable'], '10000.00')                                          # Tier 1 = 10% of 1,00,000
        paid = self.as_user(self.finance).post('/api/incentives/settle/', {'user': self.partner.id, 'reference': 'UTR-P1', 'paid_on': str(timezone.localdate())}, format='json')
        self.assertEqual(paid.status_code, 201, paid.content)
        self.assertNotIn('Ravi Kumar', [x['name'] for x in self.as_user(self.partner).get('/api/partner/leads/').json()])
        self.assertEqual(self.as_user(self.partner).get('/api/partner/earnings/').json()['paid'], '10000.00')
        self.assertTrue(Lead.objects.filter(pk=lead.pk).exists())                                  # still in the CRM for staff

    def test_lost_branch_and_admin_restore(self):
        lead = self.mk('Lost Then Back', '9811100097', 'S1', assigned_to=self.sales1, source='website')
        self.upload_proof(self.sales1, lead.id)
        r = self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Closed Lost'].id}, format='json')
        self.assertEqual(r.status_code, 400)                                                       # a reason is required
        reason = LostReason.objects.get(name='Fees too high').id
        r = self.as_user(self.sales1).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Closed Lost'].id, 'lost_reason_ref': reason}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        # the rep and the manager lose sight of it; Admin finds it in the Vault with the reason
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{lead.id}/').status_code, 404)
        self.assertEqual(self.overview(self.sales1)['mine']['open'], 1)                            # only the fixture lead remains
        vault = self.as_user(self.admin).get('/api/lost-vault/?no_pagination=true').json()
        self.assertIn(lead.id, {x['id'] for x in vault})
        # only Admin may bring it back, and with a written reason
        for user in (self.sales1, self.manager, self.pw):
            self.assertEqual(self.as_user(user).post(f'/api/lost-vault/{lead.id}/restore/', {'stage': self.st['S1'].id, 'reason': 'x'}, format='json').status_code, 403, user.username)
        self.assertEqual(self.as_user(self.admin).post(f'/api/lost-vault/{lead.id}/restore/', {'stage': self.st['S1'].id}, format='json').status_code, 400)
        r = self.as_user(self.admin).post(f'/api/lost-vault/{lead.id}/restore/', {'stage': self.st['S1'].id, 'reason': 'Parent called back'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{lead.id}/').status_code, 200)
        self.assertEqual(self.overview(self.sales1)['mine']['open'], 2)
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Restored from Lost Vault').exists())


class PublicExposureTests(DashBase):
    """T7.6, part 2: what a stranger on the internet can and cannot learn."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        from .models import Brochure, College, Course
        cls.draft_college = College.objects.create(name='Secret Draft College', city='Pune', status='draft')
        cls.draft_course = Course.objects.create(name='Secret Draft Course', college=cls.draft_college, status='draft', commissionable_amount=D('250000.00'))
        cls.live_college = College.objects.create(name='Live College', city='Pune', status='active')
        cls.live_course = Course.objects.create(name='Live Course', college=cls.live_college, status='active', commissionable_amount=D('123456.00'))
        pdf = b'%PDF-1.4\n%%EOF'
        cls.draft_brochure = Brochure.objects.create(title='Draft brochure', file=SimpleUploadedFile('d.pdf', pdf), course=cls.draft_course)
        cls.live_brochure = Brochure.objects.create(title='Live brochure', file=SimpleUploadedFile('l.pdf', pdf), course=cls.live_course)

    def test_drafts_are_invisible_everywhere_on_the_public_site(self):
        api = APIClient()
        for url in ('/api/public/colleges/', '/api/public/courses/', '/api/public/cities/', '/api/public/sitemap.xml'):
            body = api.get(url).content.decode()
            self.assertNotIn('Secret Draft', body, url)
            self.assertNotIn(self.draft_course.slug, body, url)
        self.assertEqual(api.get(f'/api/public/courses/{self.draft_course.slug}/').status_code, 404)
        self.assertEqual(api.get(f'/api/public/colleges/{self.draft_college.slug}/').status_code, 404)
        self.assertEqual(api.get(f'/api/public/brochures/{self.draft_brochure.id}/download/').status_code, 404)
        self.assertEqual(api.get(f'/api/public/brochures/{self.live_brochure.id}/download/').status_code, 200)
        self.assertEqual(api.get(f'/api/public/compare/?ids={self.draft_course.id}').status_code in (200, 400), True)
        self.assertNotIn('Secret Draft', api.get(f'/api/public/compare/?ids={self.draft_course.id},{self.live_course.id}').content.decode())

    def test_the_public_site_never_shows_money_that_belongs_to_the_company(self):
        api = APIClient()
        text = ''.join(api.get(u).content.decode() for u in (
            '/api/public/colleges/', '/api/public/courses/', f'/api/public/courses/{self.live_course.slug}/',
            f'/api/public/colleges/{self.live_college.slug}/', f'/api/public/compare/?ids={self.live_course.id}'))
        for secret in ('123456', 'commissionable', 'commission', 'incentive', 'split', 'sales_pct', 'assigned_to', 'lead_score'):
            self.assertNotIn(secret, text.lower(), secret)

    def test_every_public_route_is_read_only_except_the_inquiry_form(self):
        api = APIClient()
        for url in ('/api/public/colleges/', '/api/public/courses/', '/api/public/cities/', '/api/public/compare/'):
            for method in ('post', 'put', 'patch', 'delete'):
                self.assertIn(getattr(api, method)(url, {}, format='json').status_code, (401, 403, 405), f'{method} {url}')

    def test_the_inquiry_form_refuses_oversized_and_robotic_input(self):
        api = APIClient()
        big = api.post('/api/public/inquiries/', {'name': 'x', 'phone': '9811100077', 'message': 'a' * 30000}, format='json')
        self.assertEqual(big.status_code, 413)
        bot = api.post('/api/public/inquiries/', {'name': 'Robot', 'phone': '9811100078', 'website': 'http://spam.example'}, format='json')
        self.assertIn(bot.status_code, (200, 201))
        self.assertFalse(Lead.objects.filter(phone='9811100078').exists())                       # the honeypot swallowed it


class ReminderIndexTests(MigrationTestCase):
    """The default lead list sorts by each lead's next pending reminder. At 50,000 leads that took 12 s until
    the (lead, status, scheduled_at) index existed (see backend/perf_check.py), so the index must stay."""

    def index_names(self):
        with connection.cursor() as cursor:
            return set(connection.introspection.get_constraints(cursor, 'leads_reminder'))

    def test_the_index_exists_and_the_next_reminder_lookup_uses_it(self):
        self.assertIn('reminder_lead_status_idx', self.index_names())
        if connection.vendor == 'sqlite':
            with connection.cursor() as cursor:
                cursor.execute("EXPLAIN QUERY PLAN SELECT scheduled_at FROM leads_reminder WHERE lead_id = 1 AND status = 'pending' "
                               "ORDER BY scheduled_at LIMIT 1")
                plan = ' '.join(str(row[-1]) for row in cursor.fetchall())
            self.assertIn('reminder_lead_status_idx', plan)

    def test_the_migration_rolls_back_and_forward_cleanly(self):
        self.migrate([('leads', '0042_student_permissions_steps')])
        self.assertNotIn('reminder_lead_status_idx', self.index_names())
        self.migrate([('leads', '0043_reminder_lead_status_index')])
        self.assertIn('reminder_lead_status_idx', self.index_names())
