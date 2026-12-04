import { LANGS, type Strings } from "@/lib/i18n";
import type { LangMode, Theme } from "@/lib/types";
import { HistoryIcon, MoonIcon, PlusIcon, SunIcon } from "./icons";

interface HeaderProps {
  s: Strings;
  mode: LangMode;
  hasMessages: boolean;
  theme: Theme;
  onModeChange: (mode: LangMode) => void;
  onNewChat: () => void;
  onOpenHistory?: () => void;
  onToggleTheme: () => void;
}

export default function Header(props: HeaderProps) {
  const { s, mode, hasMessages, theme, onModeChange, onNewChat, onOpenHistory, onToggleTheme } = props;
  const options: { code: LangMode; label: string }[] = [{ code: "auto", label: s.auto }, ...LANGS];

  return (
    <header className="header">
      <div className="header-inner">
        <div className="brand">
          {onOpenHistory && (
            <button type="button" className="icon-btn" onClick={onOpenHistory} aria-label={s.history} title={s.history}>
              <HistoryIcon />
            </button>
          )}
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">{s.title}</span>
        </div>

        <div className="header-actions">
          {hasMessages && (
            <button type="button" onClick={onNewChat} aria-label={s.newChat} className="new-chat">
              <PlusIcon className="icon icon-sm" />
              <span className="new-chat-label">{s.newChat}</span>
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? s.lightMode : s.darkMode}
            title={theme === "dark" ? s.lightMode : s.darkMode}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>

          <div role="radiogroup" aria-label={s.language} className="lang-switch">
            {options.map((o) => {
              const active = o.code === mode;
              return (
                <button
                  key={o.code}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onModeChange(o.code)}
                  className="lang-option"
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </header>
  );
}
