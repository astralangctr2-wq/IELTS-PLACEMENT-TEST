"use client";

import { useMemo, useState } from "react";

// Pick a class and its tests → the score table as it will be exported,
// the sheets still incomplete (with links), then the Excel file.
const SK = { listening: "Listening", reading: "Reading", grammar: "Grammar", writing: "Writing", speaking: "Speaking" };
const BAND_COLS = ["listening", "reading", "writing", "speaking"];
const countCols = (t) => ["listening", "reading", ...(t.hasGrammar ? ["grammar"] : [])];
const countHeader = (t) => {
  const m = [t.max.listening, t.max.reading].filter(Boolean);
  return `SỐ CÂU ĐÚNG${m.length && m.every((x) => x === m[0]) ? `/${m[0]}` : ""}`;
};
const date = (iso) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
const band = (v) => (v === null || v === undefined ? null : Number(v) % 1 ? Number(v).toFixed(1) : String(v));

export default function ClassScores({ classes }) {
  const names = useMemo(() => Object.keys(classes).sort((a, b) => a.localeCompare(b, "vi")), [classes]);
  const [cls, setCls] = useState(names[0] || "");
  const defaults = (c) => {
    const list = classes[c] || [];
    const big = list.filter((t) => ["midterm", "final"].includes(t.category)).map((t) => t.bankId);
    return new Set(big.length ? big : list.map((t) => t.bankId));
  };
  const [picked, setPicked] = useState(() => defaults(names[0] || ""));
  const [table, setTable] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const tests = classes[cls] || [];
  const chooseClass = (c) => { setCls(c); setPicked(defaults(c)); setTable(null); setErr(""); };
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ordered = tests.filter((t) => picked.has(t.bankId)).map((t) => t.bankId);

  const build = async () => {
    setBusy(true); setErr(""); setTable(null);
    try {
      const res = await fetch("/api/teacher/bang-diem", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cls, banks: ordered }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Không tạo được bảng.");
      setTable(j.table);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const xlsxHref = `/api/teacher/bang-diem/xlsx?cls=${encodeURIComponent(cls)}&banks=${encodeURIComponent(ordered.join(","))}`;

  if (!names.length) return <div className="card"><p className="muted" style={{ margin: 0 }}>Chưa có lớp nào có bài thi IELTS / Fly Up trên web.</p></div>;

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row" style={{ gap: 10, justifyContent: "flex-start", flexWrap: "wrap" }}>
          <label className="sched-field">Lớp
            <select value={cls} onChange={(e) => chooseClass(e.target.value)}>
              {names.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <div>
          <p className="mono muted" style={{ fontSize: 12, margin: "0 0 6px" }}>ĐỢT THI ĐƯA VÀO BẢNG (theo thứ tự ngày thi)</p>
          <div className="cs-tests">
            {tests.map((t) => (
              <label key={t.bankId} className={`cs-test ${picked.has(t.bankId) ? "on" : ""}`}>
                <input type="checkbox" checked={picked.has(t.bankId)} onChange={() => toggle(t.bankId)} />
                <span><b>{t.bankName || "(không tên)"}</b><br /><span className="muted" style={{ fontSize: 12.5 }}>từ {date(t.firstAt)} · {t.students} học viên</span></span>
              </label>
            ))}
          </div>
        </div>
        <div className="row" style={{ gap: 8, justifyContent: "flex-start" }}>
          <button className="btn" disabled={busy || !ordered.length} onClick={build}>{busy ? "Đang tổng hợp từ các phiếu…" : "Tạo bảng điểm"}</button>
          {err && <span className="accent">{err}</span>}
        </div>
      </div>

      {table && (
        <>
          {table.incomplete.length > 0 ? (
            <div className="card cs-warn stack">
              <p style={{ margin: 0 }}><b>⚠ {table.incomplete.length} phiếu chưa xong</b> — nên hoàn thành phiếu rồi mới xuất bảng điểm.</p>
              <ul className="cs-warn-list">
                {table.incomplete.map((x, i) => (
                  <li key={i}><a href={`/teacher/${x.sheetId}/phieu`} target="_blank" rel="noreferrer">{x.name}</a> · {x.test} — thiếu: {x.missing.join(", ")}</li>
                ))}
              </ul>
              <div className="row" style={{ gap: 8, justifyContent: "flex-start" }}>
                <button className="btn-ghost btn-sm" onClick={build}>↻ Tải lại sau khi sửa phiếu</button>
                <a className="btn-ghost btn-sm" href={xlsxHref}>Vẫn xuất Excel (ô thiếu để trống, tô vàng)</a>
              </div>
            </div>
          ) : (
            <div className="card row" style={{ gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
              <span className="success">✓ Tất cả phiếu đã xong.</span>
              <a className="btn" href={xlsxHref}>⬇ Xuất Excel</a>
            </div>
          )}

          <div className="card cs-wrap">
            <p className="cs-title">{table.title}</p>
            <table className="cs-table">
              <thead>
                <tr>
                  <th rowSpan={3}>TT</th>
                  <th rowSpan={3}>Student’s name</th>
                  {table.tests.map((t) => <th key={t.bankId} colSpan={countCols(t).length + BAND_COLS.length} className="cs-test-h">{t.title}</th>)}
                </tr>
                <tr>
                  {table.tests.map((t) => [
                    <th key={`${t.bankId}c`} colSpan={countCols(t).length}>{countHeader(t)}</th>,
                    <th key={`${t.bankId}b`} colSpan={BAND_COLS.length}>BAND ĐIỂM</th>,
                  ])}
                </tr>
                <tr>
                  {table.tests.map((t) => [...countCols(t), ...BAND_COLS].map((k, i) => <th key={`${t.bankId}${i}`}>{SK[k]}</th>))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={r.name + i}>
                    <td>{i + 1}</td>
                    <td className="cs-name">{r.name}</td>
                    {table.tests.map((t) => {
                      const c = r.cells[t.bankId];
                      const n = countCols(t).length + BAND_COLS.length;
                      if (!c) return <td key={t.bankId} colSpan={n} className="cs-none">không có dữ liệu</td>;
                      return [
                        ...countCols(t).map((k) => <td key={`${t.bankId}${k}c`} className={c.correct[k] === null ? "cs-miss" : ""}>{c.correct[k] ?? ""}</td>),
                        ...BAND_COLS.map((k) => {
                          const v = band(c.band[k]);
                          const label = v ?? (k === "writing" && c.writingPending ? "chưa chấm" : k === "speaking" ? "chưa nhập" : "");
                          return <td key={`${t.bankId}${k}b`} className={v === null ? "cs-miss" : ""}><a href={`/teacher/${c.sheetId}/phieu`} title="Mở phiếu">{label}</a></td>;
                        }),
                      ];
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0" }}>Bấm vào một ô điểm để mở phiếu của học viên. Ô vàng: không có dữ liệu trên web (thi giấy, chưa thi, chưa chấm, chưa nhập) — trong file Excel để trống, tô vàng. Band Listening / Reading quy đổi từ số câu đúng theo bảng IELTS. Thi trên web nhưng nhập tên khác: gộp tay trên phiếu trước.</p>
          </div>
        </>
      )}
    </div>
  );
}
