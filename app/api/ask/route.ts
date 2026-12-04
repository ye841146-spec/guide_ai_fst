// Server-side proxy to DeepSeek, with retrieval (RAG) over documents about the University of Nouakchott.
// The API key stays on the server (.env), never in the browser.
import { gate, gateReply } from "@/lib/gate";
import type { UniversityDoc } from "@/lib/rag";
import { toSources } from "@/lib/sources";
import { getEntry, search } from "@/lib/search";
import type { Lang } from "@/lib/types";

const LANG_NAME: Record<Lang, string> = {
  fr: "French",
  ar: "Modern Standard Arabic",
  hassaniya: "Hassaniya Arabic (Mauritanian dialect), written in Arabic script",
  en: "English",
};

const MAX_QUESTION_LENGTH = 500;
/** Earlier turns sent along, so follow-up questions ("and how long does it take?") make sense. */
const MAX_HISTORY = 6;
const MAX_HISTORY_TEXT = 800;

type Turn = { role: "user" | "assistant"; content: string };

function readHistory(raw: unknown): Turn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && t.text.trim())
    .slice(-MAX_HISTORY)
    .map((t) => ({ role: t.role, content: String(t.text).trim().slice(0, MAX_HISTORY_TEXT) }));
}

function buildSystemPrompt(docs: UniversityDoc[], question: string, lang: Lang): string {
  const documents = docs
    .map((d, i) => `[${i + 1}] ${d.title}\n${d.text}\n(Source : ${d.source})`)
    .join("\n\n");

  // Questions about the app itself are answered from its own small knowledge base.
  const result = search(question);
  const appEntry = "entryId" in result ? getEntry(result.entryId) : undefined;

  const today = new Date().toISOString().slice(0, 10);
  const offTopic = gateReply("offtopic", lang);

  return [
    "You are the assistant of a lightweight web app for students and future students of the University of Nouakchott (Université de Nouakchott, جامعة نواكشوط) in Mauritania.",
    `Always answer in ${LANG_NAME[lang]}, whatever the language of the documents. Never insert words from another language, except names, acronyms (LMD, FST) and program titles.`,
    "Be brief: 1 to 3 short sentences, 60 words at most. Answer the exact question first, with no introduction and no repetition of the question.",
    "Only when the question asks for a list, give at most 6 items on one line, separated by commas, and say how many there are if more. Plain text, no markdown, no emoji.",
    "For anything about the university, rely only on the DOCUMENTS below. Do not invent names, numbers, dates, fees or programs.",
    "If the documents do not contain the answer, say so in one sentence and point to www.univ-nkc.mr or info.un@univ-nkc.mr.",
    `If the question is not about the University of Nouakchott, studying there or this app, or makes no sense, reply exactly: "${offTopic}"`,
    `Today is ${today}. Give the year of figures and deadlines, and say when a deadline has passed.`,
    "Do not mention 'documents', 'sources' or numbers in brackets in the answer: answer naturally, as someone who knows the university.",
    "After the answer, on a last separate line, write SOURCES: followed by the numbers of the documents you actually used (for example SOURCES: 2,3), or SOURCES: none if you used none or if the documents did not contain the answer.",
    "",
    `DOCUMENTS:\n\n${documents}`,
    appEntry ? `\nAbout this app (only if the question is about the app):\nQ: ${appEntry.question}\nA: ${appEntry.answer_fr}` : "",
  ].join("\n");
}

export async function POST(req: Request) {
  let question = "";
  let lang: Lang = "fr";
  let history: Turn[] = [];
  try {
    const body = await req.json();
    question = String(body.question ?? "").trim().slice(0, MAX_QUESTION_LENGTH);
    if (body.lang === "ar" || body.lang === "hassaniya" || body.lang === "en") lang = body.lang;
    history = readHistory(body.history);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!question) {
    return Response.json({ error: "Empty question" }, { status: 400 });
  }

  // Fast path: nonsense, small talk and off-topic questions are answered at once, with no API call.
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content ?? "";
  const decision = gate(question, lang, lastUser);
  if (decision.kind !== "rag") {
    return Response.json({ answer: decision.answer, kind: decision.kind });
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "DEEPSEEK_API_KEY is not set" }, { status: 503 });
  }

  const body = JSON.stringify({
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    messages: [
      { role: "system", content: buildSystemPrompt(decision.retrieval.docs, question, lang) },
      ...history,
      { role: "user", content: question },
    ],
    temperature: 0.2,
    // Room for Arabic, which takes more tokens per word; the prompt keeps answers to about 60 words.
    max_tokens: 400,
    stream: false,
  });

  // One retry: a single failed call (network hiccup, 5xx, empty answer) should not reach the user.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        if (res.status < 500 && res.status !== 429) {
          return Response.json({ error: `DeepSeek error ${res.status}` }, { status: 502 });
        }
        continue;
      }
      const data = await res.json();
      const choice = data?.choices?.[0];
      const { text, used } = splitSources(choice?.message?.content?.trim() ?? "");
      // Cut off by the token limit: drop the unfinished last sentence rather than show half of it.
      const answer = choice?.finish_reason === "length" ? lastFullSentences(text) : text;
      if (answer) {
        const docs = decision.retrieval.docs;
        // No SOURCES line at all (cut off or forgotten): fall back to the best-ranked passage.
        const picked = used ?? (docs.length > 1 ? [2] : []);
        const sources =
          answer === gateReply("offtopic", lang)
            ? []
            : toSources(picked.map((n) => docs[n - 1]?.source).filter((s): s is string => !!s));
        return Response.json({ answer, kind: "rag", sources });
      }
    } catch {
      // Timeout or network error: try once more.
    }
  }
  return Response.json({ error: "DeepSeek unreachable" }, { status: 504 });
}

/**
 * Separates the model's "SOURCES: 2,3" line from the answer. `used` is the list of document numbers,
 * [] for "SOURCES: none", or null when the line is missing.
 */
function splitSources(raw: string): { text: string; used: number[] | null } {
  const m = raw.match(/\n?\s*(?:\*\*)?SOURCES?\s*[:：]\s*([^\n]*)\s*$/i);
  if (!m) return { text: raw, used: null };
  const used = [...new Set((m[1].match(/\d+/g) ?? []).map(Number))];
  return { text: raw.slice(0, m.index).trim(), used };
}

/** The text up to its last complete sentence (French or Arabic punctuation). */
function lastFullSentences(text: string): string {
  const end = Math.max(...[".", "!", "?", "؟", "。"].map((p) => text.lastIndexOf(p)));
  return end > 0 ? text.slice(0, end + 1).trim() : text;
}
