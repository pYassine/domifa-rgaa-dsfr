// Suivi de l'équipe : un seul fichier JSON, data/suivi.json, synchronisé avec Grist (lib/grist.mjs).
//   items    statut / chantier de chaque remarque          { "M-465030": { s, c, at } }
//   tk       à faire et vérifications cochées par ticket   { "MON-3.3": { todo, tests } }
//   rc       état de recette par ticket                    { "MON-3.3": { s, acc, draft, pret, at } }
//   ch       état d'un chantier par espace                 { "mon:phone": { s: "na" | "obsolete" | "", at } }
//   obj, p80pin, notion   réglages (objectif, chantiers épinglés, liens Notion)
//   recette  journal des notes de recette (on ajoute, on ne réécrit jamais)  [{ at, id, s, who, note, tests, acc }]
//   signalements  bugs signalés en recette, hors audit (on ajoute, on ne réécrit jamais)  [{ at, sp, titre, page, crit, desc, who }]
//   maj      date de dernière modification des entrées qui n'ont pas leur propre « at » ({ "tk:MON-3.3": iso })
//   grist    date de la dernière synchronisation réussie
import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SUIVI = path.join(ROOT, "data/suivi.json");
const ANCIEN_JOURNAL = path.join(ROOT, "data/recette-historique.jsonl");

export const SECTIONS = ["items", "tk", "rc", "ch", "obj", "p80pin", "notion"];

export function normalise(o) {
  const s = o && typeof o === "object" ? o : {};
  for (const k of SECTIONS) if (!s[k] || typeof s[k] !== "object" || Array.isArray(s[k])) s[k] = {};
  if (!Array.isArray(s.recette)) s.recette = [];
  if (!Array.isArray(s.signalements)) s.signalements = [];
  if (!s.maj || typeof s.maj !== "object") s.maj = {};
  return s;
}

export async function lireSuivi() {
  const s = normalise(JSON.parse(await readFile(SUIVI, "utf8").catch(() => "{}")));
  // ancien journal séparé (data/recette-historique.jsonl) : repris s'il existe encore
  const ancien = await readFile(ANCIEN_JOURNAL, "utf8").catch(() => "");
  if (ancien) s.recette = fusionJournal(s.recette, ancien.split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
  return s;
}

export async function ecrireSuivi(s) {
  await writeFile(SUIVI + ".tmp", JSON.stringify(normalise(s), null, 1) + "\n");
  await rename(SUIVI + ".tmp", SUIVI);
}

// Les écritures (interface, journal, synchronisation Grist) passent l'une après l'autre.
let file = Promise.resolve();
export const verrou = fn => (file = file.then(fn, fn));

const cleJournal = e => `${e.at}|${e.id}`;
export function fusionJournal(...listes) {
  const m = new Map();
  for (const l of listes) for (const e of l || []) if (e && e.at && e.id) m.set(cleJournal(e), e);
  return [...m.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

// Date de dernière modification d'une entrée : son « at », sinon celle notée dans « maj ».
export const dateEntree = (s, sec, k) => s[sec]?.[k]?.at || s.maj?.[`${sec}:${k}`] || "";

// Enregistrement depuis l'interface : le journal et les dates restent ceux du serveur,
// et chaque entrée modifiée sans « at » propre est datée dans « maj » (pour que la synchronisation sache qui est le plus récent).
export function depuisInterface(ancien, recu) {
  const s = normalise({ ...recu });
  delete s.rcLog; delete s.sigLog; delete s.attente;
  s.recette = ancien.recette;
  s.signalements = ancien.signalements;
  s.maj = { ...ancien.maj };
  s.grist = ancien.grist;
  const now = new Date().toISOString();
  for (const sec of SECTIONS)
    for (const k of new Set([...Object.keys(ancien[sec]), ...Object.keys(s[sec])]))
      if (JSON.stringify(ancien[sec][k]) !== JSON.stringify(s[sec][k]) && !(s[sec][k]?.at > (ancien[sec][k]?.at || ""))) s.maj[`${sec}:${k}`] = now;
  return s;
}
