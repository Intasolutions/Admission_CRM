"""Phase 4 staff API: colleges, course intakes and PDF brochures (Admin: catalog.manage)."""
from django.conf import settings
from django.core import signing
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from .images import prepare_image
from .models import Brochure, College, CollegeImage, Course, CourseIntake, University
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


MAX_GALLERY = 12
PREVIEW_SALT = 'college-image-preview'


def image_path(image):
    return f'/api/public/college-images/{image.id}/'


class CollegeImageSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = CollegeImage
        fields = ['id', 'college', 'kind', 'caption', 'image', 'url']
        extra_kwargs = {'image': {'write_only': True}}

    def get_url(self, obj):
        # Signed, so the staff screen can also show the photos of a college that is not on the website yet
        path = f'{image_path(obj)}?preview={signing.dumps(obj.id, salt=PREVIEW_SALT)}'
        request = self.context.get('request')
        return request.build_absolute_uri(path) if request else path


class CollegeImageViewSet(viewsets.ModelViewSet):
    """Logo and cover replace the earlier one; the gallery holds up to 12. Only the caption can be edited."""
    permission_classes = [HasPerm]
    serializer_class = CollegeImageSerializer
    pagination_class = None
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy']}

    def get_queryset(self):
        queryset = CollegeImage.objects.all()
        college = self.request.query_params.get('college')
        if college and college.isdigit():
            queryset = queryset.filter(college_id=int(college))
        return queryset

    def perform_create(self, serializer):
        upload = serializer.validated_data.get('image')
        if upload is None:
            raise ValidationError({'image': 'Choose a picture.'})
        college = serializer.validated_data['college']
        kind = serializer.validated_data.get('kind', CollegeImage.GALLERY)
        same = list(college.images.filter(kind=kind))
        if kind == CollegeImage.GALLERY and len(same) >= MAX_GALLERY:
            raise ValidationError({'image': f'The gallery already has {MAX_GALLERY} photos. Remove one first.'})
        try:
            serializer.save(image=prepare_image(upload, kind), uploaded_by=self.request.user)
        except OSError:
            raise ValidationError({'image': 'The picture could not be stored. Please try again.'})
        if kind != CollegeImage.GALLERY:
            for old in same:
                _remove_image(old)

    def perform_update(self, serializer):
        serializer.save(**{f: getattr(serializer.instance, f) for f in ('college', 'kind', 'image')})

    def perform_destroy(self, instance):
        _remove_image(instance)


def _remove_image(image):
    image.image.delete(save=False)
    image.delete()


class UniversitySerializer(serializers.ModelSerializer):
    course_count = serializers.IntegerField(source='courses.count', read_only=True)

    class Meta:
        model = University
        fields = ['id', 'name', 'short_name', 'state', 'website', 'course_count']

    def validate_name(self, value):
        value = ' '.join(value.split())
        others = University.objects.filter(name__iexact=value).exclude(pk=getattr(self.instance, 'pk', None))
        if others.exists():
            raise serializers.ValidationError('This university is already in the list.')
        return value


class UniversityViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = UniversitySerializer
    queryset = University.objects.all()
    pagination_class = None
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy']}

    def perform_destroy(self, instance):
        if instance.courses.exists():
            raise ValidationError('Courses use this university. Change those courses first.')
        instance.delete()


class CollegeSerializer(serializers.ModelSerializer):
    course_count = serializers.IntegerField(source='courses.count', read_only=True)

    class Meta:
        model = College
        fields = ['id', 'name', 'slug', 'city', 'state', 'country', 'description', 'accreditation', 'website',
                  'status', 'course_count', 'created_at', 'updated_at', 'address', 'map_link', 'established_year',
                  'facilities', 'hostel_details', 'contact_person', 'contact_phone']
        read_only_fields = ['slug', 'created_at', 'updated_at']

    def validate_name(self, value):
        if not value.strip():
            raise serializers.ValidationError('Enter the college name.')
        return value.strip()

    def validate_established_year(self, value):
        if value is not None and not 1700 <= value <= timezone.localdate().year:
            raise serializers.ValidationError('Enter the year the college was established, e.g. 1998.')
        return value


class CollegeViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = CollegeSerializer
    queryset = College.objects.all()
    pagination_class = None
    perm_map = {a: 'catalog.manage' for a in ['list', 'retrieve', 'create', 'update', 'partial_update', 'destroy', 'archive']}

    def perform_destroy(self, instance):
        if instance.courses.exists():
            raise ValidationError('This college has courses (and maybe leads). Archive it instead of deleting it.')
        for image in instance.images.all():
            image.image.delete(save=False)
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
