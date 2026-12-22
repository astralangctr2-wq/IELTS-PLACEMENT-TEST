import { NextResponse } from "next/server";
import { checkLoginCode, teacherCookie, logDeniedLogin } from "@/lib/staff";

export const dynamic = "force-dynamic";

// Teacher sign-in with Gmail + the login code the admin issued (no Google).
// Wrong tries: 5 per teacher lock the code for 15 minutes (lib/staff.js);
// on top of that, at most 10 tries a minute from one address (per server
// instance — a brake on guessing many Gmail accounts).
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 10;
}

export async function POST(req) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (tooMany(ip)) return NextResponse.json({ error: "Thử quá nhiều lần — đợi 1 phút rồi thử lại." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  const email = (body.email || "").toString().trim().toLowerCase().slice(0, 200);
  const code = (body.code || "").toString();
  if (!email || !code) return NextResponse.json({ error: "Nhập Gmail và mã đăng nhập." }, { status: 400 });
  const r = await checkLoginCode(email, code);
  if (!r.teacher) {
    await logDeniedLogin(email, "", r.reason);
    return NextResponse.json({ error: r.error }, { status: r.locked ? 423 : 401 });
  }
  const res = NextResponse.json({ ok: true });
  const c = teacherCookie(r.teacher.id, r.teacher.code_ver);
  res.cookies.set(c.name, c.value, c.options);
  return res;
}
