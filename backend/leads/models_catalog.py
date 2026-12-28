"""College and course catalogue details: universities, college photos and the course fee table."""
from django.db import models

from .storage import public_image_storage


class University(models.Model):
    """The university a course is affiliated to. Picked from this list, so it is never spelled two ways."""
    name = models.CharField(max_length=255, unique=True)
    short_name = models.CharField(max_length=30, blank=True, default='')
    state = models.CharField(max_length=100, blank=True, default='')
    website = models.URLField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class CollegeImage(models.Model):
    """A logo, cover photo or gallery photo. These are PUBLIC files (unlike documents and brochures)."""
    LOGO, COVER, GALLERY = 'logo', 'cover', 'gallery'
    KINDS = [(LOGO, 'Logo'), (COVER, 'Cover photo'), (GALLERY, 'Gallery photo')]

    college = models.ForeignKey('leads.College', on_delete=models.CASCADE, related_name='images')
    kind = models.CharField(max_length=10, choices=KINDS, default=GALLERY)
    image = models.FileField(upload_to='college-images/', storage=public_image_storage)
    caption = models.CharField(max_length=150, blank=True, default='')
    uploaded_by = models.ForeignKey('auth.User', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']


class CourseFee(models.Model):
    """One row of a course's fee table: an item and its amount for every year (or semester)."""
    course = models.ForeignKey('leads.Course', on_delete=models.CASCADE, related_name='fee_items')
    name = models.CharField(max_length=100)
    amounts = models.JSONField(default=list)            # one string per period, e.g. ["60000.00", "0.00"]
    optional = models.BooleanField(default=False)       # shown, but not added to the course total (hostel, transport)
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ['order', 'id']
