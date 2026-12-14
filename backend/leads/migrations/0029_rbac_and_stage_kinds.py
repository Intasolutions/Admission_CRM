from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0028_indexes_and_private_document_names'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name='Role',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('key', models.SlugField(max_length=64, unique=True)),
                ('name', models.CharField(max_length=100, unique=True)),
                ('description', models.TextField(blank=True, default='')),
                ('color', models.CharField(default='#64748b', max_length=7)),
                ('is_system', models.BooleanField(default=False)),
                ('is_locked', models.BooleanField(default=False)),
                ('lead_scope', models.CharField(choices=[('all', 'All leads'), ('team', 'Team leads'), ('own', 'Own leads'), ('none', 'No leads')], default='own', max_length=10)),
                ('permissions', models.JSONField(blank=True, default=list)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('created_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='created_roles', to=settings.AUTH_USER_MODEL)),
            ],
            options={'ordering': ['id']},
        ),
        migrations.CreateModel(
            name='RoleAuditLog',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('action', models.CharField(choices=[('role_created', 'Role created'), ('role_updated', 'Role updated'), ('role_deleted', 'Role deleted'), ('role_cloned', 'Role cloned'), ('role_assigned', 'Role assigned'), ('overrides_changed', 'Overrides changed'), ('user_activated', 'User activated'), ('user_deactivated', 'User deactivated')], max_length=30)),
                ('target_type', models.CharField(choices=[('role', 'Role'), ('user', 'User')], max_length=10)),
                ('target_id', models.BigIntegerField(blank=True, null=True)),
                ('target_label', models.CharField(blank=True, default='', max_length=255)),
                ('changes', models.JSONField(blank=True, default=dict)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('actor', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='rbac_actions', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'ordering': ['-created_at', '-id'],
                'indexes': [models.Index(fields=['target_type', 'target_id'], name='rbac_audit_target_idx')],
            },
        ),
        migrations.AddField(
            model_name='leadstage',
            name='kind',
            field=models.CharField(choices=[('open', 'Open'), ('won', 'Won / Enrolled'), ('lost', 'Lost'), ('next_intake', 'Next intake'), ('domestic', 'Domestic')], default='open', max_length=20),
        ),
        migrations.AddField(
            model_name='userprofile',
            name='role_ref',
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, related_name='+', to='leads.role'),
        ),
        migrations.AddField(
            model_name='userprofile',
            name='permission_overrides',
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
