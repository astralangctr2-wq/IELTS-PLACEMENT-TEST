"use client";

import { useState } from "react";

// "👀 Đang làm" for an IELTS / Fly Up exam link: progress of every part, lost
// connection, and the teacher's controls (pause, stop after Listening,
// reopen a submitted part, collect the test).

const NAME = { grammar: "Ngữ pháp", reading: "Reading", listening: "Listening", writing: "Writing" };
const mmss = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000)), h = Math.floor(t / 3600);
  const p = (x) => String(x).padStart(2, "0");
  return `${h ? `${h}:` : ""}${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
};
const hhmm = (v) => new Date(v).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

function partText(d, s) {
  const p = d.progress?.[s];
  const count = p ? (s === "writing" ? `${p[0]} từ` : `${p[0]}/${p[1]} câu`) : "";
  const lock = d.locked?.[s];
  if (lock) return `✓ nộp ${lock.at ? hhmm(lock.at) : ""}${lock.auto ? " (hết giờ)" : ""}${count ? ` · ${count}` : ""}`;
  if (s === "listening" && d.state === "ready") return "đang chờ bấm nghe";
  if (s !== d.state) return "chưa mở";
  if (s === "listening") {
    const L = d.listen || {};
    const a = L.phase === "done" ? "đã nghe xong" : L.total ? `đang nghe file ${Math.min(L.total, (L.pos || 0) + 1)}/${L.total}` : "đang nghe";
    return `${a} · ${count}`;
  }
  return `đang làm · ${count}`;
}

export default function LiveIelts({ sessionId, rows, warnMin, skew, reload, showDate }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const [picked, setPicked] = useState(() => new Set());
  const [ask, setAsk] = useState(null); // { k, action: "reopen" | "collect", skill, minutes }

  const keyOf = (d) => `${d.student_name}|${d.class_key}`;
  const now = Date.now() + skew;
  const act = async (list, action, extra = {}) => {
    setBusy(true);
    const out = [];
    let ok = true;
    for (const d of list) {
      try {
        const res = await fetch("/api/teacher/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: sessionId, name: d.student_name, cls: d.class_key, action, ...extra }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) { ok = false; out.push(j.error || "Không thực hiện được."); } else out.push(j.message);
      } catch { ok = false; out.push("Mất kết nối — thử lại."); }
    }
    setMsg({ ok, text: out.join(" ") });
    setAsk(null);
    setPicked(new Set());
    await reload();
    setBusy(false);
  };

  if (!rows.length) return <div className="sess-drafts">{msg && <p className={msg.ok ? "success" : "accent"} style={{ margin: 0 }}>{msg.text}</p>}<span className="muted">Không có ai đang làm dở (bài đã nộp không hiện ở đây).</span></div>;
  const chosen = rows.filter((d) => picked.has(keyOf(d)));
  const lost = rows.filter((d) => d.offline).length;

  return (
    <div className="sess-drafts live-takers">
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
        {rows.length} học viên đang làm{lost ? `, ${lost} em mất kết nối` : ""} (tự cập nhật 10 giây/lần). ⏸ dừng ngay ở Reading, Writing và màn hình chờ nghe; em đang nghe sẽ dừng sau khi nghe xong hết Listening.
      </p>
      {chosen.length > 0 && (
        <div className="row" style={{ gap: 6, justifyContent: "flex-start", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13 }}>Đã chọn {chosen.length} em:</span>
          <button className="btn btn-xs" disabled={busy} onClick={() => act(chosen.filter((d) => !d.pause.paused && !d.hold), "pause")}>⏸ Tạm dừng</button>
          <button className="btn-ghost btn-xs" disabled={busy} onClick={() => act(chosen.filter((d) => d.pause.paused || d.hold), "resume")}>▶ Cho làm tiếp</button>
          <button className="btn-ghost btn-xs" onClick={() => setPicked(new Set())}>Bỏ chọn</button>
        </div>
      )}
      {msg && <p className={msg.ok ? "success" : "accent"} style={{ margin: 0, fontSize: 13 }} role="status">{msg.text}</p>}
      {rows.map((d) => {
        const k = keyOf(d), p = d.pause;
        const pausedMs = p.paused ? now - Date.parse(p.pausedAt) : 0;
        const over = Boolean(warnMin && p.paused && pausedMs > warnMin * 60000);
        const last = d.skills[d.skills.length - 1];
        const reopenable = d.state !== "listening" && !p.paused && !d.reopening ? d.skills.filter((s) => ["grammar", "reading"].includes(s) && d.locked?.[s]) : [];
        return (
          <div key={k} className={`sess-draft-row live-row ${p.paused ? "paused" : ""} ${over || d.offline ? "over" : ""}`}>
            <div className="live-head">
              <input type="checkbox" checked={picked.has(k)} onChange={() => setPicked((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; })} aria-label={`Chọn ${d.student_name}`} />
              <b>{d.student_name}</b>
              <span className="muted">{d.class_key || "—"}</span>
              {d.offline
                ? <span className="pause-chip over" title="Máy tắt, mất mạng hoặc đã đóng trang. Bài đã lưu vẫn còn.">⚠ Mất kết nối {mmss(now - Date.parse(d.seenAt))}</span>
                : <span className="muted" style={{ fontSize: 12 }}>● đang kết nối</span>}
              {showDate && <span className="mono muted" style={{ fontSize: 12 }}>{new Date(d.updated_at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}</span>}
              {p.paused && <span className={`pause-chip ${over ? "over" : ""}`} title={`Dừng bởi ${p.pausedBy} lúc ${hhmm(p.pausedAt)}`}>⏸ Đang dừng {mmss(pausedMs)}{over ? ` · quá ${warnMin} phút` : ""}</span>}
              {d.hold && <span className="pause-chip">⏳ Đã hẹn dừng sau khi nghe xong</span>}
              {d.reopening && <span className="pause-chip">Đang mở lại {NAME[d.reopening]}…</span>}
              {d.collecting && <span className="pause-chip">Đang thu bài…</span>}
              {!p.paused && p.count > 0 && <span className="muted" style={{ fontSize: 12 }}>đã dừng {p.count} lần · {mmss(p.totalMs)}</span>}
            </div>
            <div className="live-parts">
              {d.skills.map((s) => <span key={s} className={`live-part ${d.locked?.[s] ? "done" : s === d.state || (s === "listening" && d.state === "ready") ? "on" : ""}`}><b>{NAME[s]}</b> {partText(d, s)}</span>)}
            </div>
            <div className="live-acts">
              {p.paused
                ? <button className="btn btn-xs" disabled={busy} onClick={() => act([d], "resume")}>▶ Cho làm tiếp</button>
                : d.hold
                  ? <button className="btn-ghost btn-xs" disabled={busy} onClick={() => act([d], "unhold")}>Huỷ hẹn dừng</button>
                  : d.state === "listening"
                    ? last === "listening"
                      ? <button className="btn-ghost btn-xs" disabled title="Listening là phần cuối — nghe xong nộp bài là đi được">Đang nghe phần cuối</button>
                      : <button className="btn-ghost btn-xs" disabled={busy} onClick={() => act([d], "pause")}>⏸ Dừng sau khi nghe xong</button>
                    : <button className="btn-ghost btn-xs" disabled={busy} onClick={() => act([d], "pause")}>⏸ Tạm dừng</button>}
              {reopenable.map((s) => <button key={s} className="btn-ghost btn-xs" disabled={busy} onClick={() => setAsk({ k, action: "reopen", skill: s, minutes: Math.max(1, Math.ceil((d.locked[s].left || 0) / 60000)) })}>↩ Mở lại {NAME[s]}</button>)}
              {!d.collecting && <button className="btn-ghost btn-xs" disabled={busy} onClick={() => setAsk({ k, action: "collect" })}>Thu bài</button>}
            </div>
            {ask?.k === k && (
              <div className="live-ask">
                {ask.action === "reopen" ? (
                  <>
                    <span>Mở lại {NAME[ask.skill]} cho <b>{d.student_name}</b> trong</span>
                    <input type="number" min={1} max={180} value={ask.minutes} onChange={(e) => setAsk({ ...ask, minutes: e.target.value })} style={{ width: 76 }} aria-label="Số phút" />
                    <span>phút{d.locked[ask.skill]?.left ? ` (lúc nộp còn ${mmss(d.locked[ask.skill].left)})` : ""}. Đồng hồ phần đang làm đứng lại.</span>
                    <button className="btn btn-xs" disabled={busy} onClick={() => act([d], "reopen", { skill: ask.skill, minutes: ask.minutes })}>Mở lại</button>
                  </>
                ) : (
                  <>
                    <span>Thu bài của <b>{d.student_name}</b>? {d.offline ? `Máy của em đang mất kết nối, web nộp bản lưu lúc ${hhmm(d.updated_at)}.` : "Bài được nộp ngay, em không làm tiếp được."}</span>
                    <button className="btn btn-xs" disabled={busy} onClick={() => act([d], "collect")}>Thu bài</button>
                  </>
                )}
                <button className="btn-ghost btn-xs" onClick={() => setAsk(null)}>Huỷ</button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
