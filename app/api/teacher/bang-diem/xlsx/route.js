import { apiStaff } from "@/lib/staff";
import { buildClassScores } from "@/lib/classScores";
import { classScoresWorkbook } from "@/lib/classScoresXlsx";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET ?cls=FL4&banks=id1,id2 → the class score table as an Excel file.
export async function GET(req) {
  const { staff, error } = await apiStaff();
  if (error) return error;
  const u = new URL(req.url).searchParams;
  const cls = (u.get("cls") || "").toString();
  const banks = (u.get("banks") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 12);
  if (!cls || !banks.length) return new Response("Chọn lớp và đợt thi.", { status: 400 });
  const table = await buildClassScores(cls, banks, staff);
  const buf = await classScoresWorkbook(table);
  const name = `Bang diem ${cls}.xlsx`;
  return new Response(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(`Bảng điểm ${cls}.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}
