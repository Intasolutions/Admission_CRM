"""Golden regression tests (Phase 0). These lock in behaviour that must NEVER change while the
BRD phases are built. Many rules are already covered in tests.py / tests_rbac.py (see the map
below); this file adds the cross-endpoint checks that were missing.

Map of golden behaviours -> where they are tested
  TC0.1-0.5  proof gate, stage order, empty call, follow-up gate  -> tests.StageRuleTests
  TC0.6      Lost needs reason, clears reminders, hides lead      -> tests.StageRuleTests + here
  TC0.8      duplicate phone via API / import / sheet intake      -> tests.LeadDataTests, SheetImportTests, here
  TC0.9      superuser sees everything                            -> here
  TC0.10     deactivated user                                     -> tests_rbac (deactivated_user_cannot_log_in)
  TC0.11     contact masking                                      -> tests_rbac.test_masked_*
  TC0.12     signed document links                                -> tests.UploadTests
  TC0.13     role guard rails                                     -> tests_rbac.test_last_*, test_no_self_lockout
  TC0.14     bulk stage change                                    -> tests.BulkEndpointTests
  TC0.7, 0.15 Lost + scope on every lead-related endpoint         -> here
"""
import unittest

from .models import Activity, CallRecord, LeadDocument, Reminder
from .testing import make_evidence
from .tests import CRMTestCase, make_user


class LostLeadIsolationTests(CRMTestCase):
    """A Lost lead must be invisible to non-Admin staff through EVERY door, not just the list."""

    def setUp(self):
        self.lost = self.make_lead('Hidden Hannah', '9111111111', stage='Closed Lost',
                                   assigned_to=self.sales1, lost_reason='Budget')
        self.open = self.make_lead('Visible Vera', '9222222222', assigned_to=self.sales1)
        make_evidence(self.lost, self.sales1)
        make_evidence(self.lost, self.sales1, kind='call')
        Activity.objects.create(lead=self.lost, user=self.sales1, activity_type='note', note='secret note')
        Reminder.objects.create(lead=self.lost, user=self.sales1, scheduled_at=self.open.created_at)

    def test_direct_url_is_404_for_rep(self):
        c = self.as_user(self.sales1)
        self.assertEqual(c.get(f'/api/leads/{self.lost.id}/').status_code, 404)
        self.assertEqual(c.get(f'/api/leads/{self.lost.id}/audit_logs/').status_code, 404)
        self.assertEqual(c.patch(f'/api/leads/{self.lost.id}/', {'name': 'x'}, format='json').status_code, 404)

    def test_search_and_filters_never_return_it(self):
        c = self.as_user(self.sales1)
        for query in ('?search=Hannah', '?search=9111111111', f'?stage={self.st["Closed Lost"].id}', '?archived=true'):
            body = c.get(f'/api/leads/{query}&no_pagination=true').json()
            self.assertNotIn(self.lost.id, {lead['id'] for lead in body}, query)

    # KNOWN GAP (found in Phase 0): child endpoints scope by assignment only, so a rep assigned to
    # a lead that later went Lost can still list its documents and log calls on it. BRD 4.3 requires
    # a full lockout. Phase 1 (R1.6 / TC1.13) fixes it: REMOVE the decorator below then.
    @unittest.expectedFailure
    def test_child_records_are_hidden(self):
        c = self.as_user(self.sales1)
        for url in ('documents', 'call-records', 'activities', 'reminders', 'audit-logs'):
            rows = c.get(f'/api/{url}/?no_pagination=true').json()
            rows = rows.get('results', rows) if isinstance(rows, dict) else rows
            self.assertTrue(all(r.get('lead') != self.lost.id for r in rows), url)
            filtered = c.get(f'/api/{url}/?lead={self.lost.id}&no_pagination=true').json()
            filtered = filtered.get('results', filtered) if isinstance(filtered, dict) else filtered
            self.assertEqual(filtered, [], url)

    # KNOWN GAP (found in Phase 0): child endpoints scope by assignment only, so a rep assigned to
    # a lead that later went Lost can still list its documents and log calls on it. BRD 4.3 requires
    # a full lockout. Phase 1 (R1.6 / TC1.13) fixes it: REMOVE the decorator below then.
    @unittest.expectedFailure
    def test_cannot_write_child_records_on_it(self):
        c = self.as_user(self.sales1)
        self.assertIn(c.post('/api/call-records/', {'lead': self.lost.id, 'duration': 5}, format='json').status_code, (400, 403))
        self.assertIn(c.post('/api/activities/', {'lead': self.lost.id, 'activity_type': 'note', 'note': 'x'}, format='json').status_code, (400, 403))
        self.assertEqual(Activity.objects.filter(lead=self.lost).count(), 1)

    def test_not_in_stats_or_export(self):
        stats = self.as_user(self.sales1).get('/api/leads/pipeline_stats/').json()
        self.assertNotIn('Hidden Hannah', str(stats))
        export = self.as_user(self.manager).get('/api/leads/export_csv/')
        self.assertEqual(export.status_code, 200)
        # manager has leads.view_closed? whichever way, a rep without export rights is refused
        self.assertEqual(self.as_user(self.sales1).get('/api/leads/export_csv/').status_code, 403)

    def test_marketer_never_sees_it(self):
        ids = {l['id'] for l in self.as_user(self.marketer).get('/api/leads/?no_pagination=true').json()}
        self.assertNotIn(self.lost.id, ids)
        self.assertEqual(self.as_user(self.marketer).get(f'/api/leads/{self.lost.id}/').status_code, 404)

    def test_admin_and_superuser_still_see_it(self):
        for user in (self.admin, self.superuser):
            self.assertEqual(self.as_user(user).get(f'/api/leads/{self.lost.id}/').status_code, 200)
            ids = {l['id'] for l in self.as_user(user).get('/api/leads/?no_pagination=true').json()}
            self.assertIn(self.lost.id, ids)


class ScopeBoundaryTests(CRMTestCase):
    """TC0.15: lead scope applies to children, search and direct URLs."""

    def setUp(self):
        self.mine = self.make_lead('Mine', '9333333331', assigned_to=self.sales1)
        self.theirs = self.make_lead('Theirs', '9333333332', assigned_to=self.sales2)
        make_evidence(self.theirs, self.sales2)
        make_evidence(self.theirs, self.sales2, kind='call')

    def test_rep_cannot_open_other_reps_lead_or_children(self):
        c = self.as_user(self.sales1)
        self.assertEqual(c.get(f'/api/leads/{self.theirs.id}/').status_code, 404)
        self.assertEqual(c.get(f'/api/documents/?lead={self.theirs.id}&no_pagination=true').json(), [])
        self.assertEqual(c.get(f'/api/call-records/?lead={self.theirs.id}&no_pagination=true').json(), [])
        doc = LeadDocument.objects.filter(lead=self.theirs).first()
        self.assertEqual(c.get(f'/api/documents/{doc.id}/').status_code, 404)

    def test_rep_search_does_not_leak_other_leads(self):
        body = self.as_user(self.sales1).get('/api/leads/?search=Theirs&no_pagination=true').json()
        self.assertEqual(body, [])

    def test_rep_cannot_move_a_child_to_a_foreign_lead(self):
        doc = LeadDocument.objects.filter(lead=self.theirs).first()
        r = self.as_user(self.sales1).patch(f'/api/documents/{doc.id}/', {'lead': self.mine.id}, format='json')
        self.assertIn(r.status_code, (403, 404))

    def test_superuser_sees_everything_whatever_the_role(self):
        ids = {l['id'] for l in self.as_user(self.superuser).get('/api/leads/?no_pagination=true').json()}
        self.assertEqual(ids, {self.mine.id, self.theirs.id})


class DuplicatePhoneGoldenTests(CRMTestCase):
    """TC0.8: one phone number = one lead, whichever door it comes through."""

    def test_formats_of_same_number_are_one_lead(self):
        self.make_lead('First', '9444444441', assigned_to=self.sales1)
        c = self.as_user(self.admin)
        for variant in ('9444444441', '+91 94444 44441', '091-9444444441'):
            r = c.post('/api/leads/', {'name': 'Again', 'phone': variant, 'stage': self.st['New Lead'].id}, format='json')
            self.assertEqual(r.status_code, 400, variant)
        from .models import Lead
        self.assertEqual(Lead.objects.filter(phone__endswith='9444444441').count(), 1)

    def test_rep_gets_no_owner_details_in_duplicate_error(self):
        self.make_lead('Owned', '9444444442', assigned_to=self.sales2)
        r = self.as_user(self.sales1).post('/api/leads/', {'name': 'D', 'phone': '9444444442', 'stage': self.st['New Lead'].id}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertNotIn('sales2', str(r.json()))
        self.assertNotIn('Owned', str(r.json()))
