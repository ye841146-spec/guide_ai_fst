"use client";

import { useEffect, useRef, useState } from "react";
import { SPEECH_LANG, type Strings } from "@/lib/i18n";
import type { Lang } from "@/lib/types";
import { MicIcon, SendIcon } from "./icons";

// Minimal typing for the Web Speech API (not in TypeScript's DOM lib).
interface Recognition {
  lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionCtor = new () => Recognition;

function getRecognition(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

interface ComposerProps {
  s: Strings;
  lang: Lang;
  onSend: (text: string) => void;
}

export default function Composer({ s, lang, onSend }: ComposerProps) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const recRef = useRef<Recognition | null>(null);

  useEffect(() => setSpeechSupported(Boolean(getRecognition())), []);

  function submit() {
    const value = text.trim();
    if (!value) return;
    onSend(value);
    setText("");
  }

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = SPEECH_LANG[lang];
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      setText((prev) => (prev ? prev + " " : "") + said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="composer">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="composer-form"
      >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter adds a line.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={listening ? s.listening : s.placeholder}
            aria-label={s.placeholder}
            rows={1}
            className="composer-input"
          />
          {speechSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              aria-label={s.dictate}
              aria-pressed={listening}
              title={s.dictate}
              className="mic-btn"
            >
              <MicIcon className="icon" />
            </button>
          )}
        <button type="submit" disabled={!text.trim()} aria-label={s.send} className="send-btn">
          <SendIcon className="icon flip" />
        </button>
      </form>
    </div>
  );
}
