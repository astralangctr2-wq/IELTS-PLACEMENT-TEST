import { requireStaffPage, scopeTeacher } from "@/lib/staff";
import { scoreClasses } from "@/lib/classScores";
import StaffNav from "../StaffNav";
import ClassScores from "./ClassScores";

export const dynamic = "force-dynamic";

// Class score table over several tests (Mid-term, Final…) of an IELTS /
// Fly Up class, built from the result sheets, exported to Excel.
export default async function ClassScoresPage() {
  const staff = await requireStaffPage();
  const classes = await scoreClasses(scopeTeacher(staff));
  return (
    <div className="wrap-wide">
      <StaffNav title="Bảng điểm lớp" subtitle="Tổng hợp số câu đúng và band 4 kỹ năng của cả lớp qua các đợt thi (IELTS / Fly Up), lấy từ phiếu kết quả. Làm sau khi đã xong phiếu của từng học viên." />
      <ClassScores classes={JSON.parse(JSON.stringify(classes))} />
    </div>
  );
}
