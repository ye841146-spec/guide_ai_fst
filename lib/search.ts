// Language detection, suggested questions, and the search that picks knowledge-base context for DeepSeek.
import kbData from "@/data/knowledge-base.json";
import type { KBEntry, Lang } from "./types";

type SearchResult = { entryId: number; score: number } | { suggestions: number[] };

export const knowledgeBase = kbData as KBEntry[];

// ---------- Normalization ----------

export function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // Latin accents: é -> e
    .replace(/[ً-ٰٟـ]/g, "") // Arabic harakat, hamza marks, tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[ڭگ]/g, "ق") // Hassaniya "g"
    .replace(/[^\p{L}\p{N}\s]/gu, " ") // punctuation, including ؟ ، ' -
    .replace(/\s+/g, " ")
    .trim();
}

const ARABIC = /[؀-ۿ]/;

/** Rough root, so "inscriptions" matches "inscription" and "المدرسة" matches "مدرسة". */
function stem(word: string): string {
  if (ARABIC.test(word)) {
    for (const p of ["وال", "بال", "فال", "كال", "لل", "ال"]) {
      if (word.startsWith(p) && word.length - p.length >= 3) return word.slice(p.length);
    }
    return word;
  }
  if (word.length > 4 && /[sx]$/.test(word)) return word.slice(0, -1);
  return word;
}

const STOPWORDS = new Set(
  [
    // French
    "le", "la", "les", "l", "un", "une", "des", "de", "du", "d", "au", "aux", "a", "et", "ou",
    "en", "pour", "par", "sur", "dans", "avec", "sans", "ce", "c", "ca", "ces", "cet", "cette",
    "qu", "que", "quoi", "qui", "quel", "quelle", "quels", "quelles", "est", "sont", "comment",
    "je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "me", "m", "te", "t",
    "se", "s", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "votre", "vos",
    "notre", "nos", "y", "ne", "pas", "plus", "tres", "svp", "stp", "peux", "peut", "puis",
    "dire", "dis", "fait", "faire", "etre", "suis", "es", "ai", "as", "si", "moi",
    // Arabic
    "في", "من", "الى", "على", "عن", "ما", "ماذا", "كيف", "هل", "هو", "هي", "انا", "انت",
    "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "او", "و", "ثم", "لماذا", "متى", "اين", "كم",
    "لي", "لك", "مع", "عند", "ان", "قد", "يا", "ممكن", "اريد", "اعرف",
    // Hassaniya
    "شنهو", "شنهي", "شني", "كيفاش", "كيفه", "ذا", "ذي", "اللي", "واش", "فيه", "بيه", "نبغي",
  ].map(normalize),
);

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(" ")
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map(stem);
}

// ---------- Language detection ----------

const HASSANIYA_MARKERS = new Set(
  [
    "شنهو", "شنهي", "شني", "كيفه", "كيفة", "اشحالك", "اشحال", "يكان", "وخيرت", "امنين",
    "اعلاش", "منهو", "ڭاع", "گاع", "لاباس", "اشطاري", "نبغي", "تبغي", "يغير", "ماهو", "نگد",
    "تگد", "كيفاش", "يكثر", "خيرك", "نسول", "يخدم", "تخدم", "مزيان",
    "chnou", "chnouhou", "ech7alek", "echhalek", "yekan", "wkhayrt",
  ].map(normalize),
);

export function detectLanguage(text: string): Lang {
  const words = normalize(text).split(" ");
  if (words.some((w) => HASSANIYA_MARKERS.has(w))) return "hassaniya";
  if (ARABIC.test(text)) return "ar";
  return "fr";
}

// ---------- Fuzzy matching ----------

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 3 = exact, 2 = prefix, 1 = typo, 0 = no match. */
export function wordScore(q: string, k: string): number {
  if (q === k) return 3;
  if (q.length >= 4 && k.length >= 4 && (k.startsWith(q) || q.startsWith(k))) return 2;
  if (q.length >= 4 && levenshtein(q, k) <= (q.length >= 7 ? 2 : 1)) return 1;
  return 0;
}

interface IndexedEntry {
  entry: KBEntry;
  keywordWords: string[];
  phrases: string[];
  questionWords: Set<string>;
  questionNorm: string;
}

// Built once, at module load.
const index: IndexedEntry[] = knowledgeBase.map((entry) => {
  const keywordWords = new Set<string>();
  const phrases: string[] = [];
  for (const kw of entry.keywords) {
    const n = normalize(kw);
    if (n.includes(" ")) phrases.push(n);
    tokenize(kw).forEach((w) => keywordWords.add(w));
  }
  const allQuestions = [entry.question, entry.question_ar, entry.question_hassaniya].join(" ");
  return {
    entry,
    keywordWords: [...keywordWords],
    phrases,
    questionWords: new Set(tokenize(allQuestions)),
    questionNorm: normalize(allQuestions),
  };
});

function scoreEntry(item: IndexedEntry, qWords: string[], qNorm: string): number {
  let score = 0;
  const padded = " " + qNorm + " ";
  for (const p of item.phrases) {
    if (padded.includes(" " + p + " ")) score += 3;
  }
  for (const q of qWords) {
    let best = 0;
    for (const k of item.keywordWords) {
      best = Math.max(best, wordScore(q, k));
      if (best === 3) break;
    }
    if (best === 0 && item.questionWords.has(q)) best = 1;
    score += best;
  }
  return score;
}

/** Character-trigram similarity, used for "closest questions" when nothing matches. */
function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  const p = "  " + s + " ";
  for (let i = 0; i < p.length - 2; i++) out.add(p.slice(i, i + 3));
  return out;
}

function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  let common = 0;
  A.forEach((x) => {
    if (B.has(x)) common++;
  });
  return common / (A.size + B.size - common || 1);
}

// ---------- Public API ----------

/** Best entry when at least one keyword matches, otherwise the 3 closest questions. */
export function search(query: string): SearchResult {
  const qNorm = normalize(query);
  const qWords = tokenize(query);

  let best: IndexedEntry | null = null;
  let bestScore = 0;
  for (const item of index) {
    const s = scoreEntry(item, qWords, qNorm);
    if (s > bestScore) {
      best = item;
      bestScore = s;
    }
  }
  if (best) return { entryId: best.entry.id, score: bestScore };

  const suggestions = index
    .map((item) => ({ id: item.entry.id, sim: similarity(qNorm, item.questionNorm) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 3)
    .map((x) => x.id);
  return { suggestions };
}

export function getEntry(id: number): KBEntry | undefined {
  return knowledgeBase.find((e) => e.id === id);
}

export function questionText(entry: KBEntry, lang: Lang): string {
  if (lang === "fr") return entry.question;
  return (lang === "hassaniya" && entry.question_hassaniya) || entry.question_ar || entry.question;
}

export function popularIds(count: number): number[] {
  const popular = knowledgeBase.filter((e) => e.popular);
  return (popular.length ? popular : knowledgeBase).slice(0, count).map((e) => e.id);
}
