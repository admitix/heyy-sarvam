/**
 * Geometry that keeps the tutor's marks on their targets in a workspace whose panes scroll on their own
 * (tutor.tsx, practise pages only). Plain boxes `{ x, y, w, h }`; the DOM helpers take what they read as arguments, so
 * `npm run test:tutor-anchor` runs them in node. The anchor regression suite (scripts/journey/tutor-anchor-check.mjs)
 * runs this same file in the page, so it checks against the clip the tutor uses.
 */

/** The box around all `boxes` (the first one when there is one). Null for none. */
export function unionBox(boxes) {
  if (!boxes.length) return null;
  return boxes.reduce((a, b) => {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }, boxes[0]);
}

/** Where two boxes overlap, or null when they don't. */
export function intersectBox(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}

/** How much of `b` (0 to 1) lies inside `clip`. A box with no area counts as unseen. */
export function visibleFraction(b, clip) {
  if (!clip || !(b.w > 0) || !(b.h > 0)) return 0;
  const i = intersectBox(b, clip);
  return i ? (i.w * i.h) / (b.w * b.h) : 0;
}

const CLIPS = /^(auto|scroll|hidden|clip)$/;

/**
 * The ancestors of `el` that clip what they hold (a scrolling pane, an overflow-hidden card), nearest first. The
 * document's own scroller (<body>, <html>) is the viewport's job.
 */
export function clipAncestors(el, getStyle) {
  const out = [];
  for (let p = el?.parentElement; p && p.tagName !== "BODY" && p.tagName !== "HTML"; p = p.parentElement) {
    const s = getStyle(p);
    if (CLIPS.test(s.overflowX) || CLIPS.test(s.overflowY)) out.push(p);
  }
  return out;
}

/**
 * The part of the screen where content held by `ancestors` can show (client coordinates): the viewport below
 * `top` (a sticky top bar), cut down to the inside of every clipping ancestor (its padding box, without scrollbars).
 * Null when nothing of it shows.
 */
export function clipRect(ancestors, { w, h, top = 0 }) {
  let clip = { x: 0, y: top, w, h: h - top };
  for (const a of ancestors) {
    const r = a.getBoundingClientRect();
    const inner = {
      x: r.left + (a.clientLeft || 0),
      y: r.top + (a.clientTop || 0),
      w: a.clientWidth > 0 ? a.clientWidth : r.width,
      h: a.clientHeight > 0 ? a.clientHeight : r.height,
    };
    clip = intersectBox(clip, inner);
    if (!clip) return null;
  }
  return clip;
}

/**
 * How far the screen is covered from the top by sticky or fixed top bars (`headers`: their rects and positions).
 */
export function topReserve(headers) {
  let top = 0;
  for (const { rect, position } of headers)
    if ((position === "sticky" || position === "fixed") && rect.top <= 1 && rect.bottom > 0 && rect.height > 0 && rect.width > 0)
      top = Math.max(top, rect.bottom);
  return top;
}

/**
 * A CSS `inset()` that clips an element whose top-left corner sits at (`x`, `y`) to `clip` (same coordinates). The
 * insets are negative where the clip reaches beyond the element, so it only ever cuts at the clip's edges.
 */
export function insetFor(x, y, clip) {
  const px = (n) => `${Math.round(n * 10) / 10}px`;
  return `inset(${px(clip.y - y)} ${px(x - (clip.x + clip.w))} ${px(y - (clip.y + clip.h))} ${px(clip.x - x)})`;
}
