// Turns the free-text "source" field of each passage into short, linkable references shown under answers.
import type { Source } from "./types";

const REGISTRY: { match: RegExp; label: string; url: string }[] = [
  {
    match: /Rapport annuel/i,
    label: "Rapport annuel 2024-2025 de l'UN",
    url: "https://www.univ-nkc.mr/images/Rapport%20UN_24_25_1773018279.pdf",
  },
  {
    match: /Brochure/i,
    label: "Brochure des formations de l'UN (2025)",
    url: "https://www.univ-nkc.mr/images/Pr%C3%A9sentation_formations%20UN_1753053454.pdf",
  },
  {
    match: /Décret n° 2016-044/i,
    label: "Décret LMD n° 2016-044",
    url: "http://www.iscae.mr/sites/default/files/2021-12/Decret-2016-044-Nouveau-d%C3%A9cret-LMD.pdf",
  },
  { match: /fst-result-site/i, label: "Site des résultats de la FST", url: "https://fst-result-site.vercel.app" },
  { match: /univ-nkc\.mr/i, label: "Site officiel univ-nkc.mr", url: "https://www.univ-nkc.mr" },
  {
    match: /Wikipédia/i,
    label: "Wikipédia",
    url: "https://fr.wikipedia.org/wiki/Universit%C3%A9_de_Nouakchott_Al_Aasriya",
  },
  { match: /Alwiam \(28\/10\/2026\)/, label: "Alwiam (28/10/2026)", url: "https://alwiam.info/ar/52936" },
  { match: /Alwiam \(25\/09\/2025\)/, label: "Alwiam (25/09/2025)", url: "https://alwiam.info/ar/44549" },
  { match: /Sahara Medias \(06\/10\/2025\)/, label: "Sahara Medias (06/10/2025)", url: "https://saharamedias.net/249472/" },
  {
    match: /Sahara Medias \(19\/08\/2026\)/,
    label: "Sahara Medias (19/08/2026)",
    url: "https://fr.saharamedias.net/le-mesrs-a-revele-les-orientations-apres-les-resultats-de-la-premiere-session-du-baccalaureat-2026/",
  },
  {
    match: /Madar/,
    label: "Madar (07/08/2026)",
    url: "https://fr.madar.mr/actualites/ouverture-de-la-plateforme-dorientation-pour-les-diplomes-du-baccalaureat-et-de-la-licence/",
  },
  { match: /Eljewahir/, label: "Eljewahir, chiffres du MESRS 2026-2027", url: "https://www.eljewahir.com/ar/node/6367" },
  { match: /Mauritania13/, label: "Mauritania13 (01/11/2026)", url: "http://mauritania13.com/node/26204" },
  {
    match: /Assafir/,
    label: "Assafir Al Arabi (12/11/2026)",
    url: "https://assafirarabi.com/ar/72312/2026/11/12/%D8%B7%D9%84%D8%A7%D8%A8-%D8%AC%D8%A7%D9%85%D8%B9%D8%A9-%D9%86%D9%88%D8%A7%D9%83%D8%B4%D9%88%D8%B7-%D9%8A%D8%B9%D9%84%D9%86%D9%88%D9%86-%D8%B9%D9%86-%D8%A7%D9%84%D8%A7%D9%86%D8%AA%D8%B5%D8%A7%D8%B1/",
  },
  { match: /AMI/, label: "AMI, inauguration du complexe universitaire", url: "https://www.ami.mr/archives/183081" },
  {
    match: /universités algériennes/,
    label: "Annonce de bourse (Université de Batna 2, 2026)",
    url: "https://univ-batna2.dz/%D9%85%D9%86%D8%AD%D8%A9-%D8%AF%D8%B1%D8%A7%D8%B3%D9%8A%D8%A9-%D8%A8%D8%AC%D8%A7%D9%85%D8%B9%D8%A9-%D9%86%D9%88%D8%A7%D9%83%D8%B4%D8%B7-%D8%A7%D9%84%D8%B9%D8%B5%D8%B1%D9%8A%D8%A9-%D8%A8%D9%85%D9%88/",
  },
];

/** Short references for passages' source fields, deduplicated, in order, at most `max`. */
export function toSources(sourceFields: string[], max = 3): Source[] {
  const out: Source[] = [];
  for (const field of sourceFields) {
    for (const part of field.split(";").map((p) => p.trim()).filter(Boolean)) {
      const known = REGISTRY.find((r) => r.match.test(part));
      const source: Source = known ? { label: known.label, url: known.url } : { label: part };
      if (!out.some((s) => s.label === source.label)) out.push(source);
    }
  }
  return out.slice(0, max);
}
