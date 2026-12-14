from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0030_seed_roles_and_stage_kinds'),
    ]

    operations = [
        migrations.RemoveField(model_name='userprofile', name='role'),
        migrations.RemoveField(model_name='userprofile', name='permissions'),
        migrations.RemoveField(model_name='userprofile', name='is_lst_agent'),
        migrations.RenameField(model_name='userprofile', old_name='role_ref', new_name='role'),
        migrations.AlterField(
            model_name='userprofile',
            name='role',
            field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='profiles', to='leads.role'),
        ),
    ]
