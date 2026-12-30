"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Exam-mode Listening (IELTS), as in the real computer test: 5 seconds
// after the Listening screen opens the first recording starts by itself,
// the others follow one after the other with 30 seconds in between. The
// student has no play / pause / seek control.
//
// phase: idle  – Listening not opened yet
//        lead  – counting down to a recording (start, or after a resume)
//        gap   – the pause between two recordings
//        play  – a recording is running
//        ask   – the browser refused to start sound without a click
//        error – the file could not be loaded (after 3 automatic retries)
//        done  – everything was played (or the student moved on)
export const LEAD_SEC = 5;
export const GAP_SEC = 30;
const REPEAT_SEC = 5; // before the same recording is played again (links with 2+ plays)
const STUCK_MS = 12000; // no progress for this long while playing → reload the file
const MAX_RETRY = 3;

const IDLE = { phase: "idle", pos: 0, play: 1, at: 0, until: 0 };

export function useAutoListening({ sections, plays = 1, enabled }) {
  // Recordings to play, in order. Sections without a recording are skipped,
  // and a file shared by several sections is played once.
  const queue = useMemo(() => {
    const out = [], seen = new Set();
    (enabled ? sections || [] : []).forEach((s, i) => {
      const id = s.audioUrl || s.script;
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({ index: i, src: s.audioUrl || null, script: s.script || "" });
    });
    return out;
  }, [sections, enabled]);
  const maxPlays = Math.max(1, Math.min(5, Number(plays) || 1));

  const [st, setSt] = useState(IDLE);
  const stRef = useRef(st);
  const put = useCallback((next) => { stRef.current = { ...stRef.current, ...next }; setSt(stRef.current); }, []);
  const elRef = useRef(null); // one element for all files: once a click unlocked it (iPad), it stays unlocked
  const srcRef = useRef("");
  const retries = useRef(0);
  const retryTimer = useRef(null);
  const progress = useRef({ t: 0, when: 0 });
  const run = useRef(0); // play request number, so an old promise is ignored
  const [, tick] = useState(0);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const api = useRef({});

  const element = () => {
    if (!elRef.current) {
      const el = new Audio();
      el.preload = "auto";
      el.onended = () => api.current.ended();
      el.onerror = () => { if (stRef.current.phase === "play") api.current.failed(); };
      // Headset / keyboard media keys must not stop the exam recording.
      el.onpause = () => { if (stRef.current.phase === "play" && !el.ended && !el.error) el.play().catch(() => {}); };
      elRef.current = el;
    }
    return elRef.current;
  };
  const load = (src) => {
    const el = element();
    if (srcRef.current !== src || el.error) { srcRef.current = src; el.src = src; el.load(); }
    return el;
  };

  const silence = () => {
    run.current += 1;
    clearTimeout(retryTimer.current);
    try { elRef.current?.pause(); } catch {}
    try { window.speechSynthesis?.cancel(); } catch {}
  };

  api.current.playNow = () => {
    const s = stRef.current, item = queueRef.current[s.pos];
    if (!item) { put({ phase: "done" }); return; }
    const id = ++run.current;
    progress.current = { t: -1, when: Date.now() };
    if (!item.src) {
      if (!window.speechSynthesis) { api.current.ended(); return; }
      const u = new SpeechSynthesisUtterance(item.script);
      u.lang = "en-GB";
      u.rate = 0.95;
      u.onend = () => { if (id === run.current) api.current.ended(); };
      put({ phase: "play" });
      window.speechSynthesis.speak(u);
      return;
    }
    const el = load(item.src);
    el.muted = false;
    const from = s.at || 0;
    const seek = () => { try { if (Math.abs(el.currentTime - from) > 0.5) el.currentTime = from; } catch {} };
    if (el.readyState >= 1) seek(); else el.addEventListener("loadedmetadata", () => { if (id === run.current) seek(); }, { once: true });
    put({ phase: "play" });
    el.play().catch((e) => {
      if (id !== run.current) return;
      if (e?.name === "NotAllowedError") put({ phase: "ask" });
      else if (e?.name !== "AbortError") api.current.failed();
    });
  };

  api.current.ended = () => {
    if (stRef.current.phase !== "play") return;
    retries.current = 0;
    run.current += 1;
    const s = stRef.current;
    if (s.play < maxPlays) put({ phase: "lead", play: s.play + 1, at: 0, until: Date.now() + REPEAT_SEC * 1000 });
    else if (s.pos + 1 < queueRef.current.length) {
      put({ phase: "gap", pos: s.pos + 1, play: 1, at: 0, until: Date.now() + GAP_SEC * 1000 });
      const next = queueRef.current[s.pos + 1];
      if (next.src) load(next.src); // download during the pause
    } else put({ phase: "done", at: 0 });
  };

  api.current.failed = () => {
    run.current += 1;
    const at = position();
    clearTimeout(retryTimer.current);
    srcRef.current = ""; // force a fresh download
    if (retries.current >= MAX_RETRY) { put({ phase: "error", at }); return; }
    retries.current += 1;
    put({ at });
    retryTimer.current = setTimeout(() => { if (stRef.current.phase === "play") api.current.playNow(); }, 1500);
  };

  // Seconds already heard of the current recording.
  function position() {
    const s = stRef.current;
    return s.phase === "play" && progress.current.t > 0 ? progress.current.t : s.at || 0;
  }

  // Clock: end of a countdown, and a recording that stopped moving.
  const running = !["idle", "done"].includes(st.phase);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const s = stRef.current;
      if ((s.phase === "lead" || s.phase === "gap") && Date.now() >= s.until) api.current.playNow();
      else if (s.phase === "play" && queueRef.current[s.pos]?.src) {
        const cur = elRef.current?.currentTime || 0;
        if (cur !== progress.current.t && elRef.current?.readyState >= 1) progress.current = { t: cur, when: Date.now() };
        else if (Date.now() - progress.current.when > STUCK_MS) { progress.current.when = Date.now(); api.current.failed(); }
        else if (progress.current.t > 1) retries.current = 0;
      }
      // Redraw only when something on screen (whole second) or the autosave
      // position (5 s) changes — not 4 times a second: too heavy for tablets.
      const x = stRef.current;
      tick(x.phase === "play" ? `p${Math.floor(position() / 5)}` : `c${Math.ceil((x.until - Date.now()) / 1000)}`);
    }, 250);
    return () => clearInterval(t);
  }, [running]);

  // Media keys do nothing during the exam.
  useEffect(() => {
    if (!running || typeof navigator === "undefined" || !navigator.mediaSession) return;
    const keys = ["play", "pause", "stop", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"];
    const set = (fn) => keys.forEach((k) => { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} });
    set(() => {});
    return () => set(null);
  }, [running]);

  useEffect(() => () => { stRef.current = { ...stRef.current, phase: "done" }; silence(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Called from a click ("Bắt đầu", "Tiếp tục"): browsers let a page start
  // sound later on its own only after this. Also starts the download.
  const unlock = useCallback(() => {
    const first = queueRef.current[stRef.current.pos];
    if (!first?.src || stRef.current.phase === "play") return;
    const el = load(first.src), id = run.current;
    el.muted = true;
    el.play().then(() => {
      if (id !== run.current) return; // the real playback began meanwhile
      el.pause();
      el.muted = false;
      try { el.currentTime = 0; } catch {}
    }).catch(() => { if (id === run.current) el.muted = false; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The Listening screen is open: begin, or carry on after a resume.
  const begin = useCallback(() => {
    if (stRef.current.phase !== "idle") return;
    if (!queueRef.current.length) { put({ phase: "done" }); return; }
    put({ phase: "lead", until: Date.now() + Math.max(LEAD_SEC, stRef.current.left || 0) * 1000 });
  }, [put]);

  const finish = useCallback(() => { put({ phase: "done" }); silence(); }, [put]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = useCallback(() => { retries.current = 0; api.current.playNow(); }, []);

  // Autosave: which recording, which play, how many seconds in.
  const snapshot = () => {
    const s = stRef.current;
    return { phase: s.phase, pos: s.pos, play: s.play, at: Math.round(position() * 10) / 10, left: s.phase === "gap" ? Math.max(0, Math.ceil((s.until - Date.now()) / 1000)) : 0 };
  };
  const restore = useCallback((d) => {
    if (!d || d.phase === "idle") return;
    put({ phase: d.phase === "done" ? "done" : "idle", pos: Number(d.pos) || 0, play: Number(d.play) || 1, at: Number(d.at) || 0, left: Number(d.left) || 0 });
  }, [put]);

  const secondsLeft = Math.max(0, Math.ceil((st.until - Date.now()) / 1000));
  return {
    phase: st.phase, current: queue[st.pos]?.index ?? -1, play: st.play, maxPlays, secondsLeft, running, total: queue.length,
    // what the section's own line shows
    sectionState: (i) => {
      const k = queue.findIndex((q) => q.index === i);
      if (k < 0) return "none";
      if (st.phase === "done" || k < st.pos) return "played";
      if (k > st.pos || st.phase === "idle") return "waiting";
      return st.phase === "play" ? "playing" : st.phase === "gap" || st.phase === "lead" ? "next" : st.phase;
    },
    saveMark: `${st.phase}|${st.pos}|${st.play}|${st.phase === "play" ? Math.floor(position() / 5) : 0}`,
    begin, finish, retry, unlock, snapshot, restore,
  };
}
