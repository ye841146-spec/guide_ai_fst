// One-time, development-only step: adds the Arabic and English versions used by the OFFLINE assistant.
//   npm run translate
// Fills only missing fields (title_en, text_ar, text_en in data/university.json; question_en, answer_en in
// data/knowledge-base.json), so it can be re-run after adding a passage. The result is committed: the app
// itself never calls this, and needs no network to use the translations.
import fs from "node:fs";

const KEY = process.env.DEEPSEEK_API_KEY;
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-flash";
if (!KEY) {
  console.error("DEEPSEEK_API_KEY manquant dans .env");
  process.exit(1);
}

async function ask(system, payload) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
        body: JSON.stringify({
          model: MODEL,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: JSON.stringify(payload) },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return JSON.parse(data.choices[0].message.content);
    } catch (e) {
      if (attempt === 3) throw e;
    }
  }
}

const RULES =
  "Translate faithfully, sentence by sentence: keep the same sentences in the same order, one translated sentence for each source sentence, ending with a period. " +
  "Keep every number, date, amount, percentage, acronym (LMD, FST, UN, MRU, ECTS), proper name, URL, e-mail address and phone number exactly as written. " +
  "Add nothing, remove nothing, no notes. Arabic means Modern Standard Arabic. Return only the JSON object asked for.";

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await fn(item);
      }
    }),
  );
}

/** Pretty JSON with string arrays kept on one line, like the hand-written files. */
function format(value) {
  return (
    JSON.stringify(value, null, 2).replace(
      /\[\n\s+("(?:[^"\\]|\\.)*"(?:,\n\s+"(?:[^"\\]|\\.)*")*)\n\s+\]/g,
      (_, items) => `[${items.split(/,\n\s+/).join(", ")}]`,
    ) + "\n"
  );
}

/** Rebuilds an object with `extra` keys placed right after `after`. */
function insertAfter(obj, after, extra) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k in extra) continue;
    out[k] = v;
    if (k === after) Object.assign(out, extra);
  }
  return after in obj ? out : Object.assign(out, extra);
}

// ---------- University passages ----------
const uniPath = "data/university.json";
const docs = JSON.parse(fs.readFileSync(uniPath, "utf8"));
const todo = docs.filter((d) => !d.text_ar || !d.text_en || !d.title_en);
console.log(`Passages à traduire : ${todo.length}/${docs.length}`);
let done = 0;
await pool(todo, 4, async (d) => {
  const out = await ask(
    `You translate French passages about the University of Nouakchott (Mauritania). ${RULES} ` +
      'Return {"title_en": English title, "text_ar": Arabic text, "text_en": English text}.',
    { title: d.title, text: d.text },
  );
  const i = docs.indexOf(d);
  docs[i] = insertAfter(insertAfter(d, "title_ar", { title_en: out.title_en }), "text", {
    text_ar: out.text_ar,
    text_en: out.text_en,
  });
  process.stdout.write(`\r  ${++done}/${todo.length}`);
});
fs.writeFileSync(uniPath, format(docs));
console.log();

// English search keywords, so English questions find the right passage (and pass the topic filter).
const kwTodo = docs.filter((d) => !d.keywords_en);
console.log(`Mots-clés anglais : ${kwTodo.length}/${docs.length}`);
await pool(kwTodo, 4, async (d) => {
  const latin = d.keywords.filter((k) => !/[؀-ۿ]/.test(k));
  const out = await ask(
    "You write English search keywords for a passage about the University of Nouakchott. " +
      "Translate each French keyword into the words an English-speaking student would type (lower case, no duplicates), " +
      "and add up to 8 common English synonyms for the passage's topic. Keep acronyms (FST, LMD, UN) as they are. " +
      'Return the JSON object {"keywords_en": [strings]}.',
    { title: d.title_en ?? d.title, keywords: latin },
  );
  const i = docs.indexOf(d);
  docs[i] = insertAfter(d, "keywords", { keywords_en: [...new Set(out.keywords_en.map((k) => String(k).toLowerCase()))] });
});
fs.writeFileSync(uniPath, format(docs));

// ---------- App knowledge base ----------
const kbPath = "data/knowledge-base.json";
const kb = JSON.parse(fs.readFileSync(kbPath, "utf8"));
const kbTodo = kb.filter((e) => !e.question_en || !e.answer_en);
console.log(`Entrées de la base de l'application : ${kbTodo.length}/${kb.length}`);
await pool(kbTodo, 4, async (e) => {
  const out = await ask(
    `You translate French texts of a study-assistant app into English. ${RULES} ` +
      'Return {"question_en": English question, "answer_en": English answer}.',
    { question: e.question, answer: e.answer_fr },
  );
  const i = kb.indexOf(e);
  kb[i] = insertAfter(insertAfter(e, "question_hassaniya", { question_en: out.question_en }), "answer_hassaniya", {
    answer_en: out.answer_en,
  });
});
fs.writeFileSync(kbPath, format(kb));
console.log("Terminé.");
