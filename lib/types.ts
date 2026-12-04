export type Lang = "fr" | "ar" | "hassaniya";

/** "auto" = detect the language of each question. */
export type LangMode = Lang | "auto";

export interface KBEntry {
  id: number;
  category: string;
  popular?: boolean;
  question: string;
  question_ar?: string;
  question_hassaniya?: string;
  keywords: string[];
  answer_fr: string;
  answer_ar: string;
  answer_hassaniya: string;
}

/** A document an answer relies on, shown under the answer. */
export interface Source {
  label: string;
  url?: string;
}

export type Message =
  | { id: string; role: "user"; text: string }
  /** Answer written by DeepSeek, with the documents it relied on. */
  | { id: string; role: "assistant"; kind: "remote"; text: string; lang: Lang; sources?: Source[] }
  /** Placeholder while DeepSeek is answering. */
  | { id: string; role: "assistant"; kind: "pending"; lang: Lang }
  /** No answer: the device was offline or DeepSeek could not be reached. */
  | { id: string; role: "assistant"; kind: "error"; reason: "offline" | "failed"; lang: Lang };

/** One saved chat. Stored only in this device's localStorage. */
export interface Conversation {
  id: string;
  updatedAt: number;
  messages: Message[];
}

export type Theme = "light" | "dark";
