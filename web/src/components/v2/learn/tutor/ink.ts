/**
 * Geometry for the tutor's pen: finds text on the page and turns its boxes
 * into strokes that look drawn by a person, not by a vector tool.
 *
 * The tells of a human circle, all reproduced here: it starts off-axis, runs
 * past where it began (overshoot), drifts inward so the ends don't meet, is
 * slightly tilted, and its radius wobbles at low frequency.
 */

export type Box = { x: number; y: number; w: number; h: number };

/** Seeded PRNG so a given mark looks the same if it is redrawn. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}

/** Catmull-Rom through points, emitted as a cubic Bezier path. */
export function smooth(pts: [number, number][]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

export function circlePath(b: Box, seed = 7): string {
  const r = rng(seed);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rx = b.w / 2 + 14 + r() * 6;
  const ry = b.h / 2 + 10 + r() * 5;
  const tilt = (-4 + r() * 5) * (Math.PI / 180);
  const start = -2.6 + r() * 0.5;
  const turns = 1.12 + r() * 0.08;
  const n = 34;
  const phase = r() * Math.PI * 2;
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + t * turns * Math.PI * 2;
    // Low-frequency wobble plus an inward drift over the overshoot.
    const wob =
      1 + 0.035 * Math.sin(3 * a + phase) + 0.02 * Math.sin(5 * a + phase * 2);
    const drift = 1 - Math.max(0, t - 0.85) * 0.35;
    const x = Math.cos(a) * rx * wob * drift;
    const y = Math.sin(a) * ry * wob * drift;
    pts.push([
      cx + x * Math.cos(tilt) - y * Math.sin(tilt),
      cy + x * Math.sin(tilt) + y * Math.cos(tilt),
    ]);
  }
  return smooth(pts);
}

/** An underline per line box, slightly rising, ending with a small flick. */
export function underlinePath(lines: Box[], seed = 11): string {
  const r = rng(seed);
  return lines
    .map((b) => {
      const y = b.y + b.h + 3;
      const x0 = b.x - 4;
      const x1 = b.x + b.w + 6;
      const pts: [number, number][] = [];
      const n = 8;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        pts.push([
          x0 + (x1 - x0) * t,
          y - t * 3 + Math.sin(t * Math.PI * 2 + r()) * 1.2,
        ]);
      }
      pts.push([x1 - 10, y + 4]);
      return smooth(pts);
    })
    .join(" ");
}

/** A highlighter stroke along each line; drawn thick and translucent. */
export function highlightPath(lines: Box[], seed = 5): string {
  const r = rng(seed);
  return lines
    .map((b) => {
      const y = b.y + b.h * 0.58;
      const pts: [number, number][] = [];
      const n = 6;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        pts.push([b.x - 3 + (b.w + 6) * t, y + (r() - 0.5) * 2 - t * 1.5]);
      }
      return smooth(pts);
    })
    .join(" ");
}

/** A loose rectangle: four strokes that overshoot their corners. */
export function boxPath(b: Box, seed = 3): string {
  const r = rng(seed);
  const p = 10;
  const j = () => (r() - 0.5) * 5;
  const x0 = b.x - p;
  const y0 = b.y - p;
  const x1 = b.x + b.w + p;
  const y1 = b.y + b.h + p;
  return [
    smooth([
      [x0 - 6, y0 + j()],
      [(x0 + x1) / 2, y0 - 2 + j()],
      [x1 + 8, y0 + j()],
    ]),
    smooth([
      [x1 + j(), y0 - 6],
      [x1 + 2 + j(), (y0 + y1) / 2],
      [x1 + j(), y1 + 8],
    ]),
    smooth([
      [x1 + 6, y1 + j()],
      [(x0 + x1) / 2, y1 + 2 + j()],
      [x0 - 8, y1 + j()],
    ]),
    smooth([
      [x0 + j(), y1 + 6],
      [x0 - 2 + j(), (y0 + y1) / 2],
      [x0 + j(), y0 - 4],
    ]),
  ].join(" ");
}

/** A curved arrow from a margin note to the mark. */
export function arrowPath(
  from: [number, number],
  to: [number, number],
): string {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const mx = (x0 + x1) / 2 + (y1 - y0) * 0.25;
  const my = (y0 + y1) / 2 - Math.abs(x1 - x0) * 0.18;
  const ang = Math.atan2(y1 - my, x1 - mx);
  const head = 11;
  const a1 = ang + Math.PI * 0.82;
  const a2 = ang - Math.PI * 0.82;
  return (
    `M${x0},${y0} Q${mx},${my} ${x1},${y1}` +
    ` M${x1 + Math.cos(a1) * head},${y1 + Math.sin(a1) * head} L${x1},${y1} L${x1 + Math.cos(a2) * head},${y1 + Math.sin(a2) * head}`
  );
}

/* ── Finding the target on the page ───────────────────────────────────── */

/**
 * Locate `text` inside `root`, even when it spans several text nodes (code
 * highlighted by Shiki is one span per token). Returns a live Range.
 *
 * With `from` (see searchAnchor), the first match at or after that point wins,
 * so a phrase the lesson uses more than once is marked where the lesson is up
 * to; with none there, the first match in `root`.
 */
export function findRange(
  root: Element,
  text: string,
  from?: Range | null,
): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let full = "";
  let fromRaw = -1;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (from && fromRaw < 0) {
      if (from.startContainer === t) fromRaw = full.length + from.startOffset;
      else if (from.comparePoint(t, 0) >= 0) fromRaw = full.length;
    }
    nodes.push(t);
    full += t.data;
  }
  // Whitespace runs collapse to one space, and curly quotes match straight
  // ones (one character each, so positions still map back).
  const quotes = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const norm = (s: string) => quotes(s.replace(/\s+/g, " "));
  // Build an index from normalised positions back to raw ones.
  const map: number[] = [];
  let flat = "";
  for (let i = 0; i < full.length; i++) {
    const ch = /\s/.test(full[i]) ? " " : quotes(full[i]);
    if (ch === " " && flat.endsWith(" ")) continue;
    flat += ch;
    map.push(i);
  }
  const needle = norm(text);
  const search = (start: number) => {
    const i = flat.indexOf(needle, start);
    return i >= 0 ? i : flat.toLowerCase().indexOf(needle.toLowerCase(), start);
  };
  let at = -1;
  if (fromRaw >= 0) {
    const fromFlat = map.findIndex((raw) => raw >= fromRaw);
    if (fromFlat >= 0) at = search(fromFlat);
  }
  if (at < 0) at = search(0);
  if (at < 0) return null;
  const startRaw = map[at];
  const endRaw = map[at + needle.length - 1] + 1;

  const range = document.createRange();
  let pos = 0;
  let started = false;
  for (const node of nodes) {
    const len = node.data.length;
    if (!started && startRaw < pos + len) {
      range.setStart(node, startRaw - pos);
      started = true;
    }
    if (started && endRaw <= pos + len) {
      range.setEnd(node, endRaw - pos);
      return range;
    }
    pos += len;
  }
  return null;
}

/**
 * Where findRange should start looking in `scope` for a step's phrase: the
 * Core concepts subsection the step teaches (its H3, named by a covered unit
 * id "<section>/<h3-id>"), or the previous mark in this scope when that is
 * further on within the same subsection (or there is no subsection). Null
 * means "from the top".
 */
export function searchAnchor(
  scope: Element,
  units: readonly string[] | undefined,
  last: Range | null | undefined,
): Range | null {
  const live = last && scope.contains(last.startContainer) ? last : null;
  const ids = (units ?? []).map((u) => u.split("/")[1]).filter(Boolean);
  const h3s = [...scope.querySelectorAll("h3[id]")];
  const h3 = h3s.find((h) => ids.includes(h.id));
  if (!h3) {
    if (!live) return null;
    const r = document.createRange();
    r.setStart(live.startContainer, live.startOffset);
    return r;
  }
  const next = h3s[h3s.indexOf(h3) + 1];
  if (live) {
    const afterH3 =
      h3.compareDocumentPosition(live.startContainer) &
      Node.DOCUMENT_POSITION_FOLLOWING;
    const beforeNext =
      !next ||
      next.compareDocumentPosition(live.startContainer) &
        Node.DOCUMENT_POSITION_PRECEDING;
    if (afterH3 && beforeNext) {
      const r = document.createRange();
      r.setStart(live.startContainer, live.startOffset);
      return r;
    }
  }
  const r = document.createRange();
  r.setStartBefore(h3);
  return r;
}

/** Open any collapsed <details> around `el` so its text can be shown. True if any opened. */
export function openAround(el: Element | null): boolean {
  let opened = false;
  for (
    let d = el?.closest("details");
    d;
    d = d.parentElement?.closest("details") ?? null
  ) {
    if (!d.open) {
      d.open = true;
      opened = true;
    }
  }
  return opened;
}

/* ── Margin notes that never cover the lesson ─────────────────────────── */

const overlaps = (a: Box, b: Box, pad: number) =>
  a.x < b.x + b.w + pad &&
  a.x + a.w + pad > b.x &&
  a.y < b.y + b.h + pad &&
  a.y + a.h + pad > b.y;

/**
 * What a margin note must not cover, near `around` (client coordinates): every
 * line of text, plus images, diagrams, code, tables and controls. Anything
 * marked data-tutor-ink (the tutor's own layer) is ignored.
 */
export function pageObstacles(
  root: Element,
  around: DOMRect,
  reach = 280,
): DOMRect[] {
  const top = around.top - reach;
  const bottom = around.bottom + reach;
  const out: DOMRect[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (
    let n = walker.nextNode() as Text | null;
    n;
    n = walker.nextNode() as Text | null
  ) {
    if (!n.data.trim()) continue;
    const parent = n.parentElement;
    if (!parent || parent.closest("[data-tutor-ink]")) continue;
    const pb = parent.getBoundingClientRect();
    if (pb.bottom < top || pb.top > bottom) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects())
      if (r.width > 0.5 && r.bottom >= top && r.top <= bottom) out.push(r);
  }
  for (const el of root.querySelectorAll(
    "img, svg, canvas, video, pre, table, button, input, .lv2-diagram, .lv2-code",
  )) {
    if (el.closest("[data-tutor-ink]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1 && r.bottom >= top && r.top <= bottom)
      out.push(r);
  }
  return out;
}

/**
 * Where to put a note of `size` beside `mark` so it covers nothing in
 * `obstacles` and stays inside `bounds` (all in the same coordinates). Scans
 * the free space around the mark and takes the nearest spot, preferring
 * above and beside over below. Null when there's no room close enough; the
 * caller then shows the note somewhere else (the tutor's board).
 */
export function placeNote(
  mark: Box,
  size: { w: number; h: number },
  obstacles: Box[],
  bounds: Box,
  { pad = 6, maxDistance = 200 } = {},
): { x: number; y: number } | null {
  const { w, h } = size;
  if (w > bounds.w || h > bounds.h) return null;
  // Only obstacles in the search window matter.
  const win: Box = {
    x: bounds.x,
    y: mark.y - maxDistance - h,
    w: bounds.w,
    h: mark.h + 2 * (maxDistance + h),
  };
  const near = obstacles.filter((o) => overlaps(o, win, pad));
  let best: { x: number; y: number } | null = null;
  let bestScore = Infinity;
  const y0 = Math.max(bounds.y, mark.y - maxDistance - h);
  const y1 = Math.min(bounds.y + bounds.h - h, mark.y + mark.h + maxDistance);
  const x1 = bounds.x + bounds.w - w;
  for (let y = y0; y <= y1; y += 4) {
    for (let x = bounds.x; x <= x1; x += 8) {
      const box = { x, y, w, h };
      if (near.some((o) => overlaps(box, o, pad))) continue;
      const dx = Math.max(mark.x - (x + w), 0, x - (mark.x + mark.w));
      const dy = Math.max(mark.y - (y + h), 0, y - (mark.y + mark.h));
      const below = y > mark.y + mark.h ? 12 : 0;
      const score = Math.hypot(dx, dy * 1.3) + below;
      if (score < bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best && bestScore <= maxDistance ? best : null;
}

/** The point on box `b` nearest to (x, y). */
export function nearestOn(b: Box, x: number, y: number): [number, number] {
  return [
    Math.min(Math.max(x, b.x), b.x + b.w),
    Math.min(Math.max(y, b.y), b.y + b.h),
  ];
}

/** Merge a range's client rects into one box per visual line. */
export function lineBoxes(range: Range): DOMRect[] {
  const rects = [...range.getClientRects()].filter(
    (r) => r.width > 1 && r.height > 1,
  );
  const lines: DOMRect[] = [];
  for (const r of rects) {
    const same = lines.find((l) => Math.abs(l.top - r.top) < r.height * 0.5);
    if (same) {
      const left = Math.min(same.left, r.left);
      const right = Math.max(same.right, r.right);
      const top = Math.min(same.top, r.top);
      const bottom = Math.max(same.bottom, r.bottom);
      lines[lines.indexOf(same)] = new DOMRect(
        left,
        top,
        right - left,
        bottom - top,
      );
    } else lines.push(r);
  }
  return lines;
}
