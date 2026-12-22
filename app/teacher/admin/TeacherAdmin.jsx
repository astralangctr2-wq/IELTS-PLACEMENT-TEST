"use client";

import { useEffect, useState } from "react";

const when = (iso) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "chưa đăng nhập");

export default function TeacherAdmin({ initial }) {
  const [list, setList] = useState(initial);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null); // { id, name, roomSlug }
  const [shown, setShown] = useState(null); // { id, code } — a code just issued, shown once
  const [copied, setCopied] = useState("");
  // Set after mounting: the server does not know the address (avoids a
  // hydration mismatch).
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const post = async (body) => {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/admin/teachers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Lỗi.");
      setList(j.teachers);
      return true;
    } catch (e) { setErr(e.message); return false; } finally { setBusy(false); }
  };
  // Login code: issue (or replace) / revoke. The code comes back once.
  const issue = async (t) => {
    if (t.has_code && !window.confirm(`Cấp mã mới cho ${t.name || t.email}?\nMã cũ hết hiệu lực ngay và GV bị đăng xuất ở mọi máy đang dùng mã cũ.`)) return;
    setBusy(true); setErr(""); setCopied("");
    try {
      const res = await fetch("/api/admin/teachers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: t.id, action: "issueCode" }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Lỗi.");
      setList(j.teachers);
      setShown({ id: t.id, code: j.code });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const revoke = async (t) => {
    if (!window.confirm(`Thu hồi mã đăng nhập của ${t.name || t.email}?\nGV bị đăng xuất ở mọi máy đang dùng mã; vẫn đăng nhập bằng Google được (nếu đã dùng).`)) return;
    if (await post({ id: t.id, action: "revokeCode" })) setShown(null);
  };
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied(""); }
  };
  const message = (t, code) => `Chào ${t.name || "thầy/cô"}, thông tin đăng nhập trang giáo viên Astra:\n- Trang: ${origin}/teacher/login\n- Gmail: ${t.email}\n- Mã đăng nhập: ${code}\nVui lòng không chia sẻ mã và xoá tin nhắn này sau khi đăng nhập.`;

  const add = async (e) => {
    e.preventDefault();
    if (await post({ email, name })) { setEmail(""); setName(""); }
  };

  return (
    <div className="stack">
      <form className="card stack" onSubmit={add}>
        <p className="mono muted" style={{ fontSize: 12, margin: 0 }}>CẤP QUYỀN GIÁO VIÊN</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-start" }}>
          <input type="email" required placeholder="gmail của GV, vd lan.nguyen@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: "2 1 260px" }} />
          <input type="text" placeholder="Tên hiện trên phiếu, vd Ms Lan" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: "1 1 180px" }} />
          <button className="btn" disabled={busy || !email.trim()}>Thêm GV</button>
        </div>
        <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Thêm xong, bấm “Cấp mã” ở thẻ của GV rồi gửi mã riêng cho GV: GV đăng nhập ở trang Giáo viên bằng Gmail này + mã. Tên ở đây được in vào dòng “Teacher” của phiếu.</p>
        {err && <p className="accent" style={{ margin: 0 }}>{err}</p>}
      </form>

      {!list.length && <div className="card"><p className="muted" style={{ margin: 0 }}>Chưa có giáo viên nào.</p></div>}
      {list.map((t) => (
        <div key={t.id} className={`card gv-card ${t.active ? "" : "off"}`}>
          {edit?.id === t.id ? (
            <div className="stack" style={{ gap: 8 }}>
              <label className="sched-field">Tên<input type="text" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="sched-field">Link phòng thi: {origin}/p/<input type="text" value={edit.roomSlug} onChange={(e) => setEdit({ ...edit, roomSlug: e.target.value })} style={{ width: 160 }} /></label>
              <div className="row" style={{ gap: 6, width: "auto" }}>
                <button className="btn btn-sm" disabled={busy} onClick={async () => { if (await post({ id: t.id, name: edit.name, roomSlug: edit.roomSlug })) setEdit(null); }}>Lưu</button>
                <button className="btn-ghost btn-sm" onClick={() => setEdit(null)}>Huỷ</button>
              </div>
            </div>
          ) : (
            <div className="gv-row">
              <div>
                <b>{t.name || "(chưa đặt tên)"}</b> <span className="muted">· {t.email}</span>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {t.active ? "Đang hoạt động" : "Đã tắt quyền"} · {t.link_count} link · lần đăng nhập gần nhất: {when(t.last_login_at)}
                </div>
                <div style={{ fontSize: 12.5 }} className={t.has_code ? "" : "muted"}>🔑 {t.has_code ? `Có mã đăng nhập (cấp ${when(t.code_set_at)})` : "Chưa có mã đăng nhập — chỉ vào được bằng Google"}</div>
                {t.room_slug && <div className="mono" style={{ fontSize: 12.5 }}>🚪 {origin}/p/{t.room_slug}</div>}
              </div>
              <div className="row" style={{ gap: 6, width: "auto" }}>
                <button className="btn-ghost btn-sm" onClick={() => setEdit({ id: t.id, name: t.name || "", roomSlug: t.room_slug || "" })}>Sửa</button>
                <button className="btn-ghost btn-sm" disabled={busy || !t.active} onClick={() => issue(t)}>{t.has_code ? "Cấp mã mới" : "Cấp mã"}</button>
                {t.has_code && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => revoke(t)}>Thu hồi mã</button>}
                <button className="btn-ghost btn-sm" disabled={busy} onClick={() => post({ id: t.id, active: !t.active })}>{t.active ? "Tắt quyền" : "Bật lại"}</button>
              </div>
            </div>
          )}
          {shown?.id === t.id && (
            <div className="gv-code" role="status">
              <p style={{ margin: 0 }}>Mã đăng nhập của <b>{t.name || t.email}</b>:</p>
              <p className="gv-code-val mono">{shown.code}</p>
              <div className="row" style={{ gap: 6, width: "auto", justifyContent: "flex-start", flexWrap: "wrap" }}>
                <button className="btn btn-sm" onClick={() => copy(message(t, shown.code), "msg")}>{copied === "msg" ? "✓ Đã copy tin nhắn" : "Copy tin nhắn gửi GV"}</button>
                <button className="btn-ghost btn-sm" onClick={() => copy(shown.code, "code")}>{copied === "code" ? "✓ Đã copy mã" : "Copy mã"}</button>
                <button className="btn-ghost btn-sm" onClick={() => setShown(null)}>Đã gửi, ẩn mã</button>
              </div>
              <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Mã <b>chỉ hiện lần này</b> — web không lưu được để xem lại. Gửi bằng <b>tin nhắn riêng</b> (không gửi vào nhóm). GV đăng nhập ở trang Giáo viên bằng Gmail + mã. Quên mã thì bấm “Cấp mã mới”.</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
