import { NextResponse } from "next/server";
import { getPause, cancelPause, PAUSABLE_SKILLS } from "@/lib/pauses";

export const dynamic = "force-dynamic";

// Student screen, every few seconds during an Aptis exam: has the teacher
// paused my test? (No login — same identification as the autosave: test
// link + name + class.) Only the yes / no is returned. A pause that finds
// the student on Listening (not pausable) is dropped at once.
export async function GET(req) {
  const u = new URL(req.url).searchParams;
  try {
    const who = { key: u.get("key"), name: u.get("name"), cls: u.get("cls") };
    const p = await getPause(who);
    const skill = u.get("skill") || "";
    if (p?.paused && skill && !PAUSABLE_SKILLS.includes(skill)) {
      await cancelPause(who);
      return NextResponse.json({ paused: false }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ paused: Boolean(p?.paused) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ paused: false, error: true }, { status: 200 });
  }
}
