"""Pipelines, step 2 of 3: one default pipeline, "Admissions", takes every existing stage and lead.

Nothing changes for anyone: the stages keep their order, the leads keep their stage. Reverse = nothing to undo
(the links are dropped by reversing 0044).
"""
from django.db import migrations


def backfill(apps, schema_editor):
    Pipeline = apps.get_model('leads', 'Pipeline')
    LeadStage = apps.get_model('leads', 'LeadStage')
    Lead = apps.get_model('leads', 'Lead')
    pipeline = Pipeline.objects.filter(is_default=True).first() or Pipeline.objects.order_by('order', 'id').first()
    if pipeline is None:
        pipeline = Pipeline.objects.create(name='Admissions', description='The standard admission journey.', is_default=True)
    LeadStage.objects.filter(pipeline_ref__isnull=True).update(pipeline_ref=pipeline)
    Lead.objects.filter(pipeline__isnull=True).update(pipeline=pipeline)


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0044_pipelines'),
    ]

    operations = [
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
