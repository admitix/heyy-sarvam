/**
 * The motion vocabulary, mirrored by the --lv2-dur-* and --lv2-ease-* variables in
 * app/(site)/v2.css so CSS keyframes and Motion agree. Durations are in seconds, as Motion takes them.
 */
export const dur = { instant: 0.12, fast: 0.2, base: 0.32, slow: 0.6, celebrate: 1.2 } as const;

export const ease = {
  out: [0.2, 0.8, 0.2, 1] as [number, number, number, number],
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
};

export const spring = {
  /** Buttons and markers. */
  snappy: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 },
  /** Cards, layout and pills. */
  gentle: { type: "spring", stiffness: 220, damping: 26 },
  /** Stickers stamping in. */
  bouncy: { type: "spring", stiffness: 380, damping: 14 },
} as const;

/** Per-child delays, capped so a long list never waits: the 12th child onwards gets no extra delay. */
export const stagger = { list: 0.04, section: 0.08, max: 12 } as const;
export const delay = (i: number, step: number = stagger.list) => Math.min(i, stagger.max) * step;

export const distance = { rise: 12, step: 24 } as const;
