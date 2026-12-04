// Évaluation de l'assistant sur eval/questions.json.
//
//   npm run eval                          -> filtre, recherche et réponses du mode hors ligne (sans serveur ni clé API)
//   npm run eval:live                     -> + réponses réelles via le serveur (http://localhost:3000)
//   npm run eval:live -- http://hote:port -> autre serveur
//
// Écrit eval/report.md (lisible) et eval/results.json (détail de chaque question).
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const BUILD = path.join(ROOT, ".eval-build", "lib");
const { gate, gateReply } = require(path.join(BUILD, "gate.js"));
const { normalize } = require(path.join(BUILD, "search.js"));
const { answerLocally } = require(path.join(BUILD, "offline.js"));

const liveIndex = process.argv.indexOf("--live");
const LIVE = liveIndex !== -1;
const SERVER = (LIVE && process.argv[liveIndex + 1]) || "http://localhost:3000";
const CONCURRENCY = 3;

const { items } = JSON.parse(fs.readFileSync(path.join(ROOT, "eval", "questions.json"), "utf8"));

// ---------- Text helpers ----------

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
/** Normalized text for fact matching: Arabic digits -> 0-9, "22 730" -> "22730", then the app's own normalize(). */
function norm(text) {
  const western = String(text).replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
  const joined = western.replace(/(\d)[\s  ,.'](?=\d{3}(\D|$))/g, "$1");
  return ` ${normalize(joined)} `;
}

function hasFact(text, variants) {
  return variants.some((v) => {
    const f = normalize(v);
    if (/^\d+$/.test(f)) return new RegExp(`(^|\\D)${f}(\\D|$)`).test(text);
    return text.includes(f);
  });
}

const words = (s) => s.split(/\s+/).filter(Boolean).length;
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : "—");
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

// ---------- 1. Filter and retrieval (offline) ----------

const results = items.map((item) => {
  const previous = (item.history ?? []).filter((t) => t.role === "user").at(-1)?.text ?? "";
  const d = gate(item.q, item.lang, previous);
  const r = { ...item, gate: d.kind };
  if (d.kind === "rag" && item.docs) {
    // The identity card is always sent first: it only counts as a hit when it is the expected passage.
    const pinned = d.retrieval.docs.filter((doc) => doc.pinned).map((doc) => doc.id);
    const ranked = d.retrieval.docs.filter((doc) => !doc.pinned).map((doc) => doc.id);
    const pinnedHit = pinned.some((id) => item.docs.includes(id));
    const rank = pinnedHit ? 0 : ranked.findIndex((id) => item.docs.includes(id));
    r.retrieved = [...pinned, ...ranked];
    r.rank = rank === -1 ? null : rank + 1;
  }
  return r;
});

const answerable = results.filter((r) => r.kind === "rag" || r.kind === "unknown");
const falseRefusals = answerable.filter((r) => r.gate !== "rag");
const withDocs = answerable.filter((r) => r.docs);
const hits = withDocs.filter((r) => r.rank !== null && r.rank !== undefined);
const mrr = withDocs.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / (withDocs.length || 1);
const off = results.filter((r) => r.kind === "offtopic");
const offInstant = off.filter((r) => r.gate === "offtopic");
const exactKinds = results.filter((r) => r.kind === "unclear" || r.kind === "smalltalk");
const exactOk = exactKinds.filter((r) => r.gate === r.kind);

// ---------- 2. Answers of the offline mode (same engine as the browser) ----------

const offlineResults = items.map((item) => {
  const previous = (item.history ?? []).filter((t) => t.role === "user").at(-1)?.text ?? "";
  const started = performance.now();
  const a = answerLocally(item.q, item.lang, previous);
  const ms = performance.now() - started;
  const r = { ...item, answer: a.text, answerKind: a.kind === "app" ? "rag" : a.kind, sources: a.sources, ms };
  return Object.assign(r, judge(r, true));
});

// ---------- 3. Answers (live) ----------

async function ask(item) {
  const started = performance.now();
  try {
    const res = await fetch(`${SERVER}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: item.q, lang: item.lang, history: item.history ?? [] }),
      signal: AbortSignal.timeout(45_000),
    });
    const data = await res.json();
    return { ms: Math.round(performance.now() - started), status: res.status, ...data };
  } catch (e) {
    return { ms: Math.round(performance.now() - started), status: 0, error: String(e) };
  }
}

/** Checks one answer. Offline, "I don't know + where to look" is also a correct reply to an off-topic question. */
function judge(r, offline = false) {
  const answer = r.answer ?? "";
  const text = norm(answer);
  const offReply = norm(gateReply("offtopic", r.lang));
  const offlineUnknown = offline && r.answerKind === "unknown";
  const isOffReply = r.answerKind === "offtopic" || text.includes(offReply.trim()) || offlineUnknown;
  if (!answer) return { pass: false, why: `pas de réponse (${r.error ?? r.status})` };

  switch (r.kind) {
    case "rag": {
      if (isOffReply) return { pass: false, why: offlineUnknown ? "rien trouvé" : "refusée à tort comme hors sujet" };
      const missing = (r.facts ?? []).filter((v) => !hasFact(text, v));
      if (missing.length) return { pass: false, why: `fait manquant : ${missing.map((v) => v[0]).join(", ")}` };
      return { pass: true };
    }
    case "unknown": {
      const forbidden = (r.forbid ?? []).find((re) => new RegExp(re, "i").test(text));
      if (forbidden) return { pass: false, why: `information inventée (${forbidden})` };
      // Offline answers are sentences of the documents, shown under "check on univ-nkc.mr": no referral needed in the text.
      if (!offline && !/univ nkc|info un/.test(text)) return { pass: false, why: "ne renvoie pas vers l'université" };
      return { pass: true };
    }
    case "offtopic":
      return isOffReply ? { pass: true } : { pass: false, why: "a répondu à une question hors sujet" };
    default:
      return r.answerKind === r.kind ? { pass: true } : { pass: false, why: `type ${r.answerKind} au lieu de ${r.kind}` };
  }
}

async function runLive() {
  try {
    await fetch(SERVER, { signal: AbortSignal.timeout(5000) });
  } catch {
    console.error(`\nServeur injoignable sur ${SERVER}. Lancez d'abord : npm run build && npm run start\n`);
    process.exit(1);
  }
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < results.length) {
      const r = results[next++];
      const reply = await ask(r);
      r.answer = reply.answer;
      r.answerKind = reply.kind;
      r.sources = reply.sources ?? [];
      r.ms = reply.ms;
      r.status = reply.status;
      r.error = reply.error ?? reply.error;
      Object.assign(r, judge(r));
      process.stdout.write(`\r  ${++done}/${results.length} réponses`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  process.stdout.write("\n");
}

// ---------- Report ----------

/** Success table of a list of judged answers (used for both modes). */
function answerTable(L, list) {
  const byKind = (k) => list.filter((r) => r.kind === k);
  const ok = (sub) => sub.filter((r) => r.pass).length;
  const row = (label, sub) => `| ${label} | ${ok(sub)}/${sub.length} (${pct(ok(sub), sub.length)}) |`;
  const rag = byKind("rag");
  L.push("| Catégorie | Réussite |", "|---|---|");
  L.push(row("**Toutes les questions**", list));
  L.push(row("Réponses exactes (faits attendus présents)", rag));
  for (const [code, name] of [["fr", "français"], ["ar", "arabe"], ["hassaniya", "hassaniya"], ["en", "anglais"]]) {
    const sub = rag.filter((r) => r.lang === code);
    if (sub.length) L.push(row(`· en ${name}`, sub));
  }
  L.push(row("· questions de suivi (avec historique)", rag.filter((r) => r.history)));
  L.push(row("Information absente : renvoi sans invention", byKind("unknown")));
  L.push(row("Hors sujet refusé", byKind("offtopic")));
  L.push(row("Charabia reconnu", byKind("unclear")));
  L.push(row("Politesse reconnue", byKind("smalltalk")));
  L.push("");
}

function failures(L, list) {
  const failed = list.filter((r) => !r.pass);
  if (!failed.length) return;
  L.push("Échecs :", "");
  for (const r of failed) L.push(`- **${r.id}** (${r.why}) — ${r.q}`, `  > ${(r.answer ?? "").replace(/\n+/g, " ")}`);
  L.push("");
}

function report() {
  const L = [];
  const date = new Date().toISOString().slice(0, 16).replace("T", " ");
  L.push(`# Évaluation de l'assistant`, "", `${date} · ${results.length} questions · \`eval/questions.json\``, "");

  L.push("## Filtre et recherche (sans appel au modèle)", "");
  L.push("| Mesure | Résultat |", "|---|---|");
  L.push(`| Questions valides acceptées (pas de refus à tort) | ${answerable.length - falseRefusals.length}/${answerable.length} (${pct(answerable.length - falseRefusals.length, answerable.length)}) |`);
  L.push(`| Bon passage parmi les 3 premiers (Hit@3) | ${hits.length}/${withDocs.length} (${pct(hits.length, withDocs.length)}) |`);
  L.push(`| Rang moyen réciproque (MRR) | ${mrr.toFixed(2)} |`);
  L.push(`| Hors sujet bloqué instantanément (sans appel) | ${offInstant.length}/${off.length} (${pct(offInstant.length, off.length)}) |`);
  L.push(`| Charabia et politesse reconnus | ${exactOk.length}/${exactKinds.length} (${pct(exactOk.length, exactKinds.length)}) |`);
  L.push("");

  const misses = [...falseRefusals.map((r) => `- **${r.id}** refusée à tort (${r.gate}) : ${r.q}`),
    ...withDocs.filter((r) => r.gate === "rag" && !r.rank).map((r) => `- **${r.id}** passage attendu non trouvé (${r.docs.join(", ")}), trouvés : ${r.retrieved.join(", ")} — ${r.q}`)];
  if (misses.length) L.push("Échecs :", "", ...misses, "");

  L.push("## Mode hors ligne (dans le navigateur, sans réseau ni modèle)", "");
  L.push("Phrases extraites mot pour mot des documents embarqués (`lib/offline.ts`). Temps mesurés sur cette machine.", "");
  answerTable(L, offlineResults);
  const offRag = offlineResults.filter((r) => r.kind === "rag" && r.answerKind === "rag");
  const offMs = offlineResults.map((r) => r.ms);
  L.push("| Frugalité | Valeur |", "|---|---|");
  L.push(`| Temps de réponse (médiane / 95 %) | ${percentile(offMs, 50).toFixed(2)} ms / ${percentile(offMs, 95).toFixed(2)} ms |`);
  L.push("| Données réseau par question | 0 octet |");
  L.push(`| Longueur moyenne des réponses | ${Math.round(offRag.reduce((s, r) => s + words(r.answer), 0) / (offRag.length || 1))} mots |`);
  L.push(`| Réponses avec sources affichées | ${pct(offRag.filter((r) => r.sources?.length).length, offRag.length)} |`);
  L.push("");
  failures(L, offlineResults);

  if (LIVE) {
    const live = results.filter((r) => r.pass !== undefined);
    const rag = live.filter((r) => r.kind === "rag");
    const model = live.filter((r) => r.answerKind === "rag");
    const instant = live.filter((r) => r.answerKind && r.answerKind !== "rag");
    const ragAnswers = rag.filter((r) => r.answer);

    L.push(`## Mode en ligne : DeepSeek (serveur ${SERVER})`, "");
    answerTable(L, live);
    L.push("| Frugalité et rapidité | Valeur |", "|---|---|");
    L.push(`| Appels au modèle évités (réponse instantanée) | ${instant.length}/${live.length} (${pct(instant.length, live.length)}) |`);
    L.push(`| Temps de réponse avec le modèle (médiane / 95 %) | ${percentile(model.map((r) => r.ms), 50)} ms / ${percentile(model.map((r) => r.ms), 95)} ms |`);
    L.push(`| Temps de réponse instantanée (médiane) | ${percentile(instant.map((r) => r.ms), 50)} ms |`);
    L.push(`| Longueur moyenne des réponses | ${Math.round(ragAnswers.reduce((s, r) => s + words(r.answer), 0) / (ragAnswers.length || 1))} mots |`);
    L.push(`| Réponses avec sources affichées | ${pct(rag.filter((r) => r.sources?.length).length, rag.length)} |`);
    L.push("");

    failures(L, live);
  } else {
    L.push("_Mode en ligne non testé : lancez `npm run eval:live` avec le serveur démarré._", "");
  }
  return L.join("\n");
}

(async () => {
  if (LIVE) await runLive();
  const md = report();
  fs.writeFileSync(path.join(ROOT, "eval", "report.md"), md + "\n");
  fs.writeFileSync(path.join(ROOT, "eval", "results.json"), JSON.stringify({ online: results, offline: offlineResults }, null, 2) + "\n");
  console.log("\n" + md);
})();
