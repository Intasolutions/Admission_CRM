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
