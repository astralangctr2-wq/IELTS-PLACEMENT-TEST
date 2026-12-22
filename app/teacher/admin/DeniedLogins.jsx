"use client";

import { useState } from "react";

// Admin: Gmail accounts that tried "Đăng nhập bằng Google" on the teacher
// page but are not (or no longer) teachers. A real teacher who was
// forgotten can be given access from here in one click.
const when = (iso) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const REASON = { none: "chưa được cấp quyền", off: "đã bị tắt quyền", code: "GV có quyền nhưng nhập sai mã đăng nhập" };

export default function DeniedLogins({ initial }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const remove = async (email) => {
    if (!email && !window.confirm("Xoá toàn bộ danh sách đăng nhập bị từ chối?")) return;
    setBusy(email || "*"); setErr("");
    try {
      const res = await fetch("/api/admin/denied", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(email ? { email } : {}) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Lỗi.");
      setRows(j.rows);
    } catch (e) { setErr(e.message); }
    setBusy("");
  };
  const grant = async (r) => {
    const name = window.prompt(`Cấp quyền giáo viên cho ${r.email}?\nTên hiện trên phiếu (vd Ms Lan):`, r.name || "");
    if (name === null) return;
    setBusy(r.email); setErr("");
    try {
      const res = await fetch("/api/admin/teachers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: r.email, name }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Lỗi.");
      window.location.reload();
    } catch (e) { setErr(e.message); setBusy(""); }
  };

  return (
    <div className="card stack denied-card">
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <p className="mono muted" style={{ fontSize: 12, margin: 0 }}>ĐĂNG NHẬP BỊ TỪ CHỐI{rows.length ? ` · ${rows.length} email` : ""}</p>
        {rows.length > 0 && <button type="button" className="btn-ghost btn-xs" disabled={Boolean(busy)} onClick={() => remove(null)}>Xoá hết</button>}
      </div>
      <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Lần đăng nhập ở trang giáo viên bị chặn (bằng Google hoặc Gmail + mã) — 90 ngày gần nhất: Gmail không có trong danh sách, đã bị tắt quyền, hoặc nhập sai mã. Những người này không vào được web. Là GV thật bị quên thì bấm “Cấp quyền”; GV quên mã thì cấp mã mới ở thẻ của GV.</p>
      {err && <p className="accent" style={{ margin: 0 }}>{err}</p>}
      {!rows.length ? <p className="muted" style={{ margin: 0 }}>Chưa có ai bị từ chối.</p> : (
        <div className="denied-list">
          {rows.map((r) => (
            <div key={r.email} className="denied-row">
              <div>
                <b>{r.email}</b>{r.name ? <span className="muted"> · {r.name}</span> : null}
                <div className="muted" style={{ fontSize: 12.5 }}>{REASON[r.reason] || REASON.none} · {r.count} lần · gần nhất {when(r.last_at)}{r.count > 1 ? ` · lần đầu ${when(r.first_at)}` : ""}</div>
              </div>
              <div className="row" style={{ gap: 6, width: "auto" }}>
                {r.reason !== "code" && <button type="button" className={r.reason === "off" ? "btn-ghost btn-xs" : "btn btn-xs"} disabled={Boolean(busy)} onClick={() => grant(r)}>{r.reason === "off" ? "Bật lại quyền" : "Cấp quyền"}</button>}
                <button type="button" className="btn-ghost btn-xs" disabled={Boolean(busy)} onClick={() => remove(r.email)}>Bỏ qua</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
