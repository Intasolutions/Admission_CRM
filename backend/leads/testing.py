"""Shared test helpers for the phased BRD work (see docs/roadmap.md, Phase 0).

* ``make_evidence``       - attach valid proof to a lead so the stage/follow-up gate passes
* ``snapshot``            - row counts + key relations, to prove a migration kept the data
* ``MigrationTestCase``   - migrate to an older state, create data, migrate forward/back

Existing helpers (``make_user``, ``CRMTestCase``) stay in ``tests.py``.
"""
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase

from .models import CallRecord, Lead, LeadAuditLog, LeadDocument, LeadStage, Reminder, Role, UserProfile


def make_evidence(lead, user, kind='document'):
    """Create one valid evidence artifact for ``lead`` (document by default, or a real call)."""
    if kind == 'call':
        return CallRecord.objects.create(lead=lead, user=user, recording_url='https://example.com/r.mp3')
    return LeadDocument.objects.create(
        lead=lead, user=user, file=SimpleUploadedFile('proof.png', b'fake', content_type='image/png'),
        file_name='proof.png', file_size=4)


def snapshot():
    """Counts and integrity facts a migration must not change."""
    return {
        'leads': Lead.objects.count(),
        'leads_without_stage': Lead.objects.filter(stage__isnull=True).count(),
        'stages': LeadStage.objects.count(),
        'documents': LeadDocument.objects.count(),
        'calls': CallRecord.objects.count(),
        'reminders': Reminder.objects.count(),
        'audit_rows': LeadAuditLog.objects.count(),
        'roles': Role.objects.count(),
        'profiles': UserProfile.objects.count(),
    }


class MigrationTestCase(TransactionTestCase):
    """Run a test against a database at ``migrate_from``, then migrate to ``migrate_to``.

        class T(MigrationTestCase):
            migrate_from = [('leads', '0031_userprofile_role_fk')]
            migrate_to = [('leads', '0032_...')]
            def test_x(self):
                old_apps = self.migrate(self.migrate_from)   # historical models
                ...create data with old_apps.get_model('leads', 'Lead')...
                new_apps = self.migrate(self.migrate_to)
    """
    migrate_from = None
    migrate_to = None
    # A TransactionTestCase empties every table when it ends, which also removes the roles, reasons and
    # permissions that data migrations seeded. Restore them before each test so the result never depends
    # on which migration test happened to run first.
    serialized_rollback = True

    def migrate(self, targets):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(targets)
        return MigrationExecutor(connection).loader.project_state(targets).apps

    def tearDown(self):
        # always leave the test database fully migrated for the next test
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()
