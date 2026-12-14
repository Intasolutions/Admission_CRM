from django.core.management.base import BaseCommand

from leads.models import InternalTask
from leads.utils_tasks import rollover_tasks


class Command(BaseCommand):
    help = 'Automatically rolls over uncompleted tasks from before today (local time) to today.'

    def handle(self, *args, **options):
        count = rollover_tasks(InternalTask.objects.all(), add_note=True)
        self.stdout.write(self.style.SUCCESS(f'Successfully rolled over {count} tasks to today.'))
