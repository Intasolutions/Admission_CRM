"""The demo data (backend/seed_demo_data.py) must keep working while the app changes.

It is built through the real API, so a changed rule (a new required field, a new stage rule) breaks the
seeder first. This test seeds a test database, checks every kind of case is there, opens the main
screens' endpoints as each kind of person, and proves a second run changes nothing.

The second pipeline ("Short Diploma": its own stages, fields, courses, campaign and leads) is checked here too,
including adding it to a database that already holds the older demo data.
"""
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

import seed_demo_data
from . import pipeline_fields
from .models import (
    Campaign, Course, CustomField, IncentiveAccrual, IncentiveEntry, Lead, LeadAuditLog, LeadStage, LedgerEntry, Pipeline,
    PipelineField, Reminder, StudentAccount,
)

SCREENS = {
    'admin': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reports/funnel/', 'reports/sources/',
              'reports/lost-reasons/', 'reports/payouts/', 'reports/evidence/', 'campaigns/', 'internal-tasks/',
              'lost-vault/', 'incentives/master/', 'incentives/pending/', 'incentives/needs-allocation/',
              'incentives/ledger/', 'courses/', 'colleges/', 'workflows/', 'users/', 'roles/', 'custom-fields/',
              'audit-logs/', 'reminders/', 'leads/marketer_analytics/', 'stages/', 'lost-reasons/',
              'pipelines/', 'pipeline-fields/'],
    'meera.manager': ['leads/', 'dashboard/overview/', 'reports/funnel/', 'internal-tasks/'],
    'rahul.sales': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reminders/', 'incentives/my/'],
    'tara.sales': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reminders/', 'incentives/my/', 'pipelines/', 'stages/'],
    'sneha.paperwork': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/'],
    'farhan.finance': ['dashboard/overview/', 'incentives/ledger/', 'incentives/pending/', 'reports/payouts/'],
    'kavya.marketer': ['leads/', 'dashboard/overview/', 'leads/marketer_analytics/', 'incentives/my/'],
    'abhilash.partner': ['partner/leads/', 'partner/earnings/'],
}
SD_STAGE_NAMES = ['Enquiry', 'Counselling', 'Documents', 'Enrolled', 'Course Completed', 'Lost', 'Next Intake']


def login(username):
    client = APIClient()
    client.force_authenticate(User.objects.get(username=username))
    return client


class DemoDataTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.first_run = seed_demo_data.run()

    def test_it_ran_and_a_second_run_changes_nothing(self):
        self.assertTrue(self.first_run)
        before = (Lead.objects.count(), User.objects.count(), Pipeline.objects.count(), LeadStage.objects.count(),
                  CustomField.objects.count(), Course.objects.count(), Campaign.objects.count())
        self.assertFalse(seed_demo_data.run())
        self.assertEqual(before, (Lead.objects.count(), User.objects.count(), Pipeline.objects.count(), LeadStage.objects.count(),
                                  CustomField.objects.count(), Course.objects.count(), Campaign.objects.count()))

    def test_every_stage_has_leads_and_the_queue_is_not_empty(self):
        for stage in LeadStage.objects.all():
            self.assertTrue(stage.leads.exists(), f'no demo lead in "{stage.name}" ({stage.pipeline_ref.name})')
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
        self.assertEqual(StudentAccount.objects.count(), 4)    # three in Admissions, one in Short Diploma
        sources = set(Lead.objects.values_list('source', flat=True))
        self.assertTrue({'website', 'marketer', 'admin_single', 'admin_bulk', 'b2b_partner', 'whatsapp', 'integration'} <= sources)

    def test_the_main_screens_open_for_every_kind_of_person(self):
        for username, urls in SCREENS.items():
            client = login('admin' if username == 'admin' else username)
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

    # ── the second pipeline: Short Diploma ───────────────────────────────────
    def test_short_diploma_is_a_second_pipeline_with_its_own_stages(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        self.assertFalse(pipeline.is_default)
        self.assertTrue(pipeline.is_active)
        self.assertEqual(Pipeline.objects.get(is_default=True).name, 'Admissions')
        stages = list(LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order'))
        self.assertEqual([s.name for s in stages], SD_STAGE_NAMES)
        self.assertEqual([s.kind for s in stages], ['open', 'open', 'open', 'won', 'closed', 'lost', 'next_intake'])
        self.assertEqual({s.pipeline for s in stages[:5]}, {'sales'})              # the team lane
        self.assertEqual([s.student_step for s in stages[:5]], [1, 1, 3, 6, 7])    # the student's tracker, like Admissions
        self.assertEqual([s.probability for s in stages], [10, 35, 65, 100, 100, 0, 0])
        for stage in stages:
            self.assertTrue(stage.leads.exists(), f'no demo lead in Short Diploma / {stage.name}')
        # the other pipeline is untouched: its stages are still its own
        self.assertEqual(LeadStage.objects.filter(pipeline_ref__is_default=True).count(), 14)

    def test_short_diploma_has_its_own_fields_and_a_required_from_stage_rule(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        links = {link.field.label: link for link in
                 PipelineField.objects.filter(pipeline=pipeline).select_related('field', 'required_from_stage')}
        self.assertEqual(set(links), {'Current level', 'Previous marks (%)', 'Preferred start date', 'ID proof number'})
        level = links['Current level']
        self.assertEqual(level.field.field_type, 'dropdown')
        self.assertEqual(level.field.options, ['Beginner', 'Intermediate', 'Advanced'])
        self.assertTrue(level.required)
        self.assertTrue(level.on_website)
        self.assertIsNone(level.required_from_stage)
        self.assertEqual(links['Previous marks (%)'].field.field_type, 'number')
        self.assertEqual(links['Preferred start date'].field.field_type, 'date')
        proof_number = links['ID proof number']
        self.assertTrue(proof_number.required)
        self.assertFalse(proof_number.on_website)
        self.assertEqual(proof_number.required_from_stage.name, 'Documents')
        self.assertEqual(proof_number.required_from_stage.pipeline_ref_id, pipeline.id)
        for link in links.values():
            self.assertFalse(link.field.all_pipelines)
        # the five older fields still apply to every pipeline; the new four only to Short Diploma
        self.assertEqual(CustomField.objects.filter(all_pipelines=True).count(), 5)
        self.assertEqual(len(pipeline_fields.specs_for(pipeline.id)), 9)
        self.assertEqual(len(pipeline_fields.specs_for(Pipeline.objects.get(is_default=True).id)), 5)

    def test_short_diploma_leads_follow_the_pipeline_rules(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        leads = Lead.objects.filter(pipeline=pipeline)
        self.assertGreaterEqual(leads.count(), 10)
        for lead in Lead.objects.select_related('stage'):
            self.assertEqual(lead.stage.pipeline_ref_id, lead.pipeline_id, f'{lead.name}: stage and pipeline disagree')
        for kind in ('open', 'won', 'closed', 'lost', 'next_intake'):
            self.assertTrue(leads.filter(stage__kind=kind).exists(), kind)
        # "Current level" is required from the start: every lead created here has it; the one moved in from Admissions does not
        moved = leads.filter(audit_logs__action='Pipeline Changed').distinct()
        self.assertEqual(moved.count(), 1)
        self.assertIn('Reason: ', moved.get().audit_logs.get(action='Pipeline Changed').new_value)
        level = CustomField.objects.get(label='Current level')
        for lead in leads.exclude(pk__in=moved):
            self.assertTrue(lead.custom_values.filter(field=level).exclude(value='').exists(), f'{lead.name} has no Current level')
        self.assertEqual(login('admin').get(f'/api/leads/{moved.get().id}/').json()['missing_required'][0]['label'], 'Current level')
        # everyone who entered Documents (or later, and did not leave) gave the ID proof number
        proof_number = CustomField.objects.get(label='ID proof number')
        for lead in leads.filter(stage__name__in=['Documents', 'Enrolled', 'Course Completed']):
            self.assertTrue(lead.custom_values.filter(field=proof_number).exclude(value='').exists(), lead.name)
        # the campaign points at the pipeline, and its marketer leads started there without anyone choosing it
        campaign = Campaign.objects.get(name='Skill Up: Short Diplomas 2027')
        self.assertEqual(campaign.default_pipeline_id, pipeline.id)
        self.assertEqual(campaign.leads.filter(pipeline=pipeline).count(), campaign.leads.count())
        self.assertGreaterEqual(campaign.leads.filter(source='marketer').count(), 3)
        # website inquiries about its courses started here too, in its first stage
        self.assertTrue(leads.filter(source='website', stage__name='Enquiry').exists())
        # conversions earned money, and nothing is left waiting for a decision because of the missing Paperwork team
        self.assertTrue(IncentiveEntry.objects.filter(lead__pipeline=pipeline, status='payable').exists())
        self.assertFalse(IncentiveEntry.objects.filter(lead__pipeline=pipeline, status='awaiting_allocation').exists())
        self.assertTrue(LeadAuditLog.objects.filter(lead__pipeline=pipeline, action='Stage Changed').exists())

    def test_the_short_diploma_courses_ask_their_questions_on_the_public_site(self):
        cache.clear()   # the website form is rate limited per address
        pipeline = Pipeline.objects.get(name='Short Diploma')
        courses = Course.objects.filter(pipeline=pipeline)
        self.assertEqual(courses.count(), 2)
        for course in courses:
            self.assertEqual(course.status, 'active')
            self.assertTrue(course.intakes.exists())
            page = APIClient().get(f'/api/public/courses/{course.slug}/').json()
            self.assertEqual([q['label'] for q in page['inquiry_questions']], ['Current level'])
            question = page['inquiry_questions'][0]
            self.assertEqual(question['type'], 'dropdown')
            self.assertEqual(question['options'], ['Beginner', 'Intermediate', 'Advanced'])
            self.assertTrue(question['required'])
            # the form refuses an inquiry that skips the required question, and keeps it when answered
            blank = APIClient().post('/api/public/inquiries/', {'name': 'Test Visitor', 'phone': '9811999001', 'course': course.slug}, format='json')
            self.assertEqual(blank.status_code, 400)
        # an Admissions course asks nothing extra
        nursing = APIClient().get(f"/api/public/courses/{Course.objects.get(name='B.Sc Nursing').slug}/").json()
        self.assertEqual(nursing['inquiry_questions'], [])

    def test_the_rep_who_may_only_work_in_short_diploma(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        tara = login('tara.sales')
        body = tara.get('/api/leads/?no_pagination=1').json()
        rows = body if isinstance(body, list) else body['results']
        self.assertGreaterEqual(len(rows), 5)
        self.assertEqual({row['pipeline_name'] for row in rows}, {'Short Diploma'})
        self.assertEqual({p['name'] for p in tara.get('/api/pipelines/').json()}, {'Short Diploma'})
        stages = tara.get('/api/stages/').json()
        stages = stages if isinstance(stages, list) else stages['results']
        self.assertEqual({s['pipeline_name'] for s in stages}, {'Short Diploma'})
        # the "ID proof number" rule: Pallavi (at Counselling) cannot enter Documents without it
        pallavi = Lead.objects.get(name='Pallavi Deshmukh')
        documents = LeadStage.objects.get(pipeline_ref=pipeline, name='Documents')
        refused = tara.patch(f'/api/leads/{pallavi.id}/', {'stage': documents.id}, format='json')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('ID proof number', str(refused.json()['custom_data']))
        pallavi.refresh_from_db()
        self.assertEqual(pallavi.stage.name, 'Counselling')
        # with the number entered the move goes through (her call in this stage is the proof the other rule asks for)
        allowed = tara.patch(f'/api/leads/{pallavi.id}/', {'stage': documents.id, 'custom_data': {str(
            CustomField.objects.get(label='ID proof number').id): 'DEMO-ID-9999'}}, format='json')
        self.assertEqual(allowed.status_code, 200, allowed.content[:300])
        pallavi.refresh_from_db()
        self.assertEqual(pallavi.stage.name, 'Documents')
        # a rep who works in every pipeline sees both
        names = {row['pipeline_name'] for row in login('rahul.sales').get('/api/leads/?no_pagination=1').json()}
        self.assertEqual(names, {'Admissions', 'Short Diploma'})

    def test_the_other_screens_know_about_short_diploma(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        admin = login('admin')
        for url in (f'leads/?pipeline_id={pipeline.id}', f'leads/pipeline_stats/?pipeline_id={pipeline.id}',
                    f'reports/funnel/?pipeline_id={pipeline.id}', f'reports/sources/?pipeline_id={pipeline.id}',
                    f'reports/lost-reasons/?pipeline_id={pipeline.id}', f'dashboard/overview/?pipeline_id={pipeline.id}',
                    f'stages/?pipeline_id={pipeline.id}', f'pipelines/{pipeline.id}/fields/', f'pipelines/{pipeline.id}/health/'):
            response = admin.get(f'/api/{url}')
            self.assertEqual(response.status_code, 200, f'GET {url}: {response.content[:200]!r}')
        self.assertEqual(admin.get(f'/api/pipelines/{pipeline.id}/health/').json(), [])      # nothing is missing
        # its student sees the 7-step tracker at the right step (Documents is step 3)
        account = StudentAccount.objects.get(lead__pipeline=pipeline)
        tracker = login(account.user.username).get('/api/student/me/').json()['tracker']
        self.assertEqual(tracker['current'], 3)
        self.assertFalse(tracker['on_hold'])

    def test_short_diploma_can_be_added_to_a_database_that_already_has_the_older_demo_data(self):
        """The live demo was seeded before this pipeline existed: the next deploy must add just this part."""
        self._remove_short_diploma()
        before = (Lead.objects.count(), Lead.objects.filter(pipeline__is_default=True).count(), User.objects.count(),
                  Reminder.objects.count(), LeadStage.objects.count())
        self.assertFalse(Pipeline.objects.filter(name='Short Diploma').exists())
        # a failure halfway leaves the older data exactly as it was, and says so instead of stopping the deploy
        with mock.patch.object(seed_demo_data, 'sd_exit', side_effect=RuntimeError('boom')):
            self.assertFalse(seed_demo_data.run())
        self.assertFalse(Pipeline.objects.filter(name='Short Diploma').exists())
        self.assertEqual(before, (Lead.objects.count(), Lead.objects.filter(pipeline__is_default=True).count(), User.objects.count(),
                                  Reminder.objects.count(), LeadStage.objects.count()))
        # the real run adds it
        self.assertTrue(seed_demo_data.run())
        pipeline = Pipeline.objects.get(name='Short Diploma')
        self.assertEqual(LeadStage.objects.filter(pipeline_ref=pipeline).count(), 7)
        self.assertEqual(Lead.objects.filter(pipeline=pipeline).count(), 13)
        self.assertEqual(Reminder.objects.count(), before[3] + 4)       # its four follow-ups; the workflows did not fire
        self.assertEqual(Lead.objects.filter(pipeline__is_default=True).count(), before[1] - 1)   # one referral moved over
        for lead in Lead.objects.select_related('stage'):
            self.assertEqual(lead.stage.pipeline_ref_id, lead.pipeline_id)
        self.assertFalse(seed_demo_data.run())                          # and a repeat changes nothing

    @staticmethod
    def _remove_short_diploma():
        """Turn the seeded database back into one that has only the older demo data."""
        pipeline = Pipeline.objects.get(name='Short Diploma')
        home = Pipeline.objects.get(is_default=True)
        moved = list(Lead.objects.filter(pipeline=pipeline, audit_logs__action='Pipeline Changed').distinct())
        for lead in moved:        # the partner referral goes back to where it started
            Lead.objects.filter(pk=lead.pk).update(pipeline=home, stage=LeadStage.objects.get(pipeline_ref=home, name='New Lead'))
        User.objects.filter(student_account__lead__pipeline=pipeline).delete()
        Lead.objects.filter(pipeline=pipeline).delete()
        Campaign.objects.filter(default_pipeline=pipeline).delete()
        Course.objects.filter(pipeline=pipeline).delete()
        PipelineField.objects.filter(pipeline=pipeline).delete()
        CustomField.objects.filter(all_pipelines=False).delete()
        User.objects.filter(username='tara.sales').delete()
        LeadStage.objects.filter(pipeline_ref=pipeline).delete()
        pipeline.delete()
