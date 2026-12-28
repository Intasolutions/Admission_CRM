import api from './client';
import { EXIT_KINDS } from '../constants/stageKinds';
import { lostReasonDialog, promptDialog } from '../components/ui/confirm';

let cache = null;

/** The active standard Lost reasons (cached for the page session). */
export async function fetchLostReasons(force = false) {
  if (!cache || force) {
    const res = await api.get('lost-reasons/');
    cache = Array.isArray(res.data) ? res.data : (res.data?.results || []);
  }
  return cache;
}

/**
 * Ask for the reason or note before a lead moves to a stage. The stage says whether a reason is required.
 * Lost uses the standard list. Resolves with the fields to send ({} when nothing was written), or null when cancelled.
 */
export async function askStageReason(stage, { leadName = '' } = {}) {
  const title = `Move to "${stage.name}"`;
  const required = Boolean(stage.reason_required);
  if (stage.kind === 'lost') {
    const reasons = await fetchLostReasons();
    if (reasons.length) {
      return lostReasonDialog({
        title,
        message: `${leadName ? `"${leadName}" ` : 'This lead '}will leave the pipeline and be kept in the Lost Vault. Proof (a call recording or a screenshot) is required.`,
        reasons,
        required,
      });
    }
  }
  const exit = EXIT_KINDS.includes(stage.kind);
  const text = await promptDialog({
    title,
    message: required ? 'A reason is required before a lead can be moved to this stage.' : 'You can add a note. It is kept in the lead history.',
    label: required ? 'Reason' : 'Note (optional)',
    placeholder: 'Why is this lead moving to this stage?',
    required,
    multiline: true,
    confirmText: 'Move lead',
  });
  if (text === null) return null;
  if (!text) return {};
  return exit ? { lost_reason: text } : { stage_note: text };
}
