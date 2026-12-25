/**
 * A small window-event channel between the lesson tutor (components/v2/learn/tutor/tutor.tsx) and "Hey Coach"
 * (components/v2/learn/clarify). Same pattern as TUTOR_REVEAL_EVENT: no shared React tree is needed.
 *
 *   TUTOR_CONTROL_EVENT  Hey Coach -> tutor. { action: "pause" | "resume" }. The tutor sets `handled` on the detail
 *                        object synchronously when it acted, so Hey Coach only resumes a lesson it paused itself.
 *                        { action: "duck" | "unduck" }: lower the recorded voice while the learner talks over it, so
 *                        the mic hears them and not the tutor; then back to full volume.
 *   TUTOR_STATE_EVENT    tutor -> listeners. { phase, chapterId }: fired whenever either changes.
 */
export const TUTOR_CONTROL_EVENT = "lv2-tutor-control";
export const TUTOR_STATE_EVENT = "lv2-tutor-state";

export type TutorControlDetail = { action: "pause" | "resume" | "duck" | "unduck"; handled?: boolean };
export type TutorStateDetail = { phase: string; chapterId: string | null };

/** Asks the tutor to pause or resume. True when the tutor acted on it. */
export function controlTutor(action: TutorControlDetail["action"]): boolean {
  const detail: TutorControlDetail = { action };
  window.dispatchEvent(new CustomEvent<TutorControlDetail>(TUTOR_CONTROL_EVENT, { detail }));
  return detail.handled === true;
}
