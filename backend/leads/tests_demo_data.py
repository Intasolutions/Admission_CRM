"""The demo data (backend/seed_demo_data.py) must keep working while the app changes.

It is built through the real API, so a changed rule (a new required field, a new stage rule) breaks the
seeder first. This test seeds a test database, checks every kind of case is there, opens the main
screens' endpoints as each kind of person, and proves a second run changes nothing.

The second pipeline ("Short Diploma": its own stages, fields, courses, campaign and leads) is checked here too,
including adding it to a database that already holds the older demo data.

So is the Phase 10 part ("a campaign is connected to a pipeline, and the pipeline has the stages"): the third pipeline
"Weekend Batch" made from some of the Admissions stages, its campaign and leads, a second campaign that shares the Short
Diploma pipeline, a campaign whose pipeline was changed (its leads moved along), and one old lead that does not match its
campaign. It can be added to a database that already has Short Diploma (the live demo), safely and only once.

And the Phase 11 part (the Stage library): every demo stage is linked to a library stage, a few library stages are not used
by any pipeline, and one library stage was changed after it was copied (its copies "look different"). It can be added to a
database that has the older demo data but no library, safely and only once.
"""
import contextlib
import io
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.db.models import Q
from django.test import TestCase
from rest_framework.test import APIClient

import seed_demo_data
from . import pipeline_fields
from .models import (
    Activity, Campaign, Course, CustomField, IncentiveAccrual, IncentiveEntry, Lead, LeadAuditLog, LeadStage, LedgerEntry,
    LibraryStage, Pipeline, PipelineField, Reminder, StudentAccount,
)

SCREENS = {
    'admin': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reports/funnel/', 'reports/sources/',
              'reports/lost-reasons/', 'reports/payouts/', 'reports/evidence/', 'campaigns/', 'internal-tasks/',
              'lost-vault/', 'incentives/master/', 'incentives/pending/', 'incentives/needs-allocation/',
              'incentives/ledger/', 'courses/', 'colleges/', 'workflows/', 'users/', 'roles/', 'custom-fields/',
              'audit-logs/', 'reminders/', 'leads/marketer_analytics/', 'stages/', 'lost-reasons/',
              'pipelines/', 'pipeline-fields/', 'stage-library/'],
    'meera.manager': ['leads/', 'dashboard/overview/', 'reports/funnel/', 'internal-tasks/'],
    'rahul.sales': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reminders/', 'incentives/my/'],
    'tara.sales': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/', 'reminders/', 'incentives/my/', 'pipelines/', 'stages/'],
    'sneha.paperwork': ['leads/', 'leads/pipeline_stats/', 'dashboard/overview/'],
    'farhan.finance': ['dashboard/overview/', 'incentives/ledger/', 'incentives/pending/', 'reports/payouts/'],
    'kavya.marketer': ['leads/', 'dashboard/overview/', 'leads/marketer_analytics/', 'incentives/my/'],
    'abhilash.partner': ['partner/leads/', 'partner/earnings/'],
}
SD_STAGE_NAMES = ['Enquiry', 'Counselling', 'Documents', 'Enrolled', 'Course Completed', 'Lost', 'Next Intake']
# Weekend Batch: 5 of the 14 Admissions stages, reordered (one renamed), then the exit stages
WB_STAGE_NAMES = ['New Lead', 'Counseling Done', 'First call', 'Course & College Selected', 'Fee Paid & Seat Converted',
                  'Lost', 'Next Intake', 'Domestic']
SKILL_UP = 'Skill Up: Short Diplomas 2027'
EVENING = 'Skill Up: Evening Classes'
WEEKEND = 'Weekend Batch Open Day'
AUTUMN = 'Autumn Trial Intake'
OLD_LEAD = 'Harini Subramanian'     # the one lead made as old data would be: in Admissions, but its campaign uses Short Diploma
PHASE10_CAMPAIGNS = [WEEKEND, EVENING, AUTUMN]
UNUSED_LIBRARY = ['Campus Visit', 'Parent Meeting', 'Scholarship Review']   # library stages no demo pipeline uses


def login(username):
    client = APIClient()
    client.force_authenticate(User.objects.get(username=username))
    return client


def rows_of(response):
    """The list of rows of a list answer, paginated or not."""
    body = response.json()
    return body if isinstance(body, list) else body['results']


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
        # "Current level" is required from the start: leads created here have it; the one moved from Admissions does not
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
        # (every lead of it is in the pipeline except the one deliberate old lead that sits in Admissions)
        campaign = Campaign.objects.get(name=SKILL_UP)
        self.assertEqual(campaign.default_pipeline_id, pipeline.id)
        self.assertEqual(campaign.leads.filter(pipeline=pipeline).count(), campaign.leads.count() - 1)
        self.assertEqual(list(campaign.leads.exclude(pipeline=pipeline).values_list('name', flat=True)), [OLD_LEAD])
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
        # a rep who works in every pipeline sees all three
        names = {row['pipeline_name'] for row in login('rahul.sales').get('/api/leads/?no_pagination=1').json()}
        self.assertEqual(names, {'Admissions', 'Short Diploma', 'Weekend Batch'})

    def test_the_other_screens_know_about_short_diploma(self):
        pipeline = Pipeline.objects.get(name='Short Diploma')
        admin = login('admin')
        for url in (f'leads/?pipeline_id={pipeline.id}', f'leads/pipeline_stats/?pipeline_id={pipeline.id}',
                    f'reports/funnel/?pipeline_id={pipeline.id}', f'reports/sources/?pipeline_id={pipeline.id}',
                    f'reports/lost-reasons/?pipeline_id={pipeline.id}', f'dashboard/overview/?pipeline_id={pipeline.id}',
                    f'stages/?pipeline_id={pipeline.id}', f'pipelines/{pipeline.id}/fields/', f'pipelines/{pipeline.id}/health/'):
            response = admin.get(f'/api/{url}')
            self.assertEqual(response.status_code, 200, f'GET {url}: {response.content[:200]!r}')
        # nothing is missing; the only note is the one old lead that sits in another pipeline than its campaign
        health = admin.get(f'/api/pipelines/{pipeline.id}/health/').json()
        self.assertEqual([note['level'] for note in health], ['info'])
        self.assertIn('1 lead(s) of campaigns that use this pipeline are in another pipeline', health[0]['message'])
        # its student sees the 7-step tracker at the right step (Documents is step 3)
        account = StudentAccount.objects.get(lead__pipeline=pipeline)
        tracker = login(account.user.username).get('/api/student/me/').json()['tracker']
        self.assertEqual(tracker['current'], 3)
        self.assertFalse(tracker['on_hold'])

    # ── the Phase 10 part: Campaign > Pipeline > Stages ──────────────────────────
    def test_weekend_batch_is_made_from_some_of_the_old_stages(self):
        wb = Pipeline.objects.get(name='Weekend Batch')
        home = Pipeline.objects.get(is_default=True)
        self.assertFalse(wb.is_default)
        self.assertTrue(wb.is_active)
        self.assertIn('Made from some of the Admissions stages', wb.description)       # the copy does not carry Admissions' own text
        stages = list(LeadStage.objects.filter(pipeline_ref=wb).order_by('order'))
        self.assertEqual([s.name for s in stages], WB_STAGE_NAMES)
        self.assertEqual([s.order for s in stages], list(range(1, 9)))
        self.assertEqual([s.kind for s in stages], ['open', 'open', 'open', 'open', 'won', 'lost', 'next_intake', 'domestic'])
        # five Admissions stages, in a DIFFERENT order, plus the exit stages
        old = {s.name: s for s in LeadStage.objects.filter(pipeline_ref=home)}
        self.assertEqual(len(old), 14)
        as_in_admissions = ['Contact Initiated' if s.name == 'First call' else s.name for s in stages[:5]]    # the new order, old names
        self.assertEqual(set(as_in_admissions), {'New Lead', 'Counseling Done', 'Contact Initiated', 'Course & College Selected',
                                                 'Fee Paid & Seat Converted'})
        self.assertEqual(len(as_in_admissions), 5)
        self.assertNotEqual(as_in_admissions, sorted(as_in_admissions, key=lambda name: old[name].order))      # another order than Admissions
        # the rename: "Contact Initiated" is now "First call" and keeps its colour, chance, type, team and tracker step
        self.assertFalse(LeadStage.objects.filter(pipeline_ref=wb, name='Contact Initiated').exists())
        first_call = stages[2]
        for stage in stages:
            was = old['Contact Initiated' if stage is first_call else stage.name]
            self.assertNotEqual(stage.id, was.id, 'the stages are copies, not the same rows')
            self.assertEqual((stage.color, stage.probability, stage.kind, stage.student_step, stage.is_final),
                             (was.color, was.probability, was.kind, was.student_step, was.is_final), stage.name)
        # no Paperwork team here, so the converted stage moved to the Sales lane; the exits stay "not tied to a team"
        self.assertEqual([s.pipeline for s in stages], ['sales'] * 5 + ['none'] * 3)
        self.assertEqual(old['Fee Paid & Seat Converted'].pipeline, 'paperwork')           # Admissions is untouched
        self.assertEqual(LeadStage.objects.filter(pipeline_ref=home).count(), 14)
        # its fields came along with the copy (the five older fields apply to every pipeline)
        self.assertEqual(len(pipeline_fields.specs_for(wb.id)), 5)
        # nothing is missing for the pipeline to work; the only note is that no stage says "class started"
        health = login('admin').get(f'/api/pipelines/{wb.id}/health/').json()
        self.assertEqual([note['level'] for note in health], ['info'])
        for stage in stages:
            self.assertTrue(stage.leads.exists(), f'no demo lead in Weekend Batch / {stage.name}')

    def test_the_weekend_batch_campaign_and_its_leads(self):
        wb = Pipeline.objects.get(name='Weekend Batch')
        campaign = Campaign.objects.get(name=WEEKEND)
        self.assertEqual((campaign.status, campaign.default_pipeline_id), ('active', wb.id))
        self.assertEqual([u.username for u in campaign.assigned_users.all()], ['nikhil.marketer'])
        leads = {lead.name: lead for lead in campaign.leads.select_related('stage', 'created_by', 'assigned_to')}
        self.assertEqual({name: lead.stage.name for name, lead in leads.items()}, {
            'Isha Verma': 'New Lead', 'Mohit Arora': 'First call', 'Sana Qureshi': 'Course & College Selected',
            'Devika Menon': 'Fee Paid & Seat Converted', 'Arnav Kapoor': 'Lost', 'Lavanya Pillai': 'Domestic'})
        for lead in leads.values():
            self.assertEqual((lead.pipeline_id, lead.stage.pipeline_ref_id), (wb.id, wb.id), lead.name)
        # the marketer typed two without choosing a pipeline; Admin typed the rest with just the campaign
        self.assertEqual({n for n, lead in leads.items() if lead.source == 'marketer'}, {'Isha Verma', 'Devika Menon'})
        self.assertEqual({lead.created_by.username for n, lead in leads.items() if lead.source == 'marketer'}, {'nikhil.marketer'})
        self.assertEqual({lead.source for n, lead in leads.items() if lead.source != 'marketer'}, {'admin_single'})
        self.assertIsNone(leads['Isha Verma'].assigned_to)                                    # waits in the shared Sales queue
        self.assertEqual(leads['Isha Verma'].stage.pipeline, 'sales')
        # the usual rules ran: a Lost reason from the list, a reason for Domestic, proof on every move by a rep
        self.assertEqual(leads['Arnav Kapoor'].lost_reason_ref.name, 'Joined another institute')
        self.assertIn('home state', leads['Lavanya Pillai'].lost_reason)
        moves = LeadAuditLog.objects.filter(lead__campaign=campaign, action='Stage Changed', user__username__endswith='.sales')
        self.assertGreaterEqual(moves.count(), 12)
        self.assertFalse(moves.filter(evidence_documents__isnull=True, evidence_calls__isnull=True).exists())
        # the conversion earned money and nothing waits for a decision (the Paperwork share went to the company)
        entries = IncentiveEntry.objects.filter(lead=leads['Devika Menon']).exclude(status='reversed')   # a reversed row is the old "waiting" one
        self.assertEqual({e.status for e in entries}, {'payable', 'company'})
        self.assertEqual({e.beneficiary.username for e in entries if e.status == 'payable'}, {'rahul.sales', 'nikhil.marketer'})
        self.assertFalse(IncentiveEntry.objects.filter(lead__pipeline=wb, status='awaiting_allocation').exists())
        # the marketer who runs the campaign sees its leads, but not the Lost / Domestic ones (closed-lead viewers only)
        names = {row['name'] for row in rows_of(login('nikhil.marketer').get('/api/leads/?no_pagination=1')) if row['campaign_name'] == WEEKEND}
        self.assertEqual(names, {'Isha Verma', 'Mohit Arora', 'Sana Qureshi', 'Devika Menon'})
        board = login('priya.sales').get(f'/api/leads/?pipeline_id={wb.id}&no_pagination=1')
        self.assertEqual(board.status_code, 200)
        self.assertTrue(rows_of(board))

    def test_every_lead_with_a_campaign_is_in_its_campaigns_pipeline_except_the_one_old_lead(self):
        admin, home = login('admin'), Pipeline.objects.get(is_default=True)
        for campaign in Campaign.objects.all():
            self.assertIsNotNone(campaign.default_pipeline_id, f'{campaign.name} has no pipeline')
        old = Lead.objects.get(name=OLD_LEAD)
        with_campaign = Lead.objects.filter(campaign__isnull=False).select_related('campaign', 'pipeline', 'stage')
        self.assertGreaterEqual(with_campaign.count(), 28)
        for lead in with_campaign.exclude(pk=old.pk):
            self.assertEqual(lead.pipeline_id, lead.campaign.default_pipeline_id, f'{lead.name} is not in its campaign pipeline')
            self.assertEqual(lead.stage.pipeline_ref_id, lead.pipeline_id)
        # the one old lead: in Admissions, its campaign uses Short Diploma, and the lead API says so
        self.assertEqual((old.pipeline_id, old.campaign.name, old.campaign.default_pipeline.name), (home.id, SKILL_UP, 'Short Diploma'))
        self.assertEqual(old.stage.pipeline_ref_id, home.id)
        detail = admin.get(f'/api/leads/{old.id}/').json()
        self.assertIs(detail['pipeline_matches_campaign'], False)
        self.assertEqual((detail['pipeline_name'], detail['campaign_pipeline_name']), ('Admissions', 'Short Diploma'))
        rows = rows_of(admin.get('/api/leads/?no_pagination=1'))
        self.assertEqual([row['name'] for row in rows if row['pipeline_matches_campaign'] is False], [OLD_LEAD])
        # the Campaigns screen counts it, and the pipelines' health notes mention it
        campaigns = {row['name']: row for row in rows_of(admin.get('/api/campaigns/'))}
        self.assertEqual({name: row['mismatched_lead_count'] for name, row in campaigns.items() if row['mismatched_lead_count']}, {SKILL_UP: 1})
        notes = [note['message'] for note in admin.get(f'/api/pipelines/{home.id}/health/').json()]
        self.assertTrue(any('1 lead(s) in this pipeline belong to a campaign that uses another pipeline' in m for m in notes), notes)
        # why the demo wrote it straight to the database: the API refuses to make one now
        refused = admin.post('/api/leads/', {'name': 'Nobody', 'phone': '9899999999', 'campaign': old.campaign_id,
                                             'pipeline_id': home.id}, format='json')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('pipeline_id', refused.json())
        # it is never blocked from other edits, and it has a note saying how Admin fixes it
        edited = admin.patch(f'/api/leads/{old.id}/', {'place': 'Chennai'}, format='json')
        self.assertEqual(edited.status_code, 200, edited.content[:300])
        note = Activity.objects.filter(lead=old, note__startswith='[Demo]').get().note
        self.assertIn("Move to its campaign's pipeline", note)

    def test_admin_can_fix_the_old_lead_by_moving_it_to_its_campaigns_pipeline(self):
        admin, old = login('admin'), Lead.objects.get(name=OLD_LEAD)
        sd = Pipeline.objects.get(name='Short Diploma')
        # a rep cannot (leads.change_pipeline is Admin's); Admin must write a reason
        self.assertEqual(login('priya.sales').post(f'/api/leads/{old.id}/move_campaign/', {
            'campaign_id': old.campaign_id, 'reason': 'Fix it'}, format='json').status_code, 403)
        self.assertEqual(admin.post(f'/api/leads/{old.id}/move_campaign/', {'campaign_id': old.campaign_id}, format='json').status_code, 400)
        fixed = admin.post(f'/api/leads/{old.id}/move_campaign/', {
            'campaign_id': old.campaign_id, 'reason': 'Typed before campaigns were tied to pipelines.'}, format='json')
        self.assertEqual(fixed.status_code, 200, fixed.content[:300])
        old.refresh_from_db()
        self.assertEqual((old.pipeline_id, old.stage.name, old.stage.pipeline_ref_id), (sd.id, 'Enquiry', sd.id))
        self.assertIs(admin.get(f'/api/leads/{old.id}/').json()['pipeline_matches_campaign'], True)
        self.assertTrue(old.audit_logs.filter(action='Pipeline Changed').exists())

    def test_campaigns_share_pipelines(self):
        admin = login('admin')
        by_name = {p['name']: p for p in admin.get('/api/pipelines/').json()}
        self.assertEqual({p['campaign_count'] for p in by_name.values()}, {5, 2})
        self.assertEqual({c['name'] for c in by_name['Short Diploma']['campaigns']}, {SKILL_UP, EVENING})
        self.assertEqual({c['name'] for c in by_name['Weekend Batch']['campaigns']}, {WEEKEND, AUTUMN})
        self.assertEqual(by_name['Admissions']['campaign_count'], 5)                 # the older campaigns all share the standard one
        campaigns = {row['name']: row for row in rows_of(admin.get('/api/campaigns/'))}
        self.assertEqual(len(campaigns), 9)
        for name in (SKILL_UP, EVENING, WEEKEND, AUTUMN):                            # "shared with 1 other campaign"
            self.assertEqual(campaigns[name]['pipeline_campaign_count'], 2, name)
        self.assertEqual(campaigns[EVENING]['default_pipeline_name'], 'Short Diploma')
        self.assertEqual(campaigns[SKILL_UP]['pipeline_stage_count'], 7)
        self.assertEqual(campaigns[WEEKEND]['pipeline_stage_count'], 8)
        # the second campaign keeps its own leads, in the shared pipeline's first stages
        evening = Campaign.objects.get(name=EVENING)
        self.assertEqual({lead.name: lead.stage.name for lead in evening.leads.select_related('stage')},
                         {'Nisha Rangan': 'Enquiry', 'Prakash Naik': 'Counselling'})
        self.assertEqual({lead.pipeline.name for lead in evening.leads.all()}, {'Short Diploma'})
        self.assertEqual({lead.source for lead in evening.leads.all()}, {'marketer', 'admin_single'})
        level = CustomField.objects.get(label='Current level')
        for lead in evening.leads.all():
            self.assertTrue(lead.custom_values.filter(field=level).exclude(value='').exists(), lead.name)
        # a pipeline that a campaign uses can be neither archived nor deleted
        sd = Pipeline.objects.get(name='Short Diploma')
        self.assertEqual(admin.patch(f'/api/pipelines/{sd.id}/', {'is_active': False}, format='json').status_code, 400)
        self.assertEqual(admin.delete(f'/api/pipelines/{sd.id}/').status_code, 400)
        self.assertTrue(Pipeline.objects.get(pk=sd.id).is_active)

    def test_the_trial_campaign_moved_to_weekend_batch_together_with_its_leads(self):
        admin = login('admin')
        wb = Pipeline.objects.get(name='Weekend Batch')
        campaign = Campaign.objects.get(name=AUTUMN)
        self.assertEqual(campaign.default_pipeline_id, wb.id)
        leads = {lead.name: lead for lead in campaign.leads.select_related('stage', 'pipeline')}
        self.assertEqual(set(leads), {'Rhea Fernandes', 'Yusuf Ansari', 'Tanya Bose'})
        for lead in leads.values():
            self.assertEqual((lead.pipeline_id, lead.stage.pipeline_ref_id), (wb.id, wb.id), lead.name)
        # the same-name stage keeps its place, the others go to the first stage, an exit stays an exit
        self.assertEqual(leads['Rhea Fernandes'].stage.name, 'Counseling Done')
        self.assertEqual(leads['Yusuf Ansari'].stage.name, 'New Lead')          # was "Contact Initiated", called "First call" here
        self.assertEqual(leads['Tanya Bose'].stage.kind, 'next_intake')
        # every moved lead has its history line with the old place, the new place, the written reason and the campaign
        for lead in leads.values():
            line = lead.audit_logs.get(action='Pipeline Changed')
            self.assertTrue(line.old_value.startswith('Admissions / '), line.old_value)
            self.assertTrue(line.new_value.startswith('Weekend Batch / '), line.new_value)
            self.assertIn('Reason: ', line.new_value)
            self.assertIn(f"campaign '{AUTUMN}'", line.new_value)
            self.assertTrue(Activity.objects.filter(lead=lead, note__startswith="Moved from pipeline 'Admissions' to 'Weekend Batch'").exists())
        self.assertEqual(leads['Rhea Fernandes'].audit_logs.get(action='Pipeline Changed').old_value, 'Admissions / Counseling Done')
        self.assertEqual(leads['Yusuf Ansari'].audit_logs.get(action='Pipeline Changed').old_value, 'Admissions / Contact Initiated')
        self.assertTrue(leads['Yusuf Ansari'].audit_logs.filter(action='Stage Changed', old_value='Contact Initiated', new_value='New Lead').exists())
        self.assertFalse(leads['Rhea Fernandes'].audit_logs.filter(action='Stage Changed', old_value='Counseling Done', new_value='Counseling Done').exists())
        self.assertEqual(LeadAuditLog.objects.filter(action='Pipeline Changed', new_value__contains=f"campaign '{AUTUMN}'").count(), 3)
        self.assertFalse(Lead.objects.filter(campaign=campaign).exclude(pipeline=wb).exists())
        # the lead pages and the campaign agree, and a second change to the same pipeline is refused
        for lead in leads.values():
            self.assertIs(admin.get(f'/api/leads/{lead.id}/').json()['pipeline_matches_campaign'], True)
        again = admin.post(f'/api/campaigns/{campaign.id}/change_pipeline/', {'pipeline_id': wb.id, 'reason': 'Again'}, format='json')
        self.assertEqual(again.status_code, 400)
        preview = admin.post(f'/api/campaigns/{campaign.id}/change_pipeline/', {'pipeline_id': Pipeline.objects.get(is_default=True).id,
                                                                                'dry_run': True}, format='json').json()
        self.assertEqual((preview['total_leads'], preview['will_move'], preview['stay_converted']), (3, 3, 0))   # going back is the same action
        self.assertEqual(Lead.objects.filter(campaign=campaign, pipeline=wb).count(), 3)                            # and a preview moves nothing

    # ── adding newer parts to a database that already has the older demo data ────
    @staticmethod
    def _snapshot():
        """Everything a failed or repeated top-up must leave exactly as it was."""
        return (Lead.objects.count(), User.objects.count(), Pipeline.objects.count(), LeadStage.objects.count(), Campaign.objects.count(),
                Course.objects.count(), CustomField.objects.count(), PipelineField.objects.count(), Reminder.objects.count(),
                LeadAuditLog.objects.count(), Activity.objects.count(), IncentiveEntry.objects.count(),
                sorted(Lead.objects.values_list('id', 'pipeline_id', 'stage_id', 'campaign_id')),
                sorted(Campaign.objects.values_list('id', 'name', 'default_pipeline_id')))

    def test_the_phase_10_part_can_be_added_to_a_database_that_already_has_short_diploma(self):
        """The live demo has the older data and Short Diploma but not Weekend Batch: the next deploy must add just this part."""
        self._remove_phase10()
        before = self._snapshot()
        self.assertFalse(Pipeline.objects.filter(name='Weekend Batch').exists())
        self.assertEqual(Lead.objects.count(), 96 - 12)
        # a failure at the very last step leaves the older data as it was (the changed campaign included), and says so
        out = io.StringIO()
        with mock.patch.object(seed_demo_data, 'old_mismatched_lead', side_effect=RuntimeError('boom')), contextlib.redirect_stdout(out):
            self.assertFalse(seed_demo_data.run())
        self.assertIn('boom', out.getvalue())
        self.assertIn('The existing demo data was not changed', out.getvalue())
        self.assertFalse(Pipeline.objects.filter(name='Weekend Batch').exists())
        self.assertFalse(Campaign.objects.filter(name__in=PHASE10_CAMPAIGNS).exists())
        self.assertEqual(before, self._snapshot())
        # the real run adds it, with the numbers of a fresh run, and the automation did not fire for the new leads
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn("The 'Weekend Batch' demo part is added", out.getvalue())
        self.assertEqual((Lead.objects.count(), Campaign.objects.count(), Pipeline.objects.count()), (96, 9, 3))
        self.assertEqual(Reminder.objects.count(), before[8])
        self.assertEqual(LeadStage.objects.filter(pipeline_ref__name='Weekend Batch').count(), 8)
        self.assertEqual(Lead.objects.filter(pipeline__name='Weekend Batch').count(), 9)
        self.assertEqual(Lead.objects.filter(pipeline__name='Short Diploma').count(), 15)
        self.assertEqual(Lead.objects.filter(pipeline__is_default=True).count(), 72)
        for lead in Lead.objects.select_related('stage'):
            self.assertEqual(lead.stage.pipeline_ref_id, lead.pipeline_id)
        for lead in Lead.objects.filter(campaign__isnull=False).exclude(name=OLD_LEAD).select_related('campaign'):
            self.assertEqual(lead.pipeline_id, lead.campaign.default_pipeline_id, lead.name)
        self.assertEqual(LeadAuditLog.objects.filter(action='Pipeline Changed', new_value__contains=f"campaign '{AUTUMN}'").count(), 3)
        after = self._snapshot()
        # and a second run adds nothing, whatever it prints
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertFalse(seed_demo_data.run())
        self.assertIn('Demo data is already in this database', out.getvalue())
        self.assertEqual(after, self._snapshot())

    def test_short_diploma_can_be_added_to_a_database_that_already_has_the_older_demo_data(self):
        """The live demo was seeded before this pipeline existed: the next deploy must add just this part (then the Phase 10 part)."""
        self._remove_short_diploma()
        before = (Lead.objects.count(), Lead.objects.filter(pipeline__is_default=True).count(), User.objects.count(),
                  Reminder.objects.count(), LeadStage.objects.count())
        self.assertFalse(Pipeline.objects.filter(name='Short Diploma').exists())
        self.assertFalse(Pipeline.objects.filter(name='Weekend Batch').exists())
        # a failure halfway leaves the older data exactly as it was, and says so instead of stopping the deploy.
        # (The Phase 10 part needs Short Diploma, so it waits and adds nothing either.)
        with mock.patch.object(seed_demo_data, 'sd_exit', side_effect=RuntimeError('boom')):
            self.assertFalse(seed_demo_data.run())
        self.assertFalse(Pipeline.objects.filter(name='Short Diploma').exists())
        self.assertFalse(Pipeline.objects.filter(name='Weekend Batch').exists())
        self.assertEqual(before, (Lead.objects.count(), Lead.objects.filter(pipeline__is_default=True).count(), User.objects.count(),
                                  Reminder.objects.count(), LeadStage.objects.count()))
        # the real run adds Short Diploma, and right after it the Phase 10 part
        self.assertTrue(seed_demo_data.run())
        pipeline = Pipeline.objects.get(name='Short Diploma')
        self.assertEqual(LeadStage.objects.filter(pipeline_ref=pipeline).count(), 7)
        self.assertEqual(Lead.objects.filter(pipeline=pipeline).count(), 15)   # 13 of its own + the 2 of the Evening Classes campaign
        self.assertEqual(Reminder.objects.count(), before[3] + 4)       # its four follow-ups; the workflows did not fire
        # one referral moved to Short Diploma, one old lead added to Admissions (its campaign is Short Diploma)
        self.assertEqual(Lead.objects.filter(pipeline__is_default=True).count(), before[1] - 1 + 1)
        self.assertTrue(Pipeline.objects.filter(name='Weekend Batch').exists())
        self.assertEqual(Lead.objects.count(), 96)
        for lead in Lead.objects.select_related('stage'):
            self.assertEqual(lead.stage.pipeline_ref_id, lead.pipeline_id)
        self.assertFalse(seed_demo_data.run())                          # and a repeat changes nothing

    # ── the Stage library (Phase 11) ─────────────────────────────────────────
    def test_every_demo_stage_is_linked_to_the_stage_library(self):
        self.assertFalse(LeadStage.objects.filter(library_stage__isnull=True).exists())
        # one library stage can be used by several pipelines, and no pipeline has the same library stage twice
        entry = LibraryStage.objects.get(name='Counseling Done', kind='open', team='sales')
        self.assertEqual(sorted(entry.copies.values_list('pipeline_ref__name', flat=True)), ['Admissions', 'Weekend Batch'])
        self.assertEqual(LibraryStage.objects.get(name='New Lead').copies.count(), 2)
        self.assertGreaterEqual(LibraryStage.objects.get(name='Lost').copies.count(), 3)    # every pipeline has its Lost stage
        for stage in LeadStage.objects.select_related('library_stage'):
            self.assertTrue(stage.library_stage.copies.filter(pipeline_ref_id=stage.pipeline_ref_id).count() == 1, stage.name)

    def test_some_library_stages_are_not_used_by_any_pipeline(self):
        admin = login('admin')
        found = rows_of(admin.get('/api/stage-library/?unused=true'))
        self.assertEqual(sorted(row['name'] for row in found), sorted(UNUSED_LIBRARY))
        for row in found:
            self.assertEqual((row['used_in_count'], row['differs_count']), (0, 0))
        # the search finds them, and a stage a pipeline already has is marked for that pipeline
        self.assertEqual(rows_of(admin.get('/api/stage-library/?q=campus'))[0]['name'], 'Campus Visit')
        home = Pipeline.objects.get(is_default=True)
        marked = {row['name']: row['in_pipeline'] for row in rows_of(admin.get(f'/api/stage-library/?pipeline_id={home.id}'))}
        self.assertTrue(marked['New Lead'])
        self.assertFalse(marked['Campus Visit'])

    def test_one_library_stage_was_changed_so_its_copies_look_different_and_the_update_has_a_preview(self):
        admin = login('admin')
        entry = LibraryStage.objects.get(name='Counseling Done', kind='open', team='sales')
        self.assertEqual((entry.color, entry.partner_label), ('#0ea5e9', 'Counselling session completed'))
        row = next(r for r in rows_of(admin.get('/api/stage-library/?q=Counseling')) if r['id'] == entry.id)
        self.assertEqual((row['used_in_count'], row['differs_count']), (2, 2))
        preview = admin.post(f'/api/stage-library/{entry.id}/update_pipelines/', {'dry_run': True}, format='json').json()
        self.assertEqual(preview['stages_to_change'], 2)
        self.assertEqual(sorted(r['pipeline_name'] for r in preview['copies']), ['Admissions', 'Weekend Batch'])
        changed = {c['field'] for r in preview['copies'] for c in r['changes']}
        self.assertIn('color', changed)
        self.assertGreater(preview['leads_in_those_stages'], 0)
        # and nothing else is out of step, except the renamed copy "First call" (on purpose)
        others = [r for r in rows_of(admin.get('/api/stage-library/')) if r['id'] != entry.id and r['differs_count']]
        self.assertEqual([r['name'] for r in others], ['Contact Initiated'])

    @staticmethod
    def _remove_phase11():
        """Turn the seeded database back into one that has the older demo data but no Stage library at all."""
        LibraryStage.objects.all().delete()       # the stages stay, only their link is cleared

    def test_the_stage_library_part_can_be_added_to_a_database_that_has_the_older_demo_data(self):
        self._remove_phase11()
        self.assertEqual(LeadStage.objects.filter(library_stage__isnull=True).count(), LeadStage.objects.count())
        before = self._snapshot()
        # a failure at the last step leaves everything as it was, including the stages earlier steps linked or added
        out = io.StringIO()
        with mock.patch.object(seed_demo_data, 'LIB_CHANGED', 'No Such Stage'), contextlib.redirect_stdout(out):
            self.assertFalse(seed_demo_data.run())
        self.assertIn('Could not add the Stage library demo part', out.getvalue())
        self.assertIn('The existing demo data was not changed', out.getvalue())
        self.assertFalse(LibraryStage.objects.exists())
        self.assertFalse(LeadStage.objects.filter(library_stage__isnull=False).exists())
        self.assertEqual(before, self._snapshot())
        # the real run adds it, and no lead, campaign, pipeline or stage is added with it
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn('The Stage library demo part is added', out.getvalue())
        self.assertEqual(before, self._snapshot())
        self.assertFalse(LeadStage.objects.filter(library_stage__isnull=True).exists())
        self.assertEqual(sorted(LibraryStage.objects.filter(copies__isnull=True).values_list('name', flat=True)), sorted(UNUSED_LIBRARY))
        entry = LibraryStage.objects.get(name='Counseling Done', kind='open', team='sales')
        self.assertEqual(entry.color, '#0ea5e9')
        self.assertEqual(entry.copies.count(), 2)
        library_before = sorted(LibraryStage.objects.values_list('id', 'name', 'color', 'partner_label'))
        # and a second run adds nothing, whatever it prints
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertFalse(seed_demo_data.run())
        self.assertIn('Demo data is already in this database', out.getvalue())
        self.assertEqual(library_before, sorted(LibraryStage.objects.values_list('id', 'name', 'color', 'partner_label')))

    def test_the_sales_app_has_demo_targets_and_the_part_can_be_added_to_an_older_database(self):
        from .models import SalesTarget
        self.assertEqual(SalesTarget.objects.filter(user__isnull=True).count(), 3)
        mine = login('rahul.sales').get('/api/my-day/').json()
        calls = [t for t in mine['targets'] if t['kind'] == 'calls' and t['period'] == 'day'][0]
        self.assertEqual(calls['target'], 15)                       # his own target beats the default of 12
        other = login('priya.sales').get('/api/my-day/').json()
        self.assertEqual([t['target'] for t in other['targets'] if t['kind'] == 'calls'], [12])
        team = login('admin').get('/api/team-activity/')
        self.assertEqual(team.status_code, 200)
        self.assertIn('rahul.sales', [p['username'] for p in team.json()['people']])
        # an older database has none: the part is added alone, and a second run adds nothing
        SalesTarget.objects.all().delete()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn('The sales targets are added', out.getvalue())
        self.assertEqual(SalesTarget.objects.count(), 4)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertFalse(seed_demo_data.run())
        self.assertEqual(SalesTarget.objects.count(), 4)

    def test_demo_calls_have_details_and_an_older_database_gets_them_once(self):
        from .models import Activity
        calls = Activity.objects.filter(activity_type='call', note__in=list(seed_demo_data.DEMO_CALLS))
        self.assertTrue(calls.filter(call_status='connected', call_duration__gt=0).exists())
        self.assertFalse(calls.filter(call_outcome='').exists())
        calls.update(call_outcome='', call_direction='', call_status='', call_duration=None)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn('Added call details', out.getvalue())
        self.assertFalse(calls.filter(call_outcome='').exists())
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertFalse(seed_demo_data.run())

    def test_the_manager_tools_demo_is_there_and_can_be_added_to_an_older_database(self):
        from .models import Admission, CallList, FeePayment, LeadApplication
        self.assertEqual((CallList.objects.count(), Admission.objects.count(), LeadApplication.objects.count()), (1, 1, 1))
        rows = login('admin').get('/api/admissions/?overdue=1').json()
        self.assertEqual(len(rows), 1)
        CallList.objects.all().delete()
        LeadApplication.objects.all().delete()
        FeePayment.objects.all().delete()
        Admission.objects.all().delete()
        from .models import Batch, SalesTarget
        Batch.objects.all().delete()
        SalesTarget.objects.filter(kind='admissions').delete()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn('admission demo part is added', out.getvalue())
        self.assertEqual((CallList.objects.count(), Admission.objects.count()), (1, 1))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertFalse(seed_demo_data.run())

    def test_the_college_details_demo_keeps_every_total_and_can_be_added_later(self):
        from decimal import Decimal
        from .models import College, Course, CourseFee, University
        from .fee_table import table
        self.assertEqual(University.objects.count(), 3)
        nursing = Course.objects.get(name='B.Sc Nursing')
        self.assertEqual(Decimal(table(nursing)['total']), nursing.fee_total)
        totals = dict(Course.objects.values_list('name', 'fee_total'))
        lotus = College.objects.get(name='Lotus Institute of Management')
        self.assertEqual(lotus.courses.exclude(university=None).values('university').distinct().count(), 2)
        CourseFee.objects.all().delete()
        Course.objects.update(university=None)
        University.objects.all().delete()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertTrue(seed_demo_data.run())
        self.assertIn('college details demo part is added', out.getvalue())
        self.assertEqual(dict(Course.objects.values_list('name', 'fee_total')), totals)

    @staticmethod
    def _remove_phase10():
        """Turn the seeded database back into one that has the older demo data and Short Diploma, but not the Phase 10 part."""
        wb = Pipeline.objects.get(name='Weekend Batch')
        Lead.objects.filter(Q(campaign__name__in=PHASE10_CAMPAIGNS) | Q(pipeline=wb) | Q(name=OLD_LEAD)).delete()
        Campaign.objects.filter(name__in=PHASE10_CAMPAIGNS).delete()
        PipelineField.objects.filter(pipeline=wb).delete()
        LeadStage.objects.filter(pipeline_ref=wb).delete()
        wb.delete()

    @classmethod
    def _remove_short_diploma(cls):
        """Turn the seeded database back into one that has only the older demo data."""
        cls._remove_phase10()          # it lives on top of Short Diploma (a campaign and leads of its own)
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
