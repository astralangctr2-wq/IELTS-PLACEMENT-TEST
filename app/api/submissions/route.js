import { NextResponse } from "next/server";
import { createSubmission } from "@/lib/submitTest";

export async function POST(req) {
  return NextResponse.json(await createSubmission(await req.json()));
}
