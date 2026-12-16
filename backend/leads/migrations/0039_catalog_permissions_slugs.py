"""Phase 4 data: give existing courses a URL slug, and the catalog permission to Admin."""
from django.db import migrations
from django.utils.text import slugify

NEW = ['catalog.manage']


def forwards(apps, schema_editor):
    Course = apps.get_model('leads', 'Course')
    taken = set(Course.objects.exclude(slug__isnull=True).values_list('slug', flat=True))
    for course in Course.objects.filter(slug__isnull=True).order_by('id'):
        base = (slugify(course.name) or 'course')[:60]
        slug, n = base, 2
        while slug in taken:
            slug = f'{base}-{n}'
            n += 1
        taken.add(slug)
        course.slug = slug
        course.save(update_fields=['slug'])
    Role = apps.get_model('leads', 'Role')
    role = Role.objects.filter(key='admin').first()
    if role:
        role.permissions = list(role.permissions or []) + [c for c in NEW if c not in (role.permissions or [])]
        role.save(update_fields=['permissions'])


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.all():
        kept = [c for c in (role.permissions or []) if c not in NEW]
        if kept != list(role.permissions or []):
            role.permissions = kept
            role.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0038_catalog_colleges_courses_brochures')]
    operations = [migrations.RunPython(forwards, backwards)]
