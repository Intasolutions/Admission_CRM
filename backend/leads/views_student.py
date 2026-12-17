"""Phase 6: the student portal API (/api/student/). A student sees only their own journey, in plain words:
no phone numbers of others, no staff names, no internal notes, no money."""
import re

from django.http import FileResponse, Http404
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Brochure
from .portal import student_tracker


class IsStudent(BasePermission):
    message = 'This area is for students.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active):
            return False
        profile = getattr(user, 'profile', None)
        return bool(profile and profile.role.key == 'student' and hasattr(user, 'student_account'))


def student_lead(user):
    """The ONE lead a student may see: the one their login is linked to."""
    return user.student_account.lead


def own_brochures(lead):
    """Brochures of the student's own course and college only."""
    course, college = lead.course, (lead.course.college if lead.course_id else None)
    rows = Brochure.objects.none()
    if course is not None:
        rows = Brochure.objects.filter(course=course)
        if college is not None:
            rows = rows | Brochure.objects.filter(college=college, course__isnull=True)
    return rows.select_related('course', 'college').distinct()


class StudentBase(APIView):
    permission_classes = [IsStudent]
    allow_external = True


class StudentMe(StudentBase):
    def get(self, request):
        lead = student_lead(request.user)
        course = lead.course
        return Response({
            'name': lead.name,
            'course': None if course is None else {'name': course.name, 'college': course.college.name if course.college_id else None},
            'tracker': student_tracker(lead.stage),
            'pending_action': lead.pending_action_note,
            'brochures': [{'id': b.id, 'title': b.title, 'url': f'/api/student/brochures/{b.id}/download/'} for b in own_brochures(lead)],
        })


class StudentBrochureDownload(StudentBase):
    def get(self, request, pk):
        brochure = own_brochures(student_lead(request.user)).filter(pk=pk).first()
        if brochure is None:
            raise Http404
        try:
            handle = brochure.file.open('rb')
        except (FileNotFoundError, ValueError):
            raise Http404
        safe = re.sub(r'[^A-Za-z0-9._-]+', '_', brochure.title)[:80] or 'brochure'
        response = FileResponse(handle, content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="{safe}.pdf"'
        response['X-Content-Type-Options'] = 'nosniff'
        return response
