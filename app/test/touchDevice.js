"use client";

import { useEffect, useState } from "react";

// iPad / iPhone / Android tablets. An iPad presents itself as a Mac, so it
// is recognised by its touch screen. Windows laptops with a touch screen
// have a mouse / trackpad as main pointer and are NOT included.
export function isTouchDevice() {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod|Android/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return true;
  return false;
}

export function useTouchDevice() {
  const [touch, setTouch] = useState(false);
  useEffect(() => { setTouch(isTouchDevice()); }, []);
  return touch;
}

// Keep the screen on during a test: a tablet that dims itself while the
// student is reading or listening would count as leaving the test and stop
// the recording.
export function useKeepAwake(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock?.request) return;
    let lock = null, stopped = false;
    const get = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const l = await navigator.wakeLock.request("screen");
        if (stopped) l.release().catch(() => {}); else lock = l;
      } catch {}
    };
    get();
    // The system drops the lock whenever the page is hidden; some versions
    // of iPadOS only give it after a tap.
    const again = () => { if (!lock || lock.released) get(); };
    document.addEventListener("visibilitychange", again);
    document.addEventListener("touchend", again, { passive: true });
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", again);
      document.removeEventListener("touchend", again);
      lock?.release?.().catch(() => {});
    };
  }, [on]);
}
