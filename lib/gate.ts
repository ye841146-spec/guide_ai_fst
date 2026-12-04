// Fast gate in front of DeepSeek: answers instantly, without any API call, when a question
// makes no sense, is small talk, or is not about the University of Nouakchott or this app.
// Only questions that the retrieval finds relevant reach the model.
import { domainWords, retrieve, type Retrieval } from "./rag";
import { normalize, search, tokenize } from "./search";
import type { Lang } from "./types";

/** A follow-up with no domain word of its own still passes when the previous question scores this high. */
const MIN_RELEVANCE = 2.5;

/** "et en master ?", "et pour la FEG ?", "وكم المدة؟": a few words that only make sense after the last answer. */
function isShortFollowUp(question: string): boolean {
  return tokenize(question).length <= 3;
}

export type GateResult =
  | { kind: "unclear"; answer: string }
  | { kind: "smalltalk"; answer: string }
  | { kind: "offtopic"; answer: string }
  | { kind: "rag"; retrieval: Retrieval };

const REPLIES: Record<"unclear" | "offtopic" | "hello" | "thanks" | "bye", Record<Lang, string>> = {
  unclear: {
    fr: "Je n'ai pas compris votre question. Pouvez-vous la reformuler en quelques mots ?",
    ar: "لم أفهم سؤالك. هل يمكنك إعادة صياغته بكلمات بسيطة؟",
    hassaniya: "ما فهمت سؤالك. عاود اكتبو بكلمات ساهلين.",
    en: "I did not understand your question. Could you rephrase it in a few words?",
  },
  offtopic: {
    fr: "Je réponds seulement aux questions sur l'Université de Nouakchott : inscription, facultés, filières, examens, bourses et vie étudiante.",
    ar: "أجيب فقط عن الأسئلة المتعلقة بجامعة نواكشوط: التسجيل، الكليات، الشعب، الامتحانات، المنح والحياة الطلابية.",
    hassaniya: "آن نجاوب غير على أسئلة جامعة نواكشوط: التسجيل، الكليات، الشعب، الامتحانات، المنح والحياة الطلابية.",
    en: "I only answer questions about the University of Nouakchott: registration, faculties, programs, exams, scholarships and student life.",
  },
  hello: {
    fr: "Bonjour ! Posez-moi votre question sur l'Université de Nouakchott.",
    ar: "أهلاً! اطرح سؤالك عن جامعة نواكشوط.",
    hassaniya: "مرحبا بيك! سولني عن جامعة نواكشوط.",
    en: "Hello! Ask me your question about the University of Nouakchott.",
  },
  thanks: {
    fr: "Avec plaisir ! Avez-vous une autre question ?",
    ar: "عفواً! هل لديك سؤال آخر؟",
    hassaniya: "مرحبا! عندك سؤال آخر؟",
    en: "You're welcome! Do you have another question?",
  },
  bye: {
    fr: "Au revoir et bonne réussite !",
    ar: "مع السلامة، وبالتوفيق!",
    hassaniya: "مع السلامة، الله يوفقك!",
    en: "Goodbye and good luck!",
  },
};

// Whole messages that are only small talk (compared after normalize()).
const SMALL_TALK: Record<"hello" | "thanks" | "bye", string[]> = {
  hello: [
    "bonjour", "salut", "bonsoir", "slt", "bjr", "hello", "hi", "salam", "cc", "coucou", "ca va", "comment ca va",
    "bonjour ca va", "salut ca va", "bonsoir ca va", "salam alaykoum", "salam alaikum", "السلام عليكم", "سلام", "مرحبا", "أهلا", "اهلا",
    "صباح الخير", "مساء الخير", "كيف حالك", "اشحالك", "لاباس", "شحالك",
    "hey", "good morning", "good evening", "how are you", "hello how are you", "hi how are you",
  ],
  thanks: [
    "merci", "merci beaucoup", "mrc", "ok", "okay", "ok merci", "d accord", "super", "parfait", "genial", "top",
    "شكرا", "شكرا جزيلا", "مشكور", "بارك الله فيك", "زين", "تمام", "طيب", "اوكي",
    "thanks", "thank you", "thank you very much", "thx", "great", "perfect", "ok thanks", "ok thank you",
  ],
  bye: [
    "au revoir", "bye", "ciao", "a plus", "bonne nuit", "مع السلامة", "وداعا", "تصبح على خير", "بالسلامة",
    "goodbye", "good bye", "see you", "good night",
  ],
};
const smallTalk = new Map<string, keyof typeof SMALL_TALK>();
for (const [kind, phrases] of Object.entries(SMALL_TALK) as [keyof typeof SMALL_TALK, string[]][]) {
  for (const p of phrases) smallTalk.set(normalize(p), kind);
}

/** Keyboard mashing and noise: "qsdfgh", "aaaaaa", "???", "123", a single letter. */
function looksLikeNonsense(text: string): boolean {
  const norm = normalize(text);
  const letters = norm.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return true;
  // "aaaa", "هههههه": checked word by word, so "a été créée en" ("éeee" once joined) is not caught.
  if (norm.split(" ").some((w) => /(\p{L})\1{3,}/u.test(w))) return true;
  if (/azert|qwert|qsdf|asdf|wxcv|zxcv|uiop|(bla){2,}/.test(letters)) return true; // keyboard rows, "blablabla"

  const words = norm.split(" ").filter((w) => /\p{L}/u.test(w));
  const latin = words.filter((w) => /^[a-z]+$/.test(w));
  // A Latin word of 5+ letters with no vowel, or 5+ consonants in a row, is not French.
  const junk = latin.filter((w) => (w.length >= 5 && !/[aeiouy]/.test(w)) || /[^aeiouy]{5,}/.test(w));
  return words.length > 0 && junk.length / words.length >= 0.5;
}

export function gate(question: string, lang: Lang, previousQuestion = ""): GateResult {
  if (looksLikeNonsense(question)) return { kind: "unclear", answer: REPLIES.unclear[lang] };

  const kind = smallTalk.get(normalize(question).replace(/\s+/g, " ").trim());
  if (kind) return { kind: "smalltalk", answer: REPLIES[kind][lang] };

  // The previous question gives context to short follow-ups ("et en master ?").
  const retrieval = retrieve(`${question} ${previousQuestion}`.trim());
  if (domainWords(question).length > 0) return { kind: "rag", retrieval };
  if (previousQuestion && retrieval.best >= MIN_RELEVANCE && isShortFollowUp(question)) {
    return { kind: "rag", retrieval };
  }

  // Questions about the app itself ("ça marche sans internet ?") are still allowed, on an exact keyword (score ≥ 3).
  const app = search(question);
  if ("entryId" in app && app.score >= 3) return { kind: "rag", retrieval };

  return { kind: "offtopic", answer: REPLIES.offtopic[lang] };
}

/** One of the fixed replies, in the user's language (also given to the model for off-topic questions). */
export function gateReply(kind: keyof typeof REPLIES, lang: Lang): string {
  return REPLIES[kind][lang];
}
