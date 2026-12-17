"""The demo data (backend/seed_demo_data.py) must keep working while the app changes.

It is built through the real API, so a changed rule (a new required field, a new stage rule) breaks the
seeder first. This test seeds a test database, checks every kind of case is there, opens the main
screens' endpoints as each kind of person, and proves a second run changes nothing.
"""
from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient

import seed_demo_data
from .models import (
    IncentiveAccrual, IncentiveEntry, Lead, LeadStage, LedgerEntry, Reminder, StudentAccount,
)

SCREENS = {
    'admin': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reports/funnel/', 'reports/sources/',
              'reports/lost-reasons/', 'reports/payouts/', 'reports/evidence/', 'campaigns/', 'internal-tasks/',
              'lost-vault/', 'incentives/master/', 'incentives/pending/', 'incentives/needs-allocation/',
              'incentives/ledger/', 'courses/', 'colleges/', 'workflows/', 'users/', 'roles/', 'custom-fields/',
              'audit-logs/', 'reminders/', 'leads/marketer_analytics/', 'stages/', 'lost-reasons/'],
    'meera.manager': ['leads/', 'dashboard/overview/', 'reports/funnel/', 'internal-tasks/'],
    'rahul.sales': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reminders/', 'incentives/my/'],
    'sneha.paperwork': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/'],
    'farhan.finance': ['dashboard/overview/', 'incentives/ledger/', 'incentives/pending/', 'reports/payouts/'],
    'kavya.marketer': ['leads/', 'dashboard/overview/', 'leads/marketer_analytics/', 'incentives/my/'],
    'abhilash.partner': ['partner/leads/', 'partner/earnings/'],
}


class DemoDataTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.first_run = seed_demo_data.run()

    def test_it_ran_and_a_second_run_changes_nothing(self):
        self.assertTrue(self.first_run)
        before = (Lead.objects.count(), User.objects.count())
        self.assertFalse(seed_demo_data.run())
        self.assertEqual(before, (Lead.objects.count(), User.objects.count()))

    def test_every_stage_has_leads_and_the_queue_is_not_empty(self):
        for stage in LeadStage.objects.all():
            self.assertTrue(stage.leads.exists(), f'no demo lead in "{stage.name}"')
        self.assertGreaterEqual(Lead.objects.filter(assigned_to=None, stage__name='New Lead').count(), 5)

    def test_every_money_situation_is_present(self):
        statuses = set(IncentiveEntry.objects.values_list('status', flat=True))
        for wanted in ('payable', 'settled', 'awaiting_allocation', 'company', 'reversed'):
            self.assertIn(wanted, statuses)
        self.assertTrue(IncentiveAccrual.objects.filter(reversed_at__isnull=False).exists())
        self.assertGreaterEqual(LedgerEntry.objects.count(), 4)
        self.assertTrue(Lead.objects.filter(stage__kind='won', accruals__isnull=True).exists())  # converted without a course

    def test_follow_ups_students_and_sources(self):
        from django.utils import timezone
        self.assertTrue(Reminder.objects.filter(status='pending', scheduled_at__lt=timezone.now()).exists())
        self.assertTrue(Reminder.objects.filter(status='pending', scheduled_at__gt=timezone.now()).exists())
        self.assertEqual(StudentAccount.objects.count(), 3)
        sources = set(Lead.objects.values_list('source', flat=True))
        self.assertTrue({'website', 'marketer', 'admin_single', 'admin_bulk', 'b2b_partner', 'whatsapp', 'integration'} <= sources)

    def test_the_main_screens_open_for_every_kind_of_person(self):
        for username, urls in SCREENS.items():
            client = APIClient()
            client.force_authenticate(User.objects.get(username='admin' if username == 'admin' else username))
            for url in urls:
                response = client.get(f'/api/{url}')
                self.assertEqual(response.status_code, 200, f'{username} GET {url}: {response.content[:200]!r}')
        student = StudentAccount.objects.select_related('user').first().user
        client = APIClient()
        client.force_authenticate(student)
        self.assertEqual(client.get('/api/student/me/').status_code, 200)
        self.assertEqual(APIClient().get('/api/public/colleges/').status_code, 200)

    def test_the_public_site_hides_the_draft_college(self):
        body = APIClient().get('/api/public/colleges/').json()
        names = [c['name'] for c in (body['results'] if isinstance(body, dict) else body)]
        self.assertIn('Sunrise College of Nursing', names)
        self.assertNotIn('Riverside Law College', names)
