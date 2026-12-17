"""Migration safety net: later phases add migrations; these prove the helper works and that
today's latest migrations can be rolled back and forward without losing data."""
from django.contrib.auth.models import User

from .testing import MigrationTestCase

LATEST = ('leads', '0031_userprofile_role_fk')
PREVIOUS = ('leads', '0030_seed_roles_and_stage_kinds')


class RollbackRollforwardTests(MigrationTestCase):
    def test_leads_survive_back_and_forward(self):
        apps = self.migrate([LATEST])
        Stage = apps.get_model('leads', 'LeadStage')
        Lead = apps.get_model('leads', 'Lead')
        stage = Stage.objects.create(name='New Lead', order=1, kind='open')
        for i in range(3):
            Lead.objects.create(name=f'L{i}', phone=f'90000000{i:02d}', stage=stage)
        apps = self.migrate([PREVIOUS])
        self.assertEqual(apps.get_model('leads', 'Lead').objects.count(), 3)
        apps = self.migrate([LATEST])
        self.assertEqual(apps.get_model('leads', 'Lead').objects.count(), 3)
        self.assertFalse(apps.get_model('leads', 'Lead').objects.filter(stage__isnull=True).exists())


class PipelineMigrationTests(MigrationTestCase):
    """0032/0033: existing data is untouched; new roles and reasons are removed on rollback."""

    def test_existing_roles_and_leads_unchanged_and_rollback_clean(self):
        apps = self.migrate([('leads', '0033_seed_phase1_roles_and_reasons')])
        Role, Reason = apps.get_model('leads', 'Role'), apps.get_model('leads', 'LostReason')
        self.assertTrue(Role.objects.filter(key='paperwork', pipeline_access='paperwork').exists())
        self.assertEqual(Role.objects.get(key='sales').pipeline_access, 'all')  # no behaviour change
        self.assertTrue(Reason.objects.filter(name='Other', requires_note=True).exists())
        apps = self.migrate([('leads', '0031_userprofile_role_fk')])
        self.assertFalse(apps.get_model('leads', 'Role').objects.filter(key__in=['paperwork', 'finance', 'b2b_partner', 'student']).exists())
        self.assertNotIn('vault.view', apps.get_model('leads', 'Role').objects.get(key='admin').permissions)
        apps = self.migrate([('leads', '0033_seed_phase1_roles_and_reasons')])
        self.assertTrue(apps.get_model('leads', 'Role').objects.filter(key='paperwork').exists())
