import { NextResponse } from "next/server";
import { getStaff } from "@/lib/staff";
import { canPauseSession } from "@/lib/pauses";
import { control, isIeltsExam } from "@/lib/liveTest";

export const dynamic = "force-dynamic";

// POST { session, name, cls, action, skill?, minutes? } — one student of an
// IELTS exam link. action: pause | resume | unhold | reopen | collect.
// Teachers: only on the links given to them.
export async function POST(req) {
  const staff = await getStaff();
  if (!staff) return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const check = await canPauseSession(staff, (body.session || "").toString());
  if (check.error) return NextResponse.json({ error: check.error }, { status: check.status });
  if (!(await isIeltsExam(check.session))) return NextResponse.json({ error: "Chỉ dùng cho bài thi IELTS / Fly Up." }, { status: 400 });
  try {
    const by = staff.role === "admin" ? "Admin" : staff.name || staff.email || "GV";
    return NextResponse.json({ ok: true, ...(await control(check.session, body, by)) });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Không thực hiện được." }, { status: 400 });
  }
}
