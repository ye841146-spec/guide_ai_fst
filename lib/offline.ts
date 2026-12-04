// Offline assistant: answers in the browser, with no network and no model.
//
// 1. The same fast filter as the server (lib/gate.ts): nonsense, small talk, off-topic.
// 2. The same BM25 retrieval (lib/rag.ts) picks the passages about the University of Nouakchott.
// 3. Extractive answering: the sentences (or, in long lists, the clauses) of those passages that best match
//    the question are returned word for word, in the language of the answer, with their source.
//
// Nothing is generated, so nothing can be invented: when no sentence matches well enough, the assistant says
// it does not know and points to the university. The whole engine and its data load once (about 40 KB
// compressed) and are kept by the service worker.
import { gate, gateReply } from "./gate";
import { domainWords, type UniversityDoc } from "./rag";
import { answerText, detectLanguage, getEntry, normalize, search, tokenize, wordScore } from "./search";
import { toSources } from "./sources";
import type { Lang, Source } from "./types";

export interface LocalAnswer {
  text: string;
  /** "instant": fixed reply of the filter; "rag": sentences from the passages; "app": about this app; "unknown": nothing found. */
  kind: "unclear" | "smalltalk" | "offtopic" | "rag" | "app" | "unknown";
  sources: Source[];
}

const UNKNOWN: Record<Lang, string> = {
  fr: "Je n'ai pas trouvé cette information dans les documents disponibles hors ligne. Consultez www.univ-nkc.mr ou écrivez à info.un@univ-nkc.mr.",
  ar: "لم أجد هذه المعلومة في الوثائق المتاحة دون اتصال. راجع www.univ-nkc.mr أو راسل info.un@univ-nkc.mr.",
  hassaniya: "ما لگيت هاذ المعلومة فالوثائق اللي عندي بلا انترنت. شوف www.univ-nkc.mr ولا اكتب لـ info.un@univ-nkc.mr.",
  en: "I could not find this information in the documents available offline. See www.univ-nkc.mr or write to info.un@univ-nkc.mr.",
};

type TextKey = "text" | "text_ar" | "text_en";
const TEXT_OF: Record<Lang, TextKey> = { fr: "text", ar: "text_ar", hassaniya: "text_ar", en: "text_en" };

// ---------- Splitting passages into answer units ----------

interface Unit {
  /** Text shown when this unit is picked alone. */
  text: string;
  tokens: string[];
  /** Position in the passage, to keep the original order when two units are picked. */
  order: number;
  /** Units cut from one long list share a lead-in ("Chiffres 2024-2025 :"), shown once. */
  lead?: string;
  body?: string;
  hasDigit: boolean;
  hasName: boolean;
}

/** Longer sentences that are lists ("a ; b ; c") are cut into their items. */
const MAX_SENTENCE_WORDS = 55;
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
const endWith = (s: string) => (/[.!?؟]$/.test(s) ? s : `${s}.`);

// "Pr. X", "(د. Y": a period after a title is not the end of a sentence.
const ABBREVIATION = /(?:^|[\s(])(?:Pr|Dr|M|Mme|Mr|St|cf|etc|n|د|أ)\.$/i;

function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/(?<=[.!?؟])\s+(?=\S)/)) {
    if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ` ${piece}`;
    else out.push(piece);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

function unitsOf(text: string): Unit[] {
  const units: Unit[] = [];
  splitSentences(text).forEach((sentence, i) => {
    const clauses = sentence.replace(/[.!?؟]$/, "").split(/\s*[;؛]\s*/);
    if (wordCount(sentence) <= MAX_SENTENCE_WORDS || clauses.length < 3) {
      units.push(makeUnit(sentence, i));
      return;
    }
    // A long list ("29 600 étudiants ; 49 % de filles ; …"): each item is a unit, with the sentence's lead-in.
    const colon = clauses[0].search(/\s?[:：]\s/);
    const lead = colon > 0 && wordCount(clauses[0].slice(0, colon)) <= 20 ? clauses[0].slice(0, colon).trim() : "";
    clauses.forEach((clause, j) => {
      const body = j === 0 && lead ? clauses[0].slice(colon).replace(/^\s?[:：]\s*/, "") : clause;
      const unit = makeUnit(lead ? `${lead} : ${body}` : clause, i + j / 100);
      if (lead) Object.assign(unit, { lead, body });
      units.push(unit);
    });
  });
  return units;
}

// A count written in words ("cinq facultés", "خمس كليات") answers "combien" as well as a digit.
const NUMBER =
  /\d|\b(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|two|three|four|five|seven|eight|nine|ten)\b|(^|\s)(اثن|ثلاث|اربع|أربع|خمس|ست|سبع|ثمان|تسع|عشر)/i;
// A name after "Doyen :", "Président :", or a title "(د." / "Pr": what a "qui" question wants.
const NAME = /[:：]\s*(Pr\s|Dr\s)?\p{Lu}|\(د\.|\bPr\.?\s\p{Lu}/u;

function makeUnit(text: string, order: number): Unit {
  return { text: endWith(text), tokens: tokenize(text), order, hasDigit: NUMBER.test(text), hasName: NAME.test(text) };
}

// Built on first use, per passage and language, then kept.
const unitCache = new Map<string, Unit[]>();
function units(doc: UniversityDoc, key: TextKey): Unit[] {
  const id = `${doc.id}:${key}`;
  let list = unitCache.get(id);
  if (!list) {
    list = unitsOf(doc[key] || doc.text);
    unitCache.set(id, list);
  }
  return list;
}

// ---------- Scoring ----------

const NUMBER_QUESTION = /\b(combien|nombre|how many|how much|kam)\b|كم|عدد|قداش|شحال/;
const DATE_QUESTION = /\b(quand|date|dates|when|deadline|delai)\b|متى|تاريخ|امتى|وقتاش|اوقات/;
const DURATION_QUESTION = /combien de temps|\bduree\b|\bdure(nt)?\b|how long|\byears?\b|كم سنه|مده|كم عام|اشحال من عام/;
const DURATION = /\b(ans?|annees?|semestres?|mois|years?|months?)\b|سنو|سنتان|سنه|اعوام|عام|اشهر|شهر/;
const WHO_QUESTION = /\b(qui|who)\b|من هو|من هي|شكون|منهو|منهي/;

/** 1 = same word, 0.7 = one starts the other, 0.6 = same French/English root ("inscrire" / "inscription"), 0.5 = typo. */
function match(q: string, t: string): number {
  const s = wordScore(q, t);
  if (s === 3) return 1;
  if (s === 2) return 0.7;
  if (q.length >= 6 && t.length >= 6 && /^[a-z]{6}/.test(q) && q.slice(0, 6) === t.slice(0, 6)) return 0.6;
  return s === 1 && t[0] === q[0] ? 0.5 : 0;
}

/** How well a unit answers the query words: matched words weighted by rarity. */
function scoreUnit(unit: Unit, query: string[], weight: Map<string, number>): number {
  let score = 0;
  for (const q of query) {
    let best = 0;
    for (const t of unit.tokens) {
      best = Math.max(best, match(q, t));
      if (best === 1) break;
    }
    score += best * (weight.get(q) ?? 1);
  }
  return score;
}

/** Rarer query words weigh more: a word found in few units of the candidate passages is a better clue. */
function queryWeights(query: string[], all: Unit[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const q of query) {
    const n = all.filter((u) => u.tokens.some((t) => wordScore(q, t) >= 2)).length;
    weights.set(q, Math.log(1 + (all.length + 1) / (n + 0.5)));
  }
  return weights;
}

// Every word of each passage (keywords, titles, the three texts), for the confidence check.
const vocabCache = new Map<string, string[]>();
function vocabulary(doc: UniversityDoc): string[] {
  let words = vocabCache.get(doc.id);
  if (!words) {
    const all = [...doc.keywords, ...doc.keywords_en, doc.title, doc.title_ar, doc.title_en, doc.text, doc.text_ar, doc.text_en];
    words = [...new Set(tokenize(all.join(" ")))];
    vocabCache.set(doc.id, words);
  }
  return words;
}

// Everyday verbs and adverbs that say nothing about the topic: left out of the confidence check.
const FILLER = new Set(
  tokenize(
    "fais faut veux vais aller possible exactement savoir connaitre trouver besoin aide aider apres avant " +
      "combien nombre quand liste prix date celui celle ceux ont avoir compte temps durent dure " +
      "number when list price long " +
      "apprendre etudier know need want find help after before exactly possible learn study " +
      "كم عدد متى قائمه سعر يمكن ممكن اعرف اريد بعد قبل بالضبط نعرف نبغي تبغي نقدر يقدر شوف نشوف تشوف متاع متاعي متاعك عندي نقرا يقرا تقرا",
  ),
);

const near = (q: string, t: string) => match(q, t) > 0;

/** More than half of the question's topic words (3 letters or more) appear in one of the passages. */
function covers(docs: UniversityDoc[], query: string[]): boolean {
  const words = [...new Set(query)].filter((q) => q.length >= 3 && !/^\d+$/.test(q) && !FILLER.has(q));
  if (words.length === 0) return true;
  // One passage must hold them together: "président" (governance) + "France" (partners) is not a question about us.
  // One word of two is not enough, two of three is.
  return docs.some((doc) => {
    const vocab = vocabulary(doc);
    return words.filter((q) => vocab.some((t) => near(q, t))).length / words.length > 0.5;
  });
}

// ---------- Answer ----------

/**
 * Answers a question on this device.
 * `lang` is the language of the answer; `previousQuestion` gives context to short follow-ups ("et en master ?").
 */
export function answerLocally(question: string, lang: Lang, previousQuestion = ""): LocalAnswer {
  const decision = gate(question, lang, previousQuestion);
  if (decision.kind !== "rag") return { text: decision.answer, kind: decision.kind, sources: [] };

  // Questions about the app itself ("ça marche sans internet ?") come from its own small knowledge base.
  const app = search(question);
  if (domainWords(question).length === 0 && "entryId" in app && app.score >= 3) {
    const entry = getEntry(app.entryId);
    if (entry) return { text: answerText(entry, lang), kind: "app", sources: [] };
  }

  const docs = decision.retrieval.docs;
  const ranked = docs.filter((d) => !d.pinned);
  if (ranked.length === 0 && decision.retrieval.best < 1) return unknown(lang);

  // Score in the language of the question (its words are what we can match), answer in `lang`:
  // the translations keep one sentence for each sentence, so a unit's index is the same in every version.
  const questionKey = TEXT_OF[detectLanguage(question)];
  const answerKey = TEXT_OF[lang];

  let query = tokenize(question);
  const followUp = previousQuestion && query.length <= 3;
  if (followUp) query = [...new Set([...query, ...tokenize(previousQuestion)])];
  if (query.length === 0) return unknown(lang);

  // The best passage of the retrieval answers, unless the question is about the university itself.
  const top = ranked[0] ?? docs[0];
  // Confidence: the question's own words must be found in that passage, or the question is out of its scope
  // ("le président de la France", "l'écran de mon téléphone") and it is better to say so.
  if (!covers(ranked.length ? ranked.slice(0, 2) : docs, query)) return unknown(lang);

  // Passage prior from the retrieval's own scores: a passage almost as relevant as the best one keeps almost
  // the same chances; the identity card (always there) a little less.
  const { best: topScore, scores } = decision.retrieval;
  const prior = (doc: UniversityDoc) =>
    doc === top ? 1 : doc.pinned ? 0.85 : 0.9 * Math.sqrt((scores[docs.indexOf(doc)] ?? 0) / (topScore || 1));
  // A follow-up keeps the intent of the question it follows ("Qui est le doyen de la FST ?" → "Et de la FEG ?").
  const asked = normalize(followUp ? `${question} ${previousQuestion}` : question);
  const wantsNumber = NUMBER_QUESTION.test(asked);
  const wantsDate = DATE_QUESTION.test(asked);
  const wantsName = WHO_QUESTION.test(asked);
  const wantsDuration = DURATION_QUESTION.test(asked);

  const candidates = docs.flatMap((doc) => {
    const asked = units(doc, questionKey);
    const shown = units(doc, answerKey);
    const aligned = asked.length === shown.length;
    return asked.map((unit, i) => ({ doc, unit, shown: aligned ? shown[i] : unit }));
  });
  const weights = queryWeights(query, candidates.map((c) => c.unit));

  const scored = candidates
    .map((c) => {
      // Earlier sentences state the essentials: a slight preference for them breaks ties.
      let score = scoreUnit(c.unit, query, weights) * prior(c.doc) * (1 - Math.min(c.unit.order, 10) * 0.015);
      if ((wantsNumber || wantsDate) && c.unit.hasDigit) score *= 1.5;
      if (wantsName && c.unit.hasName) score *= 2;
      if (wantsDuration && DURATION.test(normalize(c.unit.text))) score *= 1.5;
      return { ...c, score };
    })
    .sort((a, b) => b.score - a.score || a.unit.order - b.unit.order);

  // No sentence matches the question's words well: the passage's first sentence, which states its topic.
  let best = scored[0];
  if (!best || best.score < 0.5) best = { ...(candidates.find((c) => c.doc === top) ?? candidates[0]), score: 0 };

  // A second unit when it is nearly as good, from the same passage, and the answer stays short.
  const picked = [best];
  const second = scored.find(
    (c) => c !== best && c.doc === best.doc && c.score >= best.score * 0.6 && c.unit.text !== best.unit.text,
  );
  if (second && wordCount(best.shown.text) + wordCount(second.shown.text) <= 60) picked.push(second);
  picked.sort((a, b) => a.unit.order - b.unit.order);

  return {
    text: join(picked.map((p) => p.shown)),
    kind: "rag",
    sources: toSources([...new Set(picked.map((p) => p.doc.source))]),
  };
}

/** Two clauses of the same list share their lead-in once: "Chiffres 2024-2025 : 29 600 étudiants ; 49 % de filles." */
function join(list: Unit[]): string {
  if (list.length === 2 && list[0].lead && list[0].lead === list[1].lead) {
    return endWith(`${list[0].lead} : ${list[0].body} ; ${list[1].body}`.replace(/[.]\s;/, " ;"));
  }
  return list.map((u) => u.text).join(" ");
}

function unknown(lang: Lang): LocalAnswer {
  return { text: UNKNOWN[lang], kind: "unknown", sources: [] };
}

/** The fixed off-topic reply, for callers that compare answers. */
export const offTopicReply = (lang: Lang) => gateReply("offtopic", lang);
