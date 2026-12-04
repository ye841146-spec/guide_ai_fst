// Retrieval for DeepSeek (RAG): finds the passages about the University of Nouakchott that best match a question.
// BM25 ranking over data/university.json, with the same normalization as the local search
// (accents, Arabic letter variants, Hassaniya letters, "al-" prefixes) and tolerance for typos.
// Runs in well under a millisecond, on the server (context for DeepSeek) and in the browser (offline answers):
// 29 short passages in French, Arabic and English, no embeddings, no model, no network.
import docsData from "../data/university.json";
import { normalize, tokenize, wordScore } from "./search";

export interface UniversityDoc {
  id: string;
  /** Always sent to the model: the short identity card of the university. */
  pinned?: boolean;
  title: string;
  title_ar: string;
  title_en: string;
  keywords: string[];
  keywords_en: string[];
  text: string;
  text_ar: string;
  text_en: string;
  source: string;
}

export const universityDocs = docsData as UniversityDoc[];

// Field weights: a word in the keywords or titles says more about a passage than one in its body.
const WEIGHT = { keywords: 3, title: 2, text: 1 };
const K1 = 1.2;
const B = 0.75;

interface IndexedDoc {
  doc: UniversityDoc;
  tf: Map<string, number>;
  length: number;
  phrases: string[];
}

function addTokens(tf: Map<string, number>, text: string, weight: number): number {
  const tokens = tokenize(text);
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + weight);
  return tokens.length * weight;
}

const index: IndexedDoc[] = universityDocs.map((doc) => {
  const tf = new Map<string, number>();
  let length = 0;
  length += addTokens(tf, [...doc.keywords, ...doc.keywords_en].join(" "), WEIGHT.keywords);
  length += addTokens(tf, `${doc.title} ${doc.title_ar} ${doc.title_en}`, WEIGHT.title);
  // The three versions of the text: a question finds its passage in its own language.
  length += addTokens(tf, `${doc.text} ${doc.text_ar} ${doc.text_en}`, WEIGHT.text);
  const phrases = [...doc.keywords, ...doc.keywords_en].map(normalize).filter((k) => k.includes(" "));
  return { doc, tf, length, phrases };
});

const avgLength = index.reduce((n, d) => n + d.length, 0) / (index.length || 1);

// Document frequency of each term, for IDF.
const df = new Map<string, number>();
for (const d of index) for (const term of d.tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
const vocabulary = [...df.keys()];

function idf(term: string): number {
  const n = df.get(term) ?? 0;
  return Math.log(1 + (index.length - n + 0.5) / (n + 0.5));
}

/**
 * Corpus terms a query word matches: exact (1), prefix (0.7) or typo (0.5).
 * A typo must keep the first letter, so "bonjour" does not match "concours", nor "veux" "deux".
 */
function expand(word: string): [string, number][] {
  if (df.has(word)) return [[word, 1]];
  const out: [string, number][] = [];
  for (const term of vocabulary) {
    const s = wordScore(word, term);
    if (s === 2) out.push([term, 0.7]);
    else if (s === 1 && term[0] === word[0]) out.push([term, 0.5]);
  }
  return out;
}

function bm25(d: IndexedDoc, terms: [string, number][]): number {
  let score = 0;
  for (const [term, factor] of terms) {
    const tf = d.tf.get(term);
    if (!tf) continue;
    const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * d.length) / avgLength));
    score += factor * idf(term) * norm;
  }
  return score;
}

/** Every non-pinned passage with its BM25 score for this query, best first (scores ≤ 0.5 dropped). */
function rank(query: string): { doc: UniversityDoc; score: number }[] {
  const words = [...new Set(tokenize(query))];
  const terms = words.flatMap(expand);
  const padded = ` ${normalize(query)} `;

  return index
    .filter((d) => !d.doc.pinned)
    .map((d) => {
      let score = bm25(d, terms);
      for (const p of d.phrases) if (padded.includes(` ${p} `)) score += 2;
      return { doc: d.doc, score };
    })
    .filter((r) => r.score > 0.5)
    .sort((a, b) => b.score - a.score);
}

// Domain vocabulary: words from the passages' keywords and titles only, not their body text, so that
// everyday words of the body ("monde", "compte", "font") do not make any question look relevant.
// Keywords too general to tell a university question from any other ("combien font 2 + 2", "le prix de l'iPhone").
const GENERIC = new Set(
  tokenize(
    "combien nombre prix liste date dates quand où donne faire cas meilleure meilleur كم عدد أفضل افضل متى أين " +
      "number price list best online application platform profile time day cost info information get",
  ),
);
const domainVocabulary = new Set(
  universityDocs
    .flatMap((d) => tokenize([...d.keywords, ...d.keywords_en, d.title, d.title_ar, d.title_en].join(" ")))
    .filter((t) => !GENERIC.has(t) && !/^\d+$/.test(t)),
);
const domainList = [...domainVocabulary];

/** The words of the query that belong to the university domain (exact, prefix or same-first-letter typo). */
export function domainWords(query: string): string[] {
  return [...new Set(tokenize(query))].filter(
    (w) =>
      domainVocabulary.has(w) ||
      (!GENERIC.has(w) &&
        !/^\d+$/.test(w) &&
      domainList.some((t) => {
        const s = wordScore(w, t);
          // Prefixes only from 5 letters, so "trou" (trou noir) does not match "trouve".
          return (s === 2 && w.length >= 5) || (s === 1 && t[0] === w[0]);
        })),
  );
}

export interface Retrieval {
  /** The pinned identity card first, then up to `limit` passages. */
  docs: UniversityDoc[];
  /** BM25 score of the best passage. */
  best: number;
  /** BM25 score of each passage of `docs` (the pinned card counts as 0). */
  scores: number[];
}

/**
 * The passages to give the model for this question, ranked by BM25.
 * Passages scoring far below the best one are dropped.
 */
export function retrieve(query: string, limit = 3): Retrieval {
  const ranked = rank(query);
  const best = ranked[0]?.score ?? 0;
  const picked = ranked.filter((r) => r.score >= best * 0.35).slice(0, limit);
  const pinned = universityDocs.filter((d) => d.pinned);
  return {
    docs: [...pinned, ...picked.map((r) => r.doc)],
    best,
    scores: [...pinned.map(() => 0), ...picked.map((r) => r.score)],
  };
}
