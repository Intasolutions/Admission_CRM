import api from './client';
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
 * Ask why a lead is moving to an exit stage. Lost uses the standard list; Next intake / Domestic
 * keep a free-text reason. Resolves with the fields to send ({ lost_reason_ref?, lost_reason }),
 * or null when cancelled.
 */
export async function askExitReason(stage, { leadName = '' } = {}) {
  const title = `Move to "${stage.name}"`;
  if (stage.kind === 'lost') {
    const reasons = await fetchLostReasons();
    if (reasons.length) {
      return lostReasonDialog({
        title,
        message: `${leadName ? `"${leadName}" ` : 'This lead '}will leave the pipeline and be kept in the Lost Vault. Proof (a call recording or a screenshot) is required.`,
        reasons,
      });
    }
  }
  const text = await promptDialog({
    title,
    message: 'A reason is required before a lead can be moved to this stage.',
    label: 'Reason',
    placeholder: 'Why is this lead moving to this stage?',
    required: true,
    multiline: true,
    confirmText: 'Move lead',
  });
  return text ? { lost_reason: text } : null;
}
