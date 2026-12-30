"use client";

// Anything unexpected on a test screen: the answers are autosaved, so say
// so and offer the way back instead of a blank error page.
export default function TestError() {
  return (
    <div className="wrap">
      <div className="card card-strong ready-card">
        <h2>Màn hình gặp lỗi</h2>
        <p>Bài làm của bạn <b>đã được lưu tự động</b>. Bấm nút dưới, rồi chọn “Tiếp tục bài làm”.</p>
        <button type="button" className="btn" onClick={() => window.location.reload()}>Tải lại bài thi</button>
        <p className="muted" style={{ fontSize: 13 }}>Nếu vẫn lỗi, báo giáo viên.</p>
      </div>
    </div>
  );
}
