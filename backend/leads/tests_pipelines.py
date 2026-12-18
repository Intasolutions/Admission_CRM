"""Multiple pipelines (docs/plan-multiple-pipelines.md): each pipeline owns stages, a lead stays in its pipeline.

P1 (foundation): the data model, the safety shim for old-style code, and the migration.
Later phases append their tests to this file (rules, API) and to tests_pipeline_fields.py (fields per pipeline).
"""
from django.core.exceptions import ValidationError as DjangoValidationError

from .models import Lead, LeadStage, Pipeline, default_pipeline_id
from .testing import MigrationTestCase
from .tests import CRMTestCase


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
