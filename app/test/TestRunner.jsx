"use client";

import { useScreenZoom } from "./useScreenZoom";
import { useDraft, readLocalDraft, fetchServerDraft, rebaseDeadlines, DraftPrompt } from "./useDraft";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFontSize } from "@/app/contexts/ThemeContext";
import { flattenSectionQuestions, renderMarkedText, parsePassageBlocks } from "@/lib/content";
import BrandBar from "../components/BrandBar";
import PracticeAudioPlayer from "./PracticeAudioPlayer";
import PracticeReview from "./PracticeReview";
import SurveyForm from "./SurveyForm";
import { useExamIntegrity } from "./ExamIntegrity";
import { useLiveControl, usePartSave, playTestSound } from "./usePartFlow";
import { useTouchDevice, isTouchDevice } from "./touchDevice";
import { useAutoListening, LEAD_SEC, GAP_SEC } from "./useAutoListening";
import { normalizeClassName } from "@/lib/classNames";

const ALL_SKILLS = ["grammar", "reading", "listening", "writing"];
const SKILL_TITLES = { grammar: "Ngữ pháp", reading: "Reading", listening: "Listening", writing: "Writing" };
const BAND_OPTIONS = ["4.0", "4.5", "5.0", "5.5", "6.0", "6.5", "7.0", "7.5", "8.0", "8.5", "Chưa rõ mục tiêu"];
const FONT_SIZES = { small: 0.9, medium: 1, large: 1.15 };

function MarkedText({ text }) {
  const parts = renderMarkedText(text);
  return parts.map((part) =>
    typeof part === "string" ? part : <u key={part.key} className="vocab-underline">{part.text}</u>
  );
}

// ZoomableImage — a normal <img> that opens a full-screen lightbox on
// click. Used for reading passage diagrams and writing task charts,
// which are often too small to read comfortably at inline size.
// The lightbox lets the user pinch/scroll-zoom further via native
// browser image zoom since the image is rendered at its natural size
// (up to viewport bounds) rather than force-fit, so a higher-resolution
// source image will look sharper here than the inline thumbnail.
function ZoomableImage({ src, alt, className }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <div
        className={`zoomable-image-wrap ${className || ""}`}
        onClick={() => setOpen(true)}
        role="button"
        tabIndex={0}
        title="Bấm để phóng to"
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setOpen(true); }}
      >
        <img src={src} alt={alt || ""} className="passage-image" />
        <span className="zoom-hint">🔍 Bấm để phóng to</span>
      </div>
      {open && createPortal(
        <div className="image-lightbox-overlay" onClick={() => setOpen(false)}>
          <button
            type="button"
            className="image-lightbox-close"
            onClick={() => setOpen(false)}
            aria-label="Đóng"
          >
            ✕
          </button>
          <img
            src={src}
            alt={alt || ""}
            className="image-lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
        </div>,
        document.body
      )}
    </>
  );
}

// Memoized so it renders exactly once per passage and never again — the
// countdown timer ticks every second and would otherwise wipe out any
// highlights the student has manually added via text selection (React
// would reconcile the subtree from scratch on every tick).
const PassageBlocks = memo(function PassageBlocks({ text }) {
  const blocks = parsePassageBlocks(text);
  return blocks.map((b, i) => {
    if (b.type === "title") {
      return <p key={i} style={{ fontWeight: 700, fontSize: 18, marginTop: i > 0 ? 20 : 0, marginBottom: 10 }}>{b.text}</p>;
    }
    if (b.type === "heading") {
      return <p key={i} style={{ fontWeight: 700, fontSize: 15, marginTop: i > 0 ? 18 : 0, marginBottom: 4 }}>{b.text}</p>;
    }
    return (
      <p key={i} className="serif" style={{ lineHeight: 1.7, whiteSpace: "pre-line", marginBottom: 12 }}>
        <MarkedText text={b.text} />
      </p>
    );
  });
});

// Enables "drag to select → auto-highlight" over its children: dragging
// over text wraps the selection in a <mark>, clicking an existing
// highlight removes it. Implemented as direct DOM manipulation (not
// React state), so it only stays reliable over content that doesn't
// re-render on its own (see the memoized PassageBlocks/QuestionCard
// below) — a re-render of a specific piece of text will still reset
// any highlight sitting on exactly that text, which is an accepted
// trade-off for keeping this feature simple.
// HighlightZone — lets the student select passage text and choose to
// highlight or un-highlight it via a floating toolbar, instead of the
// previous behaviour (auto-highlight on every mouseup). The toolbar
// approach fixes three problems the old version had:
//   1. Double-clicking a word (a normal way to select-then-copy) used to
//      trigger an instant highlight; now nothing happens until the
//      student explicitly presses a button.
//   2. Selecting text that overlaps an existing highlight used to create
//      nested <mark> elements with jagged, doubled-up backgrounds. The
//      "Tô đậm" button now first un-wraps any marks the new selection
//      touches, then wraps the whole selection in one clean mark.
//   3. Ctrl+C right after selecting text now works reliably, because the
//      browser's native selection is left completely untouched until a
//      toolbar button is actually clicked — there's no DOM mutation (and
//      so no lost selection) in the common case of "select then copy".
// zoneKey / label / onReport: after every highlight change the zone sends
// the list of highlighted phrases (with a little text around each) up to
// the runner, which submits them so the teacher can see what was marked.
function HighlightZone({ children, zoneKey, label, onReport }) {
  const ref = useRef(null);
  const [toolbarPos, setToolbarPos] = useState(null); // { x, y } in viewport coords
  const pendingRangeRef = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const hideToolbar = () => {
      setToolbarPos(null);
      pendingRangeRef.current = null;
    };

    const onMouseUp = (e) => {
      if (e.target.closest && e.target.closest(".highlight-toolbar")) return;

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideToolbar();
        return;
      }
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer) || range.collapsed) {
        hideToolbar();
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideToolbar();
        return;
      }

      pendingRangeRef.current = range.cloneRange();
      // Open above the selection; if there's no room above (selection is
      // near the top of the screen) open below it instead. Keep it inside
      // the viewport horizontally so it never gets cut off at an edge.
      const below = rect.top < 72;
      const x = Math.min(Math.max(rect.left + rect.width / 2, 110), window.innerWidth - 110);
      setToolbarPos({ x, y: below ? rect.bottom : rect.top, below });
    };

    const onMouseDown = (e) => {
      if (e.target.closest && e.target.closest(".highlight-toolbar")) return;
      hideToolbar();
    };

    const onScroll = () => hideToolbar();

    // Tablets have no mouseup after selecting text with a finger: follow
    // the selection itself, once it has been still for a moment. The
    // toolbar goes below the text (iPad's own menu sits above).
    if (isTouchDevice()) {
      let t = null;
      const read = () => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { hideToolbar(); return; }
        const range = sel.getRangeAt(0);
        const box = range.commonAncestorContainer;
        const rect = range.getBoundingClientRect();
        if (!el.contains(box) || (rect.width === 0 && rect.height === 0)) { hideToolbar(); return; }
        pendingRangeRef.current = range.cloneRange();
        const x = Math.min(Math.max(rect.left + rect.width / 2, 110), window.innerWidth - 110);
        const low = rect.bottom + 90 > window.innerHeight;
        setToolbarPos({ x, y: low ? Math.max(80, rect.top - 56) : rect.bottom + 22, below: !low });
      };
      const onSelect = () => { clearTimeout(t); t = setTimeout(read, 400); };
      document.addEventListener("selectionchange", onSelect);
      return () => { clearTimeout(t); document.removeEventListener("selectionchange", onSelect); };
    }

    el.addEventListener("mouseup", onMouseUp);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      el.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  // Un-wraps every existing highlight the given range touches, moving
  // its text nodes back up to the parent instead of deleting them —
  // this keeps the Range's node references valid so it can still be
  // used afterwards (e.g. to then apply a fresh, non-nested highlight).
  const report = () => {
    const root = ref.current;
    if (!onReport || !root) return;
    const clean = (x) => x.replace(/\s+/g, " ");
    const items = Array.from(root.querySelectorAll("mark.reading-highlight")).map((m) => {
      // Context comes from the paragraph the highlight sits in.
      const block = (m.parentElement && m.parentElement.closest("p, li, td, h1, h2, h3, h4")) || root;
      const scope = root.contains(block) ? block : root;
      const full = scope.textContent || "";
      const r = document.createRange();
      r.setStart(scope, 0);
      r.setEndBefore(m);
      const off = r.toString().length;
      const len = (m.textContent || "").length;
      return { t: clean(m.textContent || "").trim(), b: clean(full.slice(Math.max(0, off - 40), off)), a: clean(full.slice(off + len, off + len + 40)) };
    }).filter((x) => x.t);
    onReport(zoneKey, label, items);
  };

  const unwrapIntersectingMarks = (range) => {
    const el = ref.current;
    if (!el) return;
    const marks = Array.from(el.querySelectorAll("mark.reading-highlight"));
    marks.forEach((mark) => {
      if (!range.intersectsNode(mark)) return;
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    });
  };

  const applyHighlight = () => {
    const range = pendingRangeRef.current;
    if (!range) return;

    // Flatten any highlights this selection overlaps first, so the new
    // mark we create below is the only one covering this text — this is
    // what prevents the jagged, doubled-up look from nested <mark>s.
    unwrapIntersectingMarks(range);

    const mark = document.createElement("mark");
    mark.className = "reading-highlight";
    try {
      range.surroundContents(mark);
    } catch (err) {
      try {
        const contents = range.extractContents();
        mark.appendChild(contents);
        range.insertNode(mark);
      } catch (err2) {
        // selection crossed something surroundContents/extractContents
        // can't handle — give up quietly rather than breaking the page
      }
    }
    ref.current && ref.current.normalize();
    report();

    // Re-select the newly highlighted text so a follow-up Ctrl+C still
    // copies exactly what the student just marked.
    try {
      const sel = window.getSelection();
      sel.removeAllRanges();
      if (isTouchDevice()) { setToolbarPos(null); pendingRangeRef.current = null; return; }
      const newRange = document.createRange();
      newRange.selectNodeContents(mark);
      sel.addRange(newRange);
    } catch (err) {}

    setToolbarPos(null);
    pendingRangeRef.current = null;
  };

  const removeHighlight = () => {
    const range = pendingRangeRef.current;
    if (!range) return;
    unwrapIntersectingMarks(range);
    ref.current && ref.current.normalize();
    report();
    window.getSelection().removeAllRanges();
    setToolbarPos(null);
    pendingRangeRef.current = null;
  };

  return (
    <div ref={ref} className="highlightable">
      {children}
      {/* Rendered through a portal into <body>: the reading view can be
          wrapped in a CSS zoom (for the text-size setting), and a
          position:fixed element inside a zoomed ancestor gets placed at
          the wrong spot. Outside that wrapper the coordinates are exact. */}
      {toolbarPos &&
        createPortal(
          <div
            className={`highlight-toolbar${toolbarPos.below ? " below" : ""}`}
            style={{ left: toolbarPos.x, top: toolbarPos.y }}
            onPointerDown={(e) => e.preventDefault()}
          >
            <button type="button" className="hl-apply" onClick={applyHighlight}>🖍 Tô đậm</button>
            <button type="button" className="hl-remove" onClick={removeHighlight}>✖ Bỏ tô đậm</button>
          </div>,
          document.body
        )}
    </div>
  );
}

// DiagramOverlay — renders an image with gap-fill inputs overlaid at
// precise positions declared in each question's `pin` field:
//   pin: { x: 42, y: 67, width: 18 }
// x/y are percentages of the image's rendered width/height (top-left
// corner of the input box). width is the input width as a % of the
// image width. All three are optional — if any is missing the input
// falls back to rendering below the image as a normal card.
//
// Questions that share the same `imageUrl` AND all have a `pin` field
// are grouped into one DiagramOverlay block by QuestionListBlock.
function DiagramOverlay({ questions, answers, onChange, locked, startIndex }) {
  const imgRef = useRef(null);
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = imgRef.current;
    if (!el) return;
    const update = () => setImgSize({ w: el.offsetWidth, h: el.offsetHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const imageUrl = questions[0]?.imageUrl;

  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      <div style={{ position: "relative", display: "inline-block", width: "100%" }}>
        <img
          ref={imgRef}
          src={imageUrl}
          alt="diagram"
          style={{ display: "block", width: "100%", height: "auto", borderRadius: 0 }}
          onLoad={() => {
            if (imgRef.current) setImgSize({ w: imgRef.current.offsetWidth, h: imgRef.current.offsetHeight });
          }}
        />
        {questions.map((q, i) => {
          const pin = q.pin || {};
          if (pin.x == null || pin.y == null) return null;
          const left = `${pin.x}%`;
          const top = `${pin.y}%`;
          const width = pin.width ? `${pin.width}%` : "14%";
          return (
            <div
              key={q.id}
              style={{ position: "absolute", left, top, width, transform: "translateY(-50%)" }}
              title={`Câu ${startIndex + i + 1}: ${q.q}`}
            >
              <div style={{
                display: "flex", alignItems: "center", gap: 3,
                background: "var(--primary)", borderRadius: 4,
                padding: "1px 4px", marginBottom: 2, width: "fit-content"
              }}>
                <span style={{ color: "#fff", fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>
                  {startIndex + i + 1}
                </span>
              </div>
              <input
                type="text"
                disabled={locked}
                placeholder="…"
                value={typeof answers[q.id] === "string" ? answers[q.id] : ""}
                onChange={(e) => onChange(q.id, e.target.value)}
                style={{
                  width: "100%", fontSize: 11, padding: "2px 5px",
                  borderRadius: 4, border: "2px solid var(--primary)",
                  background: "var(--card)", color: "var(--text)",
                  boxShadow: "0 1px 4px rgba(0,0,0,0.18)",
                  opacity: locked ? 0.6 : 1,
                }}
              />
            </div>
          );
        })}
      </div>
      {/* Fallback: questions without pin still render as plain cards below */}
      {questions.some((q) => !q.pin || q.pin.x == null) && (
        <div style={{ padding: "12px 16px" }} className="stack">
          {questions.filter((q) => !q.pin || q.pin.x == null).map((q, i) => {
            const globalIdx = startIndex + questions.findIndex((qq) => qq.id === q.id);
            return (
              <div key={q.id}>
                <p className="mono muted" style={{ fontSize: 12, marginBottom: 4 }}>Câu {globalIdx + 1}</p>
                <p style={{ marginBottom: 8, lineHeight: 1.5, fontSize: 14 }}>{q.q}</p>
                <input
                  type="text"
                  disabled={locked}
                  placeholder="Nhập câu trả lời…"
                  value={typeof answers[q.id] === "string" ? answers[q.id] : ""}
                  onChange={(e) => onChange(q.id, e.target.value)}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Memoized so a question card only re-renders when its OWN answer,
// lock state, or index actually changes — not on every tick of the
// countdown timer elsewhere on the page. This is what lets highlights
// on a question's text survive as long as the student isn't actively
// answering that specific question.
const QuestionCard = memo(function QuestionCard({ q, qId, index, answer, onChange, locked }) {
  const type = q.type || "mc";
  return (
    <div className="card">
      <p className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>
        {type === "multi_select" && q.selectCount > 1
          ? `Câu ${index + 1}-${index + q.selectCount}`
          : `Câu ${index + 1}`}
      </p>
      {/* Per-question image (non-overlay): shown when imageUrl is set but no pin coords */}
      {q.imageUrl && (!q.pin || q.pin.x == null) && (
        <ZoomableImage src={q.imageUrl} alt="" className="mb-12" />
      )}
      <p style={{ marginBottom: 12, lineHeight: 1.5 }}>{q.q}</p>

      {type === "mc" && (
        <div className="stack" style={{ marginTop: 4 }}>
          {q.opts.map((opt, oi) => (
            <div
              key={oi}
              className={`option ${answer === oi ? "selected" : ""}`}
              onClick={() => !locked && onChange(qId, oi)}
              role="button"
              tabIndex={0}
              style={locked ? { opacity: 0.6, cursor: "not-allowed" } : {}}
              onKeyDown={(e) => { if (!locked && (e.key === "Enter" || e.key === " ")) onChange(qId, oi); }}
            >
              <span className={`bubble ${answer === oi ? "selected" : ""}`}>{String.fromCharCode(65 + oi)}</span>
              <span>{opt}</span>
            </div>
          ))}
        </div>
      )}

      {type === "gap" && (
        <input
          type="text"
          disabled={locked}
          placeholder="Nhập câu trả lời…"
          value={typeof answer === "string" ? answer : ""}
          onChange={(e) => onChange(qId, e.target.value)}
        />
      )}

      {type === "multi_select" && (
        <div>
          <p className="mono muted" style={{ fontSize: 11, marginBottom: 8 }}>Chọn đúng {q.selectCount} đáp án</p>
          <div className="stack" style={{ marginTop: 4 }}>
            {q.opts.map((opt, oi) => {
              const arr = Array.isArray(answer) ? answer : [];
              const selected = arr.includes(oi);
              const atLimit = arr.length >= q.selectCount && !selected;
              return (
                <div
                  key={oi}
                  className={`option ${selected ? "selected" : ""}`}
                  style={locked || atLimit ? { opacity: 0.4, cursor: "not-allowed" } : {}}
                  onClick={() => {
                    if (locked || atLimit) return;
                    const next = selected ? arr.filter((i) => i !== oi) : [...arr, oi];
                    onChange(qId, next);
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <span className={`bubble ${selected ? "selected" : ""}`}>{String.fromCharCode(65 + oi)}</span>
                  <span>{opt}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

// Renders one blank inside a line of text: splits on the "___" marker
// and inserts either a free-text input (default) or a <select> bound to
// wordBank (Summary Completion with a given word list). The numbered
// badge sits right before the blank, matching how IELTS prints the
// question number in-line with the sentence rather than above it.
function InlineBlank({ text, value, wordBank, disabled, onChange, badgeNumber }) {
  const idx = text.indexOf("___");
  const before = idx >= 0 ? text.slice(0, idx) : text;
  const after = idx >= 0 ? text.slice(idx + 3) : "";
  return (
    <span>
      {before}
      <span
        className="mono"
        style={{
          display: "inline-flex", alignItems: "center", justifyContent: "center",
          minWidth: 22, height: 22, borderRadius: 4, border: "1.5px solid var(--primary)",
          fontSize: 11, fontWeight: 700, margin: "0 6px", padding: "0 4px", verticalAlign: "middle",
        }}
      >
        {badgeNumber}
      </span>
      {wordBank ? (
        <select
          disabled={disabled}
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          className="inline-blank-input"
          style={{ display: "inline-block", width: "auto", minWidth: 160, verticalAlign: "middle" }}
        >
          <option value="">— chọn —</option>
          {wordBank.map((w, wi) => (
            <option key={wi} value={w}>{w}</option>
          ))}
        </select>
      ) : (
        <input
          type="text"
          disabled={disabled}
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          className="inline-blank-input"
          style={{ display: "inline-block", width: 170, verticalAlign: "middle" }}
        />
      )}
      {after}
    </span>
  );
}

// MatchingQuestion — IELTS Matching Headings / Matching Information /
// Matching Features / Matching Sentence Endings. One question object
// carries several "items" (things to match) against a shared, fixed
// "options" bank. The answer is stored as ONE array under
// answers[q.id] (one options-index per item, same order as q.items) so
// it flows through the exact same generic answers[q.id] collection the
// rest of the runner already uses — no special-casing needed elsewhere.
// "display": "grid" draws a radio-button table (best for short option
// labels — letters, names, section codes); "bank" draws one dropdown
// per item against the full-text option bank (best for long options —
// headings, sentence endings).
// How a matching question is shown. Like the computer-delivered IELTS:
//   "grid": tick table — Matching Information (options are just
//           paragraph letters A, B, C…).
//   "drag": drag-and-drop — Matching Headings, Matching Features (names),
//           Matching Sentence Endings (options are words or sentences).
// A bank can force one with "ui": "grid" | "drag" | "select".
export function matchingMode(q) {
  if (q.ui === "grid" || q.ui === "drag" || q.ui === "select") return q.ui;
  const short = (q.options || []).every((o) => String(o).trim().length <= 3);
  return short ? "grid" : "drag";
}

// Drag an option from the box onto a numbered slot (or tap an option, then
// tap a slot — works on phones too). Tapping a filled slot sends its option
// back. Options that may be used once (headings, sentence endings) leave
// the box when placed; names that may repeat stay in the box.
const MatchingDrag = memo(function MatchingDrag({ q, startIndex, selected, setAll, locked }) {
  const touch = useTouchDevice(); // finger: tap to pick, tap to place (dragging would fight with scrolling)
  const [picked, setPicked] = useState(null); // { opt, from }
  const [over, setOver] = useState(null);
  const reuse = q.reuse ?? (q.options.length < q.items.length || /more than once/i.test(q.q || ""));
  const used = new Set(selected.filter((v) => v !== null && v !== undefined));
  const pool = q.options.map((_, i) => i).filter((i) => reuse || !used.has(i));

  const write = (fn) => {
    if (locked) return;
    const next = [...selected];
    while (next.length < q.items.length) next.push(null);
    fn(next);
    setAll(next);
  };
  const place = (slot, opt, from) => write((next) => {
    if (from !== null && from !== undefined && from !== slot) next[from] = reuse ? next[from] : null;
    if (!reuse) for (let k = 0; k < next.length; k++) if (k !== slot && next[k] === opt) next[k] = null;
    next[slot] = opt;
  });
  const clear = (slot) => write((next) => { next[slot] = null; });

  const dragProps = (opt, from = null) => locked || touch ? {} : {
    draggable: true,
    onDragStart: (e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ opt, from })); e.dataTransfer.effectAllowed = "move"; },
  };
  const readDrop = (e) => { try { return JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return null; } };

  return (
    <div className="card stack dd">
      {q.q && <p style={{ margin: 0, lineHeight: 1.5, whiteSpace: "pre-line" }}>{q.q}</p>}
      <div
        className={`dd-pool ${over === "pool" ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver("pool"); }}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => { e.preventDefault(); setOver(null); const d = readDrop(e); if (d && d.from !== null) clear(d.from); }}
        onClick={() => { if (picked && picked.from !== null) { clear(picked.from); setPicked(null); } }}
      >
        {pool.length === 0 && <span className="muted" style={{ fontSize: 13 }}>Đã dùng hết lựa chọn</span>}
        {pool.map((oi) => (
          <span
            key={oi}
            role="button"
            tabIndex={locked ? -1 : 0}
            aria-pressed={Boolean(picked && picked.opt === oi && picked.from === null)}
            className={`dd-chip ${picked && picked.opt === oi && picked.from === null ? "picked" : ""} ${locked ? "locked" : ""}`}
            onClick={(e) => { e.stopPropagation(); if (locked) return; setPicked(picked && picked.opt === oi && picked.from === null ? null : { opt: oi, from: null }); }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
            {...dragProps(oi)}
          >
            {q.options[oi]}
          </span>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: 0 }}>{touch ? "Chạm vào một lựa chọn, rồi chạm vào ô trống. Chạm vào ô đã điền để gỡ ra." : "Kéo một lựa chọn vào ô trống (hoặc bấm chọn rồi bấm vào ô). Bấm vào ô đã điền để gỡ ra."}</p>
      <div className="stack" style={{ gap: 10 }}>
        {q.items.map((item, ii) => {
          const val = selected[ii];
          const filled = val !== null && val !== undefined;
          return (
            <div key={ii} className="dd-item">
              <span className="dd-num">{startIndex + ii + 1}</span>
              <span className="dd-text">{item}</span>
              <span
                className={`dd-slot ${filled ? "filled" : ""} ${over === ii ? "over" : ""} ${picked ? "awaiting" : ""}`}
                role="button"
                tabIndex={locked ? -1 : 0}
                aria-label={`Ô trả lời câu ${startIndex + ii + 1}`}
                onDragOver={(e) => { e.preventDefault(); setOver(ii); }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => { e.preventDefault(); setOver(null); const d = readDrop(e); if (d) place(ii, d.opt, d.from); }}
                onClick={() => {
                  if (locked) return;
                  if (picked) { place(ii, picked.opt, picked.from); setPicked(null); }
                  else if (filled) clear(ii);
                }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
              >
                {filled ? (
                  <span className="dd-chip in-slot" {...dragProps(val, ii)}>{q.options[val]}</span>
                ) : (
                  <span className="dd-placeholder">{picked ? "Bấm để đặt vào đây" : touch ? "Chạm để điền" : "Kéo thả vào đây"}</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});

const MatchingQuestion = memo(function MatchingQuestion({ q, startIndex, answers, onChange, locked }) {
  const selected = Array.isArray(answers[q.id]) ? answers[q.id] : [];

  const setItemAnswer = (itemIdx, optIdx) => {
    const next = [...selected];
    while (next.length < q.items.length) next.push(null);
    next[itemIdx] = optIdx;
    onChange(q.id, next);
  };

  const mode = matchingMode(q);
  if (mode === "drag") {
    return <MatchingDrag q={q} startIndex={startIndex} selected={selected} setAll={(next) => onChange(q.id, next)} locked={locked} />;
  }

  if (mode === "grid") {
    return (
      <div className="card" style={{ overflowX: "auto" }}>
        {q.q && <p style={{ marginBottom: 12, lineHeight: 1.5 }}>{q.q}</p>}
        <table>
          <thead>
            <tr>
              <th></th>
              {q.options.map((opt, oi) => (
                <th key={oi} style={{ textAlign: "center" }}>{opt}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.items.map((item, ii) => (
              <tr key={ii}>
                <td>
                  <span className="mono muted" style={{ fontSize: 12, marginRight: 8 }}>{startIndex + ii + 1}</span>
                  {item}
                </td>
                {q.options.map((opt, oi) => (
                  <td key={oi} style={{ textAlign: "center" }}>
                    <input
                      type="radio"
                      disabled={locked}
                      checked={selected[ii] === oi}
                      onChange={() => setItemAnswer(ii, oi)}
                      style={{ cursor: locked ? "not-allowed" : "pointer" }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="card stack">
      {q.q && <p style={{ marginBottom: 4, lineHeight: 1.5 }}>{q.q}</p>}
      {q.items.map((item, ii) => (
        <div key={ii}>
          <p className="mono muted" style={{ fontSize: 12, marginBottom: 4 }}>Câu {startIndex + ii + 1}</p>
          <p style={{ marginBottom: 8, lineHeight: 1.5 }}>{item}</p>
          <select
            disabled={locked}
            value={selected[ii] ?? ""}
            onChange={(e) => setItemAnswer(ii, e.target.value ? parseInt(e.target.value, 10) : null)}
          >
            <option value="">— Chọn đáp án —</option>
            {q.options.map((opt, oi) => (
              <option key={oi} value={oi}>{opt}</option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
});

// Splits `cell` on its single optional "___" and renders the part before,
// an InlineBlank-style input (or nothing if the cell has no blank), and
// the part after. Used by both the "table" format (per grid cell) and,
// via InlineBlank itself, non-table formats (per line).
function TableCell({ text, value, disabled, onChange, badgeNumber }) {
  if (!text.includes("___")) return <>{text}</>;
  return (
    <InlineBlank
      text={text}
      value={value}
      wordBank={undefined}
      disabled={disabled}
      onChange={onChange}
      badgeNumber={badgeNumber}
    />
  );
}

// TextCompletionQuestion — IELTS Sentence/Summary/Note/Table/Flow-chart/
// Form Completion, and diagram-label completion where captions sit in
// text beside a reference image (for blanks overlaid ON an image, see
// DiagramOverlay's "pin" instead — unchanged). One question object
// carries either "lines" (prose/notes/flow) or a "rows" grid (table),
// each with one or more "___" blanks; the answer is stored as ONE array
// under answers[q.id] (one string per blank, in reading order), same
// pattern as MatchingQuestion above.
//   - "flow": draws a ↓ arrow between steps.
//   - "notes": a line starting with "# " renders as a section heading
//     (no blank, no question number); a line starting with "- " (plus 2
//     extra leading spaces per nesting level, e.g. "  - " for one level
//     deeper) renders as an indented bullet — matching how IELTS prints
//     structured notes such as Section 4's headed, bulleted outlines.
//   - "table": a real HTML table from "columns" (optional header row)
//     and "rows" (a 2D grid of cell strings), each blank cell holding at
//     most one "___" — matching a booking form or a multi-column
//     comparison table exactly as printed, instead of flattened cards.
const TextCompletionQuestion = memo(function TextCompletionQuestion({ q, startIndex, answers, onChange, locked }) {
  const selected = Array.isArray(answers[q.id]) ? answers[q.id] : [];

  const setBlankAnswer = (blankIdx, val) => {
    const next = [...selected];
    while (next.length <= blankIdx) next.push("");
    next[blankIdx] = val;
    onChange(q.id, next);
  };

  if (q.format === "table") {
    let blankIdx = 0;
    return (
      <div className="card" style={{ overflowX: "auto" }}>
        {q.q && <p className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>{q.q}</p>}
        {q.imageUrl && <ZoomableImage src={q.imageUrl} alt="" className="mb-12" />}
        {q.title && <p style={{ fontWeight: 700, marginBottom: 12 }}>{q.title}</p>}
        <table className="text-completion-table">
          {q.columns && (
            <thead><tr>{q.columns.map((c, ci) => <th key={ci}>{c}</th>)}</tr></thead>
          )}
          <tbody>
            {q.rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => {
                  const hasBlank = cell.includes("___");
                  const thisBlankIdx = hasBlank ? blankIdx++ : null;
                  return (
                    <td key={ci}>
                      {hasBlank ? (
                        <TableCell
                          text={cell}
                          value={selected[thisBlankIdx]}
                          disabled={locked}
                          onChange={(val) => setBlankAnswer(thisBlankIdx, val)}
                          badgeNumber={startIndex + thisBlankIdx + 1}
                        />
                      ) : cell}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // prose / notes / flow — precompute which lines are headings (no blank,
  // no number) so numbering skips them cleanly.
  let blankIdx = 0;
  return (
    <div className="card">
      {q.q && <p className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>{q.q}</p>}
      {q.imageUrl && <ZoomableImage src={q.imageUrl} alt="" className="mb-12" />}
      {q.title && <p style={{ fontWeight: 700, marginBottom: 12 }}>{q.title}</p>}
      <div className={q.format === "notes" ? "notes-outline" : "stack"}>
        {q.lines.map((line, li) => {
          if (q.format === "notes" && line.text.startsWith("# ")) {
            return <p key={li} className="notes-outline-h1">{line.text.slice(2)}</p>;
          }
          const bulletMatch = q.format === "notes" ? line.text.match(/^(\s*)-\s?(.*)$/) : null;
          const lineText = bulletMatch ? bulletMatch[2] : line.text;
          const hasBlank = lineText.includes("___");
          const thisBlankIdx = hasBlank ? blankIdx++ : null;
          const inline = hasBlank ? (
            <InlineBlank
              text={lineText}
              value={selected[thisBlankIdx]}
              wordBank={q.wordBank}
              disabled={locked}
              onChange={(val) => setBlankAnswer(thisBlankIdx, val)}
              badgeNumber={startIndex + thisBlankIdx + 1}
            />
          ) : (
            <>{lineText}</>
          );
          if (bulletMatch) {
            const depth = Math.floor(bulletMatch[1].length / 2);
            return (
              <p key={li} className="notes-outline-bullet" style={{ marginLeft: depth * 22 }}>
                <span className="notes-outline-dot">{depth > 0 ? "–" : "•"}</span>
                <span style={{ lineHeight: 1.8 }}>{inline}</span>
              </p>
            );
          }
          return (
            <div key={li}>
              <p style={{ lineHeight: 1.8, margin: 0 }}>{inline}</p>
              {q.format === "flow" && li < q.lines.length - 1 && (
                <p className="muted" style={{ margin: "2px 0 2px 4px" }}>↓</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

// How many numbered slots a question occupies on screen / in "Câu N"
// numbering. Most types are exactly 1 slot; matching/text_completion
// bundle several IELTS-numbered blanks into one question object, so
// they must count as (items.length / lines.length) slots instead —
// otherwise every question after one of these would be numbered wrong.
function countTextCompletionBlanks(q) {
  if (q.format === "table") {
    return (q.rows || []).reduce((n, row) => n + row.reduce((rn, cell) => rn + (cell.match(/___/g) || []).length, 0), 0);
  }
  // "notes" headings ("# ...") and plain bullets with no "___" (e.g. a
  // descriptive sub-point sitting among blanked ones) take up a line but
  // have no blank and no question number — only lines with an actual
  // "___" (checked after stripping a leading bullet marker, if any) count.
  return (q.lines || []).filter((l) => {
    if (l.text.startsWith("# ")) return false;
    const bulletMatch = l.text.match(/^\s*-\s?(.*)$/);
    const ownText = bulletMatch ? bulletMatch[1] : l.text;
    return ownText.includes("___");
  }).length;
}

function questionWeight(q) {
  // A "note" is a group heading/instruction, not a question: it takes no
  // numbered slot. Every count of "how many questions" (section start
  // numbers, the answered counter, the intro screen) goes through this
  // function, so they all stay consistent with the on-screen numbering.
  if (q.type === "note") return 0;
  if (q.type === "matching") return Array.isArray(q.items) ? q.items.length : 1;
  if (q.type === "text_completion") return countTextCompletionBlanks(q) || 1;
  // A "choose N" multi_select (e.g. IELTS "Questions 19 and 20 — choose
  // TWO letters") occupies N numbered slots on the real answer sheet, not
  // just 1 — otherwise every question after it would be numbered one (or
  // more) too low. selectCount (not q.a, which is stripped before this
  // content reaches the browser) is how many correct answers it expects.
  if (q.type === "multi_select") return q.selectCount || 1;
  return 1;
}

// Groups consecutive gap questions that share the same imageUrl AND
// have pin coordinates into DiagramOverlay blocks. All other questions
// render as individual QuestionCards as before.
const QuestionListBlock = memo(function QuestionListBlock({ questions, answers, setAnswers, startIndex = 0, locked }) {
  const handleChange = useCallback((qId, val) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }));
  }, [setAnswers]);

  // Build render groups: each group is a QuestionCard, a DiagramOverlay
  // (consecutive gap questions with same imageUrl+pin), a MatchingQuestion,
  // or a TextCompletionQuestion. "runningIndex" (not a plain +1 per loop
  // step) tracks the on-screen question number, since matching/
  // text_completion each occupy several numbered slots — see questionWeight.
  const groups = [];
  let i = 0;
  let runningIndex = startIndex;
  while (i < questions.length) {
    const q = questions[i];
    const hasDiagram = q.type === "gap" && q.imageUrl && q.pin && q.pin.x != null;
    if (hasDiagram) {
      // Collect all consecutive questions with the same imageUrl that have pins
      const imgUrl = q.imageUrl;
      let j = i;
      while (
        j < questions.length &&
        questions[j].type === "gap" &&
        questions[j].imageUrl === imgUrl
      ) j++;
      const count = j - i;
      groups.push({ type: "diagram", questions: questions.slice(i, j), startIndex: runningIndex });
      runningIndex += count;
      i = j;
    } else if (q.type === "note") {
      // A group heading/instruction — shown between questions, never
      // numbered and never answerable, so it does not advance runningIndex.
      groups.push({ type: "note", q });
      i++;
    } else if (q.type === "matching") {
      groups.push({ type: "matching", q, startIndex: runningIndex });
      runningIndex += questionWeight(q);
      i++;
    } else if (q.type === "text_completion") {
      groups.push({ type: "text_completion", q, startIndex: runningIndex });
      runningIndex += questionWeight(q);
      i++;
    } else {
      groups.push({ type: "card", q, index: runningIndex });
      runningIndex += questionWeight(q);
      i++;
    }
  }

  return (
    <div className="stack">
      {groups.map((g, gi) => {
        if (g.type === "diagram") {
          return (
            <DiagramOverlay
              key={`diagram-${gi}`}
              questions={g.questions}
              answers={answers}
              onChange={handleChange}
              locked={locked}
              startIndex={g.startIndex}
            />
          );
        }
        if (g.type === "note") {
          return (
            <div key={g.q.id} className="section-note">
              {g.q.q.split("\n").map((line, li) => <p key={li}>{line}</p>)}
            </div>
          );
        }
        if (g.type === "matching") {
          return (
            <MatchingQuestion
              key={g.q.id}
              q={g.q}
              startIndex={g.startIndex}
              answers={answers}
              onChange={handleChange}
              locked={locked}
            />
          );
        }
        if (g.type === "text_completion") {
          return (
            <TextCompletionQuestion
              key={g.q.id}
              q={g.q}
              startIndex={g.startIndex}
              answers={answers}
              onChange={handleChange}
              locked={locked}
            />
          );
        }
        return (
          <QuestionCard
            key={g.q.id}
            q={g.q}
            qId={g.q.id}
            index={g.index}
            answer={answers[g.q.id]}
            locked={locked}
            onChange={handleChange}
          />
        );
      })}
    </div>
  );
});

function isAnswered(val) {
  if (val === undefined || val === null) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const newAttempt = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const LISTEN_STATE = { playing: "🔊 Đang phát", next: "⏳ Sắp phát", waiting: "Chưa phát", played: "✓ Đã phát xong", ask: "⏳ Chờ bật audio", error: "⚠ Lỗi audio" };

// Always in view during Listening: what the recording is doing now.
function ListenBar({ listen, title, pinned, reviewLeft }) {
  const again = listen.maxPlays > 1 ? ` (lần ${listen.play}/${listen.maxPlays})` : "";
  return (
    <div className={`listen-bar ${listen.phase} ${pinned ? "pinned" : ""}`} role="status">
      {listen.phase === "lead" && <span>⏳ Audio <b>{title}</b>{again} tự phát sau <b>{listen.secondsLeft}</b> giây</span>}
      {listen.phase === "gap" && <span>⏳ Nghỉ giữa phần — <b>{title}</b> tự phát sau <b>{listen.secondsLeft}</b> giây</span>}
      {listen.phase === "play" && <span>🔊 Đang phát <b>{title}</b>{again}</span>}
      {listen.phase === "done" && (reviewLeft !== null
        ? <span>✓ Audio đã kết thúc — kiểm tra lại câu trả lời, phần Listening tự nộp sau <b>{reviewLeft}</b> giây</span>
        : <span>✓ Audio đã kết thúc — kiểm tra lại câu trả lời rồi bấm nút ở cuối trang.</span>)}
      {listen.phase === "ask" && <><span>Trình duyệt chặn âm thanh tự động.</span><button type="button" className="btn btn-sm" onClick={listen.retry}>▶ Bấm để nghe</button></>}
      {listen.phase === "error" && <><span>⚠ Không tải được audio <b>{title}</b> — báo giáo viên.</span><button type="button" className="btn btn-sm" onClick={listen.retry}>Thử lại</button></>}
    </div>
  );
}

export default function TestRunner({ config }) {
  const SECTION_STEPS = ALL_SKILLS.filter((s) => config.skills.includes(s));
  const [content, setContent] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [stage, setStage] = useState("intro");
  const [furthestIndex, setFurthestIndex] = useState(0);
  const [name, setName] = useState("");
  const [targetBand, setTargetBand] = useState("");
  const [gAns, setGAns] = useState({});
  const [rAns, setRAns] = useState({});
  const [lAns, setLAns] = useState({});
  // Keyed by task index (0 = Task 1, 1 = Task 2, ...) since writing can
  // now hold more than one task, each with its own answer box.
  const [writingAnswers, setWritingAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedId, setSubmittedId] = useState("");
  // Practice mode (set per session by the teacher): no timers, listening
  // with pause/seek and unlimited replays, answer review after submitting.
  // Everything else — and all of exam mode — runs the same code as before.
  const practice = config.mode === "practice";
  const [review, setReview] = useState(null);
  // Exam mode: recordings start by themselves, one after the other.
  const listen = useAutoListening({ sections: content?.listening?.sections, plays: config.listeningPlays, enabled: !practice });
  // Exam mode: parts are done one by one. Submitting a part locks it —
  // no going back — and Listening opens only from the "Sẵn sàng nghe"
  // screen, so nobody reads its questions while Reading is still running.
  const [locked, setLocked] = useState({}); // { reading: { at, left, auto } }
  const [listenOpen, setListenOpen] = useState(false);
  const [reopened, setReopened] = useState(null); // { skill, back, since } — a part the teacher opened again
  const [confirmPart, setConfirmPart] = useState(null); // skill waiting for the "Nộp phần" confirmation
  const [pauseSince, setPauseSince] = useState(null); // teacher pause, ms
  const [reviewUntil, setReviewUntil] = useState(null); // end of the 30 s check before a held pause
  const attemptRef = useRef(null);
  const restartNote = useRef(null); // name|class of an unfinished test the student chose to drop
  const doneReopen = useRef(null);
  const liveState = stage === "listening" && !practice ? (listenOpen ? "listening" : "ready") : SECTION_STEPS.includes(stage) ? stage : "";
  // Phrases the student highlighted, per zone — sent with the submission.
  const [highlights, setHighlights] = useState({});
  const reportHl = useCallback((key, label, items) => setHighlights((p) => ({ ...p, [key]: { label, items } })), []);
  // Class the student studies in — fixed by the link when the teacher set
  // one, otherwise typed by the student ("fl-1" and "FL1" are the same).
  const [studentClass, setStudentClass] = useState(config.className || "");
  const classKey = normalizeClassName(config.className || studentClass);
  // Exam mode only: fullscreen + leave/paste log (see ExamIntegrity.jsx).
  const integrity = useExamIntegrity({ enabled: !practice, active: SECTION_STEPS.includes(stage) && pauseSince === null, section: stage });

  // deadline timestamps (ms epoch) for timed stages, set the first time
  // the student enters that stage. null = not started / not timed.
  const [deadlines, setDeadlines] = useState({});
  const [expired, setExpired] = useState({}); // { grammar: true, ... } once time has run out
  const [now, setNow] = useState(Date.now());
  const autoActionDone = useRef({});
  const submittedRef = useRef(false);

  // ---- Autosave (see useDraft.jsx): every change is kept on this computer
  // and, every 20 s, on the server — a power cut / closed tab / other
  // computer can continue the test where it stopped.
  const draftKey = config.sessionId ? `s:${config.sessionId}` : config.assignmentId ? `a:${config.assignmentId}` : `b:${config.contentBankId || "default"}`;
  const getSnapshot = () => ({ v: 1, kind: "ielts", stage, furthestIndex, name, targetBand, studentClass, gAns, rAns, lAns, writingAnswers, listen: { ...listen.snapshot(), total: listen.total }, deadlines, expired, limits: config.timeLimits, highlights, integrity: integrity.snapshot(), ...(practice ? {} : { locked, listenOpen, reopened, pauseSince, attempt: attemptRef.current, progress: progressOf(), doneReopen: doneReopen.current }) });
  const draft = useDraft({
    key: draftKey,
    active: SECTION_STEPS.includes(stage) && !submittedRef.current,
    name,
    classKey,
    getSnapshot,
    deps: [stage, furthestIndex, gAns, rAns, lAns, writingAnswers, listen.saveMark, deadlines, expired, highlights, locked, listenOpen, reopened, pauseSince],
  });
  const lockMark = Object.keys(locked).map((k) => `${k}${locked[k].at}`).join("|");
  const partSaved = usePartSave({ mark: `${lockMark}/${listenOpen}/${reopened?.since || 0}`, active: !practice && Boolean(liveState) && !submittedRef.current, draftKey, name, classKey, getSnapshot });
  const lastSkill = SECTION_STEPS[SECTION_STEPS.length - 1];
  const live = useLiveControl({ enabled: !practice && Boolean(config.sessionId) && !submittedRef.current, draftKey, name, classKey, state: liveState, later: lastSkill !== "listening", attempt: attemptRef.current });
  const [pendingDraft, setPendingDraft] = useState(null); // { draft, fromServer }
  const dismissedDrafts = useRef(new Set());
  const usableDraft = (d) => d && d.kind === "ielts" && SECTION_STEPS.includes(d.stage) && !dismissedDrafts.current.has(d.savedAt);
  // A test left unfinished on this computer…
  useEffect(() => {
    const d = readLocalDraft(draftKey);
    if (usableDraft(d)) setPendingDraft({ draft: d, fromServer: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // …or on the server, once name and class are typed (another computer).
  useEffect(() => {
    if (stage !== "intro" || pendingDraft || !name.trim() || !classKey) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const d = await fetchServerDraft(draftKey, name, classKey);
      if (!cancelled && usableDraft(d)) setPendingDraft({ draft: d, fromServer: true });
    }, 700);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, classKey, stage, pendingDraft]);
  const resumeDraft = () => {
    const d = pendingDraft?.draft;
    if (!d) return;
    if (!config.student && d.name) setName(d.name);
    setTargetBand(d.targetBand || "");
    if (!config.className && d.studentClass) setStudentClass(d.studentClass);
    setGAns(d.gAns || {});
    setRAns(d.rAns || {});
    setLAns(d.lAns || {});
    setWritingAnswers(d.writingAnswers || {});
    listen.restore(d.listen);
    listen.unlock();
    setHighlights(d.highlights || {});
    setExpired(d.expired || {});
    for (const [k, v] of Object.entries(d.expired || {})) if (v) autoActionDone.current[k] = true;
    setDeadlines(rebaseDeadlines(d.deadlines, d.limits, config.timeLimits));
    setFurthestIndex(Number(d.furthestIndex) || 0);
    integrity.restore(d.integrity);
    if (!practice) {
      attemptRef.current = d.attempt || newAttempt();
      doneReopen.current = d.doneReopen || null;
      // Saved before parts existed: everything before the current one counts as submitted.
      const at = SECTION_STEPS.indexOf(d.stage);
      setLocked(d.locked || Object.fromEntries(SECTION_STEPS.slice(0, at).map((k) => [k, { at: d.savedAt, left: 0 }])));
      const started = d.listen && !["idle", "done"].includes(d.listen.phase);
      setListenOpen(typeof d.listenOpen === "boolean" ? d.listenOpen : Boolean(d.listen && d.listen.phase !== "idle"));
      setReopened(d.reopened || null);
      if (started) listen.begin();
      const ps = Number(d.pauseSince) || null;
      setPauseSince(ps);
      if (ps) live.assume({ paused: true });
      else integrity.start();
    }
    setPendingDraft(null);
    setStage(d.stage);
  };
  const discardDraft = () => {
    if (pendingDraft?.draft) {
      dismissedDrafts.current.add(pendingDraft.draft.savedAt);
      restartNote.current = `${(pendingDraft.draft.name || "").trim().toLowerCase()}|${normalizeClassName(config.className || pendingDraft.draft.studentClass)}`;
    }
    setPendingDraft(null);
  };

  // Text size preference — set via the control cluster in the top-right
  // corner and read from the shared ThemeProvider, so a change applies
  // to this test view instantly (no separate copy of the state to keep
  // in sync) and persists across pages.
  const { fontSize } = useFontSize();
  const screenZoom = useScreenZoom(fontSize);
  const touch = useTouchDevice();

  // Draggable divider ratio for the Reading split-screen (percentage
  // width of the passage column), shared across all sections on the page.
  const [splitRatio, setSplitRatio] = useState(50);
  const splitRef = useRef(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    let frame = 0; // at most one redraw per screen refresh
    const move = (clientX) => {
      if (!draggingRef.current || !splitRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!splitRef.current) return;
        const rect = splitRef.current.getBoundingClientRect();
        const pct = ((clientX - rect.left) / rect.width) * 100;
        setSplitRatio(Math.min(75, Math.max(25, pct)));
      });
    };
    const onMouseMove = (e) => move(e.clientX);
    const onTouchMove = (e) => { if (e.touches[0]) move(e.touches[0].clientX); };
    const onEnd = () => { draggingRef.current = false; document.body.style.cursor = ""; };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("mouseup", onEnd);
    window.addEventListener("touchend", onEnd);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("mouseup", onEnd);
      window.removeEventListener("touchend", onEnd);
    };
  }, []);

  const startDrag = () => {
    draggingRef.current = true;
    document.body.style.cursor = "col-resize";
  };

  // A new part of the test starts at its top (the student does not have to
  // scroll back up): the page and the scrolled reading-passage panes.
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.querySelectorAll(".reading-passage-pane, .reading-questions-pane").forEach((el) => { el.scrollTop = 0; });
  }, [stage]);

  const goStage = (next) => {
    const idx = SECTION_STEPS.indexOf(next);
    if (idx >= 0) setFurthestIndex((f) => Math.max(f, idx));
    if (idx >= 0 && config.timeLimits[next] && !deadlines[next]) {
      setDeadlines((prev) => ({ ...prev, [next]: Date.now() + config.timeLimits[next] * 60 * 1000 }));
    }
    setNow(Date.now());
    setStage(next);
  };

  useEffect(() => {
    const url = config.contentBankId ? `/api/content?bank=${encodeURIComponent(config.contentBankId)}` : "/api/content";
    fetch(url, { cache: "no-store" })
      .then((r) => r.json())
      .then(setContent)
      .catch(() => setLoadError("Không tải được đề thi. Vui lòng tải lại trang."));
  }, []);

  // ticking clock for countdown displays + auto-advance/auto-submit
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // While paused every clock reads the moment the pause began.
  const clockNow = pauseSince !== null ? Math.min(now, pauseSince) : now;
  useEffect(() => {
    // Nothing runs out once the test is submitted (this used to submit a
    // second copy when Writing time ended after an early submission), nor
    // while the teacher has paused the test. Only the part on screen counts.
    if (stage === "done" || submittedRef.current || pauseSince !== null || !content) return;
    const dl = ["grammar", "reading", "writing"].includes(stage) ? deadlines[stage] : null;
    if (!dl || now < dl || autoActionDone.current[stage]) return;
    autoActionDone.current[stage] = true;
    submitPart(stage, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  // Recordings start from the "Sẵn sàng nghe" screen (5 s later).
  useEffect(() => {
    if (stage === "listening" && !practice && listenOpen && content?.listening) listen.begin();
    else if (stage === "done") listen.finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, content, listenOpen]);

  // Submit one part and lock it. The last part submits the whole test.
  const submitPart = (skill, auto = false) => {
    setConfirmPart(null);
    setReviewUntil(null);
    if (skill === "listening") listen.finish();
    const at = Date.now();
    const left = deadlines[skill] ? Math.max(0, deadlines[skill] - at) : 0;
    integrity.note(auto && skill !== "listening" ? "part_timeup" : "part_submit");
    if (isLastStep(skill) && !(reopened?.skill === skill)) {
      if (auto && skill === "writing") setExpired((p) => ({ ...p, writing: true }));
      submit();
      return;
    }
    setLocked((p) => ({ ...p, [skill]: { at, left, ...(auto && skill !== "listening" ? { auto: true } : {}) } }));
    setDeadlines((p) => ({ ...p, [skill]: null }));
    if (reopened?.skill === skill) {
      // Back to the part the student was called away from; its clock did
      // not run in the meantime.
      const { back, since } = reopened;
      setDeadlines((p) => (p[back] ? { ...p, [back]: p[back] + (at - since) } : p));
      setReopened(null);
      setNow(at);
      setStage(back);
      return;
    }
    if (skill === "listening" && live.hold) {
      // The teacher asked to stop after Listening: pause before Writing
      // shows; its clock starts when the student is let in.
      live.assume({ hold: false, paused: true });
      integrity.note("pause");
      setPauseSince(at);
    }
    setNow(at);
    goStage(nextAfter(skill));
  };
  const askPart = (skill) => setConfirmPart(skill);

  // ---- Teacher controls
  useEffect(() => {
    if (!live.paused || pauseSince !== null || !liveState || liveState === "listening" || submittedRef.current) return;
    setConfirmPart(null);
    integrity.note("pause");
    setPauseSince(Date.now());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.paused, liveState, pauseSince]);
  const continueAfterPause = () => {
    if (pauseSince === null || live.paused) return;
    const ms = Math.max(0, Date.now() - pauseSince);
    setDeadlines((p) => (p[stage] ? { ...p, [stage]: p[stage] + ms } : p));
    setNow(Date.now());
    setPauseSince(null);
    integrity.note("unpause", { ms });
    integrity.start();
  };
  // Held pause: 30 seconds to check the answers, then Listening is submitted.
  const holdEnding = live.hold && liveState === "listening" && listen.phase === "done";
  useEffect(() => { setNow(Date.now()); setReviewUntil(holdEnding ? Date.now() + 30000 : null); }, [holdEnding]);
  useEffect(() => {
    if (reviewUntil && now >= reviewUntil && liveState === "listening") submitPart("listening", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, reviewUntil]);
  // A submitted part opened again by the teacher.
  useEffect(() => {
    const o = live.reopen;
    if (!o || !liveState || liveState === "listening" || pauseSince !== null) return;
    if (doneReopen.current !== o.id && locked[o.skill] && !reopened) {
      doneReopen.current = o.id;
      const at = Date.now();
      setConfirmPart(null);
      setLocked((p) => { const n = { ...p }; delete n[o.skill]; return n; });
      setExpired((p) => ({ ...p, [o.skill]: false }));
      autoActionDone.current[o.skill] = false;
      setDeadlines((p) => ({ ...p, [o.skill]: config.timeLimits[o.skill] ? at + o.minutes * 60000 : null }));
      setReopened({ skill: o.skill, back: stage, since: at });
      integrity.note("part_reopen");
      setNow(at);
      setStage(o.skill);
    }
    live.acknowledge(o.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.reopen?.id, liveState, pauseSince]);
  // The teacher collected the test: hand in what is here.
  const [collected, setCollected] = useState(false);
  useEffect(() => {
    if (!live.collect || !liveState || collected || submittedRef.current) return;
    setCollected(true);
    listen.finish();
    integrity.note("collected");
    submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.collect, liveState]);

  const wordsOf = (text) => (text || "").trim().length === 0 ? 0 : text.trim().split(/\s+/).length;
  const writingTasks = content?.writing?.tasks || [];
  const writingWordCount = writingTasks.reduce((n, _, ti) => n + wordsOf(writingAnswers[ti]), 0);
  // Counts answered numbered slots (a 5-item matching group = 5 questions,
  // a "choose TWO" = 2, a note = 0), so "x/y đã trả lời" uses the same
  // numbering the student sees, instead of counting question objects.
  const answeredSlots = (q, val) => {
    if (q.type === "note") return 0;
    if (q.type === "matching" || q.type === "text_completion") {
      return Array.isArray(val) ? val.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").length : 0;
    }
    if (q.type === "multi_select") return Array.isArray(val) ? Math.min(val.length, q.selectCount || 1) : 0;
    return isAnswered(val) ? 1 : 0;
  };
  const answeredCount = (answers, qs) => qs.reduce((n, q) => n + answeredSlots(q, answers[q.id]), 0);
  const totalSlots = (qs) => qs.reduce((n, q) => n + questionWeight(q), 0);

  // Only include stages the content bank actually has data for.
  const activeSteps = SECTION_STEPS.filter((s) => content?.[s]);
  function isLastStep(s) { return activeSteps[activeSteps.length - 1] === s; }
  function nextAfter(s) { return activeSteps[activeSteps.indexOf(s) + 1] || activeSteps[activeSteps.length - 1] || s; }
  // [answered, total] of a part; Writing: [words].
  function partCount(s) {
    if (s === "writing") return [writingWordCount];
    const qs = s === "grammar" ? content.grammar || [] : flattenSectionQuestions(content[s]?.sections);
    return [answeredCount(s === "grammar" ? gAns : s === "reading" ? rAns : lAns, qs), totalSlots(qs)];
  }
  function progressOf() { return Object.fromEntries(activeSteps.map((s) => [s, partCount(s)])); }

  // Combine every task's answer into the single writing_text column the
  // backend stores. A lone task is sent as-is (matches older single-task
  // banks 1:1); 2+ tasks get a "TASK n" label so the teacher's review
  // screen still shows which paragraph belongs to which task.
  const combinedWritingText = () => {
    if (writingTasks.length <= 1) return writingAnswers[0] || "";
    return writingTasks.map((_, ti) => `TASK ${ti + 1}\n${writingAnswers[ti] || ""}`).join("\n\n\n");
  };

  const submit = async () => {
    // One submission per attempt: a click, the Writing timer and a second
    // click can no longer each send their own copy.
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentName: name,
          studentClass: classKey,
          integrity: integrity.report(),
          targetBand,
          sessionId: config.sessionId || null,
          contentBankId: config.contentBankId || null,
          skills: SECTION_STEPS,
          grammarAnswers: gAns,
          readingAnswers: rAns,
          listeningAnswers: lAns,
          highlights: Object.keys(highlights).sort().map((k) => highlights[k]).filter((h) => h.items.length),
          writingText: combinedWritingText(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể nộp bài.");
      setSubmittedId(data.id);
      draft.clear();
      if (practice && data.review) setReview(data.review);
      setStage("done");
    } catch (err) {
      submittedRef.current = false; // allow a retry after a real error
      setSubmitError(err.message);
    }
    setSubmitting(false);
  };

  if (loadError) {
    return <div className="wrap"><div className="card"><p className="accent">{loadError}</p></div></div>;
  }
  if (!content) {
    return <div className="wrap"><div className="card"><p className="muted">Đang tải đề thi…</p></div></div>;
  }

  const readingFlat = flattenSectionQuestions(content.reading?.sections);
  const listeningFlat = flattenSectionQuestions(content.listening?.sections);

  // The last section gets the submit button (a test without Writing used
  // to have no way to submit).
  const submitBtn = (skill) => (
    <span style={{ textAlign: "right" }}>
      <button className="btn" disabled={submitting} onClick={() => (practice ? submit() : askPart(skill))}>{submitting ? "Đang nộp bài…" : "Nộp bài →"}</button>
      {submitError && <span className="accent" style={{ display: "block", fontSize: 13, marginTop: 6 }}>⚠ {submitError}</span>}
    </span>
  );
  const nextBtn = (skill) => practice
    ? <button className="btn" onClick={() => goStage(nextAfter(skill))}>Tiếp theo →</button>
    : <button className="btn" onClick={() => askPart(skill)}>{reopened?.skill === skill ? `Nộp lại phần ${SKILL_TITLES[skill]} →` : `Nộp phần ${SKILL_TITLES[skill]} →`}</button>;

  return (
    <div className={`${["reading", "writing"].includes(stage) ? "wrap-reading" : "wrap"} ${pauseSince !== null && SECTION_STEPS.includes(stage) ? "runner-paused" : ""} test-runner notranslate`} translate="no" style={screenZoom.style} spellCheck={false}>
      {integrity.overlay}
      {confirmPart && confirmPart === stage && (
        <div className="integrity-modal" role="dialog" aria-modal="true">
          <div className="integrity-modal-card neutral">
            <p className="integrity-modal-title" style={{ color: "var(--primary)" }}>{isLastStep(stage) && !reopened ? "Nộp bài?" : `Nộp phần ${SKILL_TITLES[stage]}?`}</p>
            {stage === "listening" && listen.running && <p className="accent"><b>Audio chưa phát hết.</b> Nộp bây giờ thì audio dừng hẳn, không nghe lại được.</p>}
            {stage !== "writing" && partCount(stage)[0] < partCount(stage)[1] && <p>Còn <b>{partCount(stage)[1] - partCount(stage)[0]} câu</b> chưa trả lời.</p>}
            {stage === "writing" && <p>Bạn đã viết <b>{writingWordCount} từ</b>.</p>}
            {deadlines[stage] && config.timeLimits[stage] ? <p>Thời gian còn lại: <b>{formatClock(deadlines[stage] - clockNow)}</b>{isLastStep(stage) ? "." : " — không cộng sang phần sau."}</p> : null}
            <p>{isLastStep(stage) && !reopened ? "Nộp rồi thì không sửa được nữa." : "Nộp rồi thì không quay lại phần này được."}</p>
            <div className="row" style={{ gap: 10, justifyContent: "flex-end" }}>
              <button type="button" className="btn-ghost" onClick={() => setConfirmPart(null)}>Làm tiếp</button>
              <button type="button" className="btn" disabled={submitting} onClick={() => submitPart(stage)}>{isLastStep(stage) && !reopened ? "Nộp bài" : `Nộp phần ${SKILL_TITLES[stage]}`}</button>
            </div>
          </div>
        </div>
      )}
      {pauseSince !== null && SECTION_STEPS.includes(stage) && (
        <div className="pause-screen" role="alertdialog" aria-modal="true" aria-live="polite">
          <div className="pause-card">
            <div className="pause-icon" aria-hidden="true">{live.paused ? "⏸" : "▶"}</div>
            {live.paused ? (
              <>
                <h2>Bài thi đang tạm dừng</h2>
                <p>Giáo viên gọi đi test Speaking.</p>
                <p className="muted" style={{ fontSize: 14 }}>Bài làm đã được lưu, đồng hồ đang đứng lại. Đừng tắt máy — khi giáo viên cho phép, bạn quay lại đây để làm tiếp.</p>
              </>
            ) : (
              <>
                <h2>Giáo viên đã cho làm tiếp</h2>
                <p>Bấm nút dưới để {liveState === "ready" ? "quay lại màn hình chờ Listening" : `vào phần ${SKILL_TITLES[stage]} — đồng hồ chạy từ lúc bạn bấm`}.</p>
                <button type="button" className="btn" onClick={continueAfterPause} autoFocus>Làm tiếp bài thi →</button>
              </>
            )}
          </div>
        </div>
      )}
      <div className="topbar">
        <div>
          <p className="serif" style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{config.name || "Bài kiểm tra IELTS"}</p>
          <p className="mono muted" style={{ fontSize: 12, margin: 0 }}>
            {stage === "intro" ? "Bắt đầu" : stage === "done" ? "Hoàn tất" : `Bước ${activeSteps.indexOf(stage) + 1}/${activeSteps.length}`}
          </p>
        </div>
        <BrandBar />
      </div>

      {!practice && SECTION_STEPS.includes(stage) && (
        <div className="part-steps">
          {activeSteps.map((s, i) => (
            <span key={s} className={`part-step ${s === stage ? "current" : locked[s] ? "done" : ""}`} aria-current={s === stage ? "step" : undefined}>
              {locked[s] ? "✓" : `${i + 1}.`} {SKILL_TITLES[s]}{locked[s] ? " đã nộp" : ""}
            </span>
          ))}
          {partSaved === "waiting"
            ? <span className="autosave-note accent">⚠ Chưa gửi được lên hệ thống — bài vẫn giữ trên máy, web đang tự gửi lại.</span>
            : draft.savedAt && <span className="autosave-note" title="Bài làm được lưu tự động — mất điện / tắt máy vẫn làm tiếp được">💾 Đã tự lưu {new Date(draft.savedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
        </div>
      )}
      {["reading", "writing"].includes(stage) && <p className="rotate-hint">↻ Xoay ngang máy để xem đề và phần trả lời cạnh nhau.</p>}
      {reopened && stage === reopened.skill && <p className="success" role="status" style={{ marginBottom: 12 }}>Giáo viên đã mở lại phần này. Làm xong bấm “Nộp lại phần {SKILL_TITLES[stage]}” để quay về phần đang làm.</p>}

      {practice && SECTION_STEPS.includes(stage) && (
        <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: "wrap", justifyContent: "flex-start" }}>
          {activeSteps.map((s, i) => {
            const enabled = SECTION_STEPS.indexOf(s) <= furthestIndex;
            const active = s === stage;
            return (
              <button
                key={s}
                disabled={!enabled}
                onClick={() => enabled && setStage(s)}
                className={active ? "btn btn-sm" : "btn-ghost btn-sm"}
                title={enabled ? "Xem lại phần này" : "Chưa mở tới phần này"}
              >
                {i + 1}. {SKILL_TITLES[s]}
              </button>
            );
          })}
          {draft.savedAt && <span className="autosave-note" title="Bài làm được lưu tự động — mất điện / tắt máy vẫn làm tiếp được">💾 Đã tự lưu {new Date(draft.savedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
        </div>
      )}

      {liveState === "listening" && content.listening && (
        <ListenBar listen={listen} pinned reviewLeft={reviewUntil ? Math.max(0, Math.ceil((reviewUntil - now) / 1000)) : null} title={content.listening.sections[listen.current]?.title || `Section ${listen.current + 1}`} />
      )}

      {["grammar", "reading", "writing"].includes(stage) && config.timeLimits[stage] && (
        <div className="timer-pin">
          <span className={`timer-badge ${deadlines[stage] && clockNow >= deadlines[stage] - 60000 ? "low" : ""}`}>
            ⏱ {deadlines[stage] ? formatClock(deadlines[stage] - clockNow) : `${config.timeLimits[stage]}:00`}
          </span>
        </div>
      )}

      {stage === "intro" && (
        <div>
          {pendingDraft && <DraftPrompt draft={pendingDraft.draft} fromServer={pendingDraft.fromServer} onResume={resumeDraft} onDiscard={discardDraft} />}
          <div className="card card-strong">
            <p style={{ marginBottom: 8 }}>Nhập tên của bạn:</p>
            <input type="text" placeholder="Nguyễn Văn A" value={name} onChange={(e) => setName(e.target.value)} />
            <p style={{ margin: "16px 0 8px" }}>Lớp đang học:</p>
            {config.className ? (
              <input type="text" value={config.className} disabled title="Lớp do giáo viên gán cho link thi này" />
            ) : (
              <>
                <input type="text" placeholder="VD: FL1" value={studentClass} onChange={(e) => setStudentClass(e.target.value)} />
                {studentClass.trim() && classKey !== studentClass.trim() && (
                  <p className="mono muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Sẽ ghi nhận là lớp: <b>{classKey}</b></p>
                )}
              </>
            )}
            {config.category === "placement" && (
              <>
                <p style={{ margin: "16px 0 8px" }}>Mục tiêu band điểm hiện tại của bạn:</p>
                <select value={targetBand} onChange={(e) => setTargetBand(e.target.value)}>
                  <option value="">— Chọn mục tiêu —</option>
                  {BAND_OPTIONS.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </>
            )}
          </div>
          <div className="card">
            <p className="mono muted" style={{ fontSize: 12, marginBottom: 10 }}>CẤU TRÚC BÀI TEST</p>
            <ul style={{ paddingLeft: 18, margin: 0, lineHeight: 1.9 }}>
              {activeSteps.includes("grammar") && <li>Ngữ pháp & Từ vựng: {content.grammar.length} câu trắc nghiệm{config.timeLimits.grammar ? ` — ${config.timeLimits.grammar} phút` : ""}</li>}
              {activeSteps.includes("reading") && <li>Reading: {content.reading.sections.length} đoạn văn, {totalSlots(readingFlat)} câu hỏi{config.timeLimits.reading ? ` — ${config.timeLimits.reading} phút` : ""}</li>}
              {activeSteps.includes("listening") && <li>Listening: {practice ? "nghe không giới hạn, có thể tạm dừng" : `audio tự phát sau ${LEAD_SEC} giây, nghỉ ${GAP_SEC} giây giữa các phần, không tạm dừng hay tua lại được${listen.maxPlays > 1 ? ` (mỗi phần phát ${listen.maxPlays} lần)` : ""}`}, {totalSlots(listeningFlat)} câu hỏi</li>}
              {activeSteps.includes("writing") && <li>Writing: {content.writing.tasks.length > 1 ? `${content.writing.tasks.length} bài (Task 1, Task 2)` : "1 bài luận"}{config.timeLimits.writing ? ` — ${config.timeLimits.writing} phút` : ""}, sẽ được giáo viên chấm điểm</li>}
            </ul>
          </div>
          {!practice && activeSteps.length > 1 && (
            <p style={{ fontSize: 14, margin: "0 0 8px" }}><b>Làm lần lượt từng phần.</b> Nộp phần nào thì phần đó khoá lại, không quay lại được.</p>
          )}
          {!practice && (
            <p className="muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
              {touch ? "Việc chuyển" : "Bài thi sẽ chuyển sang chế độ toàn màn hình. Việc thoát toàn màn hình hoặc chuyển"} sang trang/ứng dụng khác trong lúc làm bài sẽ được ghi lại cho giáo viên.
            </p>
          )}
          <button className="btn" disabled={!name.trim() || !classKey || activeSteps.length === 0} onClick={() => {
            integrity.start();
            listen.unlock();
            attemptRef.current = newAttempt();
            if (restartNote.current === `${name.trim().toLowerCase()}|${classKey}`) integrity.note("restart");
            goStage(activeSteps[0]);
          }}>Bắt đầu làm bài →</button>
        </div>
      )}

      {stage === "grammar" && content.grammar && (
        <div>
          <div className="row"><p className="serif" style={{ fontSize: 22, marginBottom: 16 }}>Ngữ pháp & Từ vựng</p><BrandBar size="small" /></div>
          {expired.grammar && <p className="accent" style={{ marginBottom: 12 }}>⚠ Đã hết giờ — phần này đã bị khoá.</p>}
          <QuestionListBlock questions={content.grammar} answers={gAns} setAnswers={setGAns} locked={expired.grammar} />
          <div className="row" style={{ marginTop: 20 }}>
            <p className="mono muted" style={{ fontSize: 12 }}>{answeredCount(gAns, content.grammar)}/{content.grammar.length} đã trả lời</p>
            {isLastStep("grammar") ? submitBtn("grammar") : nextBtn("grammar")}
          </div>
        </div>
      )}

      {stage === "reading" && content.reading && (
        <div>
          <div className="row"><p className="serif" style={{ fontSize: 22, marginBottom: 16 }}>Reading</p><BrandBar size="small" /></div>
          {expired.reading && <p className="accent" style={{ marginBottom: 12 }}>⚠ Đã hết giờ — phần này đã bị khoá.</p>}
          <div ref={splitRef}>
          {content.reading.sections.map((sec, si) => {
            const priorCount = content.reading.sections.slice(0, si).reduce((n, s) => n + s.questions.reduce((m, q) => m + questionWeight(q), 0), 0);
            return (
              <div key={si} style={{ marginTop: si > 0 ? 40 : 0 }}>
                {sec.title && <p className="mono muted" style={{ fontSize: 12, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>{sec.title}</p>}
                {sec.instructions && <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{sec.instructions}</p>}
                <div className="reading-split" style={{ gridTemplateColumns: `minmax(0, ${splitRatio}fr) 14px minmax(0, ${100 - splitRatio}fr)` }}>
                  <div className="reading-passage-pane">
                    <div className="card">
                      {sec.imageUrl && (
                        <ZoomableImage src={sec.imageUrl} alt="" />
                      )}
                      <HighlightZone zoneKey={`r${si}p`} label={`Reading · ${sec.title || `Passage ${si + 1}`} — bài đọc`} onReport={reportHl}>
                        <PassageBlocks text={sec.passage} />
                      </HighlightZone>
                    </div>
                  </div>
                  <div
                    className="split-handle"
                    onMouseDown={startDrag}
                    onTouchStart={startDrag}
                    title="Kéo để đổi tỉ lệ 2 bên"
                  >
                    <span className="split-handle-line" />
                    <span className="split-handle-grip">⟷</span>
                  </div>
                  <div className="reading-questions-pane">
                    <HighlightZone zoneKey={`r${si}q`} label={`Reading · ${sec.title || `Passage ${si + 1}`} — câu hỏi`} onReport={reportHl}>
                      <QuestionListBlock questions={sec.questions} answers={rAns} setAnswers={setRAns} startIndex={priorCount} locked={expired.reading} />
                    </HighlightZone>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          <div className="row" style={{ marginTop: 20 }}>
            <p className="mono muted" style={{ fontSize: 12 }}>{answeredCount(rAns, readingFlat)}/{totalSlots(readingFlat)} đã trả lời</p>
            {isLastStep("reading") ? submitBtn("reading") : nextBtn("reading")}
          </div>
        </div>
      )}

      {liveState === "ready" && content.listening && (
        <div className="card card-strong ready-card">
          {locked.reading?.auto && <p className="accent">Đã hết giờ Reading — web đã tự nộp phần Reading.</p>}
          <h2>🎧 Sẵn sàng nghe</h2>
          <p>Đeo tai nghe, bấm “Thử âm thanh” và chỉnh âm lượng vừa nghe.</p>
          <button type="button" className="btn-ghost" onClick={playTestSound}>🔔 Thử âm thanh</button>
          <p>Bấm bắt đầu: đề hiện ra, sau {LEAD_SEC} giây audio tự phát{listen.total > 1 ? `, nghỉ ${GAP_SEC} giây giữa các phần` : ""}. Không tạm dừng hay tua lại được.</p>
          <button type="button" className="btn" onClick={() => { listen.unlock(); setListenOpen(true); }}>Bắt đầu Listening →</button>
          {Object.keys(locked).length > 0 && partSaved && (
            <p className={partSaved === "waiting" ? "accent" : "muted"} style={{ fontSize: 13 }} role="status">
              {partSaved === "saved" ? "✓ Phần đã nộp đã lưu lên hệ thống." : partSaved === "waiting" ? "⚠ Đang mất mạng — phần đã nộp vẫn giữ trên máy, web tự gửi lại khi có mạng." : "Đang lưu phần đã nộp…"}
            </p>
          )}
        </div>
      )}

      {stage === "listening" && (practice || listenOpen) && content.listening && (
        <div>
          <div className="row"><p className="serif" style={{ fontSize: 22, marginBottom: 16 }}>Listening</p><BrandBar size="small" /></div>
          {content.listening.sections.map((sec, si) => {
            const priorCount = content.listening.sections.slice(0, si).reduce((n, s) => n + s.questions.reduce((m, q) => m + questionWeight(q), 0), 0);
            return (
              <div key={si}>
                {sec.title && <p className="mono muted" style={{ fontSize: 12, marginTop: si > 0 ? 28 : 0, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>{sec.title}</p>}
                {sec.instructions && <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{sec.instructions}</p>}
                {practice ? (
                  <div className="card"><PracticeAudioPlayer src={sec.audioUrl} script={sec.script} /></div>
                ) : (
                  // Exam mode: no controls at all, only where the recording is.
                  LISTEN_STATE[listen.sectionState(si)] && <p className={`listen-state ${listen.sectionState(si)}`}>{LISTEN_STATE[listen.sectionState(si)]}</p>
                )}
                <HighlightZone zoneKey={`l${si}q`} label={`Listening · ${sec.title || `Part ${si + 1}`} — câu hỏi`} onReport={reportHl}>
                  <QuestionListBlock questions={sec.questions} answers={lAns} setAnswers={setLAns} startIndex={priorCount} />
                </HighlightZone>
              </div>
            );
          })}
          <div className="row" style={{ marginTop: 20 }}>
            <p className="mono muted" style={{ fontSize: 12 }}>{answeredCount(lAns, listeningFlat)}/{totalSlots(listeningFlat)} đã trả lời</p>
            {isLastStep("listening") ? submitBtn("listening") : nextBtn("listening")}
          </div>
        </div>
      )}

      {stage === "writing" && content.writing && (
        <div>
          <div className="row"><p className="serif" style={{ fontSize: 22, marginBottom: 16 }}>Writing</p><BrandBar size="small" /></div>
          {expired.writing && <p className="accent" style={{ marginBottom: 12 }}>⚠ Đã hết giờ — bài viết đã được tự động nộp.</p>}
          <div ref={splitRef}>
          {writingTasks.map((task, ti) => {
            const tWordCount = wordsOf(writingAnswers[ti]);
            // "Write at least 250 words." in the prompt wins; otherwise
            // Task 2 of a two-task paper is 250 and Task 1 is 150.
            const atLeast = /at least\s+(\d+)\s+words/i.exec(task.prompt || "");
            const minWords = Number(task.minWords) || (atLeast ? Number(atLeast[1]) : (writingTasks.length > 1 ? (ti === 1 ? 250 : 150) : (/task\s*2/i.test(task.prompt || "") ? 250 : 150)));
            return (
              <div key={ti} style={{ marginTop: ti > 0 ? 40 : 0 }}>
                {writingTasks.length > 1 && (
                  <p className="mono muted" style={{ fontSize: 12, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>Task {ti + 1}</p>
                )}
                <div className="reading-split" style={{ gridTemplateColumns: `minmax(0, ${splitRatio}fr) 14px minmax(0, ${100 - splitRatio}fr)` }}>
                  <div className="reading-passage-pane">
                    <div className="card">
                      {task.imageUrl && (
                        <ZoomableImage src={task.imageUrl} alt="" />
                      )}
                      <p className="serif" style={{ lineHeight: 1.7, whiteSpace: "pre-line" }}>{task.prompt}</p>
                    </div>
                  </div>
                  <div
                    className="split-handle"
                    onMouseDown={startDrag}
                    onTouchStart={startDrag}
                    title="Kéo để đổi tỉ lệ 2 bên"
                  >
                    <span className="split-handle-line" />
                    <span className="split-handle-grip">⟷</span>
                  </div>
                  <div className="reading-questions-pane">
                    <textarea
                      style={{ minHeight: 420, height: "100%" }}
                      placeholder="Viết bài làm của bạn tại đây…"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      data-gramm="false"
                      data-gramm_editor="false"
                      data-enable-grammarly="false"
                      value={writingAnswers[ti] || ""}
                      onChange={(e) => setWritingAnswers((prev) => ({ ...prev, [ti]: e.target.value }))}
                      onPaste={practice ? undefined : integrity.blockPaste}
                      onDrop={practice ? undefined : integrity.blockPaste}
                      disabled={expired.writing}
                    />
                    <p className={`mono ${tWordCount >= minWords ? "success" : "accent"}`} style={{ fontSize: 12, marginTop: 8 }}>
                      {tWordCount} / {minWords} từ {tWordCount >= minWords ? "✓" : ""}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          <div className="row" style={{ marginTop: 20 }}>
            <p className="mono muted" style={{ fontSize: 12 }}>{writingWordCount} từ tổng cộng</p>
            <button className="btn" disabled={submitting} onClick={() => (practice ? submit() : askPart("writing"))}>
              {submitting ? "Đang nộp bài…" : "Nộp bài →"}
            </button>
          </div>
          {submitError && <p className="accent" style={{ marginTop: 10 }}>⚠ {submitError}</p>}
        </div>
      )}

      {stage === "done" && practice && review && (
        <PracticeReview review={review} studentName={name} hasWriting={activeSteps.includes("writing")} order={activeSteps} />
      )}

      {stage === "done" && !(practice && review) && (
        <div className="card card-strong" style={{ textAlign: "center", padding: 40 }}>
          <BrandBar size="large" style={{ justifyContent: "center", marginBottom: 20 }} />
          <p className="serif" style={{ fontSize: 22, margin: "8px 0" }}>Cảm ơn {name || "bạn"} đã hoàn thành bài test!</p>
          <p className="muted" style={{ fontSize: 14 }}>{collected ? "Giáo viên đã thu bài. " : ""}Bài làm của bạn đã được ghi nhận.</p>
        </div>
      )}

      {stage === "done" && config.survey && submittedId && <SurveyForm submissionId={submittedId} skills={activeSteps} />}

      <div style={{ marginTop: 40, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
        <BrandBar size="small" style={{ justifyContent: "center" }} />
      </div>
    </div>
  );
}
