/**
 * UI flags. They use the `lv2ui-` prefix, outside the `lv2-*` progress keys, so they are never synced to an account
 * or exported with a learner's record. Most are session-only; a lab's step checklist is kept in localStorage, in this
 * browser only.
 */

/** The page /start's plan opened, for the one-time "Stage 1 started" chip there (journey-bar.tsx). */
export const STARTED_KEY = "lv2ui-started-at";

/** The desktop sidebar is collapsed (shell.tsx). localStorage, this browser only. */
export const SIDEBAR_KEY = "lv2ui-sidebar-collapsed";
/** The learner said "Not now" to the Hey Coach mic prompt (clarify/mic-prompt.tsx). Session only. */
export const MIC_PROMPT_KEY = "lv2ui-hc-mic-prompt";
/** "Not now" to the voice setup prompt shown once the mic is on (clarify/mic-prompt.tsx). Session only. */
export const VOICE_PROMPT_KEY = "lv2ui-hc-voice-prompt";
/* The voice profile itself is lv2ui-hc-voice (lib/v2/clarify/wake/voice-profile.ts), kept in this browser only. */
/** A lab's Task tab checklist: the step ids the learner ticked (task-panel.tsx). A learner aid, not progress. */
export const labStepsKey = (slug: string) => `lv2ui-lab-steps-${slug}`;
