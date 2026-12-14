"use client";

// The student's own Writing on the review link, as the teacher graded it:
// the scores (IELTS: each criterion of each task; Aptis: each part, /50,
// CEFR), then prompt → the student's text, with every part the teacher
// highlighted coloured by kind of mistake and numbered; the teacher's note
// for each one is listed next to the text. Read only.

import { useState } from "react";
import {
  ANNOTATION_TAGS, TAG_BY_KEY, IELTS_CRITERIA, ieltsTaskBand, ieltsWritingBandFromTasks, ieltsCriterionLabel,
  ieltsTaskCount, APTIS_WRITING_PARTS, aptisCefr,
} from "@/lib/grading";
import { taskRanges, aptisBlocks, aptisWordInfo, trimEnd, countWords } from "@/lib/writingBlocks";

const band = (v) => (typeof v === "number" ? v.toFixed(1) : "—");
const cleanWords = (t) => countWords((t || "").replace(/^\s*(TASK|PART)\s+\d+\s*$/gim, "").replace(/\(chưa trả lời\)/g, ""));

// Segments of text[from, to) with the comments that fall in it (a comment
// crossing two blocks is drawn in both, with its own number).
function segs(text, from, to, anns) {
  const out = [];
  let pos = from;
  anns.forEach((a) => {
    const st = Math.max(a.start, from), en = Math.min(a.end, to);
    if (en <= st) return;
    if (st > pos) out.push({ text: text.slice(pos, st) });
    out.push({ text: text.slice(st, en), ann: a });
    pos = en;
  });
  if (pos < to) out.push({ text: text.slice(pos, to) });
  return out;
}

function Prompt({ p, label }) {
  if (!p) return null;
  return (
    <div className="wr-prompt">
      {label && <p className="wr-prompt-label">{label}</p>}
      {p.imageUrl ? <a href={p.imageUrl} target="_blank" rel="noreferrer"><img src={p.imageUrl} alt="" className="wr-prompt-img" /></a> : null}
      {p.prompt ? <p className="wr-prompt-text">{p.prompt}</p> : null}
    </div>
  );
}

function Scores({ w, taskCount }) {
  if (w.type === "aptis") {
    const s = w.scores?.parts || {};
    const total = w.scores?.writingScore;
    return (
      <div className="wr-scores">
        {APTIS_WRITING_PARTS.map((p) => (
          <div key={p.key} className="wr-sc"><span>{p.label.split(" — ")[0]}</span><b>{s[p.key] ?? "—"}<small>/{p.max}</small></b></div>
        ))}
        <div className="wr-sc total"><span>Writing</span><b>{Number.isFinite(total) ? total : "—"}<small>/50</small></b></div>
        <div className="wr-sc total"><span>CEFR</span><b>{Number.isFinite(total) ? aptisCefr("writing", total) : "—"}</b></div>
      </div>
    );
  }
  const tasks = (w.scores?.tasks || []).map((c) => ({ criteria: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { score: v }])) }));
  const overall = tasks.length ? ieltsWritingBandFromTasks(tasks) : null;
  return (
    <div className="wr-ielts">
      <table className="wr-table">
        <thead><tr><th />{IELTS_CRITERIA.map((c) => <th key={c.key} title={c.label}>{c.short}</th>)}<th>Band</th></tr></thead>
        <tbody>
          {tasks.map((t, ti) => (
            <tr key={ti}>
              <th>{tasks.length > 1 ? `Task ${ti + 1}` : "Bài viết"}</th>
              {IELTS_CRITERIA.map((c) => <td key={c.key} title={ieltsCriterionLabel(c, ti, taskCount)}>{band(t.criteria[c.key]?.score)}</td>)}
              <td><b>{band(ieltsTaskBand(t.criteria))}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="wr-overall">Band Writing: <b>{band(overall)}</b></p>
      <p className="wr-note muted">TA: Task Achievement / Response · CC: Coherence &amp; Cohesion · LR: Lexical Resource · GRA: Grammatical Range &amp; Accuracy</p>
    </div>
  );
}

export default function WritingReview({ w }) {
  const [on, setOn] = useState(null); // number of the comment in focus

  if (!w.graded) {
    return (
      <section className="rv-section">
        <h2 className="rv-sec-title">Writing của bạn</h2>
        <div className="card"><p style={{ margin: 0 }}>Giáo viên chưa chữa phần Writing của bạn. Quay lại link này sau nhé.</p></div>
      </section>
    );
  }

  const text = w.text || "";
  const anns = (w.annotations || []).map((a, i) => ({ ...a, n: i + 1 }));
  const aptis = w.type === "aptis";
  const taskCount = aptis ? 1 : ieltsTaskCount(text);
  const ranges = aptis ? [{ from: 0, to: text.length }] : taskRanges(text, taskCount);
  const promptOf = (i) => (Array.isArray(w.prompts) ? w.prompts[i] : null);
  const count = (k) => anns.filter((a) => a.tag === k).length;

  const go = (n, to) => {
    setOn(n);
    const el = document.querySelector(to === "note" ? `#wr-note-${n}` : `[data-wr="${n}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const mark = (s, i) => s.ann ? (
    <mark key={i} data-wr={s.ann.n} className={`annot-mark wr-mark ${on === s.ann.n ? "active" : ""}`}
      style={{ "--tag": TAG_BY_KEY[s.ann.tag]?.color }} data-n={s.ann.n} onClick={() => go(s.ann.n, "note")}>{s.text}</mark>
  ) : <span key={i}>{s.text}</span>;
  const draw = (from, to) => segs(text, from, to, anns).map(mark);

  const notes = (list) => (
    <ol className="wr-notes">
      {list.map((a) => {
        const tag = TAG_BY_KEY[a.tag] || ANNOTATION_TAGS[0];
        const quote = text.slice(a.start, a.end);
        return (
          <li key={a.n} id={`wr-note-${a.n}`} className={on === a.n ? "on" : ""} style={{ "--tag": tag.color }} onClick={() => go(a.n, "mark")}>
            <div className="wr-note-head"><span className="wr-num">{a.n}</span><span className="wr-tag">{tag.label}</span></div>
            <p className="wr-quote">“{quote.length > 120 ? quote.slice(0, 117) + "…" : quote}”</p>
            {a.note ? <p className="wr-fix">{a.note}</p> : <p className="wr-fix muted">(không ghi chú)</p>}
          </li>
        );
      })}
    </ol>
  );

  return (
    <section className="rv-section wr">
      <h2 className="rv-sec-title">Writing của bạn — giáo viên đã chữa</h2>
      <Scores w={w} taskCount={taskCount} />
      {anns.length > 0 && (
        <div className="wr-legend">
          {ANNOTATION_TAGS.map((t) => count(t.key) ? <span key={t.key} className="annot-chip" style={{ "--tag": t.color }}>{t.label} · {count(t.key)}</span> : null)}
          <span className="muted" style={{ fontSize: 13 }}>Bấm vào chỗ tô màu để xem giáo viên sửa thế nào.</span>
        </div>
      )}

      {ranges.map((r, ti) => {
        const mine = anns.filter((a) => a.end > r.from && a.start < r.to);
        return (
          <div key={ti} className="wr-task">
            <div className="wr-doc">
              {!aptis && <Prompt p={promptOf(ti)} label={taskCount > 1 ? `Task ${ti + 1}` : "Đề bài"} />}
              {!aptis && <p className="wr-count muted">{cleanWords(text.slice(r.from, r.to))} từ{taskCount > 1 ? ` · tối thiểu ${ti === 1 ? 250 : 150}` : ""}</p>}
              <div className="wr-essay serif">
                {aptis ? aptisBlocks(text).map((bk, bi) => {
                  const end = trimEnd(text, bk.from, bk.to);
                  const inner = draw(bk.from, end);
                  if (bk.kind === "part") {
                    const pr = promptOf(bk.part - 1);
                    return <div key={bi} className="dg-ap-part" data-prompt={pr?.prompt || ""}>{inner}</div>;
                  }
                  if (bk.kind === "q") return <div key={bi} className="dg-ap-q">{inner}</div>;
                  const wc = aptisWordInfo(text, bk);
                  return <div key={bi} className={`dg-ap-a ${wc.cls}`} data-wc={wc.label}>{inner}</div>;
                }) : draw(r.from, r.to)}
              </div>
            </div>
            <aside className="wr-side">
              {mine.length ? notes(mine) : <p className="muted" style={{ fontSize: 13 }}>Giáo viên không đánh dấu lỗi nào ở phần này.</p>}
            </aside>
          </div>
        );
      })}
    </section>
  );
}
