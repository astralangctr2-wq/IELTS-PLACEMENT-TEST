"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import LiveIelts from "./LiveIelts";

// "👀 Đang làm" panel of one link: students who started and have not
// submitted yet (autosave rows), refreshed every 10 seconds. On Aptis exam
// links the teacher can pause a student's Reading / Writing (e.g. to take
// them out for the Speaking test) and let them continue later; a pause
// longer than the link's limit (set by the admin) is flagged in red.

const SKILL = { grammar: "Ngữ pháp", reading: "Reading", listening: "Listening", writing: "Writing", test: "đang làm" };
const mmss = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};
const hhmm = (iso) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

export default function LiveTakers({ sessionId, showDate = false }) {
  const [data, setData] = useState(null); // { rows, pausable, warnMin } | "error"
  const [busy, setBusy] = useState({});
  const [picked, setPicked] = useState(() => new Set());
  const [err, setErr] = useState("");
  const [, tick] = useState(0);
  const skew = useRef(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/drafts?session=${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      if (j.now) skew.current = Date.parse(j.now) - Date.now();
      setData({ kind: j.kind || null, rows: j.rows || [], pausable: Boolean(j.pausable), warnMin: j.warnMin || null });
    } catch { setData((d) => (d && d !== "error" ? d : "error")); }
  }, [sessionId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    const c = setInterval(() => tick((n) => n + 1), 1000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [load]);

  const keyOf = (d) => `${d.student_name}|${d.class_key}`;
  const act = async (list, on) => {
    setErr("");
    setBusy((b) => ({ ...b, ...Object.fromEntries(list.map((d) => [keyOf(d), true])) }));
    for (const d of list) {
      try {
        const res = await fetch("/api/teacher/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: sessionId, name: d.student_name, cls: d.class_key, on }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || "Không thực hiện được.");
      } catch (e) { setErr(e.message); }
    }
    setPicked(new Set());
    await load();
    setBusy({});
  };

  if (data === null) return <div className="sess-drafts"><span className="muted">Đang tải…</span></div>;
  if (data === "error") return <div className="sess-drafts"><span className="accent">Không tải được.</span></div>;
  const { rows, pausable, warnMin } = data;
  if (data.kind === "ielts") return <LiveIelts sessionId={sessionId} rows={rows} warnMin={warnMin} skew={skew.current} reload={load} showDate={showDate} />;
  if (!rows.length) return <div className="sess-drafts"><span className="muted">Không có ai đang làm dở (bài đã nộp không hiện ở đây).</span></div>;

  const now = Date.now() + skew.current;
  const pausedMs = (d) => (d.pause?.paused && d.pause.pausedAt ? now - Date.parse(d.pause.pausedAt) : 0);
  const over = (d) => Boolean(warnMin && d.pause?.paused && pausedMs(d) > warnMin * 60000);
  const pausedRows = rows.filter((d) => d.pause?.paused);
  const pickedRows = rows.filter((d) => picked.has(keyOf(d)));
  const togglePick = (d) => setPicked((s) => { const n = new Set(s); n.has(keyOf(d)) ? n.delete(keyOf(d)) : n.add(keyOf(d)); return n; });

  return (
    <div className="sess-drafts live-takers">
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
        {rows.length} học viên đang làm (tự cập nhật 10 giây/lần).
        {pausable ? ` ${pausedRows.length ? `${pausedRows.length} em đang tạm dừng. ` : ""}Bấm ⏸ để dừng bài Reading / Writing của em đó — đồng hồ của em đứng lại cho đến khi bạn cho làm tiếp. Em đang làm Listening thì không dừng được.` : ""}
        {pausable && warnMin ? ` Dừng quá ${warnMin} phút sẽ báo đỏ.` : ""}
      </p>
      {pausable && pickedRows.length > 0 && (
        <div className="row" style={{ gap: 6, justifyContent: "flex-start" }}>
          <span style={{ fontSize: 13 }}>Đã chọn {pickedRows.length} em:</span>
          <button className="btn btn-xs" onClick={() => act(pickedRows.filter((d) => !d.pause?.paused && (d.skill || d.stage) !== "listening"), true)}>⏸ Tạm dừng</button>
          <button className="btn-ghost btn-xs" onClick={() => act(pickedRows.filter((d) => d.pause?.paused), false)}>▶ Cho làm tiếp</button>
          <button className="btn-ghost btn-xs" onClick={() => setPicked(new Set())}>Bỏ chọn</button>
        </div>
      )}
      {err && <p className="accent" style={{ margin: 0, fontSize: 13 }}>{err}</p>}
      {rows.map((d) => {
        const k = keyOf(d);
        const p = d.pause;
        const sk = d.skill || d.stage;
        return (
          <div key={k} className={`sess-draft-row ${p?.paused ? "paused" : ""} ${over(d) ? "over" : ""}`}>
            {pausable && <input type="checkbox" checked={picked.has(k)} onChange={() => togglePick(d)} aria-label={`Chọn ${d.student_name}`} />}
            <b>{d.student_name}</b>
            <span className="muted">{d.class_key || "—"}</span>
            <span>{SKILL[sk] || sk || ""}</span>
            <span className="mono muted">lưu lúc {hhmm(d.updated_at)}{showDate ? ` · ${new Date(d.updated_at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}` : ""}</span>
            {pausable && (p?.paused ? (
              <>
                <span className={`pause-chip ${over(d) ? "over" : ""}`} title={p.pausedBy ? `Dừng bởi ${p.pausedBy} lúc ${hhmm(p.pausedAt)}` : ""}>
                  ⏸ Đang dừng {mmss(pausedMs(d))}{over(d) ? ` · quá ${warnMin} phút` : ""}
                </span>
                <button className="btn btn-xs" disabled={busy[k]} onClick={() => act([d], false)}>▶ Cho làm tiếp</button>
              </>
            ) : (
              <>
                {p?.count ? <span className="muted" style={{ fontSize: 12 }}>đã dừng {p.count} lần · {mmss(p.totalMs)}</span> : null}
                {sk === "listening"
                  ? <button className="btn-ghost btn-xs" disabled title="Listening không tạm dừng được (audio đang phát)">Đang nghe — không dừng được</button>
                  : <button className="btn-ghost btn-xs" disabled={busy[k]} onClick={() => act([d], true)}>⏸ Tạm dừng</button>}
              </>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// Banner on the teacher's links page: students paused right now on any of
// my links, red when longer than the link's limit. Polls every 20 seconds.
export function PauseAlerts() {
  const [rows, setRows] = useState([]);
  const [, tick] = useState(0);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch("/api/teacher/pause", { cache: "no-store" });
        const j = await res.json();
        if (!stop && res.ok) setRows(j.rows || []);
      } catch {}
    };
    load();
    const t = setInterval(load, 20000);
    const c = setInterval(() => tick((n) => n + 1), 1000);
    return () => { stop = true; clearInterval(t); clearInterval(c); };
  }, []);
  if (!rows.length) return null;
  const now = Date.now();
  const ms = (r) => now - Date.parse(r.pausedAt);
  const late = rows.filter((r) => r.warnMin && ms(r) > r.warnMin * 60000);
  return (
    <div className={`card pause-alert ${late.length ? "over" : ""}`} role="status">
      <p style={{ margin: 0 }}><b>{late.length ? `⚠ ${late.length} học viên tạm dừng quá giờ` : `⏸ ${rows.length} học viên đang tạm dừng`}</b> — bấm “👀 Đang làm” ở link tương ứng để cho làm tiếp.</p>
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {rows.map((r, i) => {
          const isLate = r.warnMin && ms(r) > r.warnMin * 60000;
          return <li key={i} className={isLate ? "accent" : ""}>{r.name} ({r.classKey || "—"}) · {r.sessionName} · dừng {mmss(ms(r))}{isLate ? ` — quá ${r.warnMin} phút` : ""}</li>;
        })}
      </ul>
    </div>
  );
}
