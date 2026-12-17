"""Phase 3 tests (docs/roadmap.md, TC3.x): incentive split, allocation, Finance settlement, ledger."""
import random
from decimal import Decimal as D
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from . import incentives
from .incentives import compute_split, money
from .models import (
    Course, IncentiveAccrual, IncentiveEntry, Lead, LeadAuditLog, LeadDocument, LeadHandoff, LeadStage,
    LedgerEntry, Settlement, SplitRule,
)
from .models import ImmutableError
from .testing import make_evidence
from .tests import make_user
from .tests_pipelines_vault import PipelineBase


class FinanceBase(PipelineBase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.st['Offer'] = LeadStage.objects.create(name='Offer', order=30, pipeline='paperwork', kind='open')
        cls.st['Seat'] = LeadStage.objects.create(name='Seat', order=31, pipeline='paperwork', kind='won', is_final=False)
        cls.finance = make_user('fin', 'finance')
        cls.partner = make_user('partner', 'b2b_partner')
        cls.course = Course.objects.create(name='B.Sc Nursing', commissionable_amount=D('100000.00'))
        cls.rule = SplitRule.objects.create(
            marketer_pct=D('20'), sales_pct=D('30'), paperwork_pct=D('20'), admin_pct=D('30'),
            b2b_tier1_pct=D('10'), b2b_tier2_pct=D('20'))

    def converted_lead(self, phone, source=None, source_user=None, sales=None, paperwork=None, course='default', **extra):
        """A lead worked by one Sales and one Paperwork person, ready to be converted."""
        sales_users = sales or [self.sales1]
        paperwork_users = paperwork or [self.pw]
        lead = self.make_lead('Seat ' + phone[-4:], phone, stage='Offer', source=source, source_user=source_user,
                              course=self.course if course == 'default' else course, **extra)
        for user in sales_users:
            make_evidence(lead, user)
        LeadHandoff.objects.create(lead=lead, from_user=sales_users[0])
        for user in paperwork_users:
            make_evidence(lead, user)
        return lead

    def convert(self, lead, user=None, receipt=True):
        user = user or self.admin
        if receipt:
            LeadDocument.objects.create(lead=lead, user=self.pw, file=SimpleUploadedFile('r.pdf', b'x'),
                                        file_name='r.pdf', file_size=1, category='fee_receipt')
        lead.refresh_from_db()
        return self.as_user(user).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Seat'].id}, format='json')

    def entries(self, lead, **filters):
        return IncentiveEntry.objects.filter(lead=lead, **filters).exclude(status='reversed')

    def amounts(self, lead):
        return {(e.role, e.beneficiary.username if e.beneficiary else None): e.amount for e in self.entries(lead)}


class RuleTests(FinanceBase):
    def post_rule(self, user, **over):
        body = {'marketer_pct': 20, 'sales_pct': 30, 'paperwork_pct': 20, 'admin_pct': 30, 'b2b_tier1_pct': 10, 'b2b_tier2_pct': 20}
        body.update(over)
        return self.as_user(user).post('/api/split-rules/', body, format='json')

    def test_percentages_must_total_100(self):
        for bad in ({'admin_pct': 29}, {'admin_pct': 31}, {'sales_pct': -5, 'admin_pct': 45}):
            self.assertEqual(self.post_rule(self.admin, **bad).status_code, 400, bad)
        self.assertEqual(self.post_rule(self.admin, b2b_tier2_pct=60).status_code, 400)  # more than marketer + admin
        self.assertEqual(self.post_rule(self.admin).status_code, 201)

    def test_a_percentage_left_out_keeps_its_current_value(self):
        r = self.as_user(self.admin).post('/api/split-rules/', {'marketer_pct': 20, 'sales_pct': 35, 'paperwork_pct': 20, 'admin_pct': 25}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        live = SplitRule.objects.get(course__isnull=True, is_active=True)
        self.assertEqual((live.sales_pct, live.b2b_tier1_pct, live.b2b_tier2_pct), (D('35'), D('10'), D('20')))   # partner rates survive

    def test_editing_makes_a_new_version_and_retires_the_old(self):
        r = self.post_rule(self.admin, sales_pct=35, admin_pct=25)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['version'], 1 + SplitRule.objects.filter(course__isnull=True).count() - 1)
        self.assertEqual(SplitRule.objects.filter(course__isnull=True, is_active=True).count(), 1)

    def test_only_admin_configures(self):
        for user in (self.sales1, self.manager, self.finance, self.marketer):
            self.assertEqual(self.post_rule(user).status_code, 403, user.username)
            self.assertEqual(self.as_user(user).post('/api/courses/', {'name': 'X', 'commissionable_amount': 5}, format='json').status_code, 403)

    def test_courses_hide_money_from_staff(self):
        listed = self.as_user(self.sales1).get('/api/courses/').json()
        self.assertTrue(listed and all('commissionable_amount' not in c for c in listed))
        self.assertIn('commissionable_amount', self.as_user(self.admin).get('/api/courses/').json()[0])
        self.assertIn('commissionable_amount', self.as_user(self.finance).get('/api/courses/').json()[0])


class SplitMathTests(FinanceBase):
    def test_hundred_thousand_split(self):
        split = compute_split(D('100000'), self.rule, 'marketer')
        self.assertEqual([split[k][1] for k in ('source', 'sales', 'paperwork', 'admin')],
                         [D('20000.00'), D('30000.00'), D('20000.00'), D('30000.00')])

    def test_remainder_goes_to_admin_and_total_is_exact(self):
        rng = random.Random(7)
        for _ in range(300):
            a, b = rng.randint(0, 40), rng.randint(0, 40)
            c = rng.randint(0, 100 - a - b)
            rule = SplitRule(marketer_pct=D(a), sales_pct=D(b), paperwork_pct=D(c), admin_pct=D(100 - a - b - c),
                             b2b_tier1_pct=D(0), b2b_tier2_pct=D(0))
            amount = money(D(rng.randint(1, 99999999)) / 100)
            for kind in (None, 'marketer'):
                split = compute_split(amount, rule, kind)
                self.assertEqual(sum(v[1] for v in split.values()), amount)
                self.assertGreaterEqual(split['admin'][1], 0)

    def test_split_among_sums_exactly(self):
        for share in (D('100.00'), D('33333.33'), D('0.05')):
            for percents in ([D(50), D(50)], [D('33.33'), D('33.33'), D('33.34')], [D(100)]):
                self.assertEqual(sum(incentives.split_among(share, percents)), share)


class AccrualTests(FinanceBase):
    def test_conversion_credits_everyone(self):
        lead = self.converted_lead('9600000001', source='marketer', source_user=self.marketer)
        r = self.convert(lead)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.amounts(lead), {
            ('marketer', 'mkt'): D('20000.00'), ('sales', 'sales1'): D('30000.00'),
            ('paperwork', 'pw'): D('20000.00'), ('admin', None): D('30000.00')})
        self.assertEqual(sum(e.amount for e in self.entries(lead)), D('100000.00'))
        self.assertEqual(IncentiveAccrual.objects.get(lead=lead).rule, self.rule)
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Incentive Calculated').exists())

    def test_unallocated_source_share_stays_with_the_company(self):
        lead = self.converted_lead('9600000002', source='admin_bulk')
        self.convert(lead)
        self.assertEqual(self.amounts(lead)[('admin', None)], D('50000.00'))
        self.assertFalse(self.entries(lead, role='marketer').exists())
        self.assertEqual(self.entries(lead, role='admin').get().status, 'company')

    def test_b2b_tiers_use_their_own_rates(self):
        for tier, expected in ((1, D('10000.00')), (2, D('20000.00'))):
            lead = self.converted_lead(f'960000001{tier}', source='b2b_partner', b2b_partner=self.partner, b2b_tier=tier)
            self.convert(lead)
            self.assertEqual(self.amounts(lead)[('b2b_partner', 'partner')], expected, tier)
            self.assertEqual(sum(e.amount for e in self.entries(lead)), D('100000.00'))

    def test_converting_twice_credits_once(self):
        lead = self.converted_lead('9600000003', source='marketer', source_user=self.marketer)
        self.convert(lead)
        count = self.entries(lead).count()
        incentives.accrue(lead, self.admin)
        incentives.accrue(lead, self.admin)
        self.assertEqual(self.entries(lead).count(), count)
        self.assertEqual(IncentiveAccrual.objects.filter(lead=lead, reversed_at__isnull=True).count(), 1)

    def test_later_rule_change_does_not_touch_old_conversions(self):
        lead = self.converted_lead('9600000004', source='marketer', source_user=self.marketer)
        self.convert(lead)
        self.as_user(self.admin).post('/api/split-rules/', {'marketer_pct': 10, 'sales_pct': 40, 'paperwork_pct': 20, 'admin_pct': 30,
                                                           'b2b_tier1_pct': 5, 'b2b_tier2_pct': 10}, format='json')
        self.assertEqual(self.amounts(lead)[('marketer', 'mkt')], D('20000.00'))
        new = self.converted_lead('9600000005', source='marketer', source_user=self.marketer)
        self.convert(new)
        self.assertEqual(self.amounts(new)[('marketer', 'mkt')], D('10000.00'))

    def test_no_course_means_no_incentive_until_one_is_set(self):
        lead = self.converted_lead('9600000006', course=None)
        self.assertEqual(self.convert(lead).status_code, 200)
        self.assertFalse(self.entries(lead).exists())
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Incentive Not Calculated').exists())
        Lead.objects.filter(pk=lead.pk).update(course=self.course)
        self.assertEqual(self.as_user(self.admin).post('/api/incentives/calculate/', {'lead': lead.id}, format='json').status_code, 200)
        self.assertTrue(self.entries(lead).exists())

    def test_fee_receipt_is_needed_in_the_paperwork_pipeline(self):
        lead = self.converted_lead('9600000007')
        make_evidence(lead, self.pw)
        r = self.as_user(self.pw).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Seat'].id}, format='json')
        self.assertEqual(r.status_code, 400)
        lead.refresh_from_db()
        self.assertEqual(lead.stage, self.st['Offer'])  # nothing half-saved
        self.assertFalse(IncentiveAccrual.objects.filter(lead=lead).exists())
        self.assertEqual(self.convert(lead, user=self.pw).status_code, 200)

    def test_legacy_won_stage_without_a_course_still_works(self):
        lead = self.make_lead('Old', '9600000008', stage='Closed Won')
        Lead.objects.filter(pk=lead.pk).update(stage=self.st['Qualified'])
        r = self.as_user(self.admin).patch(f'/api/leads/{lead.id}/', {'stage': self.st['Closed Won'].id}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(IncentiveEntry.objects.filter(lead=lead).exists())


class AllocationTests(FinanceBase):
    def two_sales_lead(self, phone):
        lead = self.converted_lead(phone, source='marketer', source_user=self.marketer, sales=[self.sales1, self.sales2])
        self.convert(lead)
        return lead

    def post_alloc(self, user, lead, **body):
        payload = {'lead': lead.id, 'team': 'sales', 'reason': 'sales1 closed it', **body}
        return self.as_user(user).post('/api/incentives/allocate/', payload, format='json')

    def test_several_contributors_wait_for_admin(self):
        lead = self.two_sales_lead('9500000001')
        self.assertEqual(self.entries(lead, role='sales').get().status, 'awaiting_allocation')
        self.assertEqual(self.entries(lead, role='paperwork').get().status, 'payable')  # one person: automatic
        rows = self.as_user(self.admin).get('/api/incentives/needs-allocation/').json()
        row = next(r for r in rows if r['lead'] == lead.id)
        self.assertEqual({c['username'] for c in row['contributors']}, {'sales1', 'sales2'})
        self.assertEqual(self.as_user(self.admin).get('/api/incentives/master/').json()['awaiting_allocation_leads'], 1)

    def test_admin_splits_60_40(self):
        lead = self.two_sales_lead('9500000002')
        r = self.post_alloc(self.admin, lead, splits=[{'user': self.sales1.id, 'percent': 60}, {'user': self.sales2.id, 'percent': 40}])
        self.assertEqual(r.status_code, 200, r.content)
        got = {e.beneficiary.username: e.amount for e in self.entries(lead, role='sales')}
        self.assertEqual(got, {'sales1': D('18000.00'), 'sales2': D('12000.00')})
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Incentive Allocated').exists())

    def test_bad_allocations_are_rejected(self):
        lead = self.two_sales_lead('9500000003')
        s1, s2 = self.sales1.id, self.sales2.id
        bad = [
            {'splits': [{'user': s1, 'percent': 60}, {'user': s2, 'percent': 39}]},
            {'splits': [{'user': s1, 'percent': 60}, {'user': s2, 'percent': 41}]},
            {'splits': [{'user': s1, 'percent': 100}, {'user': s1, 'percent': 0}]},
            {'splits': [{'user': self.partner.id, 'percent': 100}]},
            {'splits': []},
            {'splits': [{'user': s1, 'percent': 100}], 'reason': ''},
        ]
        for body in bad:
            self.assertEqual(self.post_alloc(self.admin, lead, **body).status_code, 400, body)
        self.assertEqual(self.entries(lead, role='sales').get().status, 'awaiting_allocation')

    def test_only_admin_allocates(self):
        lead = self.two_sales_lead('9500000004')
        for user in (self.finance, self.manager, self.sales1):
            self.assertEqual(self.post_alloc(user, lead, splits=[{'user': self.sales1.id, 'percent': 100}]).status_code, 403)
            self.assertEqual(self.as_user(user).get('/api/incentives/needs-allocation/').status_code, 403)

    def test_finance_cannot_settle_what_is_not_allocated(self):
        lead = self.two_sales_lead('9500000005')
        self.assertFalse(any(b['user'].username in ('sales1', 'sales2') for b in incentives.balances()))
        r = self.as_user(self.finance).post('/api/incentives/settle/', {'user': self.sales1.id, 'reference': 'X1'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_company_can_keep_the_share(self):
        lead = self.two_sales_lead('9500000006')
        self.assertEqual(self.post_alloc(self.admin, lead, company=True).status_code, 200)
        self.assertEqual(self.entries(lead, role='sales').get().status, 'company')

    def test_reallocation_before_payment_replaces_and_after_payment_is_refused(self):
        lead = self.two_sales_lead('9500000007')
        self.post_alloc(self.admin, lead, splits=[{'user': self.sales1.id, 'percent': 100}])
        self.post_alloc(self.admin, lead, splits=[{'user': self.sales2.id, 'percent': 100}])
        self.assertEqual([e.beneficiary.username for e in self.entries(lead, role='sales')], ['sales2'])
        incentives.settle(self.sales2.id, self.finance, 'REF-1', timezone.localdate())
        r = self.post_alloc(self.admin, lead, splits=[{'user': self.sales1.id, 'percent': 100}])
        self.assertEqual(r.status_code, 400)
        self.assertEqual([e.beneficiary.username for e in self.entries(lead, role='sales')], ['sales2'])

    def test_the_rep_who_hands_off_is_sales_work_not_paperwork_work(self):
        # Found by the browser tests: the auto "Lead moved from..." note was written after the
        # handoff record, so the Sales rep who handed off was counted as a Paperwork contributor.
        lead = self.make_lead('HandoffNote', '9500000090', stage='S2', assigned_to=self.sales1, course=self.course)
        make_evidence(lead, self.sales1)
        self.assertEqual(self.move(self.sales1, lead, 'Handoff').status_code, 200)
        self.assertEqual({c['user'].username for c in incentives.contributors(lead, 'sales')}, {'sales1'})
        self.assertEqual(incentives.contributors(lead, 'paperwork'), [])

    def test_my_earnings_counts_shares_waiting_for_admin_that_i_helped_earn(self):
        lead = self.two_sales_lead('9500000091')
        for user in (self.sales1, self.sales2):
            self.assertEqual(self.as_user(user).get('/api/incentives/my/').json()['waiting_for_allocation'], 1)
        self.assertEqual(self.as_user(self.pw).get('/api/incentives/my/').json()['waiting_for_allocation'], 0)
        self.post_alloc(self.admin, lead, splits=[{'user': self.sales1.id, 'percent': 100}])
        self.assertEqual(self.as_user(self.sales2).get('/api/incentives/my/').json()['waiting_for_allocation'], 0)

    def test_contributors_exclude_people_who_only_viewed(self):
        lead = self.two_sales_lead('9500000008')
        names = {c['user'].username for c in incentives.contributors(lead, 'sales')}
        self.assertEqual(names, {'sales1', 'sales2'})
        self.assertEqual({c['user'].username for c in incentives.contributors(lead, 'paperwork')}, {'pw'})


class SettlementTests(FinanceBase):
    def payable_lead(self, phone='9400000001'):
        lead = self.converted_lead(phone, source='marketer', source_user=self.marketer)
        self.convert(lead)
        return lead

    def settle(self, user, who, **over):
        body = {'user': who.id, 'reference': 'NEFT-1', 'paid_on': '2026-12-20', **over}
        return self.as_user(user).post('/api/incentives/settle/', body, format='json')

    def test_settle_resets_balance_and_writes_the_ledger(self):
        lead = self.payable_lead()
        self.assertEqual(incentives.balances()[0]['total'], D('30000.00'))
        r = self.settle(self.finance, self.sales1)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['total'], '30000.00')
        self.assertFalse(any(b['user'] == self.sales1 for b in incentives.balances()))
        self.assertEqual(self.entries(lead, role='sales').get().status, 'settled')
        line = LedgerEntry.objects.get(beneficiary=self.sales1)
        self.assertEqual((line.amount, line.lead_id_ref, line.finance_user), (D('30000.00'), lead.id, self.finance))
        # others untouched
        self.assertEqual(self.entries(lead, role='paperwork').get().status, 'payable')

    def test_second_settle_is_refused(self):
        self.payable_lead()
        self.assertEqual(self.settle(self.finance, self.sales1).status_code, 201)
        self.assertEqual(self.settle(self.finance, self.sales1, reference='NEFT-2').status_code, 400)
        self.assertEqual(Settlement.objects.count(), 1)

    def test_only_finance_settles(self):
        self.payable_lead()
        for user in (self.sales1, self.manager, self.marketer, self.pw):
            self.assertEqual(self.settle(user, self.sales1).status_code, 403, user.username)
        self.assertEqual(self.settle(self.admin, self.sales1).status_code, 201)  # Admin holds every permission

    def test_failure_midway_changes_nothing(self):
        self.payable_lead()
        with mock.patch.object(LedgerEntry.objects, 'bulk_create', side_effect=RuntimeError('disk full')):
            with self.assertRaises(RuntimeError):
                incentives.settle(self.sales1.id, self.finance, 'NEFT-9', timezone.localdate())
        self.assertEqual(Settlement.objects.count(), 0)
        self.assertEqual(IncentiveEntry.objects.filter(beneficiary=self.sales1, status='payable').count(), 1)

    def test_reference_is_required(self):
        self.payable_lead()
        self.assertEqual(self.settle(self.finance, self.sales1, reference='  ').status_code, 400)

    def test_ledger_and_receipts_cannot_be_changed(self):
        self.payable_lead()
        settlement = incentives.settle(self.sales1.id, self.finance, 'NEFT-3', timezone.localdate())
        line = LedgerEntry.objects.get()
        line.amount = D('1')
        with self.assertRaises(ImmutableError):
            line.save()
        with self.assertRaises(ImmutableError):
            line.delete()
        with self.assertRaises(ImmutableError):
            LedgerEntry.objects.all().delete()
        with self.assertRaises(ImmutableError):
            LedgerEntry.objects.all().update(amount=0)
        with self.assertRaises(ImmutableError):
            Settlement.objects.filter(pk=settlement.pk).update(total=0)
        settlement.total = D('1')
        with self.assertRaises(ImmutableError):
            settlement.save()
        # and there is no API to do it
        c = self.as_user(self.admin)
        self.assertEqual(c.delete(f'/api/incentives/{settlement.id}/').status_code, 404)
        self.assertEqual(c.patch(f'/api/incentives/ledger/', {}, format='json').status_code, 405)
        self.assertEqual(LedgerEntry.objects.get().amount, D('30000.00'))

    def test_balances_are_private(self):
        self.payable_lead()
        mine = self.as_user(self.sales1).get('/api/incentives/my/').json()
        self.assertEqual((mine['payable'], len(mine['entries'])), ('30000.00', 1))
        other = self.as_user(self.sales2).get('/api/incentives/my/').json()
        self.assertEqual((other['payable'], other['entries']), ('0.00', []))
        for url in ('/api/incentives/master/', '/api/incentives/pending/', '/api/incentives/ledger/'):
            self.assertEqual(self.as_user(self.sales1).get(url).status_code, 403, url)
            self.assertEqual(self.as_user(self.finance).get(url).status_code, 200, url)

    def test_statement_is_for_finance_and_the_person_paid(self):
        self.payable_lead()
        s = incentives.settle(self.sales1.id, self.finance, 'NEFT-4', timezone.localdate())
        url = f'/api/incentives/{s.id}/statement/'
        for user in (self.finance, self.sales1):
            r = self.as_user(user).get(url)
            self.assertEqual(r.status_code, 200)
            self.assertIn('NEFT-4', r.content.decode())
        self.assertEqual(self.as_user(self.sales2).get(url).status_code, 404)

    def test_partner_lead_is_marked_settled(self):
        lead = self.converted_lead('9400000002', source='b2b_partner', b2b_partner=self.partner, b2b_tier=2)
        self.convert(lead)
        self.assertIsNone(Lead.objects.get(pk=lead.pk).incentive_settled_at)
        incentives.settle(self.partner.id, self.finance, 'NEFT-5', timezone.localdate())
        self.assertIsNotNone(Lead.objects.get(pk=lead.pk).incentive_settled_at)


class ReversalTests(FinanceBase):
    def test_reverse_before_and_after_payment(self):
        lead = self.converted_lead('9300000001', source='marketer', source_user=self.marketer)
        self.convert(lead)
        incentives.settle(self.sales1.id, self.finance, 'NEFT-6', timezone.localdate())
        r = self.as_user(self.admin).post('/api/incentives/reverse/', {'lead': lead.id, 'reason': 'seat cancelled'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        live = IncentiveEntry.objects.filter(lead=lead).exclude(status='reversed')
        self.assertEqual({(e.role, e.status, e.amount) for e in live if e.beneficiary_id == self.sales1.id},
                         {('sales', 'settled', D('30000.00')), ('sales', 'payable', D('-30000.00'))})
        self.assertFalse(live.filter(role='paperwork').exists())  # unpaid ones are cancelled
        self.assertEqual(LedgerEntry.objects.count(), 1)  # history intact
        # may be converted again afterwards
        incentives.accrue(lead, self.admin)
        self.assertEqual(IncentiveAccrual.objects.filter(lead=lead).count(), 2)

    def test_reverse_needs_admin_and_reason(self):
        lead = self.converted_lead('9300000002')
        self.convert(lead)
        self.assertEqual(self.as_user(self.finance).post('/api/incentives/reverse/', {'lead': lead.id, 'reason': 'x'}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.admin).post('/api/incentives/reverse/', {'lead': lead.id}, format='json').status_code, 400)


class HundredSeatTests(FinanceBase):
    def test_totals_match_to_the_paisa(self):
        rng = random.Random(11)
        total_amount = D('0')
        for i in range(100):
            course = Course.objects.create(name=f'C{i}', commissionable_amount=money(D(rng.randint(1000, 9999999)) / 100))
            kind = rng.choice([None, 'marketer', 'b2b_partner'])
            extra = {}
            if kind == 'marketer':
                extra = dict(source='marketer', source_user=self.marketer)
            elif kind == 'b2b_partner':
                extra = dict(source='b2b_partner', b2b_partner=self.partner, b2b_tier=rng.choice([1, 2]))
            lead = self.converted_lead(f'92{i:08d}', course=course, **extra)
            self.convert(lead)
            total_amount += course.commissionable_amount
            self.assertEqual(sum(e.amount for e in self.entries(lead)), course.commissionable_amount)
        self.assertEqual(sum(e.amount for e in IncentiveEntry.objects.exclude(status='reversed')), total_amount)


class DeletionSafetyTests(FinanceBase):
    def test_paid_leads_and_people_cannot_be_deleted_into_a_500(self):
        lead = self.converted_lead('9200100001', source='marketer', source_user=self.marketer)
        self.convert(lead)
        incentives.settle(self.sales1.id, self.finance, 'NEFT-7', timezone.localdate())
        r = self.as_user(self.admin).delete(f'/api/leads/{lead.id}/')
        self.assertEqual(r.status_code, 400, r.content)
        r = self.as_user(self.admin).delete(f'/api/users/{self.sales1.id}/')
        self.assertIn(r.status_code, (400, 403, 409), r.content)
        self.assertTrue(Lead.objects.filter(pk=lead.pk).exists())
