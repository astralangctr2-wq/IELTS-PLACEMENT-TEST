import { sql } from "./db";
import { sheetsForClass } from "./sheetData";
import { missingFields } from "./sheetText";
import { ownedIds } from "./staff";

// Class score table ("Bảng điểm lớp") over several tests of one IELTS /
// Fly Up class, e.g. Mid-term + Final: per student and test, the number of
// correct answers (Listening, Reading — and Grammar when the test has it)
// and the bands of the four skills. Everything comes from the students'
// result sheets (merged sittings, answers the teacher re-marked, the
// Writing grade, the Speaking band typed on the sheet), so the table always
// agrees with the sheets. Meant for after the sheets are done: the sheets
// still incomplete are listed.

// IELTS raw score → band, out of 40 (other totals are scaled to 40 first).
// Listening and Academic Reading tables.
const LISTENING = [[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5], [16, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [2, 1.5], [1, 1], [0, 0]];
const READING = [[39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [2, 1.5], [1, 1], [0, 0]];
export function ieltsBand(skill, correct, total) {
  if (!Number.isFinite(correct) || !(total > 0)) return null;
  const raw = Math.round((correct / total) * 40);
  const table = skill === "listening" ? LISTENING : READING;
  return (table.find(([min]) => raw >= min) || [0, 0])[1];
}

const fold = (n) => (n || "").toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const num = (v) => {
  const s = (v ?? "").toString().trim().replace(",", ".");
  return s !== "" && Number.isFinite(Number(s)) ? Number(s) : null;
};
const TITLE = { midterm: "MID-TERM TEST", final: "FINAL TEST", placement: "PLACEMENT TEST" };

// Classes with IELTS tests (a teacher: only the submissions of their own
// links), each with its tests in date order.
export async function scoreClasses(tid = null) {
  const { rows } = await sql`
    SELECT o.class_name, o.content_bank_id AS bank_id, max(o.bank_name) AS bank_name, max(b.category) AS category,
           min(o.created_at) AS first_at, count(DISTINCT o.student_key)::int AS students
    FROM submission_overview_v1 o LEFT JOIN content_banks b ON b.id = o.content_bank_id
    WHERE o.exam_type = 'ielts' AND o.content_bank_id IS NOT NULL AND COALESCE(o.class_name, '') <> ''
      AND (${tid}::text IS NULL OR o.teacher_id = ${tid})
    GROUP BY o.class_name, o.content_bank_id
    ORDER BY o.class_name, min(o.created_at)`;
  const out = {};
  for (const r of rows) {
    (out[r.class_name] ||= []).push({
      bankId: r.bank_id, bankName: r.bank_name || "", category: r.category || "other",
      firstAt: new Date(r.first_at).toISOString(), students: r.students,
    });
  }
  return out;
}

// The table: { title, tests, rows, incomplete }.
//   tests[i]: { bankId, title, bankName, max: { listening, reading, grammar }, hasGrammar }
//   rows[j]:  { name, cells: { [bankId]: cell | null } }  (null = no data on the web)
//   cell:     { sheetId, correct: { listening, reading, grammar }, band: { listening, reading, writing, speaking },
//               writingPending, done, missing: [labels] }
export async function buildClassScores(cls, bankIds, staff) {
  const available = (await scoreClasses(staff.role === "admin" ? null : staff.teacherId))[cls] || [];
  const tests = available.filter((t) => bankIds.includes(t.bankId));
  const students = new Map(); // fold(name) → { name, cells }
  const levels = {};
  const outTests = [];
  for (const t of tests) {
    let sheets = await sheetsForClass(cls, t.bankId);
    if (staff.role !== "admin") {
      const mine = await ownedIds(staff, sheets.flatMap((x) => x.data.parts.map((p) => p.id)));
      sheets = sheets.filter((x) => x.data.parts.some((p) => mine.has(p.id)));
    }
    const titles = {};
    const max = { listening: 0, reading: 0, grammar: 0 };
    for (const { data, initial } of sheets) {
      const has = (k) => data.skills.includes(k);
      const correct = {};
      for (const k of ["listening", "reading", "grammar"]) {
        correct[k] = has(k) ? data[k][0] : null;
        if (has(k)) max[k] = Math.max(max[k], data[k][1] || 0);
      }
      const writingPending = has("writing") && !data.graded;
      const cell = {
        sheetId: data.id,
        correct,
        total: { listening: has("listening") ? data.listening[1] : null, reading: has("reading") ? data.reading[1] : null, grammar: has("grammar") ? data.grammar[1] : null },
        band: {
          listening: has("listening") ? ieltsBand("listening", data.listening[0], data.listening[1]) : null,
          reading: has("reading") ? ieltsBand("reading", data.reading[0], data.reading[1]) : null,
          writing: has("writing") && data.graded && Number.isFinite(Number(data.writingBand)) && data.writingBand !== null ? Number(data.writingBand) : null,
          speaking: num(initial.speaking),
        },
        writingPending,
        missing: [...(writingPending ? ["Writing chưa chấm"] : []), ...missingFields(initial, data.skills, { writingReady: false }).map((m) => m.label)],
      };
      cell.done = cell.missing.length === 0;
      const key = fold(data.name);
      if (!students.has(key)) students.set(key, { name: data.name, cells: {} });
      students.get(key).cells[t.bankId] = cell;
      const tt = (initial.testTitle || "").trim();
      if (tt) titles[tt] = (titles[tt] || 0) + 1;
      const lv = (initial.level || "").trim();
      if (lv) levels[lv] = (levels[lv] || 0) + 1;
    }
    const top = Object.entries(titles).sort((a, b) => b[1] - a[1])[0]?.[0];
    outTests.push({ bankId: t.bankId, bankName: t.bankName, title: top || TITLE[t.category] || t.bankName.toLocaleUpperCase("vi"), max, hasGrammar: max.grammar > 0 });
  }
  const rows = [...students.values()].map((s) => ({ ...s, cells: Object.fromEntries(outTests.map((t) => [t.bankId, s.cells[t.bankId] || null])) }))
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const incomplete = [];
  for (const r of rows) for (const t of outTests) {
    const c = r.cells[t.bankId];
    if (c && !c.done) incomplete.push({ name: r.name, test: t.title, sheetId: c.sheetId, missing: c.missing });
  }
  const level = Object.entries(levels).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return {
    className: cls,
    title: `KẾT QUẢ BÀI KIỂM TRA TOÀN KHOÁ ${(level || cls).toLocaleUpperCase("vi")}`,
    tests: outTests,
    rows,
    incomplete,
  };
}
