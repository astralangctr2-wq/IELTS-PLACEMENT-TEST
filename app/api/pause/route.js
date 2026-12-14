import { NextResponse } from "next/server";
import { getPause } from "@/lib/pauses";

export const dynamic = "force-dynamic";

// Student screen, every few seconds during an Aptis exam: has the teacher
// paused my test? (No login — same identification as the autosave: test
// link + name + class.) Only the yes / no is returned.
export async function GET(req) {
  const u = new URL(req.url).searchParams;
  try {
    const p = await getPause({ key: u.get("key"), name: u.get("name"), cls: u.get("cls") });
    return NextResponse.json({ paused: Boolean(p?.paused) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ paused: false, error: true }, { status: 200 });
  }
}
