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
import { domainWords, universityDocs, type UniversityDoc } from "./rag";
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
// "Mohamed", not an acronym ("par faculté : FLSH 14").
const NAME = /[:：]\s*(Pr\s|Dr\s)?\p{Lu}\p{Ll}|\(د\.|\bPr\.?\s\p{Lu}/u;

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
const DATE_QUESTION = /\b(quand|date|dates|when|deadline|delai|limite)\b|متى|تاريخ|امتى|وقتاش|اوقات|اجل|موعد/;
const DURATION_QUESTION = /combien de temps|\bduree\b|\bdure(nt)?\b|how long|\byears?\b|كم سنه|مده|كم عام|اشحال من عام/;
const DURATION = /\b(ans?|annees?|semestres?|mois|years?|months?)\b|سنو|سنتان|سنه|اعوام|عام|اشهر|شهر/;
const WHO_QUESTION = /\b(qui|who)\b|من هو|من هي|شكون|منهو|منهي/;
// "Qui peut avoir une bourse ?", "شكون يستافد": who is eligible, not a person's name.
const ELIGIBILITY = /\b(peut|peuvent|droit|can|eligible)\b|يستفيد|يستافد|يحق|يمكن|يقدر/;
const HOW_QUESTION = /\b(comment|how)\b|كيف|كيفاش|كيفه/;

/** 1 = same word, 0.8 = same French/English root ("inscrire" / "inscription"), 0.7 = one starts the other, 0.5 = typo. */
function match(q: string, t: string): number {
  const id = `${q} ${t}`;
  let m = matchCache.get(id);
  if (m === undefined) {
    if (matchCache.size > 100_000) matchCache.clear();
    m = computeMatch(q, t);
    matchCache.set(id, m);
  }
  return m;
}

/** wordScore(q, t) >= 2 without the edit distance: same word, or one starts the other (4 letters or more). */
const sameOrPrefix = (q: string, t: string) =>
  q === t || (q.length >= 4 && t.length >= 4 && (t.startsWith(q) || q.startsWith(t)));

// The same word pairs come back from question to question: their (edit-distance) score is kept.
const matchCache = new Map<string, number>();

function computeMatch(q: string, t: string): number {
  const s = wordScore(q, t);
  if (s === 3) return 1;
  if (s === 2) return 0.7;
  if (q.length >= 6 && t.length >= 6 && /^[a-z]{6}/.test(q) && q.slice(0, 6) === t.slice(0, 6)) return 0.8;
  return s === 1 && t[0] === q[0] ? 0.5 : 0;
}

/** Share of a word's weight given to a sentence that does not say it, when its passage is about it. */
const TOPIC_CREDIT = 0.5;

/**
 * How well a unit answers the query words: matched words weighted by rarity. A word of the passage's title or
 * keywords counts in part for each of its sentences: in the FEG passage, "Licences professionnelles : …" is
 * about the FEG without naming it.
 */
function scoreUnit(unit: Unit, topic: Map<string, number>, query: string[], weight: Map<string, number>): number {
  let score = 0;
  let found = 0;
  for (const q of query) {
    let best = 0;
    for (const t of unit.tokens) {
      best = Math.max(best, match(q, t));
      if (best === 1) break;
    }
    // Said in the sentence: found; only in the passage's title or keywords (or as a typo): half found.
    found += best > TOPIC_CREDIT ? 1 : best > 0 || topic.get(q) ? 0.5 : 0;
    best = Math.max(best, topic.get(q) ?? 0);
    score += best * (weight.get(q) ?? 1);
  }
  // A sentence that answers every part of the question beats one that answers a part of it better.
  return score * (query.length ? found / query.length : 1);
}

// Every unit of every passage, per language, to weigh query words against the whole corpus.
const corpusCache = new Map<TextKey, Unit[]>();
function corpus(key: TextKey): Unit[] {
  let list = corpusCache.get(key);
  if (!list) {
    list = universityDocs.flatMap((doc) => units(doc, key));
    corpusCache.set(key, list);
  }
  return list;
}

/**
 * Rarer query words weigh more: a word found in few sentences of the whole corpus ("chinois", "FEG") is a
 * better clue than one found everywhere ("université", "étudiants").
 */
const weightCache = new Map<string, number>();
function queryWeights(query: string[], key: TextKey): Map<string, number> {
  const weights = new Map<string, number>();
  for (const q of query) {
    const id = `${key}:${q}`;
    let w = weightCache.get(id);
    if (w === undefined) {
      const all = corpus(key);
      const n = all.filter((u) => u.tokens.some((t) => sameOrPrefix(q, t))).length;
      w = Math.log(1 + (all.length + 1) / (n + 0.5));
      weightCache.set(id, w);
    }
    weights.set(q, w);
  }
  return weights;
}

// The words of each passage's titles and keywords: what all of its sentences are about.
const topicCache = new Map<string, string[]>();
function topicOf(doc: UniversityDoc): string[] {
  let words = topicCache.get(doc.id);
  if (!words) {
    words = [...new Set(tokenize([...doc.keywords, ...doc.keywords_en, doc.title, doc.title_ar, doc.title_en].join(" ")))];
    topicCache.set(doc.id, words);
  }
  return words;
}

/** For each query word, the credit a passage's sentences get from its title and keywords. */
function topicCredit(doc: UniversityDoc, query: string[]): Map<string, number> {
  const words = topicOf(doc);
  return new Map(query.map((q) => [q, TOPIC_CREDIT * Math.max(0, ...words.map((t) => match(q, t)))]));
}

/** "29 600 étudiants", "cinq facultés", "خمس كليات": a number right before one of the question's words answers "combien". */
function countsQueryWord(unit: Unit, query: string[]): boolean {
  return unit.tokens.some((t, i) => i > 0 && NUMBER.test(unit.tokens[i - 1]) && query.some((q) => match(q, t) >= 0.7));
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
      "propose proposer proposent offre offrent existe meilleur meilleure best احسن افضل يستافد يستفيد كم عدد متى قائمه سعر يمكن ممكن اعرف اريد بعد قبل بالضبط نعرف نبغي تبغي نقدر يقدر شوف نشوف تشوف متاع متاعي متاعك عندي نقرا يقرا تقرا دراسه ندرس يدرس تدرس كاين كاينه كاينين يوجد توجد هناك",
  ),
);

const near = (q: string, t: string) => match(q, t) > 0;

// Every passage is about the university, even when it does not say the word.
const UNIVERSITY = new Set(tokenize("université university جامعة"));

/** More than half of the question's topic words (3 letters or more) appear in one of the passages. */
function covers(docs: UniversityDoc[], query: string[]): boolean {
  const words = [...new Set(query)].filter((q) => q.length >= 3 && !/^\d+$/.test(q) && !FILLER.has(q));
  if (words.length === 0) return true;
  // One passage must hold them together: "président" (governance) + "France" (partners) is not a question about us.
  // One word of two is not enough, two of three is.
  return docs.some((doc) => {
    const vocab = vocabulary(doc);
    return words.filter((q) => UNIVERSITY.has(q) || vocab.some((t) => near(q, t))).length / words.length > 0.5;
  });
}

// Every word of the corpus, to spot names it never mentions.
let corpusWords: string[] | null = null;

/**
 * A name the documents never mention ("l'université de Dakar", "Harvard") means the question is about something
 * else, even when its other words ("s'inscrire", "université") are ours. Names are capitalized Latin words that
 * do not start the question.
 */
function unknownName(question: string): boolean {
  const names = question
    .split(/[\s,;:!?¿.()«»"]+/)
    .slice(1)
    .filter((w) => /^\p{Lu}[\p{Ll}]{2,}$/u.test(w))
    .flatMap((w) => tokenize(w));
  if (names.length === 0) return false;
  corpusWords ??= [...new Set(universityDocs.flatMap(vocabulary))];
  const words: string[] = corpusWords;
  return names.some((n) => !words.some((t) => near(n, t)));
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
  if (!covers(ranked.length ? ranked.slice(0, 2) : docs, query) || unknownName(question)) return unknown(lang);

  // Passage prior from the retrieval's own scores: a passage almost as relevant as the best one keeps almost
  // the same chances; the identity card (always there) a little less.
  const { best: topScore, scores } = decision.retrieval;
  const prior = (doc: UniversityDoc) =>
    doc === top ? 1 : doc.pinned ? 0.85 : 0.9 * Math.sqrt((scores[docs.indexOf(doc)] ?? 0) / (topScore || 1));
  // A follow-up keeps the intent of the question it follows ("Qui est le doyen de la FST ?" → "Et de la FEG ?").
  const asked = normalize(followUp ? `${question} ${previousQuestion}` : question);
  const wantsNumber = NUMBER_QUESTION.test(asked);
  const wantsDate = DATE_QUESTION.test(asked);
  const wantsName = WHO_QUESTION.test(asked) && !ELIGIBILITY.test(asked);
  const wantsSteps = HOW_QUESTION.test(asked);
  const wantsDuration = DURATION_QUESTION.test(asked);

  const candidates = docs.flatMap((doc) => {
    const asked = units(doc, questionKey);
    const shown = units(doc, answerKey);
    const aligned = asked.length === shown.length;
    return asked.map((unit, i) => ({ doc, unit, shown: aligned ? shown[i] : unit }));
  });
  // Everyday words ("fais", "يمكن") say nothing about which sentence answers: only the topic words are scored.
  const topicWords = query.filter((q) => !FILLER.has(q));
  let scoredWords = topicWords.length ? topicWords : query;
  // "Combien d'années ?": the duration is already the intent; "عام" would also match "الأمين العام" (secretary general).
  if (wantsDuration) {
    const rest = scoredWords.filter((q) => !DURATION.test(q));
    if (rest.length) scoredWords = rest;
  }
  const weights = queryWeights(scoredWords, questionKey);
  // In a follow-up ("Et celui de la FEG ?"), the words it repeats from the previous question count half.
  if (followUp) {
    const own = new Set(tokenize(question));
    for (const [q, w] of weights) if (!own.has(q)) weights.set(q, w / 2);
  }

  const credit = new Map(docs.map((doc) => [doc, topicCredit(doc, scoredWords)]));
  const scored = candidates
    .map((c) => {
      // Earlier sentences state the essentials: a slight preference for them breaks ties.
      let score =
        scoreUnit(c.unit, credit.get(c.doc)!, scoredWords, weights) * prior(c.doc) * (1 - Math.min(c.unit.order, 10) * 0.015);
      if ((wantsNumber || wantsDate) && c.unit.hasDigit) score *= 1.5;
      if (wantsNumber && countsQueryWord(c.unit, scoredWords)) score *= 1.5;
      if (wantsName && c.unit.hasName) score *= 2;
      // "Comment s'inscrire ?": the first sentence of the best passage states the procedure.
      if (wantsSteps && c.doc === top && c.unit.order === 0) score *= 1.5;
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
    (c) => c !== best && c.doc === best.doc && c.score >= best.score * 0.55 && c.unit.text !== best.unit.text,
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
