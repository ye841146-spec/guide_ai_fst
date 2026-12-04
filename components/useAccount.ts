"use client";

import { useEffect, useRef, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { authEnabled, getSupabase } from "@/lib/supabase";
import type { Conversation, Message } from "@/lib/types";

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "offline";
export type Provider = "google" | "github";
export interface AccountUser {
  id: string;
  email: string | null;
}

interface Row {
  id: string;
  user_id: string;
  messages: Message[];
  updated_at: number;
}

const MAX_CONVERSATIONS = 50;
const PENDING_DELETES = "af:pendingDeletes"; // deletions made offline, sent when back online

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

/**
 * The session Supabase saved on this device, read directly so a signed-in user gets in instantly,
 * even offline, before the Supabase library has loaded.
 */
function readStoredUser(): AccountUser | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
      const user = JSON.parse(localStorage.getItem(key) ?? "null")?.user;
      if (user?.id) return { id: user.id, email: user.email ?? null };
    }
  } catch {}
  return null;
}

/** Local and cloud copies of the same chat: the most recently updated one wins. */
function merge(local: Conversation[], remote: Row[]): Conversation[] {
  const byId = new Map(local.map((c) => [c.id, c]));
  for (const r of remote) {
    const l = byId.get(r.id);
    if (!l || r.updated_at > l.updatedAt) byId.set(r.id, { id: r.id, updatedAt: r.updated_at, messages: r.messages });
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

interface Options {
  ready: boolean;
  online: boolean;
  conversations: Conversation[];
  setConversations: React.Dispatch<React.SetStateAction<Conversation[]>>;
  /** Called after sign-out so the device no longer shows that user's chats. */
  onSignedOut: () => void;
}

/**
 * Optional account + cloud history. The device copy stays the source of truth (so offline keeps working);
 * when signed in and online, chats are merged with the cloud and every change is uploaded shortly after.
 */
export function useAccount({ ready, online, conversations, setConversations, onSignedOut }: Options) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [checking, setChecking] = useState(true); // true until we know whether someone is signed in
  const [status, setStatus] = useState<SyncStatus>("idle");
  const sbRef = useRef<SupabaseClient | null>(null);
  const [connected, setConnected] = useState(false); // Supabase library loaded
  const cloudVersion = useRef(new Map<string, number>()); // chat id -> updated_at known in the cloud
  const initialSyncDone = useRef(false);
  const latest = useRef(conversations);
  latest.current = conversations;

  function applySession(session: Session | null) {
    // Offline, an expired token can't be refreshed: keep the user in rather than locking them out.
    // Their chats are on the device, and sync resumes once the token refreshes online.
    if (!session && !navigator.onLine && readStoredUser()) return;
    const next = session ? { id: session.user.id, email: session.user.email ?? null } : null;
    setUser((prev) => (prev?.id === next?.id ? prev : next));
  }

  async function connect(): Promise<SupabaseClient | null> {
    if (sbRef.current) return sbRef.current;
    const pending = getSupabase();
    if (!pending) return null;
    const sb = await pending;
    if (sbRef.current) return sbRef.current;
    sbRef.current = sb;
    setConnected(true);
    sb.auth.onAuthStateChange((_event, session) => applySession(session));
    const { data } = await sb.auth.getSession();
    applySession(data.session);
    // Remove the ?code=… left in the address bar by the login redirect.
    if (/[?&#](code|access_token|error_description)=/.test(window.location.href)) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    return sb;
  }

  // Startup: let a saved session in immediately, then confirm it with Supabase in the background.
  useEffect(() => {
    if (!authEnabled) {
      setChecking(false);
      return;
    }
    const stored = readStoredUser();
    if (stored) {
      setUser(stored);
      setChecking(false);
    }
    connect()
      .catch(() => {
        // Library not reachable (offline on a device that never loaded it): the login screen explains.
      })
      .finally(() => setChecking(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function flushDeletes(sb: SupabaseClient) {
    const ids = readList(PENDING_DELETES);
    if (ids.length === 0) return;
    const { error } = await sb.from("conversations").delete().in("id", ids);
    if (!error) writeList(PENDING_DELETES, []);
  }

  // First sync after sign-in (or when coming back online): download, merge, then upload what's newer locally.
  useEffect(() => {
    initialSyncDone.current = false;
    if (!user || !ready) return;
    if (!online) {
      setStatus("offline");
      return;
    }
    const sb = sbRef.current;
    if (!sb || !connected) return;
    let cancelled = false;
    (async () => {
      setStatus("syncing");
      await flushDeletes(sb);
      const { data, error } = await sb.from("conversations").select("id, user_id, messages, updated_at");
      if (cancelled) return;
      if (error) {
        setStatus("error");
        return;
      }
      const remote = (data ?? []) as Row[];
      cloudVersion.current = new Map(remote.map((r) => [r.id, r.updated_at]));
      setConversations((prev) => merge(prev, remote));
      initialSyncDone.current = true;
      setStatus("synced");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, ready, online, connected]);

  // Upload changed chats, 1.2 s after the last change.
  useEffect(() => {
    if (!user || !online || !sbRef.current) return;
    const timer = setTimeout(async () => {
      const sb = sbRef.current;
      if (!sb || !initialSyncDone.current) return;
      const rows: Row[] = latest.current
        .filter((c) => (cloudVersion.current.get(c.id) ?? -1) < c.updatedAt)
        .map((c) => ({
          id: c.id,
          user_id: user.id,
          // An answer still loading is not saved; it is uploaded once it arrives.
          messages: c.messages.filter((m) => !("kind" in m && m.kind === "pending")),
          updated_at: c.updatedAt,
        }))
        .filter((r) => r.messages.length > 0);
      if (rows.length === 0) return;
      setStatus("syncing");
      const { error } = await sb.from("conversations").upsert(rows, { onConflict: "user_id,id" });
      if (error) {
        setStatus("error");
        return;
      }
      rows.forEach((r) => cloudVersion.current.set(r.id, r.updated_at));
      setStatus("synced");
    }, 1200);
    return () => clearTimeout(timer);
  }, [conversations, user, online, status, connected]);

  /** Remove chats from the cloud too (queued if offline). */
  async function deleteRemote(ids: string[]) {
    ids.forEach((id) => cloudVersion.current.delete(id));
    if (!user) return;
    writeList(PENDING_DELETES, [...new Set([...readList(PENDING_DELETES), ...ids])]);
    if (online && sbRef.current) await flushDeletes(sbRef.current);
  }

  async function signInWithEmail(email: string): Promise<string | null> {
    const sb = await connect();
    if (!sb) return "Supabase is not configured";
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    return error ? error.message : null;
  }

  /** Email + password. Returns the Supabase error code (or message) on failure, null on success. */
  async function signInWithPassword(email: string, password: string): Promise<string | null> {
    const sb = await connect();
    if (!sb) return "Supabase is not configured";
    const { error } = await sb.auth.signInWithPassword({ email, password });
    return error ? (error.code ?? error.message) : null;
  }

  /**
   * Creates an account. With email confirmation on (the project's setting), there is no session yet:
   * `needsConfirmation` tells the form to ask the user to open the confirmation email.
   */
  async function signUpWithPassword(
    email: string,
    password: string,
  ): Promise<{ error: string | null; needsConfirmation: boolean }> {
    const sb = await connect();
    if (!sb) return { error: "Supabase is not configured", needsConfirmation: false };
    const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    if (error) return { error: error.code ?? error.message, needsConfirmation: false };
    return { error: null, needsConfirmation: !data.session };
  }

  async function signInWithProvider(provider: Provider): Promise<string | null> {
    const sb = await connect();
    if (!sb) return "Supabase is not configured";
    const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } });
    return error ? error.message : null; // on success the browser leaves for the provider's page
  }

  async function signOut() {
    const sb = sbRef.current;
    // "local" scope: works offline, only forgets the session on this device.
    if (sb) await sb.auth.signOut({ scope: "local" });
    setUser(null);
    setStatus("idle");
    cloudVersion.current.clear();
    initialSyncDone.current = false;
    writeList(PENDING_DELETES, []);
    onSignedOut();
  }

  /** Current access token, sent to our own API so only signed-in users can use it. */
  async function getAccessToken(): Promise<string | null> {
    const sb = sbRef.current;
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  }

  return {
    enabled: authEnabled,
    user,
    checking,
    status,
    signInWithEmail,
    signInWithPassword,
    signUpWithPassword,
    signInWithProvider,
    signOut,
    deleteRemote,
    getAccessToken,
  };
}
