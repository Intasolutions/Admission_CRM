"""Phase 10 (C1): every campaign is connected to a pipeline. Campaigns that name none get the CRM's default pipeline.
Nothing else changes: leads keep the pipeline they are in (any that differ from their campaign's are only reported)."""
from django.db import migrations


def forwards(apps, schema_editor):
    Campaign = apps.get_model('leads', 'Campaign')
    Pipeline = apps.get_model('leads', 'Pipeline')
    missing = Campaign.objects.filter(default_pipeline__isnull=True)
    if not missing.exists():
        return
    standard = (Pipeline.objects.filter(is_default=True).first() or Pipeline.objects.order_by('order', 'id').first())
    if standard is not None:
        missing.update(default_pipeline=standard)


class Migration(migrations.Migration):
    dependencies = [('leads', '0050_pipeline_access')]
    # Going back is safe and needs no work: a campaign that has a pipeline simply keeps it.
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
