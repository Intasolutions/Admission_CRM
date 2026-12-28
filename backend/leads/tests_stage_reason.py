"""The "Reason required" setting of a stage, and the note written on a stage change."""
from django.contrib.auth.models import User
from rest_framework.test import APITestCase

from .models import Activity, Lead, LeadStage, LibraryStage, LostReason, Pipeline


class StageReasonTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser('boss', 'b@example.com', 'x')
        self.client.force_authenticate(self.admin)
        pipeline = Pipeline.objects.create(name='Reasons')
        make = lambda name, kind, order, **extra: LeadStage.objects.create(
            pipeline_ref=pipeline, name=name, kind=kind, order=order, **extra)
        self.new = make('New', 'open', 1)
        self.talk = make('Talk', 'open', 2)
        self.later = make('Later', 'next_intake', 3)
        self.lost = make('Gone', 'lost', 4)
        self.lead = Lead.objects.create(name='A', phone='9000000001', pipeline=pipeline, stage=self.new)

    def move(self, stage, **extra):
        return self.client.patch(f'/api/leads/{self.lead.id}/', {'stage': stage.id, **extra}, format='json')

    def test_defaults_follow_the_stage_type(self):
        self.assertFalse(self.talk.needs_reason)
        self.assertTrue(self.later.needs_reason)
        self.assertEqual(self.client.get(f'/api/stages/{self.later.id}/').data['reason_required'], True)

    def test_optional_note_is_kept_in_the_history(self):
        self.assertEqual(self.move(self.talk, stage_note='Wants evening batch').status_code, 200)
        self.assertTrue(Activity.objects.filter(lead=self.lead, note__endswith='Note: Wants evening batch').exists())

    def test_open_stage_can_require_a_reason(self):
        LeadStage.objects.filter(pk=self.talk.pk).update(reason_required=True)
        self.assertIn('stage_note', self.move(self.talk).data)
        self.assertEqual(self.move(self.talk, stage_note='Called').status_code, 200)

    def test_old_reason_does_not_count_for_a_new_move(self):
        Lead.objects.filter(pk=self.lead.pk).update(lost_reason='Old one')
        self.assertIn('lost_reason', self.move(self.later).data)
        self.assertEqual(self.move(self.later, stage_note='Next June').status_code, 200)
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.lost_reason, 'Next June')

    def test_exit_stage_with_reason_switched_off(self):
        LeadStage.objects.filter(pk__in=[self.later.pk, self.lost.pk]).update(reason_required=False)
        Lead.objects.filter(pk=self.lead.pk).update(lost_reason='Old one')
        self.assertEqual(self.move(self.later).status_code, 200)
        self.lead.refresh_from_db()
        self.assertIsNone(self.lead.lost_reason)
        self.assertTrue(LostReason.objects.filter(is_active=True).exists())
        self.assertEqual(self.move(self.lost).status_code, 200)

    def test_library_switch_reaches_pipelines_through_update(self):
        entry = LibraryStage.objects.create(name='Talk library', kind='open')
        LeadStage.objects.filter(pk=self.talk.pk).update(library_stage=entry)
        url = f'/api/stage-library/{entry.id}/'
        self.assertEqual(self.client.patch(url, {'reason_required': True}, format='json').data['reason_required'], True)
        picks = [{'stage_id': self.talk.id, 'fields': ['reason_required']}]
        self.assertEqual(self.client.post(url + 'update_pipelines/', {'copies': picks}, format='json').status_code, 200)
        self.talk.refresh_from_db()
        self.assertTrue(self.talk.needs_reason)
