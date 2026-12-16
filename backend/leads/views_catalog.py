"""Phase 4 staff API: colleges, course intakes and PDF brochures (Admin: catalog.manage)."""
from django.conf import settings
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from .models import Brochure, College, Course, CourseIntake
from .permissions import HasPerm


def validate_pdf(upload):
    """Only real PDFs: right extension, right size, and the file really starts like a PDF.
    (A renamed .exe or .html is rejected by the content check, whatever its name says.)"""
    name = (getattr(upload, 'name', '') or '').lower()
    if not name.endswith('.pdf'):
        raise ValidationError({'file': 'Upload a PDF file (.pdf).'})
    limit = settings.DOCUMENT_MAX_UPLOAD_MB * 1024 * 1024
    if upload.size > limit:
        raise ValidationError({'file': f'The file is larger than {settings.DOCUMENT_MAX_UPLOAD_MB} MB.'})
    head = upload.read(1024)
    upload.seek(0)
    if b'%PDF-' not in head[:1024] or not head.lstrip().startswith(b'%PDF-'):
        raise ValidationError({'file': 'This does not look like a real PDF.'})


class CollegeSerializer(serializers.ModelSerializer):
    course_count = serializers.IntegerField(source='courses.count', read_only=True)

    class Meta:
        model = College
        fields = ['id', 'name', 'slug', 'city', 'state', 'country', 'description', 'accreditation', 'website',
                  'status', 'course_count', 'created_at', 'updated_at']
        read_only_fields = ['slug', 'created_at', 'updated_at']

    def validate_name(self, value):
        if not value.strip():
            raise serializers.ValidationError('Enter the college name.')
        return value.strip()


class CollegeViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = CollegeSerializer
    queryset = College.objects.all()
    pagination_class = None
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy', 'archive']}

    def perform_destroy(self, instance):
        if instance.courses.exists():
            raise ValidationError('This college has courses (and maybe leads). Archive it instead of deleting it.')
        instance.delete()

    @action(detail=True, methods=['post'])
    def archive(self, request, pk=None):
        college = self.get_object()
        college.status = 'archived'
        college.save(update_fields=['status'])
        return Response(self.get_serializer(college).data)


class CourseIntakeSerializer(serializers.ModelSerializer):
    class Meta:
        model = CourseIntake
        fields = ['id', 'course', 'label', 'start_date', 'application_deadline']


class CourseIntakeViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = CourseIntakeSerializer
    pagination_class = None
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy']}

    def get_queryset(self):
        queryset = CourseIntake.objects.all()
        course = self.request.query_params.get('course')
        if course and course.isdigit():
            queryset = queryset.filter(course_id=int(course))
        return queryset


class BrochureSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()
    college_name = serializers.ReadOnlyField(source='college.name', default=None)
    course_name = serializers.ReadOnlyField(source='course.name', default=None)

    class Meta:
        model = Brochure
        fields = ['id', 'title', 'file', 'file_url', 'college', 'college_name', 'course', 'course_name', 'created_at']
        read_only_fields = ['created_at']
        extra_kwargs = {'file': {'write_only': True}}

    def get_file_url(self, obj):
        request = self.context.get('request')
        path = f'/api/public/brochures/{obj.id}/download/'
        return request.build_absolute_uri(path) if request else path

    def validate(self, data):
        if 'file' in data:
            validate_pdf(data['file'])
        elif self.instance is None:
            raise serializers.ValidationError({'file': 'Choose a PDF file.'})
        college = data.get('college', getattr(self.instance, 'college', None))
        course = data.get('course', getattr(self.instance, 'course', None))
        if college is None and course is None:
            raise serializers.ValidationError('Link the brochure to a college or a course.')
        if not (data.get('title') or getattr(self.instance, 'title', '')).strip():
            raise serializers.ValidationError({'title': 'Enter a title.'})
        return data


class BrochureViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = BrochureSerializer
    pagination_class = None
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    queryset = Brochure.objects.select_related('college', 'course')
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy']}

    def perform_create(self, serializer):
        serializer.save(uploaded_by=self.request.user)

    def perform_destroy(self, instance):
        instance.file.delete(save=False)
        instance.delete()
