"""The course fee table: how many columns it has, its labels and its totals."""
import math
from decimal import Decimal, InvalidOperation

from rest_framework.exceptions import ValidationError

MAX_PERIODS = 12
MAX_ROWS = 30
MAX_AMOUNT = Decimal('100000000')


def period_count(duration_years, fee_period):
    """4 years per year = 4 columns; 1.5 years per year = 2; 3 years per semester = 6. No duration = 1."""
    years = float(duration_years or 1)
    return max(1, min(MAX_PERIODS, math.ceil(years * (2 if fee_period == 'semester' else 1))))


def period_labels(duration_years, fee_period):
    word = 'Semester' if fee_period == 'semester' else 'Year'
    return [f'{word} {n}' for n in range(1, period_count(duration_years, fee_period) + 1)]


def amount(value):
    if value in (None, ''):
        return Decimal('0')
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        raise ValidationError({'fee_items': f'"{value}" is not an amount.'})
    if not number.is_finite() or number < 0 or number > MAX_AMOUNT:
        raise ValidationError({'fee_items': 'Amounts must be between 0 and 10 crore.'})
    return number.quantize(Decimal('0.01'))


def clean_rows(rows, periods):
    """[{name, amounts, optional}] with exactly ``periods`` amounts each. Money past the last column is an error,
    never silently dropped."""
    if len(rows) > MAX_ROWS:
        raise ValidationError({'fee_items': f'At most {MAX_ROWS} fee items.'})
    out = []
    for row in rows:
        name = str(row.get('name') or '').strip()[:100]
        if not name:
            raise ValidationError({'fee_items': 'Give every fee item a name.'})
        amounts = [amount(v) for v in (row.get('amounts') or [])]
        if any(amounts[periods:]):
            raise ValidationError({'fee_items': f'"{name}" has amounts after column {periods}. '
                                                'Change the duration, or clear those amounts.'})
        amounts = (amounts + [Decimal('0')] * periods)[:periods]
        out.append({'name': name, 'amounts': [f'{a:.2f}' for a in amounts], 'optional': bool(row.get('optional'))})
    return out


def totals(rows, periods):
    """Per column and overall, without the optional rows."""
    per = [Decimal('0')] * periods
    for row in rows:
        if not row['optional']:
            for i, value in enumerate(row['amounts'][:periods]):
                per[i] += Decimal(value)
    return [f'{v:.2f}' for v in per], sum(per, Decimal('0'))


def table(course):
    """What the website, the guide and the screens show (None when the course has no table)."""
    rows = [{'name': f.name, 'amounts': f.amounts, 'optional': f.optional} for f in course.fee_items.all()]
    if not rows:
        return None
    labels = period_labels(course.duration_years, course.fee_period)
    per, total = totals(rows, len(labels))
    return {'periods': labels, 'items': rows, 'period_totals': per, 'total': f'{total:.2f}'}
