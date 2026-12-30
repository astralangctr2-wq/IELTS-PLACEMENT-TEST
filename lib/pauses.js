import { sql, ensureSchema } from "./db";
import { studentKeyOf } from "./drafts";
import { getSession, sessionMode } from "./testSessions";

// Teacher pause of one student's Aptis test (Reading / Writing), e.g. to
// take the student out for the Speaking test in the same lesson. One row
// per test link + student (the same key as the autosave draft). The
// student's screen asks /api/pause every few seconds; the countdown stops
// on the student's computer from the moment the pause shows until the
// student presses "Làm tiếp" after the teacher allowed it. The row is
// removed when the test is submitted and its history is kept with the
// submission (integrity.pauses).

export const cleanKey = (k) => (k || "").toString().replace(/[^A-Za-z0-9_:-]/g, "").slice(0, 80);
export const cleanClass = (c) => (c || "").toString().toUpperCase().replace(/[\s_.-]+/g, "").slice(0, 40);
export const PAUSABLE_SKILLS = ["reading", "writing"];

let ready = null;
export function ensurePauseSchema() {
  if (!ready) {
    ready = (async () => {
      await ensureSchema();
      await sql`
        CREATE TABLE IF NOT EXISTS test_pauses (
          draft_key TEXT NOT NULL,
          student_key TEXT NOT NULL,
          class_key TEXT NOT NULL DEFAULT '',
          student_name TEXT NOT NULL,
          paused_at TIMESTAMPTZ,
          paused_by TEXT,
          total_ms BIGINT NOT NULL DEFAULT 0,
          count INT NOT NULL DEFAULT 0,
          log JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (draft_key, student_key, class_key)
        )`;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const row = (r) => r && {
  name: r.student_name,
  classKey: r.class_key,
  paused: Boolean(r.paused_at),
  pausedAt: r.paused_at ? new Date(r.paused_at).toISOString() : null,
  pausedBy: r.paused_by || "",
  totalMs: Number(r.total_ms) || 0,
  count: Number(r.count) || 0,
};

// Minutes after which a pause is flagged to the teacher (set by the admin
// on the link; kept inside the time_limits JSON like "survey").
export const pauseWarnOf = (session) => {
  const n = Number(session?.time_limits?.pauseWarnMin);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

// Only Aptis links in exam mode have a countdown to stop.
export async function sessionPausable(session) {
  if (!session || sessionMode(session) !== "exam" || !session.content_bank_id) return false;
  const skills = Array.isArray(session.skills) ? session.skills : [];
  if (!skills.some((s) => PAUSABLE_SKILLS.includes(s))) return false;
  const { rows } = await sql`SELECT category FROM content_banks WHERE id = ${session.content_bank_id} LIMIT 1`;
  return rows[0]?.category === "aptis";
}

// Student side: is my test paused right now?
export async function getPause({ key, name, cls }) {
  const k = cleanKey(key), sk = studentKeyOf(name);
  if (!k || !sk) return null;
  await ensurePauseSchema();
  const { rows } = await sql`SELECT * FROM test_pauses WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${cleanClass(cls)} LIMIT 1`;
  return row(rows[0]);
}

// Teacher side: pause (on = true) or allow to continue (on = false).
export async function setPause({ key, name, cls, on, by }) {
  const k = cleanKey(key), sk = studentKeyOf(name), ck = cleanClass(cls);
  if (!k || !sk) throw new Error("Thiếu thông tin học viên.");
  await ensurePauseSchema();
  const who = (by || "").toString().slice(0, 80);
  if (on) {
    const entry = JSON.stringify([{ a: "pause", at: new Date().toISOString(), by: who }]);
    await sql`
      INSERT INTO test_pauses (draft_key, student_key, class_key, student_name, paused_at, paused_by, count, log, updated_at)
      VALUES (${k}, ${sk}, ${ck}, ${(name || "").toString().trim().slice(0, 120)}, now(), ${who}, 1, ${entry}::jsonb, now())
      ON CONFLICT (draft_key, student_key, class_key) DO UPDATE SET
        paused_at = now(), paused_by = EXCLUDED.paused_by, count = test_pauses.count + 1,
        log = test_pauses.log || EXCLUDED.log, updated_at = now()
      WHERE test_pauses.paused_at IS NULL`;
  } else {
    await sql`
      UPDATE test_pauses SET
        total_ms = total_ms + GREATEST(0, (EXTRACT(EPOCH FROM (now() - paused_at)) * 1000)::bigint),
        log = log || jsonb_build_array(jsonb_build_object('a', 'resume', 'at', now(), 'by', ${who}::text,
                'ms', GREATEST(0, (EXTRACT(EPOCH FROM (now() - paused_at)) * 1000)::bigint))),
        paused_at = NULL, updated_at = now()
      WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${ck} AND paused_at IS NOT NULL`;
  }
  return getPause({ key, name, cls });
}

// A pause that reached a student who is on Listening (which cannot be
// paused) is dropped, not kept for later: it would otherwise stop the
// student as soon as they reach Writing.
export async function cancelPause({ key, name, cls }) {
  const k = cleanKey(key), sk = studentKeyOf(name);
  if (!k || !sk) return;
  await ensurePauseSchema();
  await sql`
    UPDATE test_pauses SET paused_at = NULL, count = GREATEST(0, count - 1),
      log = log || jsonb_build_array(jsonb_build_object('a', 'cancel', 'at', now())), updated_at = now()
    WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${cleanClass(cls)} AND paused_at IS NOT NULL`;
}

// Skill the student was on at their last autosave (null when unknown).
export async function draftSkillOf({ key, name, cls }) {
  const k = cleanKey(key), sk = studentKeyOf(name);
  if (!k || !sk) return null;
  try {
    const { rows } = await sql`SELECT data->>'skill' AS skill FROM test_drafts WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${cleanClass(cls)} LIMIT 1`;
    return rows[0]?.skill || null;
  } catch { return null; }
}

// Pauses on one link, by "student_key|class_key".
export async function pausesOfKey(key) {
  const k = cleanKey(key);
  if (!k) return {};
  await ensurePauseSchema();
  const { rows } = await sql`SELECT * FROM test_pauses WHERE draft_key = ${k} AND updated_at > now() - interval '3 days'`;
  const out = {};
  for (const r of rows) out[`${r.student_key}|${r.class_key}`] = row(r);
  return out;
}
export const pauseKeyOf = (name, cls) => `${studentKeyOf(name)}|${cleanClass(cls)}`;

// Students paused right now on the links of one teacher (null = all links,
// for the admin) — for the warning on the teacher's links page.
export async function openPauses(teacherId) {
  await ensurePauseSchema();
  const { rows } = await sql`
    SELECT p.*, s.id AS session_id, s.name AS session_name, s.time_limits
    FROM test_pauses p JOIN test_sessions s ON p.draft_key = 's:' || s.id
    WHERE p.paused_at IS NOT NULL AND p.paused_at > now() - interval '1 day'
      AND (${teacherId}::text IS NULL OR s.teacher_id = ${teacherId})
    ORDER BY p.paused_at`;
  return rows.map((r) => ({ ...row(r), sessionId: r.session_id, sessionName: r.session_name, warnMin: pauseWarnOf(r) }));
}

// On submit: the pause history goes with the submission; the row is removed.
export async function takePauses({ key, name, cls }) {
  const k = cleanKey(key), sk = studentKeyOf(name);
  if (!k || !sk) return null;
  try {
    await ensurePauseSchema();
    const { rows } = await sql`DELETE FROM test_pauses WHERE draft_key = ${k} AND student_key = ${sk} AND class_key = ${cleanClass(cls)} RETURNING *`;
    const r = rows[0];
    if (!r || !Number(r.count)) return null;
    const open = r.paused_at ? Math.max(0, Date.now() - new Date(r.paused_at).getTime()) : 0;
    const log = (Array.isArray(r.log) ? r.log : []).filter((e) => e?.a !== "cancel").slice(0, 40).map((e) => ({
      a: e?.a === "resume" ? "resume" : "pause",
      at: String(e?.at || "").slice(0, 40),
      by: String(e?.by || "").slice(0, 80),
      ...(Number(e?.ms) ? { ms: Math.round(Number(e.ms)) } : {}),
    }));
    return { count: Number(r.count), totalSec: Math.round((Number(r.total_ms) + open) / 1000), log };
  } catch {
    return null;
  }
}

export async function canPauseSession(staff, sessionId) {
  const s = sessionId ? await getSession(sessionId) : null;
  if (!s) return { error: "Không tìm thấy link.", status: 404 };
  if (staff.role !== "admin" && s.teacher_id !== staff.teacherId) return { error: "Link này không giao cho bạn.", status: 403 };
  return { session: s };
}
