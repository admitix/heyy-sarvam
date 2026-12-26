/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The visuals a tutor plan may draw. The site's board (src/components/v2/learn/tutor/board.tsx) draws exactly what this
 * allows. The prompt pack describes the same types to the model (its tutor system prompt).
 */
export const TONES: string[] = ["ember", "volt", "pink", "violet", "ink", "muted", "good", "bad"];
export const ICONS: string[] = ["check", "cross", "warn", "dot", "arrow"];

/** Does `at` occur in `say`, starting and ending on word boundaries? */
export function atInSay(say: string, at: unknown): boolean {
  if (typeof at !== "string" || !at.trim()) return false;
  const s = say.toLowerCase();
  const a = (at as string).toLowerCase().trim();
  for (let i = s.indexOf(a); i >= 0; i = s.indexOf(a, i + 1)) {
    const before = i === 0 ? " " : s[i - 1];
    const after = s[i + a.length] ?? " ";
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
  }
  return false;
}

/** Word-boundary position of `at` in `say`, or -1. */
export function atPos(say: string, at: unknown): number {
  const s = say.toLowerCase();
  const a = String(at).toLowerCase().trim();
  for (let i = s.indexOf(a); i >= 0; i = s.indexOf(a, i + 1)) {
    const before = i === 0 ? " " : s[i - 1];
    const after = s[i + a.length] ?? " ";
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return i;
  }
  return -1;
}

/** Returns a list of problems with one visual. `where` prefixes each message. */
export function checkVisual(v: any, say: string, where: string): string[] {
  const errs: string[] = [];
  const err = (m: string) => errs.push(`${where}: visual ${m}`);
  if (!v || typeof v !== "object") return [`${where}: visual must be an object or "keep"`];

  const str = (val: any, name: string, max: number, { optional = false } = {}) => {
    if (val === undefined && optional) return;
    if (typeof val !== "string" || !val.trim()) return err(`${name} must be a non-empty string`);
    if (val.length > max) err(`${name} is ${val.length} chars, max ${max}: "${val.slice(0, 40)}"`);
  };
  const num = (val: any, name: string, { min = -Infinity, max = Infinity, int = false, exclusiveMin = false } = {}) => {
    if (typeof val !== "number" || !Number.isFinite(val)) return err(`${name} must be a number`);
    if (int && !Number.isInteger(val)) err(`${name} must be a whole number`);
    if (exclusiveMin ? val <= min : val < min) err(`${name} must be ${exclusiveMin ? ">" : ">="} ${min}`);
    if (val > max) err(`${name} must be <= ${max}`);
  };
  const arr = (val: any, name: string, min: number, max: number) => {
    if (!Array.isArray(val)) {
      err(`${name} must be an array`);
      return false;
    }
    if (val.length < min || val.length > max) err(`${name} has ${val.length} entries, needs ${min}-${max}`);
    return true;
  };
  const tone = (val: any, name: string) => {
    if (val !== undefined && !TONES.includes(val)) err(`${name} "${val}" is not a tone (${TONES.join(", ")})`);
  };
  const at = (val: any, name: string) => {
    if (val === undefined) return;
    if (!atInSay(say, val)) err(`${name} "${val}" is not words from this step's "say"`);
  };

  str(v.title, "title", 44);
  str(v.caption, "caption", 70, { optional: true });

  switch (v.type) {
    case "distribution": {
      str(v.context, "context", 60, { optional: true });
      if (arr(v.items, "items", 2, 6)) {
        v.items.forEach((it: any, i: number) => {
          str(it?.label, `items[${i}].label`, 18);
          num(it?.p, `items[${i}].p`, { min: 0, max: 1, exclusiveMin: true });
        });
        const sum = v.items.reduce((s: number, it: any) => s + (Number(it?.p) || 0), 0);
        if (sum > 1.0001) err(`items probabilities sum to ${sum.toFixed(3)}, more than 1`);
      }
      if (v.temps !== undefined && arr(v.temps, "temps", 1, 4))
        v.temps.forEach((t: any, i: number) => {
          num(t?.t, `temps[${i}].t`, { min: 0, max: 3 });
          at(t?.at, `temps[${i}].at`);
        });
      if (v.pick !== undefined) {
        str(v.pick?.label, "pick.label", 18);
        if (Array.isArray(v.items) && !v.items.some((it: any) => it?.label === v.pick?.label))
          err(`pick.label "${v.pick?.label}" is not one of the items`);
        at(v.pick?.at, "pick.at");
      }
      break;
    }
    case "tokens":
      str(v.unit, "unit", 10, { optional: true });
      if (arr(v.rows, "rows", 1, 5))
        v.rows.forEach((r: any, i: number) => {
          str(r?.label, `rows[${i}].label`, 24);
          num(r?.count, `rows[${i}].count`, { min: 0, int: true, exclusiveMin: true });
          if (r?.pieces !== undefined && arr(r.pieces, `rows[${i}].pieces`, 1, 14))
            r.pieces.forEach((p: any, j: number) => {
              if (typeof p !== "string" || !p.length) err(`rows[${i}].pieces[${j}] must be a non-empty string`);
              else if (p.length > 14) err(`rows[${i}].pieces[${j}] is ${p.length} chars, max 14`);
            });
          tone(r?.tone, `rows[${i}].tone`);
          at(r?.at, `rows[${i}].at`);
        });
      break;
    case "flow":
      if (arr(v.nodes, "nodes", 2, 6))
        v.nodes.forEach((n: any, i: number) => {
          str(n?.label, `nodes[${i}].label`, 26);
          str(n?.sub, `nodes[${i}].sub`, 40, { optional: true });
          tone(n?.tone, `nodes[${i}].tone`);
          at(n?.at, `nodes[${i}].at`);
        });
      if (v.loop !== undefined) {
        const n = Array.isArray(v.nodes) ? v.nodes.length : 0;
        num(v.loop?.from, "loop.from", { min: 0, max: n - 1, int: true });
        num(v.loop?.to, "loop.to", { min: 0, max: n - 1, int: true });
        if (v.loop?.to > v.loop?.from) err("loop.to must be at or above loop.from (it loops back up)");
        str(v.loop?.label, "loop.label", 24);
        at(v.loop?.at, "loop.at");
      }
      break;
    case "stack":
      str(v.unit, "unit", 6);
      if (arr(v.rows, "rows", 1, 4))
        v.rows.forEach((r: any, i: number) => {
          str(r?.label, `rows[${i}].label`, 22);
          if (arr(r?.segments, `rows[${i}].segments`, 1, 5))
            r.segments.forEach((s: any, j: number) => {
              str(s?.label, `rows[${i}].segments[${j}].label`, 18);
              num(s?.value, `rows[${i}].segments[${j}].value`, { min: 0, exclusiveMin: true });
              tone(s?.tone, `rows[${i}].segments[${j}].tone`);
              at(s?.at, `rows[${i}].segments[${j}].at`);
            });
        });
      break;
    case "window":
      num(v.capacity, "capacity", { min: 0, exclusiveMin: true });
      str(v.unit, "unit", 10, { optional: true });
      if (arr(v.blocks, "blocks", 1, 7))
        v.blocks.forEach((b: any, i: number) => {
          str(b?.label, `blocks[${i}].label`, 22);
          num(b?.size, `blocks[${i}].size`, { min: 0, exclusiveMin: true });
          tone(b?.tone, `blocks[${i}].tone`);
          at(b?.at, `blocks[${i}].at`);
        });
      break;
    case "curve":
      str(v.x, "x", 26);
      str(v.y, "y", 26);
      if (arr(v.points, "points", 3, 24)) v.points.forEach((p: any, i: number) => num(p, `points[${i}]`, { min: 0, max: 1 }));
      at(v.at, "at");
      if (v.marks !== undefined && arr(v.marks, "marks", 1, 4))
        v.marks.forEach((m: any, i: number) => {
          num(m?.x, `marks[${i}].x`, { min: 0, max: 1 });
          str(m?.label, `marks[${i}].label`, 22);
          at(m?.at, `marks[${i}].at`);
        });
      break;
    case "compare":
      for (const side of ["left", "right"]) {
        const s = (v as any)[side];
        if (!s || typeof s !== "object") {
          err(`${side} is required`);
          continue;
        }
        str(s.title, `${side}.title`, 22);
        if (arr(s.items, `${side}.items`, 1, 5)) s.items.forEach((t: any, i: number) => str(t, `${side}.items[${i}]`, 60));
        tone(s.tone, `${side}.tone`);
        at(s.at, `${side}.at`);
      }
      break;
    case "list":
      if (v.ordered !== undefined && typeof v.ordered !== "boolean") err("ordered must be true or false");
      if (arr(v.items, "items", 1, 7))
        v.items.forEach((it: any, i: number) => {
          str(it?.text, `items[${i}].text`, 70);
          str(it?.sub, `items[${i}].sub`, 70, { optional: true });
          if (it?.icon !== undefined && !ICONS.includes(it.icon)) err(`items[${i}].icon "${it.icon}" is not one of ${ICONS.join(", ")}`);
          at(it?.at, `items[${i}].at`);
        });
      break;
    case "stat":
      if (arr(v.stats, "stats", 1, 3))
        v.stats.forEach((s: any, i: number) => {
          str(s?.value, `stats[${i}].value`, 14);
          str(s?.label, `stats[${i}].label`, 40);
          tone(s?.tone, `stats[${i}].tone`);
          at(s?.at, `stats[${i}].at`);
        });
      break;
    case "formula":
      if (arr(v.terms, "terms", 2, 6))
        v.terms.forEach((t: any, i: number) => {
          str(t?.text, `terms[${i}].text`, 30);
          str(t?.op, `terms[${i}].op`, 3, { optional: true });
          str(t?.note, `terms[${i}].note`, 22, { optional: true });
          tone(t?.tone, `terms[${i}].tone`);
          at(t?.at, `terms[${i}].at`);
        });
      if (v.brace !== undefined) {
        const n = Array.isArray(v.terms) ? v.terms.length : 0;
        num(v.brace?.from, "brace.from", { min: 0, max: n - 1, int: true });
        num(v.brace?.to, "brace.to", { min: 0, max: n - 1, int: true });
        if (v.brace?.to < v.brace?.from) err("brace.to must be >= brace.from");
        str(v.brace?.label, "brace.label", 18);
        at(v.brace?.at, "brace.at");
      }
      break;
    case "branch":
      str(v.root, "root", 24);
      if (arr(v.branches, "branches", 2, 7))
        v.branches.forEach((b: any, i: number) => {
          str(b?.when, `branches[${i}].when`, 30);
          str(b?.then, `branches[${i}].then`, 48);
          tone(b?.tone, `branches[${i}].tone`);
          at(b?.at, `branches[${i}].at`);
        });
      break;
    case "quote":
      if (arr(v.lines, "lines", 1, 4))
        v.lines.forEach((l: any, i: number) => {
          str(l?.who, `lines[${i}].who`, 18);
          str(l?.text, `lines[${i}].text`, 160);
          if (l?.side !== undefined && l.side !== "left" && l.side !== "right") err(`lines[${i}].side must be "left" or "right"`);
          at(l?.at, `lines[${i}].at`);
        });
      break;
    default:
      err(`type "${v.type}" is unknown`);
  }
  return errs;
}
