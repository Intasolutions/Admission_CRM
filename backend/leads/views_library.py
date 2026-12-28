"""Phase 11: the Stage library API (plan: docs/plan-stage-library.md). Everything here needs `settings.stages` (Admin)."""
import re

from django.db import transaction
from django.db.models import Case, Count, IntegerField, Prefetch, Q, Value, When
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import rbac, stage_library
from .models import LeadStage, LibraryStage, Pipeline
from .views import RBACViewMixin, SETTINGS_WRITE, int_param

COLOR = re.compile(r'^#[0-9a-fA-F]{6}$')
MOST_ROWS = 500


class LibraryStageSerializer(serializers.ModelSerializer):
    used_in_count = serializers.SerializerMethodField()
    differs_count = serializers.SerializerMethodField()
    copies = serializers.SerializerMethodField()
    in_pipeline = serializers.SerializerMethodField()

    class Meta:
        model = LibraryStage
        fields = ['id', 'name', 'color', 'probability', 'is_final', 'kind', 'team', 'partner_label', 'student_label',
                  'student_step', 'reason_required', 'is_archived', 'created_at', 'updated_at', 'used_in_count', 'differs_count', 'copies',
                  'in_pipeline']
        read_only_fields = ['created_at', 'updated_at']

    # The copies come from one prefetch (list) or one query (a single entry); only pipelines the person may use are shown
    def _copies(self, obj):
        rows = getattr(obj, 'prefetched_copies', None)
        if rows is None:
            rows = list(stage_library.copies_of(obj))
        allowed = self.context.get('allowed_pipelines')
        return [s for s in rows if allowed is None or s.pipeline_ref_id in allowed]

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data['reason_required'] = obj.needs_reason
        return data

    def get_used_in_count(self, obj):
        return len(self._copies(obj))

    def get_differs_count(self, obj):
        return sum(1 for s in self._copies(obj) if stage_library.differences(obj, s))

    def get_copies(self, obj):
        return [{'stage_id': s.id, 'stage_name': s.name, 'pipeline_id': s.pipeline_ref_id, 'pipeline_name': s.pipeline_ref.name,
                 'pipeline_is_active': s.pipeline_ref.is_active, 'lead_count': getattr(s, 'lead_total', 0),
                 'differs': stage_library.differences(obj, s)} for s in self._copies(obj)]

    def get_in_pipeline(self, obj):
        pipeline_id = self.context.get('mark_pipeline_id')
        if pipeline_id is None:
            return None
        rows = getattr(obj, 'prefetched_copies', None)
        if rows is None:
            rows = list(stage_library.copies_of(obj))
        return any(s.pipeline_ref_id == pipeline_id for s in rows)

    def validate_name(self, value):
        value = str(value or '').strip()
        if not value:
            raise serializers.ValidationError('Give the stage a name.')
        return value

    def validate_color(self, value):
        if not COLOR.match(value or ''):
            raise serializers.ValidationError('Use a colour like #3b82f6.')
        return value

    def validate_probability(self, value):
        if not 0 <= value <= 100:
            raise serializers.ValidationError('Use a whole number from 0 to 100.')
        return value

    def validate_student_step(self, value):
        from .portal import STUDENT_STEPS
        if value is not None and not 1 <= value <= len(STUDENT_STEPS):
            raise serializers.ValidationError(f'Choose a step from 1 to {len(STUDENT_STEPS)}, or leave it automatic.')
        return value

    def validate(self, data):
        instance = self.instance
        name = data.get('name', instance.name if instance else '')
        kind = data.get('kind', instance.kind if instance else 'open')
        team = data.get('team', instance.team if instance else 'none')
        if stage_library.entry_exists(name, kind, team, exclude_id=instance.id if instance else None):
            raise serializers.ValidationError({'name': f"The library already has a stage called '{name}' of this type and team. "
                                                       'Search for it and add that one.'})
        return data


class StageLibraryViewSet(RBACViewMixin, viewsets.ModelViewSet):
    """The Stage library. Search with ``?q=`` (name and the words partners / students see), narrow with ``kind``, ``team``
    and ``unused=true``; archived entries are hidden unless ``include_archived=true``; ``pipeline_id`` marks the entries a
    pipeline already has (``in_pipeline``). A library entry changes nothing in a pipeline by itself: see ``update_pipelines``."""
    serializer_class = LibraryStageSerializer
    pagination_class = None
    perm_map = {**{a: 'settings.stages' for a in SETTINGS_WRITE}, 'list': 'settings.stages', 'retrieve': 'settings.stages',
                'update_pipelines': 'settings.stages'}

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['allowed_pipelines'] = stage_library.allowed_pipeline_ids(self.request.user)
        context['mark_pipeline_id'] = int_param(self.request, 'pipeline_id')
        return context

    def get_queryset(self):
        copies = Prefetch(
            'copies', to_attr='prefetched_copies',
            queryset=(LeadStage.objects.select_related('pipeline_ref').annotate(lead_total=Count('leads'))
                      .order_by('pipeline_ref__order', 'pipeline_ref_id', 'id')))
        queryset = LibraryStage.objects.prefetch_related(copies)
        params = self.request.query_params
        if self.action == 'list':
            if str(params.get('include_archived', '')).lower() not in ('true', '1', 'yes'):
                queryset = queryset.filter(is_archived=False)
            if params.get('kind'):
                queryset = queryset.filter(kind=params['kind'])
            if params.get('team'):
                queryset = queryset.filter(team=params['team'])
            if str(params.get('unused', '')).lower() in ('true', '1', 'yes'):
                queryset = queryset.filter(copies__isnull=True)
            q = str(params.get('q') or '').strip()
            if q:
                queryset = queryset.filter(Q(name__icontains=q) | Q(partner_label__icontains=q) | Q(student_label__icontains=q))
                # names that start with what was typed first, then the most used, then A to Z
                queryset = (queryset.annotate(starts=Case(When(name__istartswith=q, then=Value(0)), default=Value(1), output_field=IntegerField()),
                                              used=Count('copies', distinct=True))
                            .order_by('starts', '-used', 'name', 'id'))
        return queryset

    def list(self, request, *args, **kwargs):
        rows = list(self.filter_queryset(self.get_queryset())[:MOST_ROWS])
        return Response(self.get_serializer(rows, many=True).data)

    def create(self, request, *args, **kwargs):
        """Add a stage to the library. With ``pipeline_id`` it is also added to that pipeline (one step)."""
        pipeline = None
        if request.data.get('pipeline_id') not in (None, ''):
            try:
                pipeline = Pipeline.objects.get(pk=request.data.get('pipeline_id'))
            except (Pipeline.DoesNotExist, TypeError, ValueError):
                raise ValidationError({'pipeline_id': 'Choose a pipeline.'})
            if not rbac.pipeline_allowed(request.user, pipeline):
                raise ValidationError({'pipeline_id': f"You do not have access to the pipeline '{pipeline.name}'."})
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            entry = serializer.save()
            if pipeline is not None:
                stage_library.add_copy(pipeline, entry)
        entry = self.get_queryset().get(pk=entry.pk)
        return Response(self.get_serializer(entry).data, status=201)

    def perform_destroy(self, instance):
        used = instance.copies.count()
        if used:
            raise ValidationError(f"'{instance.name}' is used in {used} pipeline stage{'s' if used != 1 else ''}. "
                                  'Archive it instead, so those stages keep working.')
        instance.delete()

    @action(detail=True, methods=['post'], url_path='update_pipelines')
    def update_pipelines(self, request, pk=None):
        """Make the pipelines' copies match this library stage again. ``{"dry_run": true}`` only says what WOULD change (every
        copy that differs, with old and new values and how many leads sit in it). Otherwise send
        ``{"copies": [{"stage_id", "fields": ["color", ...]}]}``: the ticked copies change in one step, all or nothing. Only the colour,
        the words partners and students see, the student step and the name can change, never the type, team, order or forecast %."""
        entry = self.get_object()
        if str(request.data.get('dry_run', '')).lower() in ('true', '1', 'yes'):
            return Response(stage_library.preview_update(entry, request.user))
        result = stage_library.apply_update(entry, request.user, request.data.get('copies'))
        entry = self.get_queryset().get(pk=entry.pk)
        return Response({**result, 'library_stage': self.get_serializer(entry).data})
