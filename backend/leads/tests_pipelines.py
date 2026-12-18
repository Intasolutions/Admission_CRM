"""Multiple pipelines (docs/plan-multiple-pipelines.md): each pipeline owns stages, a lead stays in its pipeline.

P1 (foundation): the data model, the safety shim for old-style code, and the migration.
P2 (rules): the stage rules per pipeline, the pipelines API, moving a lead between pipelines, entry points, reports.
Fields per pipeline have their tests in tests_pipeline_fields.py.
"""
from django.core.exceptions import ValidationError as DjangoValidationError

from .models import (
    Activity, Campaign, IncentiveAccrual, Lead, LeadAuditLog, LeadStage, LostReason, Pipeline, Workflow, WorkflowLog,
    default_pipeline_id,
)
from .testing import MigrationTestCase
from .tests import CRMTestCase
from .tests_catalog_website import CatalogBase
from .tests_partner_portal import PartnerBase
from .tests_pipelines_vault import PipelineBase
from .tests_sources_import import csv_file, sample_rows


class PipelineFoundationTests(CRMTestCase):
    def second_pipeline(self, name='Short Diploma', stages=('Enquiry', 'Enrolled')):
        pipeline = Pipeline.objects.create(name=name)
        made = [LeadStage.objects.create(name=n, order=i, pipeline_ref=pipeline, kind='won' if n == 'Enrolled' else 'open')
                for i, n in enumerate(stages, start=1)]
        return pipeline, made

    def test_old_style_stages_and_leads_land_in_the_default_pipeline(self):
        default = Pipeline.objects.get(is_default=True)
        self.assertEqual(default.name, 'Admissions')
        self.assertTrue(all(stage.pipeline_ref_id == default.id for stage in self.st.values()))
        lead = self.make_lead()
        self.assertEqual(lead.pipeline_id, default.id)
        self.assertEqual(default_pipeline_id(), default.id)

    def test_a_new_lead_takes_the_pipeline_of_its_stage(self):
        other, stages = self.second_pipeline()
        lead = Lead.objects.create(name='Neha', phone='9811111111', stage=stages[0])
        self.assertEqual(lead.pipeline_id, other.id)

    def test_a_lead_cannot_be_given_a_stage_of_another_pipeline(self):
        other, stages = self.second_pipeline()
        lead = self.make_lead()
        lead.stage = stages[0]
        with self.assertRaises(DjangoValidationError):
            lead.save()
        lead.refresh_from_db()
        self.assertEqual(lead.stage_id, self.st['New Lead'].id)

    def test_saving_other_fields_never_trips_the_pipeline_check(self):
        lead = self.make_lead()
        lead.name = 'Asha K'
        lead.save(update_fields=['name'])            # partial saves (last contacted, score...) stay cheap and safe
        lead.refresh_from_db()
        self.assertEqual(lead.name, 'Asha K')

    def test_exactly_one_default_and_it_cannot_be_archived(self):
        other, _ = self.second_pipeline()
        other.is_default = True
        other.is_active = False                       # asking to archive the default is ignored
        other.save()
        self.assertEqual(list(Pipeline.objects.filter(is_default=True).values_list('name', flat=True)), ['Short Diploma'])
        self.assertTrue(Pipeline.objects.get(pk=other.pk).is_active)

    def test_a_pipeline_with_stages_or_leads_cannot_be_deleted_by_accident(self):
        from django.db.models import ProtectedError
        with self.assertRaises(ProtectedError):
            Pipeline.objects.get(is_default=True).delete()


class PipelineMigrationTests(MigrationTestCase):
    """0044 to 0046: every existing stage and lead goes into one pipeline; nothing else changes; reversible."""

    BEFORE = ('leads', '0043_reminder_lead_status_index')
    AFTER = ('leads', '0046_pipelines_required')

    def test_existing_data_moves_into_admissions_and_survives_back_and_forward(self):
        old = self.migrate([self.BEFORE])
        Stage, Lead = old.get_model('leads', 'LeadStage'), old.get_model('leads', 'Lead')
        stages = [Stage.objects.create(name=f'S{i}', order=i, kind='open') for i in range(1, 4)]
        for i in range(5):
            Lead.objects.create(name=f'L{i}', phone=f'90000010{i:02d}', stage=stages[i % 3])

        new = self.migrate([self.AFTER])
        P, Stage, Lead = new.get_model('leads', 'Pipeline'), new.get_model('leads', 'LeadStage'), new.get_model('leads', 'Lead')
        self.assertEqual(list(P.objects.values_list('name', 'is_default', 'is_active')), [('Admissions', True, True)])
        admissions = P.objects.get()
        self.assertEqual(Stage.objects.filter(pipeline_ref=admissions).count(), 3)
        self.assertEqual(Lead.objects.filter(pipeline=admissions).count(), 5)
        self.assertEqual(sorted(Lead.objects.values_list('stage__name', flat=True)), ['S1', 'S1', 'S2', 'S2', 'S3'])  # stages untouched

        back = self.migrate([self.BEFORE])
        self.assertEqual(back.get_model('leads', 'Lead').objects.count(), 5)
        again = self.migrate([self.AFTER])
        self.assertEqual(again.get_model('leads', 'Lead').objects.filter(pipeline__name='Admissions').count(), 5)
        self.assertEqual(again.get_model('leads', 'Pipeline').objects.count(), 1)


class RulesBase(PipelineBase):
    """The Admissions pipeline (CRMTestCase + PipelineBase stages) plus a second one, "Short Diploma"."""
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.p1 = Pipeline.objects.get(is_default=True)
        cls.p2 = Pipeline.objects.create(name='Short Diploma', order=2)
        cls.st2 = {}
        specs = [('Enquiry', 10, 'open'), ('Interested', 25, 'open'), ('Counselled', 30, 'open'), ('Enrolled', 99, 'won'),
                 ('Diploma Lost', 100, 'lost')]
        for name, order, kind in specs:
            cls.st2[name] = LeadStage.objects.create(name=name, order=order, kind=kind, pipeline_ref=cls.p2, pipeline='sales')

    def api(self, user, method, url, body=None):
        return getattr(self.as_user(user), method)(url, body or {}, format='json')

    def change(self, user, lead, **body):
        return self.api(user, 'post', f'/api/leads/{lead.id}/change_pipeline/', body)


class StageRuleTests(RulesBase):
    def test_a_stage_of_another_pipeline_is_refused_everywhere(self):
        lead = self.make_lead('Cross', '9300000001')
        other = self.st2['Enquiry'].id
        r = self.api(self.admin, 'patch', f'/api/leads/{lead.id}/', {'stage': other})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('stage', r.json())
        bulk = self.api(self.admin, 'post', '/api/leads/bulk_update/', {'ids': [lead.id], 'stage': other}).json()
        self.assertEqual((bulk['updated'], len(bulk['errors'])), (0, 1))
        lead.refresh_from_db()
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p1.id, self.st['New Lead'].id))

    def test_the_pipeline_cannot_be_changed_with_a_plain_edit(self):
        lead = self.make_lead('Cross', '9300000002')
        r = self.api(self.admin, 'patch', f'/api/leads/{lead.id}/', {'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('pipeline_id', r.json())
        same = self.api(self.admin, 'patch', f'/api/leads/{lead.id}/', {'pipeline_id': self.p1.id, 'company': 'X'})
        self.assertEqual(same.status_code, 200, same.content)       # naming its own pipeline is harmless

    def test_restoring_from_the_vault_stays_in_the_leads_pipeline(self):
        lost = Lead.objects.create(name='Gone', phone='9300000003', stage=self.st['Closed Lost'], lost_reason='x')
        url = f'/api/lost-vault/{lost.id}/restore/'
        r = self.api(self.admin, 'post', url, {'stage': self.st2['Enquiry'].id, 'reason': 'Called back'})
        self.assertEqual(r.status_code, 400, r.content)
        r = self.api(self.admin, 'post', url, {'stage': self.st['S1'].id, 'reason': 'Called back'})
        self.assertEqual(r.status_code, 200, r.content)

    def test_a_workflow_cannot_pull_a_lead_into_another_pipeline(self):
        wf = Workflow.objects.create(name='Odd', trigger_type='lead_created', action_type='update_stage',
                                     action_data={'stage_id': self.st2['Enquiry'].id})
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'WF', 'phone': '9300000004', 'stage': self.st['New Lead'].id})
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(pk=r.json()['id'])
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p1.id, self.st['New Lead'].id))
        self.assertTrue(WorkflowLog.objects.filter(workflow=wf, lead=lead, action_taken__startswith='Skipped').exists())

    def test_next_stage_means_the_next_stage_of_the_pipeline_not_the_next_number(self):
        lead = Lead.objects.create(name='Gap', phone='9300000005', stage=self.st2['Enquiry'], assigned_to=self.sales1)
        self.upload(self.sales1, lead)
        r = self.api(self.sales1, 'patch', f'/api/leads/{lead.id}/', {'stage': self.st2['Counselled'].id})
        self.assertEqual(r.status_code, 400, r.content)                      # skipping Interested
        self.assertIn("Next allowed stage is 'Interested'", str(r.json()))
        r = self.api(self.sales1, 'patch', f'/api/leads/{lead.id}/', {'stage': self.st2['Interested'].id})
        self.assertEqual(r.status_code, 200, r.content)                      # orders 10 -> 25 is fine
        self.upload(self.sales1, lead, 'second.png')
        r = self.api(self.sales1, 'patch', f'/api/leads/{lead.id}/', {'stage': self.st2['Counselled'].id})
        self.assertEqual(r.status_code, 200, r.content)

    def test_exit_stages_stay_reachable(self):
        lead = Lead.objects.create(name='Out', phone='9300000006', stage=self.st2['Enquiry'], assigned_to=self.sales1)
        self.upload(self.sales1, lead)
        reason = LostReason.objects.get(name='Fees too high').id
        r = self.api(self.sales1, 'patch', f'/api/leads/{lead.id}/', {'stage': self.st2['Diploma Lost'].id, 'lost_reason_ref': reason})
        self.assertEqual(r.status_code, 200, r.content)

    def test_the_helpers_for_first_and_next_stage(self):
        from . import pipelines
        self.assertEqual(pipelines.next_open_stage(self.st2['Enquiry']), self.st2['Interested'])
        self.assertEqual(pipelines.next_open_stage(self.st2['Counselled']), self.st2['Enrolled'])
        self.assertIsNone(pipelines.next_open_stage(self.st2['Enrolled']))     # Lost is not "next"
        self.assertEqual(pipelines.first_stage(self.p2), self.st2['Enquiry'])


class ChangePipelineTests(RulesBase):
    def test_only_a_person_with_the_permission_can_move_a_lead(self):
        lead = self.make_lead('Mover', '9310000001', assigned_to=self.sales1)
        for user in (self.sales1, self.manager, self.marketer, self.pw):
            r = self.change(user, lead, pipeline_id=self.p2.id, reason='x')
            self.assertIn(r.status_code, (403, 404), user.username)
        lead.refresh_from_db()
        self.assertEqual(lead.pipeline_id, self.p1.id)

    def test_admin_moves_a_lead_and_the_history_says_why(self):
        lead = self.make_lead('Mover', '9310000002', assigned_to=self.sales1)
        no_reason = self.change(self.admin, lead, pipeline_id=self.p2.id)
        self.assertEqual(no_reason.status_code, 400)
        r = self.change(self.admin, lead, pipeline_id=self.p2.id, reason='Wants the short diploma')
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual((body['pipeline_id'], body['pipeline_name'], body['stage']), (self.p2.id, 'Short Diploma', self.st2['Enquiry'].id))
        lead.refresh_from_db()
        self.assertEqual((lead.pipeline_id, lead.stage_id, lead.assigned_to_id), (self.p2.id, self.st2['Enquiry'].id, self.sales1.id))
        row = LeadAuditLog.objects.get(lead=lead, action='Pipeline Changed')
        self.assertIn('Admissions', row.old_value)
        self.assertIn('Short Diploma', row.new_value)
        self.assertIn('Wants the short diploma', row.new_value)
        self.assertEqual(row.user, self.admin)
        self.assertTrue(Activity.objects.filter(lead=lead, note__contains='Wants the short diploma').exists())

    def test_a_pipeline_move_is_not_counted_as_a_stage_change_without_proof(self):
        lead = self.make_lead('Mover', '9310000009')
        before = self.api(self.admin, 'get', '/api/reports/evidence/').json()['changes']
        self.assertEqual(self.change(self.admin, lead, pipeline_id=self.p2.id, reason='Wants the short diploma').status_code, 200)
        report = self.api(self.admin, 'get', '/api/reports/evidence/').json()
        self.assertEqual(report['changes'], before)
        self.assertNotIn(lead.name, [row['lead_name'] for row in report['without_proof']])

    def test_admin_may_choose_the_landing_stage(self):
        lead = self.make_lead('Mover', '9310000003')
        r = self.change(self.admin, lead, pipeline_id=self.p2.id, reason='x', stage=self.st2['Interested'].id)
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual(lead.stage_id, self.st2['Interested'].id)

    def test_bad_requests_are_refused_and_nothing_changes(self):
        lead = self.make_lead('Mover', '9310000004')
        refused = [
            {'pipeline_id': self.p1.id},                                                     # already there
            {'pipeline_id': 99999},                                                          # no such pipeline
            {'pipeline_id': self.p2.id, 'stage': self.st['S1'].id},                          # stage of the wrong pipeline
            {'pipeline_id': self.p2.id, 'stage': self.st2['Enrolled'].id},                   # cannot jump to converted
            {'pipeline_id': self.p2.id, 'stage': self.st2['Diploma Lost'].id},               # cannot jump to lost
        ]
        for body in refused:
            r = self.change(self.admin, lead, reason='testing', **body)
            self.assertEqual(r.status_code, 400, (body, r.content))
        self.p2.is_active = False
        self.p2.save()
        self.assertEqual(self.change(self.admin, lead, pipeline_id=self.p2.id, reason='x').status_code, 400)   # archived
        lead.refresh_from_db()
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p1.id, self.st['New Lead'].id))

    def test_a_converted_lead_cannot_move(self):
        won = self.make_lead('Won', '9310000005', stage='Closed Won')
        r = self.change(self.admin, won, pipeline_id=self.p2.id, reason='x')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('converted', str(r.json()).lower())
        started = self.make_lead('Started', '9310000006', stage='ClassStarted')
        self.assertEqual(self.change(self.admin, started, pipeline_id=self.p2.id, reason='x').status_code, 400)

    def test_a_lead_with_commission_cannot_move(self):
        from .models import Course, SplitRule
        course = Course.objects.create(name='Acc', commissionable_amount=1000)
        rule = SplitRule.objects.create(admin_pct=100)
        lead = self.make_lead('Paid', '9310000007')
        IncentiveAccrual.objects.create(lead=lead, course=course, amount=1000, rule=rule, created_by=self.admin)
        r = self.change(self.admin, lead, pipeline_id=self.p2.id, reason='x')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('Commission', str(r.json()))

    def test_a_lost_lead_lands_on_the_lost_stage_of_the_new_pipeline(self):
        lost = Lead.objects.create(name='Gone', phone='9310000008', stage=self.st['Closed Lost'], lost_reason='Too dear')
        r = self.change(self.admin, lost, pipeline_id=self.p2.id, reason='Wrong pipeline')
        self.assertEqual(r.status_code, 200, r.content)
        lost.refresh_from_db()
        self.assertEqual((lost.stage_id, lost.lost_reason), (self.st2['Diploma Lost'].id, 'Too dear'))
        LeadStage.objects.filter(pk=self.st2['Diploma Lost'].pk).delete()
        again = Lead.objects.create(name='Gone2', phone='9310000009', stage=self.st['Closed Lost'], lost_reason='x')
        r = self.change(self.admin, again, pipeline_id=self.p2.id, reason='y')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('no lost stage', str(r.json()).lower())

    def test_a_pipeline_without_stages_cannot_receive_a_lead(self):
        empty = Pipeline.objects.create(name='Empty', order=3)
        lead = self.make_lead('Mover', '9310000010')
        self.assertEqual(self.change(self.admin, lead, pipeline_id=empty.id, reason='x').status_code, 400)


class NewLeadPipelineTests(RulesBase):
    def test_without_a_choice_a_lead_starts_in_the_default_pipeline(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'A', 'phone': '9320000001'})
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(pk=r.json()['id'])
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p1.id, self.st['New Lead'].id))

    def test_the_campaign_decides_the_pipeline_and_a_different_choice_is_refused(self):
        campaign = Campaign.objects.create(name='Diploma push', default_pipeline=self.p2)
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'B', 'phone': '9320000002', 'campaign': campaign.id})
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(pk=r.json()['id'])
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p2.id, self.st2['Enquiry'].id))
        # the same pipeline named on the form is fine; another one is refused (a lead stays linked to its campaign)
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'C', 'phone': '9320000003', 'campaign': campaign.id, 'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 201, r.content)
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'C2', 'phone': '9320000013', 'campaign': campaign.id, 'pipeline_id': self.p1.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('pipeline_id', r.json())
        self.assertFalse(Lead.objects.filter(name='C2').exists())

    def test_a_marketer_adding_to_a_campaign_follows_its_pipeline(self):
        campaign = Campaign.objects.create(name='Diploma push', default_pipeline=self.p2)
        campaign.assigned_users.add(self.marketer)
        r = self.api(self.marketer, 'post', '/api/leads/', {'name': 'M', 'phone': '9320000004', 'campaign': campaign.id})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(Lead.objects.get(pk=r.json()['id']).pipeline_id, self.p2.id)

    def test_a_stage_alone_still_works_and_decides_the_pipeline(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'D', 'phone': '9320000005', 'stage': self.st2['Interested'].id})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(Lead.objects.get(pk=r.json()['id']).pipeline_id, self.p2.id)

    def test_a_stage_that_is_not_in_the_chosen_pipeline_is_refused(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'E', 'phone': '9320000006', 'pipeline_id': self.p1.id,
                                                          'stage': self.st2['Enquiry'].id})
        self.assertEqual(r.status_code, 400, r.content)

    def test_an_archived_pipeline_takes_no_new_leads(self):
        self.p2.is_active = False
        self.p2.save()
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'F', 'phone': '9320000007', 'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 400, r.content)
        campaign = Campaign.objects.create(name='Old push', default_pipeline=self.p2)       # older data: a campaign on an archived pipeline
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'G', 'phone': '9320000008', 'campaign': campaign.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('archived', str(r.json()))

    def test_a_pipeline_with_no_stages_says_so(self):
        empty = Pipeline.objects.create(name='Empty', order=3)
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'H', 'phone': '9320000009', 'pipeline_id': empty.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('no stages', str(r.json()))

    def test_changing_the_campaign_of_a_lead_never_changes_its_pipeline(self):
        lead = self.make_lead('Camp', '9320000010')
        other = Campaign.objects.create(name='Diploma push', default_pipeline=self.p2)
        r = self.api(self.admin, 'patch', f'/api/leads/{lead.id}/', {'campaign': other.id})
        self.assertEqual(r.status_code, 400, r.content)            # another pipeline: only "Move to another campaign" can do it
        self.assertIn('campaign', r.json())
        same = Campaign.objects.create(name='Admissions push', default_pipeline=self.p1)
        r = self.api(self.admin, 'patch', f'/api/leads/{lead.id}/', {'campaign': same.id})
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual((lead.campaign_id, lead.pipeline_id), (same.id, self.p1.id))

    def test_the_list_filters_by_pipeline_and_the_export_names_it(self):
        mine = self.make_lead('InP1', '9320000011')
        theirs = Lead.objects.create(name='InP2', phone='9320000012', stage=self.st2['Enquiry'])
        rows = self.as_user(self.admin).get(f'/api/leads/?no_pagination=true&pipeline_id={self.p2.id}').json()
        self.assertEqual([r['id'] for r in rows], [theirs.id])
        self.assertEqual(rows[0]['pipeline_name'], 'Short Diploma')
        csv_text = self.as_user(self.admin).get(f'/api/leads/export_csv/?pipeline_id={self.p2.id}').content.decode()
        self.assertIn('Pipeline', csv_text.splitlines()[0])
        self.assertIn('Short Diploma', csv_text)
        self.assertNotIn('InP1', csv_text)
        self.assertEqual(mine.pipeline_id, self.p1.id)


class EntryPointTests(RulesBase):
    def import_file(self, rows, **fields):
        return self.as_user(self.admin).post('/api/leads/import_file/', {'file': csv_file(rows), 'mode': 'commit', **fields}, format='multipart')

    def test_a_file_import_goes_to_the_chosen_pipeline(self):
        r = self.import_file(sample_rows(3, start=100), pipeline_id=self.p2.id)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['created'], 3)
        leads = Lead.objects.filter(import_batch__isnull=False)
        self.assertEqual({(l.pipeline_id, l.stage_id) for l in leads}, {(self.p2.id, self.st2['Enquiry'].id)})

    def test_a_file_import_uses_the_campaign_pipeline_when_none_is_chosen(self):
        campaign = Campaign.objects.create(name='Diploma push', default_pipeline=self.p2)
        r = self.import_file(sample_rows(2, start=200), campaign=campaign.id)
        self.assertEqual(r.json()['created'], 2, r.content)
        self.assertEqual(set(Lead.objects.filter(campaign=campaign).values_list('pipeline_id', flat=True)), {self.p2.id})

    def test_a_file_import_without_a_choice_uses_the_default_pipeline(self):
        r = self.import_file(sample_rows(2, start=300))
        self.assertEqual(r.json()['created'], 2, r.content)
        self.assertEqual(set(Lead.objects.filter(import_batch__isnull=False).values_list('pipeline_id', flat=True)), {self.p1.id})

    def test_an_unknown_or_archived_pipeline_stops_the_import(self):
        bad = self.import_file(sample_rows(1, start=400), pipeline_id=99999)
        self.assertEqual(bad.status_code, 400, bad.content)
        self.p2.is_active = False
        self.p2.save()
        old = self.import_file(sample_rows(1, start=500), pipeline_id=self.p2.id)
        self.assertEqual(old.status_code, 400, old.content)
        self.assertFalse(Lead.objects.filter(import_batch__isnull=False).exists())

    def test_the_json_bulk_import_takes_a_pipeline_too(self):
        rows = [{'name': 'J1', 'phone': '9330000001'}, {'name': 'J2', 'phone': '9330000002'}]
        r = self.api(self.admin, 'post', '/api/leads/bulk_import/', {'leads': rows, 'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['created'], 2)
        self.assertEqual(set(Lead.objects.filter(phone__in=['9330000001', '9330000002']).values_list('pipeline_id', flat=True)), {self.p2.id})


class WebsiteAndPartnerEntryTests(CatalogBase):
    def test_website_inquiry_follows_the_default_pipeline(self):
        other = Pipeline.objects.create(name='Short Diploma', order=2)
        enquiry = LeadStage.objects.create(name='Enquiry', order=1, kind='open', pipeline='sales', pipeline_ref=other)
        self.assertEqual(self.inquire(phone='9340000001').status_code, 201)
        self.assertEqual(Lead.objects.get(phone__endswith='9340000001').pipeline.name, 'Admissions')   # the default
        other.is_default = True
        other.save()
        self.assertEqual(self.inquire(phone='9340000002').status_code, 201)
        lead = Lead.objects.get(phone__endswith='9340000002')
        self.assertEqual((lead.pipeline_id, lead.stage_id), (other.id, enquiry.id))


class PartnerEntryTests(PartnerBase):
    def test_partner_referral_goes_to_the_default_pipeline(self):
        r = self.submit(phone='9350000001')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(phone__endswith='9350000001')
        self.assertEqual(lead.pipeline.name, 'Admissions')
        self.assertEqual(lead.stage.kind, 'open')


class PipelineApiTests(RulesBase):
    def test_everyone_signed_in_can_read_but_only_settings_managers_write(self):
        names = [row['name'] for row in self.as_user(self.sales1).get('/api/pipelines/').json()]
        self.assertEqual(names, ['Admissions', 'Short Diploma'])
        for user in (self.sales1, self.manager, self.marketer, self.pw):
            self.assertEqual(self.api(user, 'post', '/api/pipelines/', {'name': 'Nope'}).status_code, 403, user.username)
            self.assertEqual(self.api(user, 'patch', f'/api/pipelines/{self.p2.id}/', {'name': 'Nope'}).status_code, 403)
            self.assertEqual(self.api(user, 'post', f'/api/pipelines/{self.p2.id}/copy/', {'name': 'Nope'}).status_code, 403)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get('/api/pipelines/').status_code, 401)

    def test_lead_counts_are_for_the_people_who_manage_pipelines(self):
        self.make_lead('Counted', '9360000001')
        rep = {r['name']: r for r in self.as_user(self.sales1).get('/api/pipelines/').json()}
        self.assertIsNone(rep['Admissions']['lead_count'])
        boss = {r['name']: r for r in self.as_user(self.admin).get('/api/pipelines/').json()}
        self.assertEqual((boss['Admissions']['lead_count'], boss['Short Diploma']['lead_count']), (1, 0))
        self.assertEqual(boss['Short Diploma']['stage_count'], 5)

    def test_create_rename_and_the_name_rules(self):
        r = self.api(self.admin, 'post', '/api/pipelines/', {'name': '  Foundation Year ', 'description': 'One year'})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['name'], 'Foundation Year')
        self.assertFalse(r.json()['is_default'])
        self.assertEqual(self.api(self.admin, 'post', '/api/pipelines/', {'name': 'foundation year'}).status_code, 400)   # same name
        self.assertEqual(self.api(self.admin, 'post', '/api/pipelines/', {'name': '   '}).status_code, 400)
        again = self.api(self.admin, 'patch', f'/api/pipelines/{r.json()["id"]}/', {'name': 'Foundation Year'})
        self.assertEqual(again.status_code, 200, again.content)          # keeping its own name is fine

    def test_making_another_pipeline_the_default_moves_the_flag(self):
        r = self.api(self.admin, 'patch', f'/api/pipelines/{self.p2.id}/', {'is_default': True})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(list(Pipeline.objects.filter(is_default=True).values_list('name', flat=True)), ['Short Diploma'])

    def test_the_default_cannot_be_archived_unset_or_deleted(self):
        url = f'/api/pipelines/{self.p1.id}/'
        self.assertEqual(self.api(self.admin, 'patch', url, {'is_active': False}).status_code, 400)
        self.assertEqual(self.api(self.admin, 'patch', url, {'is_default': False}).status_code, 400)
        self.assertEqual(self.api(self.admin, 'delete', url).status_code, 400)
        self.assertTrue(Pipeline.objects.get(pk=self.p1.pk).is_default)

    def test_a_pipeline_with_leads_is_archived_not_deleted(self):
        Lead.objects.create(name='Stays', phone='9360000002', stage=self.st2['Enquiry'])
        url = f'/api/pipelines/{self.p2.id}/'
        r = self.api(self.admin, 'delete', url)
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('Archive', str(r.json()))
        self.assertEqual(self.api(self.admin, 'patch', url, {'is_active': False}).status_code, 200)
        self.assertEqual(Lead.objects.filter(pipeline=self.p2).count(), 1)

    def test_an_empty_pipeline_is_deleted_with_its_stages(self):
        self.assertEqual(self.api(self.admin, 'delete', f'/api/pipelines/{self.p2.id}/').status_code, 204)
        self.assertFalse(LeadStage.objects.filter(pk=self.st2['Enquiry'].pk).exists())
        self.assertFalse(Pipeline.objects.filter(pk=self.p2.pk).exists())

    def test_copy_makes_new_stages_with_the_same_types_and_leaves_the_original_alone(self):
        r = self.api(self.admin, 'post', f'/api/pipelines/{self.p1.id}/copy/', {'name': 'Admissions 2027'})
        self.assertEqual(r.status_code, 201, r.content)
        new = Pipeline.objects.get(pk=r.json()['id'])
        old_stages = list(LeadStage.objects.filter(pipeline_ref=self.p1).order_by('order', 'id'))
        new_stages = list(LeadStage.objects.filter(pipeline_ref=new).order_by('order', 'id'))
        self.assertEqual(len(new_stages), len(old_stages))
        self.assertEqual([(s.name, s.kind, s.pipeline, s.order) for s in new_stages], [(s.name, s.kind, s.pipeline, s.order) for s in old_stages])
        self.assertFalse({s.id for s in new_stages} & {s.id for s in old_stages})
        self.assertFalse(new.is_default)
        self.assertEqual(Lead.objects.filter(pipeline=new).count(), 0)
        self.assertEqual(self.api(self.admin, 'post', f'/api/pipelines/{self.p1.id}/copy/', {'name': 'admissions 2027'}).status_code, 400)
        self.assertEqual(self.api(self.admin, 'post', f'/api/pipelines/{self.p1.id}/copy/', {}).status_code, 400)

    def test_health_says_in_plain_words_what_is_missing(self):
        empty = Pipeline.objects.create(name='Empty', order=3)
        messages = [m['message'] for m in self.as_user(self.admin).get(f'/api/pipelines/{empty.id}/health/').json()]
        self.assertTrue(any('no stages' in m for m in messages))
        messages = [m['message'] for m in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/health/').json()]
        self.assertTrue(any('class started' in m for m in messages))     # no closed stage
        self.assertFalse(any('no stages' in m for m in messages))
        self.assertEqual(self.as_user(self.sales1).get(f'/api/pipelines/{self.p2.id}/health/').status_code, 403)

    def test_stage_api_filters_by_pipeline_and_keeps_the_team_field(self):
        rows = self.as_user(self.sales1).get(f'/api/stages/?pipeline_id={self.p2.id}').json()
        rows = rows.get('results', rows) if isinstance(rows, dict) else rows
        self.assertEqual({r['name'] for r in rows}, set(self.st2))
        self.assertEqual({r['pipeline'] for r in rows}, {'sales'})                      # `pipeline` is still the TEAM
        self.assertEqual({r['pipeline_name'] for r in rows}, {'Short Diploma'})
        r = self.api(self.admin, 'post', '/api/stages/', {'name': 'Visa', 'order': 40, 'kind': 'open', 'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(LeadStage.objects.get(pk=r.json()['id']).pipeline_ref_id, self.p2.id)

    def test_a_stage_with_leads_cannot_be_moved_to_another_pipeline(self):
        self.make_lead('Here', '9360000003')
        r = self.api(self.admin, 'patch', f'/api/stages/{self.st["New Lead"].id}/', {'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 400, r.content)
        free = self.api(self.admin, 'patch', f'/api/stages/{self.st["Qualified"].id}/', {'pipeline_id': self.p2.id})
        self.assertEqual(free.status_code, 200, free.content)

    def test_campaign_default_pipeline_is_saved_and_archived_ones_are_refused(self):
        r = self.api(self.admin, 'post', '/api/campaigns/', {'name': 'Diploma push', 'default_pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['default_pipeline_id'], r.json()['default_pipeline_name']), (self.p2.id, 'Short Diploma'))
        self.p2.is_active = False
        self.p2.save()
        bad = self.api(self.admin, 'post', '/api/campaigns/', {'name': 'Late push', 'default_pipeline_id': self.p2.id})
        self.assertEqual(bad.status_code, 400, bad.content)
        keep = self.api(self.admin, 'patch', f'/api/campaigns/{r.json()["id"]}/', {'name': 'Diploma push 2'})
        self.assertEqual(keep.status_code, 200, keep.content)               # an old campaign keeps its (now archived) default


class PipelineReportTests(RulesBase):
    def test_the_funnel_is_one_pipeline_at_a_time(self):
        Lead.objects.create(name='A', phone='9370000001', stage=self.st2['Enquiry'])
        Lead.objects.create(name='B', phone='9370000002', stage=self.st2['Interested'])
        self.make_lead('C', '9370000003', stage='S1')
        c = self.as_user(self.admin)
        diploma = c.get(f'/api/reports/funnel/?pipeline_id={self.p2.id}&pipeline=sales').json()
        self.assertEqual((diploma['pipeline_id'], diploma['pipeline_name']), (self.p2.id, 'Short Diploma'))
        self.assertEqual([s['stage'] for s in diploma['steps']], ['Enquiry', 'Interested', 'Counselled', 'Enrolled', 'Diploma Lost'][:len(diploma['steps'])])
        self.assertEqual(diploma['steps'][0]['reached'], 2)
        self.assertEqual(diploma['steps'][1]['reached'], 1)
        default = c.get('/api/reports/funnel/').json()
        self.assertEqual(default['pipeline_name'], 'Admissions')
        self.assertNotIn('Enquiry', [s['stage'] for s in default['steps']])
        self.assertEqual(c.get('/api/reports/funnel/?pipeline_id=abc').status_code, 400)

    def test_other_reports_and_the_board_numbers_filter_by_pipeline(self):
        Lead.objects.create(name='A', phone='9370000011', stage=self.st2['Enquiry'])
        self.make_lead('C', '9370000012')
        c = self.as_user(self.admin)
        everything = c.get('/api/dashboard/overview/').json()['leads']['total']
        only = c.get(f'/api/dashboard/overview/?pipeline_id={self.p2.id}').json()['leads']['total']
        self.assertEqual((everything, only), (2, 1))
        sources = c.get(f'/api/reports/sources/?pipeline_id={self.p2.id}').json()['sources']
        self.assertEqual(sum(r['leads'] for r in sources), 1)
        stats = c.get(f'/api/leads/pipeline_stats/?pipeline_id={self.p2.id}').json()
        self.assertEqual({row['stage'] for row in stats['stage_breakdown']}, set(self.st2))
        self.assertEqual(sum(row['count'] for row in stats['stage_breakdown']), 1)
        self.assertEqual(c.get('/api/dashboard/overview/?pipeline_id=abc').status_code, 400)
