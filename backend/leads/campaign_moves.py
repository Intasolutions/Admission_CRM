"""Changing a campaign's pipeline moves its leads along (Phase 10, C1). It is one action on many leads, so it has two steps:

* ``preview`` counts what would happen and changes nothing;
* ``apply`` does it, all or nothing, and writes a history line for every lead that moved.

How each lead lands: on the stage with the same name and type in the new pipeline (a pipeline made from the old stages
keeps the names, so the lead stays where it was); a Lost / Next intake / Domestic lead on the new pipeline's stage of
the same type; otherwise on the new pipeline's first open stage. A converted lead (seat confirmed, commission calculated
or a student login) is finished history: it never moves and stays in its old pipeline.
"""
from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from . import pipeline_fields, pipelines
from .models import (Activity, Campaign, IncentiveAccrual, Lead, LeadAuditLog, LeadCustomFieldValue, LeadStage,
                     StudentAccount)
from .rbac import EXIT_KINDS

CHUNK = 500


def converted_q():
    """Leads that must never move: converted, or money / a student login already hangs on them."""
    return (Q(stage__kind__in=('won', 'closed'))
            | Exists(IncentiveAccrual.objects.filter(lead=OuterRef('pk'), reversed_at__isnull=True))
            | Exists(StudentAccount.objects.filter(lead=OuterRef('pk'))))


def build_plan(campaign, target):
    """What would happen if `campaign` moved to `target`. Nothing is written."""
    leads = Lead.objects.filter(campaign=campaign)
    away = leads.exclude(pipeline=target)
    movable = away.exclude(converted_q())
    target_stages = list(LeadStage.objects.filter(pipeline_ref=target).order_by('order', 'id'))
    old_stages = {s.id: s for s in LeadStage.objects.filter(pk__in=movable.values('stage_id')).select_related('pipeline_ref')}
    pipeline_names = dict(movable.values_list('pipeline_id', 'pipeline__name').distinct())

    moves, landing, missing = [], {}, set()
    groups = movable.values('pipeline_id', 'stage_id').annotate(n=Count('id')).order_by('pipeline_id', 'stage_id')
    for group in groups:
        old = old_stages.get(group['stage_id'])
        new = pipelines.stage_for_move(old, target, target_stages)
        if new is None:
            missing.add(old.kind.replace('_', ' ') if old is not None and old.kind else 'starting')
            continue
        landing[group['stage_id']] = new
        moves.append({
            'from_pipeline': pipeline_names.get(group['pipeline_id'], ''), 'from_stage': old.name if old else 'No stage',
            'to_stage': new.name, 'count': group['n'],
            # matched = same name, or a Lost-type stage landing on the new pipeline's Lost-type stage
            'matched': bool(old and (old.kind in EXIT_KINDS or pipelines.same_name(old.name, new.name))),
        })
    if missing:
        raise ValidationError({'pipeline_id': f"Pipeline '{target.name}' has no " + ' / '.join(sorted(missing))
                                              + ' stage for leads that are in that stage today. Add it in Settings first.'})

    first = pipelines.stage_for_move(None, target, target_stages)
    first_name = first.name if first is not None else None
    wanted_fields = [spec.field.id for spec in pipeline_fields.specs_for(target.id)]
    hidden = (LeadCustomFieldValue.objects.filter(lead__in=movable.values('pk')).exclude(value='')
              .exclude(field_id__in=wanted_fields).values('lead').distinct().count())
    will_move = sum(m['count'] for m in moves)
    stay_converted = away.filter(converted_q()).count()
    return {
        'plan': {'movable': movable, 'landing': landing},
        'summary': {
            'campaign_id': campaign.id, 'campaign_name': campaign.name,
            'from_pipeline_id': campaign.default_pipeline_id,
            'from_pipeline_name': campaign.default_pipeline.name if campaign.default_pipeline_id else None,
            'to_pipeline_id': target.id, 'to_pipeline_name': target.name,
            'total_leads': leads.count(), 'will_move': will_move,
            'already_there': leads.filter(pipeline=target).count(),
            'stay_converted': stay_converted,
            'moves': moves,
            'sent_to_first_stage': sum(m['count'] for m in moves if not m['matched']),
            'first_stage_name': first_name,
            'leads_with_hidden_details': hidden,
        },
    }


def preview(campaign, target):
    pipelines.active_pipeline_or_error(target)
    return build_plan(campaign, target)['summary']


@transaction.atomic
def apply(campaign, target, user, reason):
    """Move the campaign to `target` together with its movable leads. Returns the same numbers as the preview."""
    pipelines.active_pipeline_or_error(target)
    campaign = Campaign.objects.select_for_update().select_related('default_pipeline').get(pk=campaign.pk)
    built = build_plan(campaign, target)
    summary, plan = built['summary'], built['plan']
    if summary['will_move'] and not reason:
        raise ValidationError({'reason': "Write why this campaign's leads are moving to another pipeline."})
    old_pipeline_name = summary['from_pipeline_name'] or '(none)'
    now = timezone.now()
    ids = list(plan['movable'].order_by('pk').values_list('pk', flat=True))
    for start in range(0, len(ids), CHUNK):
        leads = list(Lead.objects.filter(pk__in=ids[start:start + CHUNK]).select_related('stage', 'pipeline'))
        audits, stage_rows, notes = [], [], []
        for lead in leads:
            old_stage, old_pipeline = lead.stage, lead.pipeline
            new_stage = plan['landing'][lead.stage_id]
            lead.pipeline_id = target.id
            lead.stage = new_stage
            lead.lead_score = lead.calculate_score()
            lead.updated_at = now
            old_label = f"{old_pipeline.name} / {old_stage.name if old_stage else 'No stage'}"
            audits.append(LeadAuditLog(
                lead=lead, user=user, action='Pipeline Changed', old_value=old_label,
                new_value=f"{target.name} / {new_stage.name}. Reason: {reason or 'The campaign changed pipeline.'} (campaign '{campaign.name}')"))
            if old_stage is None or not pipelines.same_name(old_stage.name, new_stage.name):
                # a real change of stage: the next move needs fresh proof, like after any stage change
                stage_rows.append(LeadAuditLog(lead=lead, user=user, action='Stage Changed',
                                               old_value=old_stage.name if old_stage else 'None', new_value=new_stage.name))
            notes.append(Activity(
                lead=lead, user=user, activity_type='task',
                note=f"Moved from pipeline '{old_pipeline.name}' to '{target.name}' (now in stage '{new_stage.name}') "
                     f"because campaign '{campaign.name}' changed pipeline. Reason: {reason}"))
        Lead.objects.bulk_update(leads, ['pipeline', 'stage', 'lead_score', 'updated_at'])
        LeadAuditLog.objects.bulk_create(audits)
        LeadAuditLog.objects.bulk_create(stage_rows)
        Activity.objects.bulk_create(notes)
    campaign.default_pipeline = target
    campaign.save(update_fields=['default_pipeline', 'updated_at'])
    summary['from_pipeline_name'] = old_pipeline_name
    return summary
