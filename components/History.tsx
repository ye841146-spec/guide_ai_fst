"use client";

import { useEffect, useRef } from "react";
import type { Strings } from "@/lib/i18n";
import type { Conversation, Lang } from "@/lib/types";
import { CloseIcon, PlusIcon, TrashIcon } from "./icons";

interface HistoryProps {
  s: Strings;
  lang: Lang;
  open: boolean;
  conversations: Conversation[];
  activeId: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onNewChat: () => void;
  /** Extra panel content shown above the footer (the frugality dashboard). */
  children?: React.ReactNode;
  /** Account block shown at the top of the panel. */
  account?: React.ReactNode;
  /** Signed in: history is also saved in the cloud. */
  synced?: boolean;
}

/** Title = the first question asked in the conversation. */
export function conversationTitle(c: Conversation, fallback: string): string {
  const first = c.messages.find((m) => m.role === "user");
  if (!first || first.role !== "user") return fallback;
  return first.text.length > 60 ? first.text.slice(0, 60).trimEnd() + "…" : first.text;
}

export default function History(props: HistoryProps) {
  const { s, lang, open, conversations, activeId, onClose, onSelect, onDelete, onClearAll, onNewChat, children, account, synced } =
    props;
  const panelRef = useRef<HTMLElement>(null);

  // Escape closes; focus moves into the panel when it opens.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const dateFormat = new Intl.DateTimeFormat(lang === "fr" ? "fr" : "ar", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <>
      <div className={`drawer-backdrop${open ? " is-open" : ""}`} onClick={onClose} aria-hidden="true" />
      <aside
        ref={panelRef}
        className={`drawer${open ? " is-open" : ""}`}
        aria-label={s.history}
        aria-hidden={!open}
        inert={!open}
        tabIndex={-1}
      >
        <div className="drawer-head">
          <h2 className="drawer-title">{s.history}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={s.close}>
            <CloseIcon />
          </button>
        </div>

        {account}

        <button type="button" className="drawer-new" onClick={onNewChat}>
          <PlusIcon className="icon icon-sm" />
          {s.newChat}
        </button>

        <div className="drawer-list">
          {sorted.length === 0 && <p className="drawer-empty">{s.historyEmpty}</p>}
          {sorted.map((c) => (
            <div key={c.id} className={`history-item${c.id === activeId ? " is-active" : ""}`}>
              <button type="button" className="history-open" onClick={() => onSelect(c.id)}>
                <span className="history-title" dir="auto">
                  {conversationTitle(c, s.untitled)}
                </span>
                <span className="history-date">{dateFormat.format(c.updatedAt)}</span>
              </button>
              <button
                type="button"
                className="icon-btn history-delete"
                onClick={() => onDelete(c.id)}
                aria-label={s.deleteChat}
                title={s.deleteChat}
              >
                <TrashIcon className="icon icon-sm" />
              </button>
            </div>
          ))}
        </div>

        {children}

        <div className="drawer-foot">
          <p className="drawer-note">{synced ? s.historyNoteSynced : s.historyNote}</p>
          {sorted.length > 0 && (
            <button
              type="button"
              className="drawer-clear"
              onClick={() => {
                if (window.confirm(s.confirmClear)) onClearAll();
              }}
            >
              <TrashIcon className="icon icon-sm" />
              {s.clearHistory}
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
