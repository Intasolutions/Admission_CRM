from django.db.models import Case, IntegerField, Value, When
from django.utils import timezone

# Higher number = more urgent (string ordering would put 'high' before 'critical')
PRIORITY_RANK = Case(
    When(priority='critical', then=Value(4)),
    When(priority='high', then=Value(3)),
    When(priority='medium', then=Value(2)),
    When(priority='low', then=Value(1)),
    default=Value(0),
    output_field=IntegerField(),
)


def local_day_bounds(now=None):
    """Start (00:00:00) and end (23:59:59) of the current day in the CRM's time zone."""
    local_now = timezone.localtime(now)
    start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = local_now.replace(hour=23, minute=59, second=59, microsecond=0)
    return start, end


def rollover_tasks(queryset, add_note=False):
    """Move unfinished tasks due before today (local time) to the end of today. Returns the count."""
    start_of_today, end_of_today = local_day_bounds()
    tasks = queryset.filter(due_date__lt=start_of_today, status__in=['pending', 'ongoing', 'overdue'])
    count = 0
    for task in tasks:
        original_due = timezone.localtime(task.due_date)
        task.due_date = end_of_today
        task.rollover_count += 1
        task.status = 'pending'
        if add_note:
            task.notes = (task.notes or "") + f"\n[ROLLOVER] Auto-shunted from {original_due.strftime('%Y-%m-%d')} to today."
        task.save()
        count += 1
    return count
