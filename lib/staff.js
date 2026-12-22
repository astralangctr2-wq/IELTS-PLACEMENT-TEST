import crypto from "crypto";
import { sql, ensureSchema } from "./db";
import { isValidSessionValue } from "./auth";

// Who is using the teacher area:
//   admin   — the existing password login (cookie "teacher_session"). Sees
//             and edits everything, creates the exam links, grants teacher
//             access to Gmail accounts.
//   teacher — signed in with a Gmail account the admin granted (with
//             Google, or with the Gmail + the login code the admin gave
//             them, see "login codes" below). Sees only
//             the links the admin gave them and the submissions of those
//             links; grades them and hands the result sheets in.
// Students never sign in: they type their name + class as before.

export const STAFF_COOKIE = "astra_staff";
const STAFF_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

const secret = () => process.env.SESSION_SECRET || "dev-only-insecure-secret";
const hmac = (s) => crypto.createHmac("sha256", secret()).update(s).digest("base64url");

export function signToken(data, maxAgeSec) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + maxAgeSec * 1000 })).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}

export function readToken(value) {
  if (!value || typeof value !== "string") return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  const expected = hmac(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof data.exp === "number" && data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

// cv: version of the teacher's login code when they signed in with it — a
// new code (or a revoked one) signs those sessions out. Google sign-ins
// carry none.
export const teacherCookie = (id, cv) => ({
  name: STAFF_COOKIE,
  value: signToken({ role: "teacher", id, ...(cv !== undefined ? { cv } : {}) }, STAFF_MAX_AGE),
  options: { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: STAFF_MAX_AGE },
});

// ------------------------------------------------------------ schema
let ready = null;
export function ensureStaffSchema() {
  if (!ready) ready = create().catch((e) => { ready = null; throw e; });
  return ready;
}
async function create() {
  await ensureSchema();
  await sql`
    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      room_slug TEXT UNIQUE,
      google_sub TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_login_at TIMESTAMPTZ
    )`;
  // Login codes (see "login codes"): only a salted scrypt hash is kept.
  await sql`ALTER TABLE teachers ADD COLUMN IF NOT EXISTS code_hash TEXT`;
  await sql`ALTER TABLE teachers ADD COLUMN IF NOT EXISTS code_set_at TIMESTAMPTZ`;
  await sql`ALTER TABLE teachers ADD COLUMN IF NOT EXISTS code_ver INT NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE teachers ADD COLUMN IF NOT EXISTS code_fails INT NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE teachers ADD COLUMN IF NOT EXISTS code_locked_until TIMESTAMPTZ`;
  // Things the admin should know about (a teacher handed sheets in): the
  // bell in the teacher area + push notifications.
  await sql`
    CREATE TABLE IF NOT EXISTS staff_events (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      teacher_id TEXT,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      seen_at TIMESTAMPTZ
    )`;
  // Google sign-ins refused because the Gmail is not (or no longer) a
  // teacher — one row per email, for the admin's "Đăng nhập bị từ chối".
  await sql`
    CREATE TABLE IF NOT EXISTS login_denied (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT 'none',
      count INT NOT NULL DEFAULT 0,
      first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      keys JSONB NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      teacher_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
}

const id8 = () => crypto.randomBytes(6).toString("base64url").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);

// ------------------------------------------------------------ teachers
export async function listTeachers() {
  await ensureStaffSchema();
  const { rows } = await sql`
    SELECT t.id, t.email, t.name, t.active, t.room_slug, t.created_at, t.last_login_at,
           (t.code_hash IS NOT NULL) AS has_code, t.code_set_at,
           (SELECT count(*)::int FROM test_sessions s WHERE s.teacher_id = t.id) AS link_count
    FROM teachers t ORDER BY t.active DESC, t.name, t.email`;
  return rows;
}

export async function getTeacher(id) {
  if (!id) return null;
  await ensureStaffSchema();
  const { rows } = await sql`SELECT * FROM teachers WHERE id = ${id} LIMIT 1`;
  return rows[0] || null;
}

export async function getTeacherByEmail(email) {
  await ensureStaffSchema();
  const { rows } = await sql`SELECT * FROM teachers WHERE email = ${(email || "").toString().trim().toLowerCase()} LIMIT 1`;
  return rows[0] || null;
}

// ------------------------------------------------------------ refused sign-ins
// reason: "none" = Gmail not in the list, "off" = teacher switched off,
// "code" = a teacher's Gmail with a wrong login code.
export async function logDeniedLogin(email, name, reason) {
  const e = (email || "").toString().trim().toLowerCase().slice(0, 200);
  if (!e) return;
  try {
    await ensureStaffSchema();
    await sql`
      INSERT INTO login_denied (email, name, reason, count, first_at, last_at)
      VALUES (${e}, ${(name || "").toString().slice(0, 120)}, ${["off", "code"].includes(reason) ? reason : "none"}, 1, now(), now())
      ON CONFLICT (email) DO UPDATE SET count = login_denied.count + 1, last_at = now(),
        reason = EXCLUDED.reason, name = COALESCE(NULLIF(EXCLUDED.name, ''), login_denied.name)`;
  } catch {}
}

// Last 90 days, newest first; emails that are an active teacher by now
// (access granted since) are left out.
export async function listDeniedLogins() {
  await ensureStaffSchema();
  const { rows } = await sql`
    SELECT d.* FROM login_denied d
    WHERE d.last_at > now() - interval '90 days'
      AND (d.reason = 'code' OR NOT EXISTS (SELECT 1 FROM teachers t WHERE t.email = d.email AND t.active))
    ORDER BY d.last_at DESC LIMIT 100`;
  return rows;
}

export async function clearDeniedLogins(email) {
  await ensureStaffSchema();
  if (email) await sql`DELETE FROM login_denied WHERE email = ${email.toString().trim().toLowerCase()}`;
  else await sql`DELETE FROM login_denied`;
}

export async function getTeacherByRoom(slug) {
  await ensureStaffSchema();
  const { rows } = await sql`SELECT * FROM teachers WHERE room_slug = ${cleanSlug(slug)} AND active LIMIT 1`;
  return rows[0] || null;
}

// "Nguyễn Thị Lan" / "lan.nguyen@gmail.com" → "lan", "lan2", …
export function cleanSlug(v) {
  return (v || "").toString().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
}
async function freeSlug(base, exceptId = null) {
  const root = cleanSlug(base) || "gv";
  for (let i = 0; i < 50; i++) {
    const slug = i ? `${root}${i + 1}` : root;
    const { rows } = await sql`SELECT id FROM teachers WHERE room_slug = ${slug} LIMIT 1`;
    if (!rows[0] || rows[0].id === exceptId) return slug;
  }
  return `${root}-${id8().toLowerCase()}`;
}
const defaultSlug = (name, email) => {
  const words = cleanSlug(name).split("-").filter(Boolean);
  return words.length ? words[words.length - 1] : (email || "").split("@")[0];
};

export async function addTeacher(email, name) {
  await ensureStaffSchema();
  const e = (email || "").toString().trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("Email không hợp lệ.");
  const n = (name || "").toString().trim().slice(0, 80);
  // Access given: earlier refused sign-ins of this Gmail are no longer news.
  await sql`DELETE FROM login_denied WHERE email = ${e}`;
  const { rows } = await sql`SELECT id FROM teachers WHERE email = ${e}`;
  if (rows[0]) {
    await sql`UPDATE teachers SET active = TRUE, name = COALESCE(NULLIF(${n}, ''), name) WHERE id = ${rows[0].id}`;
    return rows[0].id;
  }
  const id = id8();
  const slug = await freeSlug(defaultSlug(n, e));
  await sql`INSERT INTO teachers (id, email, name, room_slug) VALUES (${id}, ${e}, ${n}, ${slug})`;
  return id;
}

export async function updateTeacher(id, { name, active, roomSlug }) {
  await ensureStaffSchema();
  if (name !== undefined) await sql`UPDATE teachers SET name = ${(name || "").toString().trim().slice(0, 80)} WHERE id = ${id}`;
  if (active !== undefined) await sql`UPDATE teachers SET active = ${Boolean(active)} WHERE id = ${id}`;
  if (roomSlug !== undefined) {
    const want = cleanSlug(roomSlug);
    if (!want) throw new Error("Tên phòng thi chỉ gồm chữ không dấu, số và dấu gạch.");
    const slug = await freeSlug(want, id);
    if (slug !== want) throw new Error(`"${want}" đã có GV khác dùng.`);
    await sql`UPDATE teachers SET room_slug = ${slug} WHERE id = ${id}`;
  }
}

export async function touchTeacherLogin(id, sub, googleName) {
  await sql`UPDATE teachers SET last_login_at = now(), google_sub = COALESCE(google_sub, ${sub || null}),
    name = CASE WHEN name = '' THEN ${(googleName || "").slice(0, 80)} ELSE name END WHERE id = ${id}`;
}

export const teacherLabel = (t) => (t ? t.name || t.email : "");

// ------------------------------------------------------------ login codes
// Instead of Google, a teacher can sign in with their Gmail + a code the
// admin issues: 10 random characters (no look-alike 0/O, 1/I/L), shown to
// the admin once, kept only as a salted scrypt hash. A new code (or
// revoking it) ends every session opened with the old one. 5 wrong codes
// lock that teacher's code sign-in for 15 minutes.
const CODE_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN = 10;
export const CODE_MAX_FAILS = 5;
export const CODE_LOCK_MIN = 15;
export const cleanCode = (c) => (c || "").toString().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);
export const formatCode = (c) => cleanCode(c).replace(/^(.{4})(.{4})(.*)$/, "$1-$2-$3");
function hashCode(code, salt = crypto.randomBytes(16).toString("base64url")) {
  return `scrypt$${salt}$${crypto.scryptSync(cleanCode(code), salt, 32).toString("base64url")}`;
}
function codeMatches(code, stored) {
  const [kind, salt, hash] = (stored || "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const a = Buffer.from(crypto.scryptSync(cleanCode(code), salt, 32).toString("base64url"));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function issueLoginCode(id) {
  await ensureStaffSchema();
  let code = "";
  while (code.length < CODE_LEN) code += CODE_ABC[crypto.randomInt(CODE_ABC.length)];
  const { rowCount } = await sql`
    UPDATE teachers SET code_hash = ${hashCode(code)}, code_set_at = now(), code_ver = code_ver + 1,
      code_fails = 0, code_locked_until = NULL WHERE id = ${id}`;
  if (!rowCount) throw new Error("Không tìm thấy giáo viên.");
  return formatCode(code);
}

export async function revokeLoginCode(id) {
  await ensureStaffSchema();
  await sql`UPDATE teachers SET code_hash = NULL, code_set_at = NULL, code_ver = code_ver + 1, code_fails = 0, code_locked_until = NULL WHERE id = ${id}`;
}

// { teacher } on success; { error, locked? } otherwise (same wording for an
// unknown Gmail and a wrong code).
export async function checkLoginCode(email, code) {
  await ensureStaffSchema();
  const bad = { error: "Gmail hoặc mã đăng nhập không đúng." };
  const t = await getTeacherByEmail(email);
  if (!t || !t.code_hash) {
    // Same cost as a real check, so timing does not tell which Gmail exists.
    codeMatches(code, "scrypt$x$y");
    return { ...bad, reason: t && !t.active ? "off" : t ? "code" : "none" };
  }
  if (t.code_locked_until && new Date(t.code_locked_until) > new Date()) {
    return { error: `Nhập sai mã quá ${CODE_MAX_FAILS} lần — thử lại sau ${CODE_LOCK_MIN} phút hoặc nhờ admin cấp mã mới.`, locked: true, reason: "code" };
  }
  if (!codeMatches(code, t.code_hash)) {
    await sql`
      UPDATE teachers SET code_fails = code_fails + 1,
        code_locked_until = CASE WHEN code_fails + 1 >= ${CODE_MAX_FAILS} THEN now() + make_interval(mins => ${CODE_LOCK_MIN}) ELSE code_locked_until END
      WHERE id = ${t.id}`;
    return { ...bad, reason: "code" };
  }
  if (!t.active) return { ...bad, reason: "off" };
  await sql`UPDATE teachers SET code_fails = 0, code_locked_until = NULL, last_login_at = now() WHERE id = ${t.id}`;
  return { teacher: t };
}

// ------------------------------------------------------------ who is signed in
function cookieStore() {
  const { cookies } = require("next/headers");
  return cookies();
}

// { role: "admin" } | { role: "teacher", teacherId, email, name } | null
export async function getStaff() {
  const jar = cookieStore();
  if (isValidSessionValue(jar.get("teacher_session")?.value)) return { role: "admin" };
  const tok = readToken(jar.get(STAFF_COOKIE)?.value);
  if (tok?.role !== "teacher") return null;
  const t = await getTeacher(tok.id);
  if (!t || !t.active) return null;
  // Signed in with a login code that has since been replaced or revoked.
  if (tok.cv !== undefined && tok.cv !== t.code_ver) return null;
  return { role: "teacher", teacherId: t.id, email: t.email, name: teacherLabel(t), roomSlug: t.room_slug };
}

export const isAdmin = (staff) => staff?.role === "admin";
// null = everything (admin); otherwise the teacher's id.
export const scopeTeacher = (staff) => (staff?.role === "teacher" ? staff.teacherId : null);

// Server component pages: login screen for visitors, teacher home for a
// teacher opening an admin-only page.
export async function requireStaffPage({ admin = false } = {}) {
  const { redirect } = require("next/navigation");
  const staff = await getStaff();
  if (!staff) redirect("/teacher/login");
  if (admin && staff.role !== "admin") redirect("/teacher");
  return staff;
}

// API routes: { staff } or { error: NextResponse }.
export async function apiStaff({ admin = false } = {}) {
  const { NextResponse } = require("next/server");
  const staff = await getStaff();
  if (!staff) return { error: NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 }) };
  if (admin && staff.role !== "admin") return { error: NextResponse.json({ error: "Chỉ admin được làm việc này." }, { status: 403 }) };
  return { staff };
}

// May this staff member open / grade this submission? `row` comes from
// getSubmissionFull (eff_teacher_id = the teacher of the submission: set
// on it by the admin, else the teacher of its link).
export function staffOwns(staff, row) {
  if (!staff || !row) return false;
  if (staff.role === "admin") return true;
  return Boolean(row.eff_teacher_id) && row.eff_teacher_id === staff.teacherId;
}

// Of these submission ids, the ones this teacher has (admin: all).
export async function ownedIds(staff, ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!staff) return new Set();
  if (staff.role === "admin") return new Set(list);
  if (!list.length) return new Set();
  const { rows } = await sql`
    SELECT s.id FROM submissions s LEFT JOIN test_sessions ts ON ts.id = s.session_id
    WHERE s.id = ANY(${list}::text[]) AND COALESCE(s.teacher_id, ts.teacher_id) = ${staff.teacherId}`;
  return new Set(rows.map((r) => r.id));
}

// ------------------------------------------------------------ Google sign-in
// Plain OAuth 2.0 / OpenID Connect authorization-code flow (no extra
// library). The endpoints can be overridden only for automated tests.
export const GOOGLE_AUTH_URL = process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export function appOrigin(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = req.headers;
  const host = h.get("x-forwarded-host") || h.get("host");
  const proto = h.get("x-forwarded-proto") || (host?.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

// Admin password session (true / false) — for admin-only API routes.
export async function adminSignedIn() {
  return (await getStaff())?.role === "admin";
}
