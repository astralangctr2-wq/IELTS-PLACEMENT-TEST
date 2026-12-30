import { sql } from "./db";
import { sessionMode, ALL_SKILLS } from "./testSessions";
import { ensureDraftSchema, studentKeyOf, deleteDraft } from "./drafts";
import { ensurePauseSchema, setPause, cancelPause, cleanKey, cleanClass } from "./pauses";
import { getActiveContentWithAnswers } from "./activeContent";
import { createSubmission } from "./submitTest";

// Live control of an IELTS exam in progress (Aptis keeps its own, simpler
// pause in lib/pauses.js). The student's screen reports where it is every
// 5 seconds (syncStudent) and gets back what the teacher asked for:
//   pause   – at once on Reading / Writing / the waiting screen before
//             Listening; on Listening it becomes a "hold": it takes effect
//             when the student has finished the whole Listening part
//   reopen  – a submitted Reading / Grammar part is opened again
//   collect – the test is submitted as it is
// Kept in the test_pauses row of that link + student.

export const OFFLINE_MS = 75_000; // no sign of the student's computer for this long
const REOPENABLE = ["grammar", "reading"];

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await ensurePauseSchema();
      await ensureDraftSchema();
      await sql`ALTER TABLE test_pauses ADD COLUMN IF NOT EXISTS hold JSONB, ADD COLUMN IF NOT EXISTS reopen JSONB, ADD COLUMN IF NOT EXISTS collect JSONB`;
      await sql`ALTER TABLE test_drafts ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ`;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const idOf = ({ key, name, cls }) => ({ k: cleanKey(key), sk: studentKeyOf(name), ck: cleanClass(cls) });

export async function isIeltsExam(session) {
  if (!session || sessionMode(session) !== "exam") return false;
  if (!session.content_bank_id) return true;
  const { rows } = await sql`SELECT category FROM content_banks WHERE id = ${session.content_bank_id} LIMIT 1`;
  return rows[0]?.category !== "aptis";
}

async function controlOf(who) {
  const { k, sk, ck } = idOf(who);
  const { rows } = await sql`SELECT * FROM test_pauses WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck} LIMIT 1`;
  return rows[0] || null;
}
// field: hold | reopen | collect; value null clears it.
async function setControl(who, field, value) {
  const { k, sk, ck } = idOf(who);
  await sql`
    INSERT INTO test_pauses (draft_key, student_key, class_key, student_name)
    VALUES (${k}, ${sk}, ${ck}, ${(who.name || "").toString().trim().slice(0, 120)}) ON CONFLICT DO NOTHING`;
  const v = value ? JSON.stringify(value) : null;
  if (field === "hold") await sql`UPDATE test_pauses SET hold = ${v}::jsonb, updated_at = now() WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck}`;
  if (field === "reopen") await sql`UPDATE test_pauses SET reopen = ${v}::jsonb, updated_at = now() WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck}`;
  if (field === "collect") await sql`UPDATE test_pauses SET collect = ${v}::jsonb, updated_at = now() WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck}`;
}

// Student screen → server. state: grammar | reading | ready | listening |
// writing. later: a part follows Listening.
export async function syncStudent({ key, name, cls, state, later, attempt, ack, beat }) {
  const who = { key, name, cls };
  const { k, sk, ck } = idOf(who);
  if (!k || !sk) return {};
  await ensure();
  if (beat) await sql`UPDATE test_drafts SET seen_at = now() WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck}`;
  const c = await controlOf(who);
  if (!c) return { paused: false };
  let paused = Boolean(c.paused_at), hold = c.hold, reopen = c.reopen;
  if (reopen && ack && reopen.id === ack) { await setControl(who, "reopen", null); reopen = null; }
  if (paused && state === "listening") {
    // The teacher pressed pause just as the student went into Listening.
    await cancelPause(who);
    paused = false;
    if (later) { hold = { by: c.paused_by || "GV" }; await setControl(who, "hold", hold); }
  } else if (hold && state && state !== "listening") {
    await setControl(who, "hold", null);
    if (!paused) await setPause({ ...who, on: true, by: hold.by });
    hold = null;
    paused = true;
  }
  return {
    paused,
    hold: Boolean(hold),
    ...(reopen ? { reopen } : {}),
    ...(c.collect?.attempt && c.collect.attempt === attempt ? { collect: true } : {}),
  };
}

const stateOf = (d) => (d?.stage === "listening" ? (d.listenOpen ? "listening" : "ready") : d?.stage || "");
const seenOf = (r) => Math.max(new Date(r.updated_at).getTime(), r.seen_at ? new Date(r.seen_at).getTime() : 0);

// Teacher panel: one row per student who has not submitted yet.
export async function liveRows(session) {
  await ensure();
  const key = `s:${session.id}`;
  const { rows } = await sql`
    SELECT d.student_name, d.class_key, d.updated_at, d.seen_at,
           d.data->>'stage' AS stage, d.data->'listenOpen' AS listen_open, d.data->'locked' AS locked, d.data->'progress' AS progress,
           d.data->'listen' AS listen, d.data->>'attempt' AS attempt,
           p.paused_at, p.paused_by, p.total_ms, p.count, p.hold, p.reopen, p.collect
    FROM test_drafts d LEFT JOIN test_pauses p
      ON p.draft_key = d.draft_key AND p.student_key = d.student_key AND p.class_key = d.class_key
    WHERE d.draft_key = ${key} AND d.updated_at > now() - interval '3 days'
    ORDER BY d.student_name LIMIT 200`;
  const skills = ALL_SKILLS.filter((s) => (session.skills || []).includes(s));
  return rows.map((r) => ({
    student_name: r.student_name, class_key: r.class_key, updated_at: r.updated_at,
    skills, state: stateOf({ stage: r.stage, listenOpen: r.listen_open === true }),
    locked: r.locked || {}, progress: r.progress || {}, listen: r.listen || null,
    seenAt: new Date(seenOf(r)).toISOString(), offline: Date.now() - seenOf(r) > OFFLINE_MS,
    pause: { paused: Boolean(r.paused_at), pausedAt: r.paused_at ? new Date(r.paused_at).toISOString() : null, pausedBy: r.paused_by || "", totalMs: Number(r.total_ms) || 0, count: Number(r.count) || 0 },
    hold: Boolean(r.hold), reopening: r.reopen?.skill || null, collecting: Boolean(r.collect?.attempt && r.collect.attempt === r.attempt),
  }));
}

// The saved copy of an unfinished test, in the shape the test screen sends.
async function bodyFromDraft(session, row) {
  const d = row.data || {};
  const content = await getActiveContentWithAnswers(session.content_bank_id || null);
  const tasks = content.writing?.tasks || [];
  const w = d.writingAnswers || {};
  const writingText = tasks.length <= 1 ? w[0] || "" : tasks.map((_, i) => `TASK ${i + 1}\n${w[i] || ""}`).join("\n\n\n");
  const I = d.integrity && typeof d.integrity === "object" ? d.integrity : null;
  const at = seenOf(row);
  return {
    studentName: row.student_name,
    studentClass: row.class_key,
    targetBand: d.targetBand || "",
    sessionId: session.id,
    contentBankId: session.content_bank_id || null,
    skills: ALL_SKILLS.filter((s) => (session.skills || []).includes(s)),
    grammarAnswers: d.gAns || {}, readingAnswers: d.rAns || {}, listeningAnswers: d.lAns || {},
    writingText,
    highlights: Object.keys(d.highlights || {}).sort().map((k) => d.highlights[k]).filter((h) => h?.items?.length),
    integrity: I ? { ...I, events: [...(I.events || []).slice(0, 149), { t: Date.now(), type: "collected", skill: d.stage }], finishedAt: at } : null,
  };
}

// Teacher button on one student. Returns { ok, message }.
export async function control(session, { name, cls, action, skill, minutes }, by) {
  await ensure();
  const who = { key: `s:${session.id}`, name, cls };
  const { k, sk, ck } = idOf(who);
  const { rows } = await sql`SELECT * FROM test_drafts WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck} LIMIT 1`;
  const draft = rows[0];
  if (!draft) throw new Error(`${name} không còn bài đang làm (có thể vừa nộp).`);
  const state = stateOf(draft.data);
  const c = await controlOf(who);
  const skills = ALL_SKILLS.filter((s) => (session.skills || []).includes(s));

  if (action === "pause") {
    if (state !== "listening") { await setPause({ ...who, on: true, by }); return { message: `Đã tạm dừng ${name}.` }; }
    if (skills.indexOf("listening") === skills.length - 1) throw new Error(`${name} đang nghe và Listening là phần cuối — chờ em nộp bài.`);
    await setControl(who, "hold", { by, at: new Date().toISOString() });
    return { message: `${name} đang nghe — sẽ dừng sau khi nghe xong hết Listening.` };
  }
  if (action === "resume") { await setControl(who, "hold", null); await setPause({ ...who, on: false, by }); return { message: `Đã cho ${name} làm tiếp.` }; }
  if (action === "unhold") { await setControl(who, "hold", null); return { message: `Đã huỷ hẹn dừng ${name}.` }; }
  if (action === "reopen") {
    if (!REOPENABLE.includes(skill) || !draft.data?.locked?.[skill]) throw new Error("Phần này chưa nộp hoặc không mở lại được.");
    if (state === "listening") throw new Error(`${name} đang nghe — mở lại sau khi em nộp phần Listening.`);
    if (c?.paused_at) throw new Error(`${name} đang tạm dừng — cho làm tiếp trước rồi mở lại phần.`);
    const m = Math.max(1, Math.min(180, Math.round(Number(minutes)) || 1));
    await setControl(who, "reopen", { id: String(Date.now()), skill, minutes: m, by });
    return { message: `Đã mở lại phần cho ${name} (${m} phút).` };
  }
  if (action === "collect") {
    const attempt = draft.data?.attempt || null;
    if (attempt) await setControl(who, "collect", { attempt, by, at: new Date().toISOString() });
    if (attempt && Date.now() - seenOf(draft) <= OFFLINE_MS) return { message: `Đang thu bài của ${name} — máy của em tự nộp trong vài giây.` };
    const out = await createSubmission(await bodyFromDraft(session, draft)); // also removes the control row
    await deleteDraft(who);
    // If that computer comes back it stops too, instead of carrying on.
    if (attempt) await setControl(who, "collect", { attempt, by, at: new Date().toISOString() });
    return { message: `Đã thu bài của ${name} từ bản lưu trên hệ thống.`, id: out.id };
  }
  throw new Error("Thao tác không hợp lệ.");
}
