// Text helpers shared by the whole app: normalization, tokenization and language detection.
// Kept apart from the knowledge bases so that the first page load stays small.
import type { Lang } from "./types";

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

// Arabic broken plurals and feminine plurals that a prefix rule cannot reach (after normalize and "ال" removal).
const ARABIC_LEMMA: Record<string, string> = {
  طلاب: "طالب", طلبه: "طالب", طالبا: "طالب", كليات: "كليه", جامعات: "جامعه", اساتذه: "استاذ", شعب: "شعبه",
  تخصصات: "تخصص", امتحانات: "امتحان", منح: "منحه", مدارس: "مدرسه", شهادات: "شهاده", طبيب: "طب", اطباء: "طب",
  سنوات: "سنه", اعوام: "عام", مختبرات: "مختبر", مسابقات: "مسابقه", دروس: "درس", مواد: "ماده", اسره: "سرير", اسرة: "سرير",
};

/** Rough root, so "inscriptions" matches "inscription" and "المدرسة" matches "مدرسة". */
function stem(word: string): string {
  if (ARABIC.test(word)) {
    for (const p of ["وال", "بال", "فال", "كال", "لل", "ال"]) {
      if (word.startsWith(p) && word.length - p.length >= 3) {
        word = word.slice(p.length);
        break;
      }
    }
    return ARABIC_LEMMA[word] ?? word;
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
    "شكون", "اشحال", "شحال", "قداش", "وين", "فين", "منهو", "منهي",
    // English
    "the", "an", "is", "are", "was", "be", "do", "does", "did", "can", "could", "what", "how", "where",
    "when", "which", "who", "why", "of", "to", "in", "at", "for", "and", "or", "with", "about", "my",
    "your", "you", "it", "this", "that", "there", "tell", "please", "many", "much", "any", "have", "has",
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

// Frequent words that tell English from French (Latin script); a tie means French.
const ENGLISH_MARKERS = new Set(
  ("the what how where when which who why is are do does did can could i my you your of to for and with about " +
    "many much there please hello hi thanks thank university student students register apply fees exam exams " +
    "scholarship course courses faculty master degree get need want am").split(" "),
);
const FRENCH_MARKERS = new Set(
  ("le la les de des du est et je j comment quel quelle quels quelles quand ou combien pour une un sont " +
    "universite etudiant etudiants bonjour merci vous en au aux il y a dans sur faut qui que quoi c est faire " +
    "inscription inscrire bourse examens filiere filieres faculte peux puis mon ma mes").split(" "),
);

export function detectLanguage(text: string): Lang {
  const words = normalize(text).split(" ");
  if (words.some((w) => HASSANIYA_MARKERS.has(w))) return "hassaniya";
  if (ARABIC.test(text)) return "ar";
  const en = words.filter((w) => ENGLISH_MARKERS.has(w)).length;
  const fr = words.filter((w) => FRENCH_MARKERS.has(w)).length;
  return en > fr ? "en" : "fr";
}
