from django.db import migrations, models


class Migration(migrations.Migration):
    """Index for 'the next pending reminder of this lead' (default lead-list ordering). Additive and reversible."""

    dependencies = [
        ('leads', '0042_student_permissions_steps'),
    ]

    operations = [
        migrations.AddIndex(
            model_name='reminder',
            index=models.Index(fields=['lead', 'status', 'scheduled_at'], name='reminder_lead_status_idx'),
        ),
    ]
