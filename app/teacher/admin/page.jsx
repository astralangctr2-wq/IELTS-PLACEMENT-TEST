import { requireStaffPage, listTeachers, googleConfigured, listDeniedLogins } from "@/lib/staff";
import StaffNav from "../StaffNav";
import TeacherAdmin from "./TeacherAdmin";
import DeniedLogins from "./DeniedLogins";

export const dynamic = "force-dynamic";

// Admin: teacher accounts (Gmail), each with a fixed room link.
export default async function TeacherAdminPage() {
  const staff = await requireStaffPage({ admin: true });
  const teachers = await listTeachers();
  const denied = await listDeniedLogins().catch(() => []);
  return (
    <div className="wrap-wide">
      <StaffNav title="Giáo viên" count={teachers.filter((t) => t.active).length} subtitle="GV đăng nhập bằng Gmail được cấp ở đây; Gmail khác bị chặn và hiện ở “Đăng nhập bị từ chối”. (App Google còn ở chế độ Testing thì thêm cả vào Test users.) Tài khoản mật khẩu là Admin." />
      {!googleConfigured() && (
        <div className="card" style={{ borderColor: "var(--accent)" }}>
          <p style={{ margin: 0 }}>⚠ Máy chủ chưa cài <b>GOOGLE_CLIENT_ID</b> / <b>GOOGLE_CLIENT_SECRET</b> — GV chưa đăng nhập được. Làm theo phần “Đăng nhập Google” trong hướng dẫn cài đặt (khoảng 10 phút), rồi deploy lại.</p>
        </div>
      )}
      <TeacherAdmin initial={JSON.parse(JSON.stringify(teachers))} />
      <DeniedLogins initial={JSON.parse(JSON.stringify(denied))} />
    </div>
  );
}
