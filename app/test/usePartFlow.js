"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Link between an IELTS exam in progress and the teacher ("Đang làm"):
// every 5 seconds the screen reports where the student is and receives
// pause / hold / reopen / collect (see lib/liveTest.js).
export function useLiveControl({ enabled, draftKey, name, classKey, state, later, attempt }) {
  const [remote, setRemote] = useState({ paused: false, hold: false, reopen: null, collect: false });
  const cur = useRef({});
  cur.current = { state, name, classKey };
  const ack = useRef(null);
  const n = useRef(0);
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    if (!enabled || !state || !name.trim()) return;
    let stop = false;
    const check = async () => {
      const sent = state;
      try {
        const res = await fetch("/api/exam-live", {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          body: JSON.stringify({ key: draftKey, name, cls: classKey || "", state, later, attempt, ack: ack.current, beat: n.current++ % 4 === 0 }),
        });
        if (!res.ok) return; // keep what we knew
        const j = await res.json();
        if (stop || cur.current.state !== sent) return;
        setRemote({ paused: Boolean(j.paused), hold: Boolean(j.hold), reopen: j.reopen || null, collect: Boolean(j.collect) });
      } catch {}
    };
    check();
    const t = setInterval(check, 5000);
    return () => { stop = true; clearInterval(t); };
  }, [enabled, draftKey, name, classKey, state, later, attempt, nudge]);
  const acknowledge = useCallback((id) => { ack.current = id; setNudge((x) => x + 1); }, []);
  const assume = useCallback((patch) => setRemote((r) => ({ ...r, ...patch })), []);
  return { ...remote, acknowledge, assume };
}

// After a part is submitted its answers must reach the server: try at once,
// then every 5 seconds until it worked. "" | "saving" | "saved" | "waiting".
export function usePartSave({ mark, active, draftKey, name, classKey, getSnapshot }) {
  const [status, setStatus] = useState("");
  const snap = useRef(getSnapshot);
  snap.current = getSnapshot;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    if (!mark || !active) return;
    let stop = false, t = null;
    setStatus("saving");
    const send = async () => {
      if (stop || !activeRef.current) return;
      try {
        const res = await fetch("/api/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: draftKey, name, cls: classKey || "", data: { ...snap.current(), savedAt: Date.now() } }) });
        if (!res.ok) throw new Error();
        if (!stop) setStatus("saved");
      } catch {
        if (stop) return;
        setStatus("waiting");
        t = setTimeout(send, 5000);
      }
    };
    send();
    return () => { stop = true; clearTimeout(t); };
  }, [mark, active, draftKey, name, classKey]);
  return status;
}

// Short two-tone chime, so the student can check the headset before the
// recording starts.
export function playTestSound() {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    const c = new C();
    [[523, 0], [659, 0.35], [784, 0.7]].forEach(([f, at]) => {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, c.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.35, c.currentTime + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + at + 0.33);
      o.connect(g).connect(c.destination);
      o.start(c.currentTime + at);
      o.stop(c.currentTime + at + 0.35);
    });
    setTimeout(() => c.close(), 1600);
  } catch {}
}
