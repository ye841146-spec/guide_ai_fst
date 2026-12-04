"use client";

import { useState } from "react";
import type { Strings } from "@/lib/i18n";
import type { AccountUser, Provider, SyncStatus } from "./useAccount";
import { GithubIcon, GoogleIcon } from "./icons";

interface SignInFormProps {
  s: Strings;
  online: boolean;
  onEmail: (email: string) => Promise<string | null>;
  onPassword: (email: string, password: string) => Promise<string | null>;
  onSignUp: (email: string, password: string) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  onProvider: (provider: Provider) => Promise<string | null>;
}

/** Supabase error codes shown in the user's language; anything else is shown as Supabase wrote it. */
function errorText(s: Strings, code: string): string {
  const known: Record<string, string> = {
    invalid_credentials: s.errInvalid,
    email_not_confirmed: s.errNotConfirmed,
    user_already_exists: s.errExists,
    email_exists: s.errExists,
    weak_password: s.errWeak,
    over_request_rate_limit: s.errRate,
    over_email_send_rate_limit: s.errRate,
  };
  return known[code] ?? code;
}

const MIN_PASSWORD = 6; // Supabase's default minimum

/** Google, GitHub, email + password (sign in or create account), and email magic link. */
export function SignInForm({ s, online, onEmail, onPassword, onSignUp, onProvider }: SignInFormProps) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<string | null>(null); // "check your email" messages
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const err = await action();
    setBusy(false);
    if (err) setError(errorText(s, err));
    return !err;
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    const mail = email.trim();
    if (mode === "signin") {
      await run(() => onPassword(mail, password)); // on success the app switches to the chat
      return;
    }
    let confirm = false;
    const ok = await run(async () => {
      const res = await onSignUp(mail, password);
      confirm = res.needsConfirmation;
      return res.error;
    });
    if (ok && confirm) {
      setNotice(s.confirmEmailSent);
      setMode("signin");
      setPassword("");
    }
  }

  async function sendMagicLink() {
    if (!email.trim()) {
      setError(s.emailPlaceholder);
      return;
    }
    if (await run(() => onEmail(email.trim()))) setNotice(s.linkSent);
  }

  const disabled = busy || !online;

  return (
    <div className="auth-options">
      <button type="button" className="provider-btn" disabled={disabled} onClick={() => run(() => onProvider("google"))}>
        <GoogleIcon className="icon" />
        {s.continueGoogle}
      </button>
      <button type="button" className="provider-btn" disabled={disabled} onClick={() => run(() => onProvider("github"))}>
        <GithubIcon className="icon" />
        {s.continueGithub}
      </button>

      <p className="auth-divider">{s.or}</p>

      {notice && (
        <p className="auth-notice" role="status">
          {notice}
        </p>
      )}

      <form className="email-form" onSubmit={submitPassword}>
        <input
          type="email"
          required
          dir="ltr"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={s.emailPlaceholder}
          aria-label={s.emailPlaceholder}
          className="email-input"
          disabled={!online}
        />
        <input
          type="password"
          required
          minLength={MIN_PASSWORD}
          dir="ltr"
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={s.password}
          aria-label={s.password}
          className="email-input"
          disabled={!online}
        />
        {mode === "signup" && <p className="account-hint">{s.passwordHint}</p>}
        <button
          type="submit"
          className="account-cta"
          disabled={disabled || !email.trim() || password.length < MIN_PASSWORD}
        >
          {mode === "signin" ? s.signInBtn : s.signUpBtn}
        </button>
      </form>

      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}

      <div className="auth-links">
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            setMode(mode === "signin" ? "signup" : "signin");
            setError(null);
          }}
        >
          {mode === "signin" ? s.toSignUp : s.toSignIn}
        </button>
        <button type="button" className="text-btn" disabled={disabled} onClick={sendMagicLink}>
          {s.useMagicLink}
        </button>
      </div>
    </div>
  );
}

interface AccountProps {
  s: Strings;
  user: AccountUser;
  status: SyncStatus;
  onSignOut: () => void;
}

/** Signed-in user card, shown in the history panel. */
export default function Account({ s, user, status, onSignOut }: AccountProps) {
  const statusText: Record<SyncStatus, string> = {
    idle: "",
    syncing: s.syncing,
    synced: s.synced,
    error: s.syncError,
    offline: s.syncOffline,
  };
  return (
    <section className="account" aria-label={s.account}>
      <div className="account-user">
        <span className="avatar" aria-hidden="true">
          {(user.email ?? "?").charAt(0).toUpperCase()}
        </span>
        <div className="account-info">
          <p className="account-email">{user.email}</p>
          <p className={`sync sync-${status}`}>{statusText[status]}</p>
        </div>
      </div>
      <button type="button" className="text-btn" onClick={onSignOut}>
        {s.signOut}
      </button>
    </section>
  );
}
