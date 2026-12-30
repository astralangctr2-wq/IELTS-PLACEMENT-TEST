"use client";

import { useRef, useState } from "react";
import SessionList from "./SessionList";
import { vnInputToIso, isoToVnInput, formatVnShort, scheduleState } from "@/lib/vnTime";
import { normalizeClassName } from "@/lib/classNames";

const SKILL_LABELS = {
  grammar: "Ngữ pháp & Từ vựng",
  reading: "Reading",
  listening: "Listening",
  writing: "Writing",
};
const TIMED_SKILLS = ["grammar", "reading", "writing"];

const CATEGORY_LABELS = { placement: "Placement Test", midterm: "Mid-term Test", mock: "Mock Test", final: "Final Test", aptis: "Aptis", other: "Khác" };

export default function SessionManager({ initialSessions, banks, initialCategory, classNames = [], teachers = [] }) {
  const [sessions, setSessions] = useState(initialSessions);
  const activeTeachers = teachers.filter((t) => t.active);
  const tName = (id) => { const t = teachers.find((x) => x.id === id); return t ? t.name || t.email : ""; };
  const [teacherId, setTeacherId] = useState("");
  const [withSpeaking, setWithSpeaking] = useState(false);
  const [level, setLevel] = useState("");
  const [newInfo, setNewInfo] = useState(null); // { code, room }
  const formRef = useRef(null);
  // The create form folds away once links exist — the list is what is used daily.
  const [showForm, setShowForm] = useState(initialSessions.length === 0);
  const [survey, setSurvey] = useState(true); // feedback survey after submitting
  const [name, setName] = useState("");
  const [skills, setSkills] = useState({ grammar: true, reading: true, listening: true, writing: true });
  const [times, setTimes] = useState({ grammar: 40, reading: 40, writing: 30 });
  const [listeningPlays, setListeningPlays] = useState(1);
  const [pauseWarnMin, setPauseWarnMin] = useState(15); // Aptis: flag a pause longer than this
  const [mode, setMode] = useState("exam"); // "exam" | "practice"
  const [className, setClassName] = useState("");
  const [opensAt, setOpensAt] = useState(""); // VN wall clock, datetime-local
  const [closesAt, setClosesAt] = useState("");
  const [editing, setEditing] = useState(null); // { id, opensAt, closesAt }
  const filteredBanks = initialCategory ? banks.filter((b) => b.category === initialCategory) : banks;
  const bankChoices = filteredBanks.length > 0 ? filteredBanks : banks;
  const [contentBankId, setContentBankId] = useState(bankChoices[0] ? bankChoices[0].id : "");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [newLink, setNewLink] = useState("");

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const bankName = (id) => {
    if (!id) return "(chưa gán bộ đề)";
    const b = banks.find((bk) => bk.id === id);
    return b ? b.name : "(bộ đề đã xoá)";
  };

  const isAptisBank = (id) => banks.find((bk) => bk.id === id)?.category === "aptis";

  const toggleSkill = (s) => setSkills((prev) => ({ ...prev, [s]: !prev[s] }));

  const create = async () => {
    setCreating(true);
    setError("");
    setNewLink("");
    const chosenSkills = Object.keys(skills).filter((s) => skills[s]);
    try {
      const res = await fetch("/api/teacher/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || "Phiên thi",
          skills: chosenSkills,
          timeLimits: times,
          listeningPlays,
          pauseWarnMin,
          mode,
          className: className.trim() || null,
          survey,
          opensAt: vnInputToIso(opensAt),
          closesAt: vnInputToIso(closesAt),
          contentBankId: contentBankId || null,
          teacherId: teacherId || null,
          withSpeaking: Boolean(teacherId) && withSpeaking,
          level: level.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không tạo được phiên thi.");
      const link = `${origin}/test/s/${data.id}`;
      setNewLink(link);
      const listRes = await fetch("/api/teacher/sessions");
      const listData = await listRes.json();
      setSessions(listData.sessions || []);
      const made = (listData.sessions || []).find((x) => x.id === data.id);
      const t = teachers.find((x) => x.id === teacherId);
      setNewInfo({ code: made?.access_code || "", room: t?.room_slug ? `${origin}/p/${t.room_slug}` : "", teacher: t ? t.name || t.email : "" });
      setName("");
      setOpensAt("");
      setClosesAt("");
    } catch (err) {
      setError(err.message);
    }
    setCreating(false);
  };

  // Class typed: suggest the teacher / level last used for that class.
  const onClassChange = (v) => {
    setClassName(v);
    const key = normalizeClassName(v);
    const last = key && sessions.find((x) => x.class_name === key && (x.teacher_id || x.level));
    if (last) {
      if (!teacherId && last.teacher_id && teachers.some((t) => t.id === last.teacher_id && t.active)) setTeacherId(last.teacher_id);
      if (!level && last.level) setLevel(last.level);
    }
  };

  // "Nhân bản": a new link with the same settings (test, class, times,
  // level…); the admin then changes the skills / teacher of the next sitting.
  const cloneFrom = (x) => {
    const tl = x.time_limits || {};
    setName(`${x.name} (bản sao)`);
    setClassName(x.class_name || "");
    setContentBankId(x.content_bank_id || contentBankId);
    setSkills({ grammar: x.skills.includes("grammar"), reading: x.skills.includes("reading"), listening: x.skills.includes("listening"), writing: x.skills.includes("writing") });
    setTimes((prev) => ({ grammar: tl.grammar || prev.grammar, reading: tl.reading || prev.reading, writing: tl.writing || prev.writing }));
    setListeningPlays(tl.listeningPlays || 1);
    setPauseWarnMin(tl.pauseWarnMin || 15);
    setMode(tl.mode === "practice" ? "practice" : "exam");
    setSurvey(tl.survey === true);
    setTeacherId(x.teacher_id && teachers.some((t) => t.id === x.teacher_id && t.active) ? x.teacher_id : "");
    setWithSpeaking(Boolean(x.with_speaking));
    setLevel(x.level || "");
    setOpensAt(""); setClosesAt("");
    setNewLink(""); setNewInfo(null); setError("");
    setShowForm(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };

  const knownClasses = [...new Set([...classNames, ...sessions.map((s) => s.class_name).filter(Boolean)])].sort();

  const editClass = async (s) => {
    const v = window.prompt(`Lớp của link "${s.name}" (để trống = không gán lớp).\nBài nộp qua link này sẽ tự vào lớp đó, trừ bài bạn đã tự chuyển lớp.`, s.class_name || "");
    if (v === null) return;
    await fetch(`/api/teacher/sessions/${s.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ className: v }),
    });
    setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, class_name: normalizeClassName(v) || null } : x)));
  };

  // Opening window: only limits who can OPEN the link. Students already
  // inside keep going until their own time limit forces the submission.
  const saveSchedule = async (id, opensIso, closesIso) => {
    await fetch(`/api/teacher/sessions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opensAt: opensIso, closesAt: closesIso }),
    });
    setSessions((prev) => prev.map((x) => (x.id === id ? { ...x, opens_at: opensIso, closes_at: closesIso } : x)));
    setEditing(null);
  };
  const extend = (s, minutes) => {
    const base = Math.max(Date.now(), s.closes_at ? new Date(s.closes_at).getTime() : Date.now());
    saveSchedule(s.id, s.opens_at || null, new Date(base + minutes * 60000).toISOString());
  };

  const toggleActive = async (id, active) => {
    await fetch(`/api/teacher/sessions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, active } : s)));
  };

  const remove = async (id) => {
    if (!confirm("Xoá phiên thi này? Link sẽ ngừng hoạt động.")) return;
    await fetch(`/api/teacher/sessions/${id}`, { method: "DELETE" });
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const copy = (text) => {
    navigator.clipboard?.writeText(text);
  };

  return (
    <div>
      <div className="sess-create-bar">
        <button className={showForm ? "btn-ghost btn-sm" : "btn"} onClick={() => setShowForm((v) => !v)}>
          {showForm ? "▴ Thu gọn khung tạo link" : "＋ Tạo link thi mới"}
        </button>
      </div>
      {showForm && <div className="card card-strong" ref={formRef}>
        <p className="mono muted" style={{ fontSize: 12, marginBottom: 12 }}>TẠO PHIÊN THI MỚI</p>
        <p style={{ marginBottom: 6 }}>Tên phiên thi (chỉ để bạn nhận biết, học viên không thấy):</p>
        <input type="text" placeholder="VD: Lớp A2 — chỉ Grammar + Reading" value={name} onChange={(e) => setName(e.target.value)} />

        <p style={{ margin: "16px 0 6px" }}>Lớp <span className="muted" style={{ fontSize: 13 }}>(bài nộp qua link này sẽ tự vào lớp — dùng để lọc và xuất Excel)</span>:</p>
        <input type="text" list="session-class-list" placeholder="VD: FL4" value={className} onChange={(e) => onClassChange(e.target.value)} />
        <datalist id="session-class-list">{knownClasses.map((c) => <option key={c} value={c} />)}</datalist>

        <p style={{ margin: "16px 0 6px" }}>Thời gian cho phép vào làm bài <span className="muted" style={{ fontSize: 13 }}>(giờ Việt Nam — bỏ trống nếu không giới hạn)</span>:</p>
        <div className="row" style={{ gap: 16, justifyContent: "flex-start", flexWrap: "wrap" }}>
          <label className="sched-field">Mở lúc<input type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} /></label>
          <label className="sched-field">Đóng lúc<input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} /></label>
        </div>
        <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Sau giờ đóng, link không nhận người vào mới. Học viên đã vào trước đó vẫn làm tiếp đến hết thời gian làm bài.</p>

        <p style={{ margin: "16px 0 8px" }}>Bộ đề sử dụng:</p>
        {bankChoices.length === 0 ? (
          <p className="accent" style={{ fontSize: 13 }}>⚠ Chưa có bộ đề nào. Vào "Quản lý các bộ đề" để tạo trước.</p>
        ) : (
          <select value={contentBankId} onChange={(e) => setContentBankId(e.target.value)}>
            {bankChoices.map((b) => (
              <option key={b.id} value={b.id}>{b.className ? `[${b.className}] ` : ""}{b.name} — {CATEGORY_LABELS[b.category] || "Khác"}</option>
            ))}
          </select>
        )}
        {initialCategory && filteredBanks.length === 0 && (
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Chưa có bộ đề nào gắn nhãn "{CATEGORY_LABELS[initialCategory]}" — đang hiện tất cả bộ đề thay thế.</p>
        )}

        <p style={{ margin: "16px 0 8px" }}>Kỹ năng đưa vào phiên thi:</p>
        <div className="stack">
          {Object.keys(SKILL_LABELS).map((s) => (
            <label key={s} className="option" style={{ cursor: "pointer" }}>
              <input type="checkbox" checked={skills[s]} onChange={() => toggleSkill(s)} style={{ marginRight: 10 }} />
              <span>{SKILL_LABELS[s]}</span>
            </label>
          ))}
        </div>

        <div className="gv-box">
          <p style={{ margin: "0 0 8px" }}><b>Giáo viên canh thi &amp; chấm bài</b> <span className="muted" style={{ fontSize: 13 }}>(GV này thấy link, canh thi, chấm và nhận xét các kỹ năng ở trên)</span></p>
          {activeTeachers.length === 0 ? (
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>Chưa có tài khoản GV nào. Thêm ở mục <a href="/teacher/admin">👥 Giáo viên</a>. Link không có GV sẽ vào “Hộp chờ phân bài”.</p>
          ) : (
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">— Chưa giao GV (bài vào Hộp chờ phân bài) —</option>
              {activeTeachers.map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
            </select>
          )}
          <label className="option" style={{ cursor: teacherId ? "pointer" : "default", marginTop: 8, opacity: teacherId ? 1 : 0.5 }}>
            <input type="checkbox" checked={withSpeaking} disabled={!teacherId} onChange={(e) => setWithSpeaking(e.target.checked)} style={{ marginRight: 10 }} />
            <span>🗣 GV này chấm cả <b>Nói (Speaking)</b> <span className="muted" style={{ fontSize: 13 }}>(thi trực tiếp, không qua link — chỉ để GV được nhập điểm & nhận xét Nói)</span></span>
          </label>
          <p style={{ margin: "12px 0 6px" }}>Level in trên phiếu <span className="muted" style={{ fontSize: 13 }}>(phiếu tự điền, admin sửa được)</span>:</p>
          <input type="text" placeholder="VD: FLY UP 8" value={level} onChange={(e) => setLevel(e.target.value)} />
        </div>

        <p style={{ margin: "16px 0 8px" }}>Chế độ:</p>
        <div className="mode-choice">
          <label className={`mode-option ${mode === "exam" ? "selected" : ""}`}>
            <input type="radio" name="session-mode" checked={mode === "exam"} onChange={() => setMode("exam")} />
            <span>
              <strong>Thi thử</strong>
              <span className="muted">Có đếm giờ, giới hạn lượt nghe, không dừng audio. Học viên chỉ thấy lời cảm ơn sau khi nộp.</span>
            </span>
          </label>
          <label className={`mode-option ${mode === "practice" ? "selected" : ""}`}>
            <input type="radio" name="session-mode" checked={mode === "practice"} onChange={() => setMode("practice")} />
            <span>
              <strong>Luyện tập</strong>
              <span className="muted">Không giới hạn thời gian, nghe tạm dừng/tua thoải mái. Nộp xong hiện số câu đúng, đáp án và giải thích từng câu.</span>
            </span>
          </label>
        </div>

        {mode === "exam" && <>
        <p style={{ margin: "16px 0 8px" }}>Thời gian giới hạn (phút):</p>
        <div className="row" style={{ gap: 16, justifyContent: "flex-start", flexWrap: "wrap" }}>
          {TIMED_SKILLS.map((s) => (
            <div key={s} style={{ opacity: skills[s] ? 1 : 0.4 }}>
              <p className="mono muted" style={{ fontSize: 11, marginBottom: 4 }}>{SKILL_LABELS[s]}</p>
              <input
                type="number"
                min={1}
                disabled={!skills[s]}
                value={times[s]}
                onChange={(e) => setTimes((prev) => ({ ...prev, [s]: e.target.value }))}
                style={{ width: 90 }}
              />
            </div>
          ))}
          <div style={{ opacity: skills.listening ? 1 : 0.4 }}>
            <p className="mono muted" style={{ fontSize: 11, marginBottom: 4 }}>Listening — số lần được nghe</p>
            <input
              type="number"
              min={1}
              max={5}
              disabled={!skills.listening}
              value={listeningPlays}
              onChange={(e) => setListeningPlays(e.target.value)}
              style={{ width: 90 }}
            />
            {!isAptisBank(contentBankId) && <p className="muted" style={{ fontSize: 12, margin: "4px 0 0", maxWidth: 260 }}>IELTS: audio tự phát sau 5 giây, nghỉ 30 giây giữa các phần. Thi thật = 1 lần.</p>}
          </div>
        </div>
        {(skills.reading || skills.writing) && (
          <div style={{ marginTop: 14 }}>
            <p className="mono muted" style={{ fontSize: 11, marginBottom: 4 }}>Tạm dừng — báo GV khi một học viên bị dừng quá (phút)</p>
            <input type="number" min={1} max={600} value={pauseWarnMin} placeholder="không báo" onChange={(e) => setPauseWarnMin(e.target.value)} style={{ width: 90 }} />
            <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>GV được giao link bấm ⏸ ở “Đang làm” để dừng bài Reading / Writing của từng em (vd gọi đi thi Speaking). Không giới hạn thời gian dừng; quá số phút này GV thấy cảnh báo. Để trống = không cảnh báo.</p>
          </div>
        )}
        </>}

        <label className="option" style={{ cursor: "pointer", marginTop: 16 }}>
          <input type="checkbox" checked={survey} onChange={(e) => setSurvey(e.target.checked)} style={{ marginRight: 10 }} />
          <span>📝 Hiện khảo sát góp ý sau khi học viên nộp bài <span className="muted" style={{ fontSize: 13 }}>(xem kết quả ở mục "Khảo sát")</span></span>
        </label>

        <button className="btn" style={{ marginTop: 20 }} disabled={creating || bankChoices.length === 0} onClick={create}>
          {creating ? "Đang tạo…" : "Tạo phiên thi →"}
        </button>
        {error && <p className="accent" style={{ marginTop: 10 }}>⚠ {error}</p>}
        {newLink && (
          <div className="card" style={{ marginTop: 16, background: "rgba(47,111,99,0.08)" }}>
            <p className="mono success" style={{ fontSize: 12, marginBottom: 6 }}>ĐÃ TẠO XONG — GỬI LINK NÀY CHO HỌC VIÊN:</p>
            <div className="row" style={{ gap: 8 }}>
              <p className="mono" style={{ fontSize: 13, wordBreak: "break-all", margin: 0 }}>{newLink}</p>
              <button className="btn-ghost btn-sm" onClick={() => copy(newLink)}>Copy</button>
            </div>
            {newInfo?.code && <p style={{ margin: "8px 0 0", fontSize: 14 }}>Mã thi: <b className="mono code-big">{newInfo.code}</b> <span className="muted" style={{ fontSize: 12.5 }}>(HV vào trang chủ, gõ mã)</span></p>}
            {newInfo?.room && <p style={{ margin: "6px 0 0", fontSize: 14 }}>Hoặc link phòng thi của {newInfo.teacher}: <span className="mono">{newInfo.room}</span> <span className="muted" style={{ fontSize: 12.5 }}>(máy phòng lab lưu sẵn 1 lần)</span></p>}
          </div>
        )}
      </div>}

      <SessionList sessions={sessions} setSessions={setSessions} bankName={bankName} isAptisBank={isAptisBank} classOptions={knownClasses} teachers={teachers} onClone={cloneFrom} />
    </div>
  );
}
