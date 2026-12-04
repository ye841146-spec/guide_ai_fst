export type Lang = "fr" | "ar" | "hassaniya" | "en";

/** "auto" = detect the language of each question. */
export type LangMode = Lang | "auto";

export interface KBEntry {
  id: number;
  category: string;
  popular?: boolean;
  question: string;
  question_ar?: string;
  question_hassaniya?: string;
  question_en?: string;
  keywords: string[];
  answer_fr: string;
  answer_ar: string;
  answer_hassaniya: string;
  answer_en?: string;
}

/** A document an answer relies on, shown under the answer. */
export interface Source {
  label: string;
  url?: string;
}

/**
 * Who wrote an answer:
 * - "deepseek": the online model, from the passages the server retrieved;
 * - "local": this device, with no network (sentences picked from the passages stored in the app);
 * - "instant": a fixed reply of the filter (small talk, nonsense, off-topic), no model involved.
 */
export type AnswerVia = "deepseek" | "local" | "instant";

export type Message =
  | { id: string; role: "user"; text: string }
  /** An answer. `via` is missing on answers saved by earlier versions, which all came from DeepSeek. */
  | { id: string; role: "assistant"; kind: "remote"; text: string; lang: Lang; sources?: Source[]; via?: AnswerVia }
  /** Placeholder while the answer is being prepared. */
  | { id: string; role: "assistant"; kind: "pending"; lang: Lang }
  /** No answer at all (kept for messages saved by earlier versions; the offline engine now answers instead). */
  | { id: string; role: "assistant"; kind: "error"; reason: "offline" | "failed"; lang: Lang };

/** One saved chat. Stored only in this device's localStorage. */
export interface Conversation {
  id: string;
  updatedAt: number;
  messages: Message[];
}

export type Theme = "light" | "dark";
