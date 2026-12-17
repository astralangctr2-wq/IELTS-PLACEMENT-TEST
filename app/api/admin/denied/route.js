import { NextResponse } from "next/server";
import { adminSignedIn, listDeniedLogins, clearDeniedLogins } from "@/lib/staff";

export const dynamic = "force-dynamic";

// Admin only: Google sign-ins refused because the Gmail is not a teacher.
// GET → the list; DELETE { email } → remove one, DELETE {} → clear all.
export async function GET() {
  if (!(await adminSignedIn())) return NextResponse.json({ error: "Chỉ admin." }, { status: 403 });
  return NextResponse.json({ rows: await listDeniedLogins() });
}

export async function DELETE(req) {
  if (!(await adminSignedIn())) return NextResponse.json({ error: "Chỉ admin." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  await clearDeniedLogins(body.email ? String(body.email) : null);
  return NextResponse.json({ rows: await listDeniedLogins() });
}
