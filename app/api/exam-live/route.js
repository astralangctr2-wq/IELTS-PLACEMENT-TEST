import { NextResponse } from "next/server";
import { syncStudent } from "@/lib/liveTest";

export const dynamic = "force-dynamic";

// Student screen of an IELTS exam, every 5 seconds: where I am → what the
// teacher asked for. No login: identified like the autosave (link + name +
// class). Only the student's own controls are returned.
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(await syncStudent(body), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: true }, { status: 503 });
  }
}
