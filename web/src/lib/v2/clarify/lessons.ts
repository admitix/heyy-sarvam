/** Hey Coach shows on every lesson with a tutor plan. NEXT_PUBLIC_CLARIFY=off hides it everywhere. */
export const clarifyOn = (lessonKey: string) => process.env.NEXT_PUBLIC_CLARIFY !== "off" && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(lessonKey);
