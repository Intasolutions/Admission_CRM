"""Phase 11 (L1): put the stages that exist today into the Stage library and link them.

Stages with the same name, type and team (in any pipelines, for example the Lost / Next Intake stages every pipeline has)
share one library entry; every other stage gets an entry of its own. Nothing about a lead, a stage, its order, forecast or
field rules changes. Going back drops the links and empties the library.
"""
from django.db import migrations

from leads.stage_library import link_existing_stages


def forwards(apps, schema_editor):
    link_existing_stages(apps.get_model('leads', 'LeadStage'), apps.get_model('leads', 'LibraryStage'))


def backwards(apps, schema_editor):
    apps.get_model('leads', 'LeadStage').objects.filter(library_stage__isnull=False).update(library_stage=None)
    apps.get_model('leads', 'LibraryStage').objects.all().delete()


class Migration(migrations.Migration):
    dependencies = [('leads', '0052_stage_library')]
    operations = [migrations.RunPython(forwards, backwards)]
