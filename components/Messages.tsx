import { HTML_LANG, t, type Strings } from "@/lib/i18n";
import { getEntry, popularIds, questionText } from "@/lib/search";
import type { Lang, Message } from "@/lib/types";
import { ChevronIcon } from "./icons";

/** Suggested questions: tapping one sends its text to DeepSeek like a typed question. */
function QuestionList({ ids, lang, onAsk }: { ids: number[]; lang: Lang; onAsk: (text: string) => void }) {
  return (
    <div className="question-list cols-2">
      {ids.map((id) => {
        const entry = getEntry(id);
        if (!entry) return null;
        const text = questionText(entry, lang);
        return (
          <button key={id} type="button" onClick={() => onAsk(text)} className="question-card">
            <span>{text}</span>
            <ChevronIcon className="icon icon-sm flip" />
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ s, lang, onAsk }: { s: Strings; lang: Lang; onAsk: (text: string) => void }) {
  return (
    <div className="hero">
      <h1 className="hero-title">{s.welcomeTitle}</h1>
      <p className="hero-text">{s.welcomeBody}</p>
      <p className="section-label">{s.suggested}</p>
      <QuestionList ids={popularIds(6)} lang={lang} onAsk={onAsk} />
    </div>
  );
}

export function MessageItem({ msg }: { msg: Message }) {
  if (msg.role === "user") {
    return (
      <div className="msg-user">
        <p dir="auto" className="msg-user-bubble">
          {msg.text}
        </p>
      </div>
    );
  }

  const s = t(msg.lang);
  // Each reply keeps its own direction, so Arabic stays right-to-left inside a French page and vice versa.
  const bidi = { dir: s.dir, lang: HTML_LANG[msg.lang] };

  if (msg.kind === "remote") {
    return (
      <div className="msg-assistant" {...bidi}>
        <p className="answer-text">{msg.text}</p>
        {msg.sources && msg.sources.length > 0 && (
          <p className="answer-sources">
            <span className="answer-sources-label">{s.sources}</span>
            {msg.sources.map((src, i) => (
              <span key={src.label}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                {src.url ? (
                  <a href={src.url} target="_blank" rel="noopener noreferrer" dir="ltr">
                    {src.label}
                  </a>
                ) : (
                  <span dir="ltr">{src.label}</span>
                )}
              </span>
            ))}
          </p>
        )}
      </div>
    );
  }

  if (msg.kind === "pending") {
    return (
      <div className="msg-assistant" {...bidi} role="status">
        <span className="typing" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="sr-only">{s.thinking}</span>
      </div>
    );
  }

  if (msg.kind === "error") {
    return (
      <div className="msg-assistant" {...bidi} role="alert">
        <p className="lead">{msg.reason === "offline" ? s.errorOffline : s.errorFailed}</p>
      </div>
    );
  }

  // Older saved messages (local answers, suggestions) are no longer shown.
  return null;
}
