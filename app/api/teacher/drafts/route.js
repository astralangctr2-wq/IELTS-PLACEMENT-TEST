import { NextResponse } from "next/server";
import { getStaff } from "@/lib/staff";
import { getSession } from "@/lib/testSessions";
import { listDrafts } from "@/lib/drafts";
import { isIeltsExam, liveRows } from "@/lib/liveTest";
import { pausesOfKey, pauseKeyOf, pauseWarnOf, sessionPausable } from "@/lib/pauses";

export const dynamic = "force-dynamic";

// Tests started on a link but not submitted yet (autosave rows). A teacher
// only for the links given to them. For one link, each row also carries
// its pause state, and the answer says whether the link can be paused
// (Aptis exam) and after how many minutes a pause is flagged.
export async function GET(req) {
  const staff = await getStaff();
  if (!staff) return NextResponse.json({ error: "Bạn cần đăng nhập với vai trò giáo viên." }, { status: 401 });
  const session = new URL(req.url).searchParams.get("session") || "";
  const s = session ? await getSession(session) : null;
  if (staff.role !== "admin") {
    if (!s || s.teacher_id !== staff.teacherId) return NextResponse.json({ error: "Link này không giao cho bạn." }, { status: 403 });
  }
  const rows = await listDrafts(session ? `s:${session}` : "");
  if (!s) return NextResponse.json({ rows });
  // IELTS exam: progress per part and the teacher's controls.
  if (await isIeltsExam(s).catch(() => false)) {
    return NextResponse.json({ kind: "ielts", rows: await liveRows(s), warnMin: pauseWarnOf(s), now: new Date().toISOString() });
  }
  const pausable = await sessionPausable(s).catch(() => false);
  const pauses = pausable ? await pausesOfKey(`s:${s.id}`).catch(() => ({})) : {};
  return NextResponse.json({
    rows: rows.map((r) => ({ ...r, pause: pauses[pauseKeyOf(r.student_name, r.class_key)] || null })),
    pausable,
    warnMin: pauseWarnOf(s),
    now: new Date().toISOString(),
  });
}
