"""Phase 10 (C1): a campaign is connected to a pipeline, the pipeline holds the stages (docs/plan-campaign-stages.md).

Covers: the migration, a lead staying linked to its campaign's pipeline, "Move to another campaign", making a pipeline
from some of the old stages, sharing, and changing a campaign's pipeline (preview, then move its leads along).
"""
from django.contrib.auth.models import User
from django.db import connection
from django.test.utils import CaptureQueriesContext

from . import pipelines
from .models import (
    Activity, Campaign, Course, CustomField, IncentiveAccrual, Lead, LeadAuditLog, LeadCustomFieldValue, LeadStage, Pipeline,
    PipelineField, SplitRule, StudentAccount,
)
from .testing import MigrationTestCase
from .tests_pipelines import RulesBase


class CampaignMigrationTests(MigrationTestCase):
    """0051: a campaign with no pipeline gets the default one; nothing else changes; reversible."""

    BEFORE = ('leads', '0050_pipeline_access')
    AFTER = ('leads', '0051_campaigns_have_a_pipeline')

    def test_campaigns_without_a_pipeline_get_the_default_and_the_step_can_be_undone(self):
        old = self.migrate([self.BEFORE])
        P, C = old.get_model('leads', 'Pipeline'), old.get_model('leads', 'Campaign')
        standard = P.objects.filter(is_default=True).first() or P.objects.create(name='Admissions', is_default=True)
        other = P.objects.create(name='Short Diploma', order=2)
        bare = C.objects.create(name='No pipeline yet')
        chosen = C.objects.create(name='Has one', default_pipeline=other)

        new = self.migrate([self.AFTER])
        C = new.get_model('leads', 'Campaign')
        self.assertEqual(C.objects.get(pk=bare.pk).default_pipeline_id, standard.id)
        self.assertEqual(C.objects.get(pk=chosen.pk).default_pipeline_id, other.id)

        back = self.migrate([self.BEFORE])
        self.assertEqual(back.get_model('leads', 'Campaign').objects.count(), 2)
        again = self.migrate([self.AFTER])
        self.assertEqual(again.get_model('leads', 'Campaign').objects.get(pk=bare.pk).default_pipeline_id, standard.id)


class CampaignBase(RulesBase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.camp1 = Campaign.objects.create(name='Admissions 2027', default_pipeline=cls.p1)
        cls.camp2 = Campaign.objects.create(name='Diploma push', default_pipeline=cls.p2)

    def lead_in(self, campaign, name, phone, stage=None, **kw):
        stage = stage or (self.st2['Enquiry'] if campaign.default_pipeline_id == self.p2.id else self.st['New Lead'])
        return Lead.objects.create(name=name, phone=phone, stage=stage, campaign=campaign, **kw)

    def campaign_api(self, user, campaign, **body):
        return self.api(user, 'post', f'/api/campaigns/{campaign.id}/change_pipeline/', body)

    def move_campaign(self, user, lead, **body):
        return self.api(user, 'post', f'/api/leads/{lead.id}/move_campaign/', body)

    def subset(self, name='Spring'):
        """A pipeline made from some of the old stages: New Lead, Contacted (renamed), Closed Won, plus the exit stages."""
        return pipelines.copy_pipeline(self.p1, name, stages=[
            {'id': self.st['New Lead'].id}, {'id': self.st['Contacted'].id, 'name': 'First call'}, {'id': self.st['Closed Won'].id}])


class CampaignAlwaysHasAPipelineTests(CampaignBase):
    def test_a_campaign_created_the_old_way_gets_the_default_pipeline(self):
        self.assertEqual(Campaign.objects.create(name='Plain').default_pipeline_id, self.p1.id)

    def test_a_campaign_created_through_the_api_gets_the_default_or_the_chosen_pipeline(self):
        r = self.api(self.admin, 'post', '/api/campaigns/', {'name': 'Via API'})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['default_pipeline_id'], self.p1.id)
        r = self.api(self.admin, 'post', '/api/campaigns/', {'name': 'Via API 2', 'default_pipeline_id': self.p2.id})
        self.assertEqual((r.status_code, r.json()['default_pipeline_name']), (201, 'Short Diploma'))

    def test_the_campaign_says_how_many_stages_it_has_and_who_shares_its_pipeline(self):
        Campaign.objects.create(name='Another Admissions one', default_pipeline=self.p1)
        body = self.as_user(self.admin).get('/api/campaigns/').json()
        rows = {c['name']: c for c in (body.get('results', body) if isinstance(body, dict) else body)}
        self.assertEqual(rows['Diploma push']['pipeline_stage_count'], 5)
        self.assertEqual(rows['Diploma push']['pipeline_campaign_count'], 1)
        self.assertEqual(rows['Admissions 2027']['pipeline_campaign_count'], 2)


class LeadStaysLinkedTests(CampaignBase):
    def test_a_new_lead_for_a_campaign_starts_in_its_pipeline_on_the_first_stage(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'N', 'phone': '9400000001', 'campaign': self.camp2.id})
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual((body['pipeline_id'], body['stage'], body['pipeline_matches_campaign']), (self.p2.id, self.st2['Enquiry'].id, True))
        self.assertEqual((body['campaign_pipeline_id'], body['campaign_pipeline_name']), (self.p2.id, 'Short Diploma'))

    def test_a_lead_with_another_pipeline_than_its_campaign_is_refused_everywhere(self):
        for body in ({'pipeline_id': self.p1.id}, {'stage': self.st['New Lead'].id}):
            r = self.api(self.admin, 'post', '/api/leads/', {'name': 'X', 'phone': '9400000002', 'campaign': self.camp2.id, **body})
            self.assertEqual(r.status_code, 400, (body, r.content))
        self.assertFalse(Lead.objects.filter(phone='9400000002').exists())

    def test_the_lead_form_may_name_the_campaigns_own_pipeline(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'Y', 'phone': '9400000003', 'campaign': self.camp2.id, 'pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 201, r.content)

    def test_a_lead_without_a_campaign_uses_the_standard_pipeline(self):
        r = self.api(self.admin, 'post', '/api/leads/', {'name': 'Z', 'phone': '9400000004'})
        self.assertEqual((r.status_code, r.json()['pipeline_id']), (201, self.p1.id))

    def test_a_person_who_cannot_use_the_campaigns_pipeline_is_refused_not_redirected(self):
        self.sales1.profile.pipelines.set([self.p1])
        r = self.api(self.sales1, 'post', '/api/leads/', {'name': 'R', 'phone': '9400000005', 'campaign': self.camp2.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('access', str(r.json()))

    def test_older_leads_that_do_not_match_their_campaign_can_still_be_edited(self):
        odd = Lead.objects.create(name='Odd', phone='9400000006', stage=self.st['New Lead'], campaign=self.camp2)   # older data
        self.assertFalse(self.as_user(self.admin).get(f'/api/leads/{odd.id}/').json()['pipeline_matches_campaign'])
        r = self.api(self.admin, 'patch', f'/api/leads/{odd.id}/', {'name': 'Odd one'})
        self.assertEqual(r.status_code, 200, r.content)

    def test_a_bulk_upload_follows_the_campaign_and_refuses_a_different_pipeline(self):
        from .tests_sources_import import csv_file, sample_rows
        post = lambda **f: self.as_user(self.admin).post(  # noqa: E731
            '/api/leads/import_file/', {'file': csv_file(sample_rows(2, start=300)), 'mode': 'commit', **f}, format='multipart')
        wrong = post(campaign=self.camp2.id, pipeline_id=self.p1.id)
        self.assertEqual(wrong.status_code, 400, wrong.content)
        self.assertIn('pipeline_id', wrong.json())
        ok = post(campaign=self.camp2.id)
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual(set(Lead.objects.filter(campaign=self.camp2).values_list('pipeline_id', flat=True)), {self.p2.id})


class MoveToAnotherCampaignTests(CampaignBase):
    def test_only_a_person_with_the_permission_can_move_a_lead_to_another_campaign(self):
        lead = self.lead_in(self.camp1, 'Mover', '9410000001', assigned_to=self.sales1)
        for user in (self.sales1, self.manager, self.marketer, self.pw):
            r = self.move_campaign(user, lead, campaign_id=self.camp2.id, reason='x')
            self.assertIn(r.status_code, (403, 404), user.username)
        lead.refresh_from_db()
        self.assertEqual((lead.campaign_id, lead.pipeline_id), (self.camp1.id, self.p1.id))

    def test_admin_moves_a_lead_with_its_campaign_into_the_new_pipeline(self):
        lead = self.lead_in(self.camp1, 'Mover', '9410000002', assigned_to=self.sales1)
        field = CustomField.objects.create(label='Marks', name='marks', field_type='text', all_pipelines=True)
        LeadCustomFieldValue.objects.create(lead=lead, field=field, value='88')
        self.assertEqual(self.move_campaign(self.admin, lead, campaign_id=self.camp2.id).status_code, 400)     # a reason is required
        r = self.move_campaign(self.admin, lead, campaign_id=self.camp2.id, reason='Wants the diploma')
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual((lead.campaign_id, lead.pipeline_id, lead.stage_id, lead.assigned_to_id),
                         (self.camp2.id, self.p2.id, self.st2['Enquiry'].id, self.sales1.id))
        self.assertEqual(LeadCustomFieldValue.objects.get(lead=lead, field=field).value, '88')          # nothing is lost
        self.assertIn('Wants the diploma', LeadAuditLog.objects.get(lead=lead, action='Pipeline Changed').new_value)
        self.assertEqual(LeadAuditLog.objects.get(lead=lead, action='Campaign Changed').old_value, 'Admissions 2027')
        self.assertTrue(Activity.objects.filter(lead=lead, note__contains='Wants the diploma').exists())

    def test_the_lead_keeps_its_place_when_the_new_pipeline_has_a_stage_with_the_same_name(self):
        spring = self.subset()
        campaign = Campaign.objects.create(name='Spring intake', default_pipeline=spring)
        lead = self.lead_in(self.camp1, 'Same name', '9410000003', stage=self.st['New Lead'])
        self.assertEqual(self.move_campaign(self.admin, lead, campaign_id=campaign.id, reason='Spring').status_code, 200)
        lead.refresh_from_db()
        self.assertEqual((lead.pipeline_id, lead.stage.name), (spring.id, 'New Lead'))

    def test_moving_to_a_campaign_with_the_same_pipeline_only_changes_the_campaign(self):
        twin = Campaign.objects.create(name='Admissions twin', default_pipeline=self.p1)
        lead = self.lead_in(self.camp1, 'Twin', '9410000004', stage=self.st['Contacted'])
        r = self.move_campaign(self.admin, lead, campaign_id=twin.id, reason='Better fit')
        self.assertEqual(r.status_code, 200, r.content)
        lead.refresh_from_db()
        self.assertEqual((lead.campaign_id, lead.stage_id), (twin.id, self.st['Contacted'].id))
        self.assertFalse(LeadAuditLog.objects.filter(lead=lead, action='Pipeline Changed').exists())
        self.assertEqual(self.move_campaign(self.admin, lead, campaign_id=twin.id, reason='again').status_code, 400)   # already there

    def test_a_converted_lead_stays_with_its_campaign(self):
        won = self.lead_in(self.camp1, 'Won', '9410000005', stage=self.st['Closed Won'])
        r = self.move_campaign(self.admin, won, campaign_id=self.camp2.id, reason='x')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('converted', str(r.json()).lower())

    def test_change_pipeline_is_for_leads_without_a_campaign(self):
        lead = self.lead_in(self.camp1, 'Linked', '9410000006')
        r = self.api(self.admin, 'post', f'/api/leads/{lead.id}/change_pipeline/', {'pipeline_id': self.p2.id, 'reason': 'x'})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('Move to another campaign', str(r.json()))
        free = Lead.objects.create(name='Free', phone='9410000007', stage=self.st['New Lead'])
        self.assertEqual(self.api(self.admin, 'post', f'/api/leads/{free.id}/change_pipeline/', {'pipeline_id': self.p2.id, 'reason': 'x'}).status_code, 200)

    def test_an_older_mismatched_lead_can_be_realigned_with_its_own_campaign(self):
        odd = Lead.objects.create(name='Odd', phone='9410000008', stage=self.st['New Lead'], campaign=self.camp2)      # older data
        r = self.move_campaign(self.admin, odd, campaign_id=self.camp2.id, reason='Fix the mismatch')
        self.assertEqual(r.status_code, 200, r.content)
        odd.refresh_from_db()
        self.assertEqual((odd.pipeline_id, odd.campaign_id), (self.p2.id, self.camp2.id))

    def test_the_health_panel_lists_leads_that_do_not_match_their_campaign(self):
        Lead.objects.create(name='Odd', phone='9410000009', stage=self.st['New Lead'], campaign=self.camp2)
        rows = self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/health/').json()
        self.assertTrue(any('another pipeline' in r['message'] for r in rows), rows)
        rows = self.as_user(self.admin).get(f'/api/pipelines/{self.p1.id}/health/').json()
        self.assertTrue(any('belong to a campaign that uses another pipeline' in r['message'] for r in rows), rows)


class PipelineFromSomeStagesTests(CampaignBase):
    def copy(self, **body):
        return self.api(self.admin, 'post', f'/api/pipelines/{self.p1.id}/copy/', body)

    def test_a_pipeline_made_from_chosen_stages_keeps_order_names_and_rules(self):
        r = self.copy(name='Spring', stages=[{'id': self.st['Contacted'].id, 'name': 'First call'}, {'id': self.st['New Lead'].id},
                                             {'id': self.st['Closed Won'].id}])
        self.assertEqual(r.status_code, 201, r.content)
        stages = list(LeadStage.objects.filter(pipeline_ref_id=r.json()['id']).order_by('order'))
        self.assertEqual([s.name for s in stages], ['First call', 'New Lead', 'Closed Won', 'Closed Lost', 'Next Intake', 'Domestic'])
        self.assertEqual([s.kind for s in stages], ['open', 'open', 'won', 'lost', 'next_intake', 'domestic'])   # rules came along
        self.assertEqual([s.order for s in stages], [1, 2, 3, 4, 5, 6])
        self.assertEqual(LeadStage.objects.filter(pipeline_ref=self.p1).count(), 13)                            # the original is untouched

    def test_bad_choices_are_refused_and_nothing_is_made(self):
        before = Pipeline.objects.count()
        for stages in ([{'id': self.st2['Enquiry'].id}],                                         # a stage of another pipeline
                       [{'id': self.st['Closed Won'].id}],                                      # no open stage
                       [{'id': self.st['New Lead'].id}, {'id': self.st['Contacted'].id, 'name': 'new lead'}],   # same name twice
                       [], 'nope'):
            r = self.copy(name='Bad', stages=stages)
            self.assertEqual(r.status_code, 400, (stages, r.content))
        self.assertEqual(Pipeline.objects.count(), before)

    def test_a_field_required_from_a_stage_that_was_not_copied_becomes_optional(self):
        field = CustomField.objects.create(label='ID proof', name='id_proof', field_type='text', all_pipelines=False)
        PipelineField.objects.create(pipeline=self.p1, field=field, required=True, required_from_stage=self.st['Qualified'])
        copy = pipelines.copy_pipeline(self.p1, 'Narrow', stages=[{'id': self.st['New Lead'].id}])
        link = PipelineField.objects.get(pipeline=copy, field=field)
        self.assertEqual((link.required, link.required_from_stage_id), (False, None))

    def test_only_people_who_manage_stages_can_make_one(self):
        r = self.api(self.manager, 'post', f'/api/pipelines/{self.p1.id}/copy/', {'name': 'Nope', 'stages': [{'id': self.st['New Lead'].id}]})
        self.assertEqual(r.status_code, 403, r.content)


class SharingTests(CampaignBase):
    def test_the_pipeline_says_which_campaigns_use_it(self):
        rows = self.as_user(self.admin).get('/api/pipelines/').json()
        rows = rows.get('results', rows) if isinstance(rows, dict) else rows
        by_name = {r['name']: r for r in rows}
        self.assertEqual(by_name['Short Diploma']['campaign_count'], 1)
        self.assertEqual([c['name'] for c in by_name['Short Diploma']['campaigns']], ['Diploma push'])

    def test_a_pipeline_used_by_a_campaign_cannot_be_archived_or_deleted(self):
        archive = self.api(self.admin, 'patch', f'/api/pipelines/{self.p2.id}/', {'is_active': False})
        self.assertEqual(archive.status_code, 400, archive.content)
        self.assertIn('Diploma push', str(archive.json()))
        self.assertEqual(self.api(self.admin, 'delete', f'/api/pipelines/{self.p2.id}/').status_code, 400)
        self.assertTrue(Pipeline.objects.get(pk=self.p2.pk).is_active)
        self.camp2.delete()
        self.assertEqual(self.api(self.admin, 'patch', f'/api/pipelines/{self.p2.id}/', {'is_active': False}).status_code, 200)

    def test_editing_a_campaign_without_leads_can_pick_any_pipeline_but_not_with_leads(self):
        empty = Campaign.objects.create(name='Fresh', default_pipeline=self.p1)
        r = self.api(self.admin, 'patch', f'/api/campaigns/{empty.id}/', {'default_pipeline_id': self.p2.id})
        self.assertEqual((r.status_code, r.json()['default_pipeline_id']), (200, self.p2.id))
        self.lead_in(self.camp1, 'Has a lead', '9420000001')
        r = self.api(self.admin, 'patch', f'/api/campaigns/{self.camp1.id}/', {'default_pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('Change pipeline', str(r.json()))
        self.assertEqual(Campaign.objects.get(pk=self.camp1.pk).default_pipeline_id, self.p1.id)
        self.assertEqual(self.api(self.admin, 'patch', f'/api/campaigns/{self.camp1.id}/', {'description': 'ok'}).status_code, 200)

    def test_a_restricted_person_cannot_point_a_campaign_at_a_pipeline_they_cannot_use(self):
        from .tests import make_user
        editor = make_user('camp_editor', 'marketer', grant=['campaigns.edit'])
        editor.profile.pipelines.set([self.p1])
        mine = Campaign.objects.create(name='Mine', default_pipeline=self.p1)
        r = self.api(editor, 'patch', f'/api/campaigns/{mine.id}/', {'default_pipeline_id': self.p2.id})
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('access', str(r.json()))
        self.assertEqual(self.api(editor, 'patch', f'/api/campaigns/{mine.id}/', {'default_pipeline_id': self.p1.id}).status_code, 200)


class ChangeACampaignsPipelineTests(CampaignBase):
    """Admin moves a campaign to another pipeline and its leads go along: preview first, then all at once."""

    def setUp(self):
        super().setUp()
        self.spring = self.subset()
        self.stage = {s.name: s for s in LeadStage.objects.filter(pipeline_ref=self.spring)}
        self.new_lead = self.lead_in(self.camp1, 'Fresh', '9430000001', stage=self.st['New Lead'])
        self.contacted = self.lead_in(self.camp1, 'Called', '9430000002', stage=self.st['Contacted'])
        self.qualified = self.lead_in(self.camp1, 'Unmatched', '9430000003', stage=self.st['Qualified'])
        self.lost = self.lead_in(self.camp1, 'Lost one', '9430000004', stage=self.st['Closed Lost'], lost_reason='Too dear')
        self.won = self.lead_in(self.camp1, 'Won', '9430000005', stage=self.st['Closed Won'])
        self.paid = self.lead_in(self.camp1, 'Paid', '9430000006', stage=self.st['Contacted'])
        IncentiveAccrual.objects.create(lead=self.paid, course=Course.objects.create(name='Acc', commissionable_amount=1000),
                                        amount=1000, rule=SplitRule.objects.create(admin_pct=100), created_by=self.admin)
        self.student = self.lead_in(self.camp1, 'Student', '9430000007', stage=self.st['Qualified'])
        StudentAccount.objects.create(user=User.objects.create_user('9430000007', password='pass12345'), lead=self.student)
        self.elsewhere = self.lead_in(self.camp1, 'Already there', '9430000008', stage=self.stage['New Lead'])      # already in Spring

    def preview(self, pipeline=None):
        r = self.campaign_api(self.admin, self.camp1, pipeline_id=(pipeline or self.spring).id, dry_run=True)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_the_preview_counts_everything_and_changes_nothing(self):
        before = {l.id: (l.pipeline_id, l.stage_id) for l in Lead.objects.all()}
        data = self.preview()
        self.assertEqual((data['total_leads'], data['will_move'], data['already_there'], data['stay_converted']), (8, 4, 1, 3))
        by_from = {m['from_stage']: m for m in data['moves']}
        self.assertEqual((by_from['New Lead']['to_stage'], by_from['New Lead']['matched']), ('New Lead', True))
        self.assertEqual((by_from['Contacted']['to_stage'], by_from['Contacted']['matched']), ('New Lead', False))   # renamed "First call"
        self.assertEqual((by_from['Qualified']['to_stage'], by_from['Qualified']['matched']), ('New Lead', False))
        self.assertEqual((by_from['Closed Lost']['to_stage'], by_from['Closed Lost']['matched']), ('Closed Lost', True))
        self.assertEqual(data['sent_to_first_stage'], 2)
        self.assertEqual(data['first_stage_name'], 'New Lead')
        self.assertEqual({l.id: (l.pipeline_id, l.stage_id) for l in Lead.objects.all()}, before)
        self.assertEqual(Campaign.objects.get(pk=self.camp1.pk).default_pipeline_id, self.p1.id)

    def test_confirming_does_what_the_preview_said(self):
        data = self.preview()
        r = self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='Spring intake replaces the old plan')
        self.assertEqual(r.status_code, 200, r.content)
        result = r.json()
        for key in ('total_leads', 'will_move', 'already_there', 'stay_converted', 'sent_to_first_stage'):
            self.assertEqual(result[key], data[key], key)
        self.assertEqual(result['campaign']['default_pipeline_id'], self.spring.id)
        self.assertEqual(Campaign.objects.get(pk=self.camp1.pk).default_pipeline_id, self.spring.id)

        landed = {l.name: (l.pipeline_id, l.stage.name) for l in Lead.objects.filter(campaign=self.camp1).select_related('stage')}
        self.assertEqual(landed['Fresh'], (self.spring.id, 'New Lead'))
        self.assertEqual(landed['Called'], (self.spring.id, 'New Lead'))                # no stage of that name: first stage
        self.assertEqual(landed['Unmatched'], (self.spring.id, 'New Lead'))
        self.assertEqual(landed['Lost one'], (self.spring.id, 'Closed Lost'))           # the same kind of exit stage
        self.assertEqual(Lead.objects.get(pk=self.lost.pk).lost_reason, 'Too dear')     # its reason is kept
        for converted in ('Won', 'Paid', 'Student'):
            self.assertEqual(landed[converted][0], self.p1.id, converted)               # finished history stays put
        self.assertEqual(landed['Already there'], (self.spring.id, 'New Lead'))

    def test_every_moved_lead_has_a_history_line_with_the_reason(self):
        self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='Spring intake')
        for lead in (self.new_lead, self.contacted, self.qualified, self.lost):
            row = LeadAuditLog.objects.get(lead=lead, action='Pipeline Changed')
            self.assertIn('Spring intake', row.new_value)
            self.assertEqual(row.user, self.admin)
            self.assertTrue(Activity.objects.filter(lead=lead, note__contains='Spring intake').exists())
        for untouched in (self.won, self.paid, self.student, self.elsewhere):
            self.assertFalse(LeadAuditLog.objects.filter(lead=untouched, action='Pipeline Changed').exists())
        # a lead that kept its stage name needs no fresh proof; one sent to another stage does
        self.assertFalse(LeadAuditLog.objects.filter(lead=self.new_lead, action='Stage Changed').exists())
        self.assertTrue(LeadAuditLog.objects.filter(lead=self.contacted, action='Stage Changed').exists())

    def test_a_reason_is_required_only_when_leads_move(self):
        self.assertEqual(self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id).status_code, 400)
        self.assertEqual(Lead.objects.get(pk=self.new_lead.pk).pipeline_id, self.p1.id)
        empty = Campaign.objects.create(name='Empty one', default_pipeline=self.p1)
        r = self.campaign_api(self.admin, empty, pipeline_id=self.p2.id)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Campaign.objects.get(pk=empty.pk).default_pipeline_id, self.p2.id)

    def test_it_is_all_or_nothing(self):
        LeadStage.objects.filter(pipeline_ref=self.spring, kind='lost').delete()           # the new pipeline cannot take the Lost lead
        r = self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='x')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('lost', str(r.json()).lower())
        self.assertEqual(Lead.objects.get(pk=self.new_lead.pk).pipeline_id, self.p1.id)
        self.assertEqual(Campaign.objects.get(pk=self.camp1.pk).default_pipeline_id, self.p1.id)
        self.assertFalse(LeadAuditLog.objects.filter(action='Pipeline Changed').exists())

    def test_saved_details_are_kept_and_hidden_ones_counted(self):
        field = CustomField.objects.create(label='Only here', name='only_here', field_type='text', all_pipelines=False)
        PipelineField.objects.create(pipeline=self.p1, field=field)
        LeadCustomFieldValue.objects.create(lead=self.new_lead, field=field, value='keep me')
        self.assertEqual(self.preview()['leads_with_hidden_details'], 1)
        self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='x')
        self.assertEqual(LeadCustomFieldValue.objects.get(lead=self.new_lead, field=field).value, 'keep me')

    def test_only_an_admin_can_preview_or_change_a_campaigns_pipeline(self):
        for user in (self.manager, self.sales1, self.marketer, self.pw):
            for body in ({'pipeline_id': self.spring.id, 'dry_run': True}, {'pipeline_id': self.spring.id, 'reason': 'x'}):
                self.assertEqual(self.campaign_api(user, self.camp1, **body).status_code, 403, user.username)
        self.assertEqual(Campaign.objects.get(pk=self.camp1.pk).default_pipeline_id, self.p1.id)

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.campaign_api(self.admin, self.camp1, reason='x').status_code, 400)                  # no pipeline
        self.assertEqual(self.campaign_api(self.admin, self.camp1, pipeline_id=99999, reason='x').status_code, 400)
        self.spring.is_active = False
        self.spring.save()
        self.assertEqual(self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='x').status_code, 400)  # archived
        self.assertEqual(self.campaign_api(self.admin, self.camp2, pipeline_id=self.p2.id, reason='x').status_code, 400)       # nothing to do

    def test_changing_the_pipeline_again_puts_most_leads_back(self):
        self.campaign_api(self.admin, self.camp1, pipeline_id=self.spring.id, reason='there')
        r = self.campaign_api(self.admin, self.camp1, pipeline_id=self.p1.id, reason='and back')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Lead.objects.get(pk=self.new_lead.pk).stage_id, self.st['New Lead'].id)
        self.assertEqual(Lead.objects.get(pk=self.lost.pk).stage_id, self.st['Closed Lost'].id)

    def test_a_big_campaign_moves_with_a_small_number_of_queries(self):
        def lots(campaign, count, start):
            Lead.objects.bulk_create([Lead(name=f'B{start + i}', phone=f'95{start + i:08d}', stage=self.st['New Lead'],
                                           pipeline=self.p1, campaign=campaign) for i in range(count)])
        small = Campaign.objects.create(name='Small', default_pipeline=self.p1)
        big = Campaign.objects.create(name='Big', default_pipeline=self.p1)
        lots(small, 10, 1000)
        lots(big, 400, 2000)
        with CaptureQueriesContext(connection) as few:
            self.assertEqual(self.campaign_api(self.admin, small, pipeline_id=self.spring.id, reason='x').status_code, 200)
        with CaptureQueriesContext(connection) as many:
            self.assertEqual(self.campaign_api(self.admin, big, pipeline_id=self.spring.id, reason='x').status_code, 200)
        self.assertEqual(Lead.objects.filter(campaign=big, pipeline=self.spring).count(), 400)
        # a few more queries for the bigger batches (SQLite splits big inserts), never one per lead
        self.assertLess(len(many) - len(few), 25, (len(few), len(many)))


class ReportsByCampaignTests(CampaignBase):
    """Choosing a campaign in Reports and the Dashboard shows that campaign's leads, and the Funnel its pipeline."""

    def setUp(self):
        super().setUp()
        self.lead_in(self.camp1, 'A1', '9440000001', stage=self.st['New Lead'])
        self.lead_in(self.camp1, 'A2', '9440000002', stage=self.st['Contacted'])
        self.lead_in(self.camp2, 'D1', '9440000003')
        self.lead_in(self.camp2, 'D2', '9440000004', stage=self.st2['Interested'])
        self.lead_in(self.camp2, 'D3', '9440000005', stage=self.st2['Diploma Lost'], lost_reason='Too dear')

    def get(self, url, user=None):
        return self.as_user(user or self.admin).get(url)

    def test_the_dashboard_can_be_narrowed_to_one_campaign(self):
        everyone = self.get('/api/dashboard/overview/').json()['leads']['total']
        diploma = self.get(f'/api/dashboard/overview/?campaign={self.camp2.id}').json()['leads']
        self.assertEqual((diploma['total'], diploma['lost']), (3, 1))
        self.assertGreater(everyone, diploma['total'])
        self.assertEqual(self.get('/api/dashboard/overview/?campaign=abc').status_code, 400)

    def test_sources_and_lost_reasons_can_be_narrowed_to_one_campaign(self):
        sources = self.get(f'/api/reports/sources/?campaign={self.camp1.id}').json()['sources']
        self.assertEqual(sum(r['leads'] for r in sources), 2)
        lost = self.get(f'/api/reports/lost-reasons/?campaign={self.camp2.id}').json()
        self.assertEqual(lost['by_kind'], {'lost': 1})
        self.assertEqual(self.get(f'/api/reports/lost-reasons/?campaign={self.camp1.id}').json()['by_kind'], {})

    def test_the_funnel_of_a_campaign_is_its_pipelines_funnel_with_only_its_leads(self):
        data = self.get(f'/api/reports/funnel/?campaign={self.camp2.id}').json()
        self.assertEqual((data['pipeline_id'], data['campaign_id'], data['campaign_name']), (self.p2.id, self.camp2.id, 'Diploma push'))
        steps = [s for s in data['steps'] if s['kind'] != 'lost']
        self.assertEqual([s['stage'] for s in steps], ['Enquiry', 'Interested', 'Counselled', 'Enrolled'])
        self.assertEqual({s['stage']: s['now_here'] for s in steps}, {'Enquiry': 1, 'Interested': 1, 'Counselled': 0, 'Enrolled': 0})
        self.assertEqual(data['dropped'], {'lost': 1})
        plain = self.get('/api/reports/funnel/').json()
        self.assertEqual((plain['pipeline_id'], plain['campaign_id']), (self.p1.id, None))

    def test_a_funnel_cannot_name_a_pipeline_that_is_not_the_campaigns(self):
        self.assertEqual(self.get(f'/api/reports/funnel/?campaign={self.camp2.id}&pipeline_id={self.p1.id}').status_code, 400)
        self.assertEqual(self.get(f'/api/reports/funnel/?campaign={self.camp2.id}&pipeline_id={self.p2.id}').status_code, 200)
        self.assertEqual(self.get('/api/reports/funnel/?campaign=99999').status_code, 400)

    def test_a_restricted_person_cannot_read_the_funnel_of_a_campaign_in_a_pipeline_they_cannot_use(self):
        from .tests import make_user
        viewer = make_user('report_viewer', 'manager')
        viewer.profile.pipelines.set([self.p1])
        self.assertEqual(self.get(f'/api/reports/funnel/?campaign={self.camp2.id}', viewer).status_code, 400)
        self.assertEqual(self.get(f'/api/reports/funnel/?campaign={self.camp1.id}', viewer).status_code, 200)

    def test_the_forecast_numbers_can_be_narrowed_to_one_campaign(self):
        everyone = self.get('/api/leads/pipeline_stats/').json()
        diploma = self.get(f'/api/leads/pipeline_stats/?campaign={self.camp2.id}').json()
        shown = {row['stage']: row['count'] for row in diploma['stage_breakdown']}
        # The campaign's own pipeline, with its empty stages too, and nothing from the other pipeline
        self.assertEqual(shown, {'Enquiry': 1, 'Interested': 1, 'Counselled': 0, 'Enrolled': 0, 'Diploma Lost': 1})
        self.assertEqual(sum(row['count'] for row in diploma['source_breakdown']), 3)
        self.assertGreater(sum(row['count'] for row in everyone['source_breakdown']), 3)
        # One lead of the campaign that still sits in another pipeline's stage is shown too (it is never hidden)
        stray = self.lead_in(self.camp2, 'Old stray', '9440000006', stage=self.st['Contacted'])
        Lead.objects.filter(pk=stray.pk).update(pipeline=self.p1)
        again = {row['stage']: row['count'] for row in self.get(f'/api/leads/pipeline_stats/?campaign={self.camp2.id}').json()['stage_breakdown']}
        self.assertEqual(again['Contacted'], 1)
        self.assertEqual(self.get('/api/leads/pipeline_stats/?campaign=abc').status_code, 400)


class DeletingACampaignTests(CampaignBase):
    def test_a_campaign_with_leads_cannot_be_deleted_but_an_empty_one_can(self):
        self.lead_in(self.camp1, 'Keeps its link', '9450000001')
        response = self.api(self.admin, 'delete', f'/api/campaigns/{self.camp1.id}/')
        self.assertEqual(response.status_code, 400)
        self.assertIn('Completed', str(response.json()))
        self.assertTrue(Campaign.objects.filter(pk=self.camp1.id).exists())
        self.assertEqual(Lead.objects.get(phone='9450000001').campaign_id, self.camp1.id)
        self.assertEqual(self.api(self.admin, 'delete', f'/api/campaigns/{self.camp2.id}/').status_code, 204)
        self.assertFalse(Campaign.objects.filter(pk=self.camp2.id).exists())
