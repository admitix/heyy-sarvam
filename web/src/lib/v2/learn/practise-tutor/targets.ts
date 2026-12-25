/** Practice items the tutor can teach, and the event that asks a page to reveal a target inside tabs or folds. */
export type PractiseTarget = { surface: string; slug: string };
export const TUTOR_REVEAL_EVENT = "lv2-tutor-reveal";
export type TutorRevealDetail = { selector: string };
