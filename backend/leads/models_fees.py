"""A7: admitting a student: the batch, the agreed fee, the money received and its receipts.
Nothing here moves a stage or pays a commission; those keep their own rules."""
from decimal import Decimal

from django.contrib.auth.models import User
from django.db import models


class Batch(models.Model):
    course = models.ForeignKey('Course', on_delete=models.CASCADE, related_name='batches')
    name = models.CharField(max_length=100)
    start_date = models.DateField(null=True, blank=True)
    timing = models.CharField(max_length=100, blank=True, default='')
    mentor = models.CharField(max_length=100, blank=True, default='')
    capacity = models.PositiveIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['start_date', 'name', 'id']

    def __str__(self):
        return self.name


class Admission(models.Model):
    # PROTECT: a lead with money against it cannot be deleted
    lead = models.OneToOneField('Lead', on_delete=models.PROTECT, related_name='admission')
    course = models.ForeignKey('Course', on_delete=models.PROTECT, related_name='admissions')
    batch = models.ForeignKey(Batch, on_delete=models.PROTECT, null=True, blank=True, related_name='admissions')
    number = models.CharField(max_length=20, unique=True, null=True, blank=True)
    standard_fee = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    agreed_fee = models.DecimalField(max_digits=12, decimal_places=2)
    discount_reason = models.CharField(max_length=300, blank=True, default='')
    balance_due_date = models.DateField(null=True, blank=True)
    academic_note = models.CharField(max_length=500)
    admitted_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']

    @property
    def paid(self):
        return sum((p.amount for p in self.payments.all() if p.cancelled_at is None), Decimal('0'))

    @property
    def balance(self):
        return self.agreed_fee - self.paid


class FeePayment(models.Model):
    """Never edited or deleted: a mistake is cancelled with a reason and stays on record."""
    MODES = [('cash', 'Cash'), ('upi', 'UPI'), ('card', 'Card'), ('bank', 'Bank transfer'), ('cheque', 'Cheque')]
    admission = models.ForeignKey(Admission, on_delete=models.PROTECT, related_name='payments')
    receipt_number = models.CharField(max_length=20, unique=True, null=True, blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    mode = models.CharField(max_length=10, choices=MODES)
    reference = models.CharField(max_length=100, blank=True, default='')
    paid_on = models.DateField()
    received_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    cancel_reason = models.CharField(max_length=300, blank=True, default='')

    class Meta:
        ordering = ['paid_on', 'id']
