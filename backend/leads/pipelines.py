"""Pipelines: which pipeline a lead belongs to, its first and next stage, copying a pipeline, and the health check.

Naming (on purpose, see docs/PROGRESS.md "Phase 9"): in this codebase the OLD field `LeadStage.pipeline` is the TEAM
that works a stage ('sales' / 'paperwork' / 'none'); the real pipeline is the `Pipeline` model, reached through
`LeadStage.pipeline_ref`, `Lead.pipeline` and `Campaign.default_pipeline`.
"""
from django.db.models import Max, Q
from rest_framework.exceptions import ValidationError

from .models import LeadStage, Pipeline, default_pipeline_id
from .rbac import EXIT_KINDS

STAGE_COPY_FIELDS = ('name', 'color', 'order', 'is_final', 'probability', 'kind', 'pipeline',
                     'partner_label', 'student_label', 'student_step')


def active_pipeline_or_error(pipeline, field='pipeline_id'):
    if not pipeline.is_active:
        raise ValidationError({field: f"Pipeline '{pipeline.name}' is archived. Choose an active pipeline."})
    return pipeline


def resolve_pipeline(explicit=None, campaign=None, course=None):
    """Which pipeline takes a new lead. First match wins: the one chosen on the form > the campaign's default >
    the course's pipeline (website inquiries) > the CRM's default pipeline. A match that is archived is skipped
    unless it was chosen explicitly (that is an error the caller reports)."""
    if explicit is not None:
        return active_pipeline_or_error(explicit)
    for source, attr in ((campaign, 'default_pipeline'), (course, 'pipeline')):
        pipeline = getattr(source, attr, None) if source is not None else None
        if pipeline is not None and pipeline.is_active:
            return pipeline
    return Pipeline.objects.get(pk=default_pipeline_id())


def first_stage(pipeline):
    """Where a new lead starts: the first open stage worked by Sales (or by nobody in particular), else the very first stage."""
    stages = LeadStage.objects.filter(pipeline_ref=pipeline)
    # `pipeline__in` below is the old TEAM field of the stage
    return (stages.filter(pipeline__in=['sales', 'none'], kind='open').order_by('order', 'id').first()
            or stages.order_by('order', 'id').first())


def next_open_stage(stage):
    """The stage a lead may move to from `stage` in the normal way: the next stage of the same pipeline by order,
    skipping Lost / Next intake / Domestic (those are always reachable on their own). Gaps in the numbering
    do not matter."""
    if stage is None:
        return None
    after = Q(order__gt=stage.order) | Q(order=stage.order, id__gt=stage.id)
    return (LeadStage.objects.filter(after, pipeline_ref_id=stage.pipeline_ref_id)
            .exclude(kind__in=EXIT_KINDS).order_by('order', 'id').first())


def stage_for_move(old_stage, target_pipeline):
    """A sensible landing stage in `target_pipeline` for a lead moved from `old_stage`: the same kind of exit stage
    for Lost / Next intake / Domestic, otherwise the first stage."""
    if old_stage is not None and old_stage.kind in EXIT_KINDS:
        return LeadStage.objects.filter(pipeline_ref=target_pipeline, kind=old_stage.kind).order_by('order', 'id').first()
    return first_stage(target_pipeline)


def next_order():
    return (Pipeline.objects.aggregate(m=Max('order'))['m'] or 0) + 1


def copy_pipeline(source, name, description=None):
    """A new pipeline that starts as a copy of `source`: same stages (types, teams, words for partners and students).
    Fields and rules attached to the source are copied by `pipeline_fields.copy_attachments` where it exists."""
    new = Pipeline.objects.create(name=name, description=source.description if description is None else description,
                                  order=next_order())
    mapping = {}
    for stage in LeadStage.objects.filter(pipeline_ref=source).order_by('order', 'id'):
        values = {f: getattr(stage, f) for f in STAGE_COPY_FIELDS}
        mapping[stage.id] = LeadStage.objects.create(pipeline_ref=new, **values)
    try:
        from .pipeline_fields import copy_attachments
    except ImportError:          # fields per pipeline are added in a later phase
        pass
    else:
        copy_attachments(source, new, mapping)
    return new


def health(pipeline):
    """Plain-words warnings for the Pipelines settings screen. Level 'warning' = something will not work as expected."""
    stages = list(LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order', 'id'))
    kinds = {s.kind for s in stages}
    teams = {s.pipeline for s in stages}      # the TEAM of each stage
    out = []

    def add(level, message):
        out.append({'level': level, 'message': message})

    if not stages:
        add('warning', 'This pipeline has no stages yet. Add at least one open stage so new leads have somewhere to start.')
        return out
    if 'open' not in kinds:
        add('warning', 'No open stage: new leads need an open stage to start in.')
    if 'lost' not in kinds:
        add('warning', 'No Lost stage, so a lead in this pipeline cannot be marked Lost.')
    if 'won' not in kinds:
        add('warning', 'No converted ("won") stage, so no commission is calculated for leads in this pipeline.')
    if 'closed' not in kinds:
        add('info', 'No "class started" (closed) stage, so a converted student cannot be marked as having started classes.')
    if 'paperwork' in teams and 'handoff' not in kinds:
        add('warning', 'Paperwork stages but no Handoff stage, so Sales cannot hand a lead over.')
    if 'handoff' in kinds and 'paperwork' not in teams:
        add('warning', 'A Handoff stage but no Paperwork stages after it.')
    return out
