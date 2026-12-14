// How a stored Writing text is cut up for display — shared by the
// teacher's grading screen (DocGrader) and the students' review link
// (chua-bai). The text itself is never changed: comments are character
// offsets into it, so every block keeps its exact characters.

export const countWords = (t) => (t && t.trim() ? t.trim().split(/\s+/).length : 0);

// IELTS: character ranges of each "TASK n" block (headings and blank
// edges excluded). One task = the whole text.
export function taskRanges(text, count) {
  const t = text || "";
  const heads = [...t.matchAll(/^TASK \d+\s*$/gm)];
  if (count <= 1 || heads.length < count) return [{ from: 0, to: t.length }];
  return heads.map((m, i) => {
    let from = m.index + m[0].length;
    let to = i + 1 < heads.length ? heads[i + 1].index : t.length;
    while (from < to && /\s/.test(t[from])) from++;
    while (to > from && /\s/.test(t[to - 1])) to--;
    return { from, to };
  });
}

// ---- Aptis: the combined text is "PART n" / "k. question" / answer lines,
// cut into blocks so the screen shows prompt → answer → prompt → answer,
// each answer with its word count. Word targets follow the real Aptis
// General writing test.
const APTIS_WORDS = {
  1: [{ min: 1, max: 5, label: "1–5" }],
  2: [{ min: 20, max: 30, label: "20–30" }],
  3: [{ min: 30, max: 40, label: "30–40" }],
  4: [{ min: 40, max: 60, label: "khoảng 50" }, { min: 120, max: 150, label: "120–150" }],
};
export const aptisTarget = (part, qi) => { const t = APTIS_WORDS[part]; return t ? t[Math.min(qi, t.length - 1)] : null; };
export const answerWords = (t) => countWords((t || "").replace(/\(chưa trả lời\)/g, ""));

export function aptisBlocks(text) {
  const t = text || "";
  const out = [];
  let part = 0, nextQ = 1, qi = -1, pos = 0;
  const push = (kind, from, to) => { if (to > from) out.push({ kind, from, to, part, qi }); };
  let cur = null; // start of the open answer block
  const lines = t.split("\n");
  lines.forEach((line, li) => {
    const from = pos, to = pos + line.length + (li < lines.length - 1 ? 1 : 0);
    pos = to;
    const ph = line.match(/^PART\s+(\d+)\s*$/i);
    const qh = !ph && part ? line.match(/^(\d+)\.\s/) : null;
    if (ph || (qh && Number(qh[1]) === nextQ)) {
      if (cur !== null) { push("a", cur, from); cur = null; }
      if (ph) { part = Number(ph[1]); nextQ = 1; qi = -1; push("part", from, to); cur = to; return; }
      qi = nextQ - 1; nextQ += 1;
      push("q", from, to); cur = to; return;
    }
    if (cur === null) cur = from;
  });
  if (cur !== null) push("a", cur, t.length);
  // A part with no numbered question keeps one free answer (qi 0).
  return out.map((b) => (b.kind === "a" && b.qi < 0 ? { ...b, qi: 0 } : b));
}

// Word-count label of one Aptis answer block.
export function aptisWordInfo(text, block) {
  const n = answerWords(text.slice(block.from, block.to));
  const tg = aptisTarget(block.part, block.qi);
  const ok = tg ? n >= tg.min && n <= tg.max : true;
  const label = !n ? "Chưa trả lời" : `${n} từ${tg ? ` · yêu cầu ${tg.label} ${ok ? "✓" : n < tg.min ? "⚠ thiếu" : "⚠ thừa"}` : ""}`;
  return { n, ok, label, cls: !n ? "empty" : ok ? "ok" : "warn" };
}

// End of a block without its trailing blank lines (kept in the text, not drawn).
export function trimEnd(text, from, to) {
  let end = to;
  while (end > from && /\s/.test(text[end - 1])) end--;
  return end;
}
