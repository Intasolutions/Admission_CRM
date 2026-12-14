from django.db import migrations


def backfill(apps, schema_editor):
    """Give every user a CRM profile (superusers become admins) and keep today's LST agents.

    LST agents used to be detected by "lst" appearing anywhere in the username. That rule is
    replaced by the explicit ``is_lst_agent`` flag; users who matched the old rule keep their
    access, and an admin can switch it off per user in User Management.
    """
    User = apps.get_model('auth', 'User')
    UserProfile = apps.get_model('leads', 'UserProfile')
    for user in User.objects.all():
        profile, created = UserProfile.objects.get_or_create(
            user=user,
            defaults={'role': 'admin' if user.is_superuser else 'agent'},
        )
        if 'lst' in (user.username or '').lower() and not profile.is_lst_agent:
            profile.is_lst_agent = True
            profile.save(update_fields=['is_lst_agent'])


class Migration(migrations.Migration):

    dependencies = [
        ('leads', '0025_campaign_optional_users_lst_flag'),
    ]

    operations = [
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
