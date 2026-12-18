"""Pipelines, step 3 of 3: a stage and a lead must have a pipeline (every row was filled by 0045)."""
from django.db import migrations, models
import django.db.models.deletion
import leads.models


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0045_pipelines_backfill'),
    ]

    operations = [
        migrations.AlterField(
            model_name='leadstage',
            name='pipeline_ref',
            field=models.ForeignKey(default=leads.models.default_pipeline_id, on_delete=django.db.models.deletion.PROTECT, related_name='stages', to='leads.pipeline'),
        ),
        migrations.AlterField(
            model_name='lead',
            name='pipeline',
            field=models.ForeignKey(default=leads.models.default_pipeline_id, on_delete=django.db.models.deletion.PROTECT, related_name='leads', to='leads.pipeline'),
        ),
    ]
