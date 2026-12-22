import { NextResponse } from "next/server";
import { apiStaff, scopeTeacher } from "@/lib/staff";
import { scoreClasses, buildClassScores } from "@/lib/classScores";

export const dynamic = "force-dynamic";

// Class score table. GET → classes with their IELTS tests (a teacher: only
// their own students). POST { cls, banks: [bankId…] } → the table.
export async function GET() {
  const { staff, error } = await apiStaff();
  if (error) return error;
  return NextResponse.json({ classes: await scoreClasses(scopeTeacher(staff)) });
}

export async function POST(req) {
  const { staff, error } = await apiStaff();
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const cls = (body.cls || "").toString();
  const banks = (Array.isArray(body.banks) ? body.banks : []).map(String).slice(0, 12);
  if (!cls || !banks.length) return NextResponse.json({ error: "Chọn lớp và ít nhất một đợt thi." }, { status: 400 });
  return NextResponse.json({ table: await buildClassScores(cls, banks, staff) });
}
