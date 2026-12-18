"""Phase 9 (P3) data: the "required" and "unique" ticks on existing custom fields were never enforced by the server.

From now on they are, so the old ticks are cleared (the Admin sets them again on purpose, per pipeline for "required").
Otherwise a tick set long ago and forgotten would start refusing leads on the day this goes live. Going back does not
restore the ticks (they did nothing before).
"""
from django.db import migrations


def clear_flags(apps, schema_editor):
    apps.get_model('leads', 'CustomField').objects.update(required=False, unique=False)


class Migration(migrations.Migration):
    dependencies = [('leads', '0048_pipeline_fields')]
    operations = [migrations.RunPython(clear_flags, migrations.RunPython.noop)]
