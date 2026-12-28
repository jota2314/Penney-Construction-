"use client";

import { useCallback, useEffect, useRef } from "react";

/** Reads short replies out loud with the phone's own voice. Resolves when it finishes, or right away if it can't. */
export function useSpokenReply() {
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const finish = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const pick = () => {
      const all = window.speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("en-US"));
      voice.current = all.find((v) => /natural|premium|enhanced|google us|samantha|ava/i.test(v.name)) ?? all[0] ?? null;
    };
    pick();
    window.speechSynthesis.addEventListener?.("voiceschanged", pick);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", pick);
      window.speechSynthesis.cancel();
    };
  }, []);

  const hush = useCallback(() => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    finish.current?.();
  }, []);

  /** iPhones only speak after a tap has spoken once, so call this from the mic tap. */
  const unlock = useCallback(() => {
    if ("speechSynthesis" in window && !window.speechSynthesis.speaking) {
      const silent = new SpeechSynthesisUtterance(" ");
      silent.volume = 0;
      window.speechSynthesis.speak(silent);
    }
  }, []);

  const speak = useCallback((text: string) => new Promise<void>((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    hush();
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice.current;
    line.rate = 1.08;
    // Some phones never report the end. Never leave the conversation hanging on that.
    const timer = window.setTimeout(() => finish.current?.(), 2500 + text.length * 90);
    finish.current = () => { window.clearTimeout(timer); finish.current = null; resolve(); };
    line.onend = line.onerror = () => finish.current?.();
    window.speechSynthesis.speak(line);
  }), [hush]);

  return { speak, hush, unlock };
}
