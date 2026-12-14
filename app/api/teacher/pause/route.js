import { NextResponse } from "next/server";
import { getStaff } from "@/lib/staff";
import { setPause, openPauses, sessionPausable, canPauseSession, draftSkillOf } from "@/lib/pauses";

export const dynamic = "force-dynamic";

// GET  → students paused now on my links (warning banner on "Link được giao").
// POST { session, name, cls, on } → pause / allow to continue one student.
//      Teachers: only on the links given to them. Aptis exam links only.
export async function GET() {
  const staff = await getStaff();
  if (!staff) return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  const rows = await openPauses(staff.role === "admin" ? null : staff.teacherId).catch(() => []);
  return NextResponse.json({ rows });
}

export async function POST(req) {
  const staff = await getStaff();
  if (!staff) return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const check = await canPauseSession(staff, (body.session || "").toString());
  if (check.error) return NextResponse.json({ error: check.error }, { status: check.status });
  if (!(await sessionPausable(check.session))) return NextResponse.json({ error: "Chỉ tạm dừng được bài thi Aptis (Reading / Writing) ở chế độ thi." }, { status: 400 });
  try {
    if (body.on && (await draftSkillOf({ key: `s:${check.session.id}`, name: body.name, cls: body.cls })) === "listening") {
      return NextResponse.json({ error: `${body.name} đang làm Listening — không tạm dừng được. Dừng khi em sang Writing.` }, { status: 400 });
    }
    const by = staff.role === "admin" ? "Admin" : staff.name || staff.email || "GV";
    const pause = await setPause({ key: `s:${check.session.id}`, name: body.name, cls: body.cls, on: Boolean(body.on), by });
    return NextResponse.json({ ok: true, pause });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Không thực hiện được." }, { status: 400 });
  }
}
