// Server-side proxy to DeepSeek, with retrieval (RAG) over documents about the University of Nouakchott.
// The API key stays on the server (.env), never in the browser.
import { retrieve } from "@/lib/rag";
import { getEntry, search } from "@/lib/search";
import type { Lang } from "@/lib/types";

const LANG_NAME: Record<Lang, string> = {
  fr: "French",
  ar: "Modern Standard Arabic",
  hassaniya: "Hassaniya Arabic (Mauritanian dialect), written in Arabic script",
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

function buildSystemPrompt(question: string, history: Turn[], lang: Lang): string {
  // Retrieve with the previous question too, so a short follow-up still finds the right passages.
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content ?? "";
  const docs = retrieve(`${question} ${lastUser}`.trim());
  const documents = docs
    .map((d, i) => `[${i + 1}] ${d.title}\n${d.text}\n(Source : ${d.source})`)
    .join("\n\n");

  // Questions about the app itself are answered from its own small knowledge base.
  const result = search(question);
  const appEntry = "entryId" in result ? getEntry(result.entryId) : undefined;

  const today = new Date().toISOString().slice(0, 10);

  return [
    "You are the assistant of a lightweight web app for students and future students of the University of Nouakchott (Université de Nouakchott, جامعة نواكشوط) in Mauritania.",
    `Always answer in ${LANG_NAME[lang]}, whatever the language of the documents.`,
    "Answer in 2 to 5 short, clear sentences; a short list is fine when the question asks for one. Plain text, no markdown, no emoji.",
    "For anything about the university, rely only on the DOCUMENTS below. Do not invent names, numbers, dates, fees or programs.",
    "If the documents do not contain the answer, say so plainly and suggest the official site www.univ-nkc.mr or the e-mail info.un@univ-nkc.mr.",
    `Today is ${today}. When you give figures or deadlines, say which year they are from, and say so when a deadline has already passed.`,
    "Do not mention 'documents', 'sources' or numbers in brackets: answer naturally, as someone who knows the university.",
    "",
    `DOCUMENTS:\n\n${documents}`,
    appEntry ? `\nAbout this app (only if the question is about the app):\nQ: ${appEntry.question}\nA: ${appEntry.answer_fr}` : "",
  ].join("\n");
}

export async function POST(req: Request) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "DEEPSEEK_API_KEY is not set" }, { status: 503 });
  }

  let question = "";
  let lang: Lang = "fr";
  let history: Turn[] = [];
  try {
    const body = await req.json();
    question = String(body.question ?? "").trim().slice(0, MAX_QUESTION_LENGTH);
    if (body.lang === "ar" || body.lang === "hassaniya") lang = body.lang;
    history = readHistory(body.history);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!question) {
    return Response.json({ error: "Empty question" }, { status: 400 });
  }

  try {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
        messages: [
          { role: "system", content: buildSystemPrompt(question, history, lang) },
          ...history,
          { role: "user", content: question },
        ],
        temperature: 0.2,
        max_tokens: 500,
        stream: false,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      return Response.json({ error: `DeepSeek error ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    const answer: string = data?.choices?.[0]?.message?.content?.trim() ?? "";
    if (!answer) return Response.json({ error: "Empty answer" }, { status: 502 });
    return Response.json({ answer });
  } catch {
    return Response.json({ error: "DeepSeek unreachable" }, { status: 504 });
  }
}
