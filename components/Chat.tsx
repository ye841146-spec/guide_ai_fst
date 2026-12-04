"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HTML_LANG, t } from "@/lib/i18n";
import { detectLanguage } from "@/lib/search";
import type { Conversation, Lang, LangMode, Message, Source, Theme } from "@/lib/types";
import Account from "./Account";
import Composer from "./Composer";
import Frugality from "./Frugality";
import Header from "./Header";
import History from "./History";
import { EmptyState, MessageItem } from "./Messages";
import { useAccount } from "./useAccount";

// Everything stays in localStorage on this device.
const KEY = {
  conversations: "af:conversations",
  active: "af:active",
  legacyMessages: "af:messages", // single chat saved by earlier versions
  mode: "af:mode",
  lang: "af:lang",
  theme: "af:theme",
  saver: "af:saver",
};

/** Keeps storage bounded on small phones. */
const MAX_CONVERSATIONS = 50;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or disabled: keep working in memory.
  }
}

let counter = 0;
const newId = () => `${Date.now().toString(36)}-${counter++}`;

type NewMessage = Message extends infer M ? (M extends Message ? Omit<M, "id"> : never) : never;

/**
 * Keeps questions, DeepSeek answers and errors. Drops "pending" messages saved mid-request (they can
 * never complete) and local answers saved by earlier versions.
 */
const withoutPending = (messages: Message[]) =>
  messages.filter((m) => m.role === "user" || m.kind === "remote" || m.kind === "error");

function loadConversations(): Conversation[] {
  const stored = read<Conversation[]>(KEY.conversations, []);
  let list = Array.isArray(stored) ? stored : [];
  // Migrate the single chat from earlier versions into the history.
  const legacy = read<Message[]>(KEY.legacyMessages, []);
  if (Array.isArray(legacy) && legacy.length > 0 && list.length === 0) {
    list = [{ id: newId(), updatedAt: Date.now(), messages: legacy }];
  }
  try {
    localStorage.removeItem(KEY.legacyMessages);
  } catch {}
  return list
    .map((c) => ({ ...c, messages: withoutPending(c.messages ?? []) }))
    .filter((c) => c.messages.length > 0);
}

export default function Chat() {
  const [ready, setReady] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null); // null = new, unsaved chat
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mode, setMode] = useState<LangMode>("auto");
  const [detected, setDetected] = useState<Lang>("ar");
  const [theme, setTheme] = useState<Theme>("light");
  const [online, setOnline] = useState(true);
  const [saver, setSaver] = useState(false); // data-saver mode
  const [lastResponseMs, setLastResponseMs] = useState<number | null>(null);
  const scrollRef = useRef<HTMLElement>(null);

  // In auto mode the interface follows the language of the last question.
  const lang: Lang = mode === "auto" ? detected : mode;
  const s = t(lang);
  const messages = conversations.find((c) => c.id === activeId)?.messages ?? [];

  // Optional account: syncs the history with Supabase when signed in and online.
  const account = useAccount({
    ready,
    online,
    conversations,
    setConversations,
    onSignedOut: () => {
      // The chats are safe in the account; don't leave them on a possibly shared device.
      setConversations([]);
      setActiveId(null);
    },
  });

  // Restore saved state after the first render (localStorage is not available on the server).
  useEffect(() => {
    const list = loadConversations();
    const savedActive = read<string | null>(KEY.active, null);
    setConversations(list);
    setActiveId(list.some((c) => c.id === savedActive) ? savedActive : null);
    setMode(read<LangMode>(KEY.mode, "auto"));
    setDetected(read<Lang>(KEY.lang, "ar"));
    // The inline script in layout.tsx already applied the theme before first paint.
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    setSaver(read<boolean>(KEY.saver, false) === true);
    setReady(true);
  }, []);

  // Data-saver mode: CSS drops animations, blur, shadows and gradients.
  useEffect(() => {
    if (saver) document.documentElement.dataset.saver = "";
    else delete document.documentElement.dataset.saver;
  }, [saver]);

  // Offline support: register the service worker (production only, it would fight hot reload in dev),
  // then hand it every file this page loaded so the next visit works with no network.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const urls = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((u) => u.startsWith(location.origin) && !u.includes("/api/"));
        reg.active?.postMessage({ type: "cache-urls", urls });
      })
      .catch(() => {
        // No service worker (e.g. private mode): the app still works online.
      });
  }, []);

  useEffect(() => {
    if (!ready) return;
    write(KEY.conversations, conversations);
    write(KEY.active, activeId);
    write(KEY.mode, mode);
    write(KEY.lang, detected);
  }, [ready, conversations, activeId, mode, detected]);

  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
    document.documentElement.dir = s.dir;
    document.title = s.title;
  }, [lang, s]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, activeId]);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    write(KEY.theme, next);
    setTheme(next);
  }

  /** Update one conversation's messages; creates it on the first message. */
  function updateConversation(convId: string, fn: (messages: Message[]) => Message[]) {
    setConversations((prev) => {
      if (!prev.some((c) => c.id === convId)) {
        return [{ id: convId, updatedAt: Date.now(), messages: fn([]) }, ...prev].slice(0, MAX_CONVERSATIONS);
      }
      return prev.map((c) => (c.id === convId ? { ...c, messages: fn(c.messages), updatedAt: Date.now() } : c));
    });
  }

  /** The open conversation, or a new one if the screen is a fresh chat. */
  function currentConversationId(): string {
    if (activeId) return activeId;
    const id = newId();
    setActiveId(id);
    return id;
  }

  /** Every question is answered by DeepSeek through our server. */
  function send(text: string) {
    let replyLang = lang;
    if (mode === "auto") {
      replyLang = detectLanguage(text);
      setDetected(replyLang);
    }
    const started = performance.now();
    // The reply goes to the conversation it was asked in, even if the user switches chats meanwhile.
    const convId = currentConversationId();

    if (!navigator.onLine) {
      updateConversation(convId, (prev) => [
        ...prev,
        { role: "user", text, id: newId() },
        { role: "assistant", kind: "error", reason: "offline", lang: replyLang, id: newId() },
      ]);
      return;
    }

    const failed: NewMessage = { role: "assistant", kind: "error", reason: "failed", lang: replyLang };

    // The last exchanges of this conversation, so DeepSeek understands follow-up questions.
    const history = messages
      .flatMap((m) =>
        m.role === "user"
          ? [{ role: "user", text: m.text }]
          : m.kind === "remote"
            ? [{ role: "assistant", text: m.text }]
            : [],
      )
      .slice(-6);
    const pendingId = newId();
    updateConversation(convId, (prev) => [
      ...prev,
      { role: "user", text, id: newId() },
      { role: "assistant", kind: "pending", lang: replyLang, id: pendingId },
    ]);
    const replacePending = (msg: NewMessage) => {
      setLastResponseMs(performance.now() - started);
      updateConversation(convId, (prev) =>
        prev.map((m) => (m.id === pendingId ? ({ ...msg, id: pendingId } as Message) : m)),
      );
    };

    fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: text, lang: replyLang, history }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data: { answer?: string; sources?: Source[] }) =>
        replacePending(
          data.answer
            ? { role: "assistant", kind: "remote", text: data.answer, lang: replyLang, sources: data.sources ?? [] }
            : failed,
        ),
      )
      .catch(() => replacePending(failed));
  }

  function newChat() {
    setActiveId(null);
    setHistoryOpen(false);
  }

  function openConversation(id: string) {
    setActiveId(id);
    setHistoryOpen(false);
  }

  function deleteConversation(id: string) {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (id === activeId) setActiveId(null);
    void account.deleteRemote([id]);
  }

  function clearHistory() {
    void account.deleteRemote(conversations.map((c) => c.id));
    setConversations([]);
    setActiveId(null);
  }

  function signOut() {
    if (account.status !== "synced" && conversations.length > 0 && !window.confirm(s.confirmSignOut)) return;
    void account.signOut();
  }

  const closeHistory = useCallback(() => setHistoryOpen(false), []);

  function toggleSaver() {
    write(KEY.saver, !saver);
    setSaver(!saver);
  }

  return (
    <div className="app">
      <Header
        s={s}
        mode={mode}
        hasMessages={messages.length > 0}
        theme={theme}
        onModeChange={setMode}
        onNewChat={newChat}
        onOpenHistory={() => setHistoryOpen(true)}
        onToggleTheme={toggleTheme}
      />

      <History
        s={s}
        lang={lang}
        open={historyOpen}
        conversations={conversations}
        activeId={activeId}
        onClose={closeHistory}
        onSelect={openConversation}
        onDelete={deleteConversation}
        onClearAll={clearHistory}
        onNewChat={newChat}
        synced={!!account.user}
        account={account.user && <Account s={s} user={account.user} status={account.status} onSignOut={signOut} />}
      >
        <Frugality
          s={s}
          lang={lang}
          open={historyOpen}
          online={online}
          lastResponseMs={lastResponseMs}
          saver={saver}
          onToggleSaver={toggleSaver}
        />
      </History>

      <main ref={scrollRef} className="chat-scroll" aria-live="polite">
        <div className="chat-inner">
          {ready && messages.length === 0 && <EmptyState s={s} lang={lang} onAsk={send} />}
          {messages.map((m) => (
            <MessageItem key={m.id} msg={m} />
          ))}
        </div>
      </main>

      <Composer s={s} lang={lang} onSend={send} />
    </div>
  );
}
