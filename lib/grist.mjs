#!/usr/bin/env node
// Synchronisation du suivi (data/suivi.json) avec un document Grist, dans les deux sens.
//   node lib/grist.mjs          synchronise : chaque entrée prend la version la plus récente (colonne Maj), Grist gagne à égalité
//   node lib/grist.mjs pull     Grist → data/suivi.json seulement (utilisé par la CI avant le build)
//   node lib/grist.mjs push     data/suivi.json → Grist seulement
// Configuration (variables d'environnement ou fichier .env non versionné) :
//   GRIST_SERVER   https://grist.numerique.gouv.fr par défaut
//   GRIST_DOC_ID   identifiant du document (dans l'URL du document)
//   GRIST_API_KEY  clé d'API (Profil → Clé API) — jamais versionnée
// Les tables manquantes sont créées à la première synchronisation (sauf en pull).
// Une modification faite dans Grist est reprise si sa ligne est au moins aussi récente que le fichier :
// pour forcer la reprise d'une ligne modifiée dans Grist, vider ou avancer sa colonne Maj.
import path from "node:path";
import { ROOT, lireSuivi, ecrireSuivi, verrou, fusionJournal, dateEntree } from "./suivi.mjs";

try { process.loadEnvFile?.(path.join(ROOT, ".env")); } catch {}

const STATUTS = ["a-faire", "a-qualifier", "en-cours", "a-verifier", "corrige", "ecarte"];
// section du JSON → table Grist ; [propriété, colonne, type, options]
const TABLES = {
  items: { id: "Remarques", label: "Remarque", cols: [["s", "Statut", "Choice", { choices: STATUTS }], ["c", "Chantier", "Text"]] },
  tk: { id: "Tickets", label: "Ticket", cols: [["todo", "A_faire", "Text", { json: true }], ["tests", "Verifications", "Text", { json: true }]] },
  rc: { id: "Recette", label: "Ticket", cols: [["s", "Statut", "Text"], ["acc", "Acceptation", "Text", { json: true }], ["draft", "Brouillon", "Text"], ["pret", "Pret", "Text"]] },
  ch: { id: "Chantiers", label: "Espace:chantier", cols: [["s", "Etat", "Choice", { choices: ["na", "obsolete"] }]] },
};
const AT_PROPRE = new Set(["items", "rc", "ch"]); // sections dont les entrées portent leur propre « at »
const PARAMS = ["obj", "p80pin", "notion"];         // → table Parametres, une ligne par « section:clé »
const JOURNAL_COLS = [["at", "Date"], ["id", "Ticket"], ["s", "Statut"], ["who", "Auteur"], ["note", "Note"], ["tests", "Verifications", { json: true }], ["acc", "Acceptation", { json: true }]];

const SIG_COLS = [["at", "Date"], ["sp", "Espace"], ["titre", "Titre"], ["page", "Page"], ["crit", "Critere"], ["desc", "Description"], ["who", "Auteur"]]; // table Signalements

export const config = () => ({
  server: (process.env.GRIST_SERVER || "https://grist.numerique.gouv.fr").replace(/\/+$/, ""),
  doc: process.env.GRIST_DOC_ID || "",
  key: process.env.GRIST_API_KEY || "",
});
export const gristConfigure = () => { const c = config(); return !!(c.doc && c.key); };

async function api(method, route, body) {
  const c = config();
  const r = await fetch(`${c.server}/api/docs/${encodeURIComponent(c.doc)}${route}`, {
    method, headers: { authorization: `Bearer ${c.key}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`Grist ${method} ${route} : ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null; // certaines écritures répondent sans corps
}

/* ---------- schéma ---------- */
const colonnes = () => {
  const t = {};
  for (const [, d] of Object.entries(TABLES)) t[d.id] = [["Cle", d.label], ...d.cols.map(([, id, type, o]) => [id, id.replace(/_/g, " "), type, o]), ["Autres", "Autres (JSON)"], ["Maj", "Mis à jour"]];
  t.Parametres = [["Cle", "Section:clé"], ["Valeur", "Valeur (JSON)"], ["Maj", "Mis à jour"]];
  t.Journal_recette = [["Cle", "Date|ticket"], ...JOURNAL_COLS.map(([, id]) => [id, id])];
  t.Signalements = [["Cle", "Date|espace"], ...SIG_COLS.map(([, id]) => [id, id])];
  return t;
};
const colDef = ([id, label, type = "Text", o = {}]) => ({ id, fields: { label, type, ...(o.choices ? { widgetOptions: JSON.stringify({ choices: o.choices }) } : {}) } });

async function schema(creer) {
  const voulu = colonnes();
  const existantes = new Set((await api("GET", "/tables")).tables.map(t => t.id));
  const manquantes = Object.keys(voulu).filter(t => !existantes.has(t));
  if (creer && manquantes.length) await api("POST", "/tables", { tables: manquantes.map(id => ({ id, columns: voulu[id].map(colDef) })) });
  if (creer) for (const t of Object.keys(voulu).filter(t => existantes.has(t))) {
    const ont = new Set((await api("GET", `/tables/${t}/columns`)).columns.map(c => c.id));
    const ajout = voulu[t].filter(([id]) => !ont.has(id));
    if (ajout.length) await api("POST", `/tables/${t}/columns`, { columns: ajout.map(colDef) });
  }
  return creer ? new Set(Object.keys(voulu)) : existantes;
}
const lignes = async (t, tables) => tables.has(t) ? (await api("GET", `/tables/${t}/records`)).records.map(r => r.fields).filter(f => f.Cle) : [];
async function upsert(t, recs) {
  for (let i = 0; i < recs.length; i += 200)
    await api("PUT", `/tables/${t}/records`, { records: recs.slice(i, i + 200).map(f => ({ require: { Cle: f.Cle }, fields: f })) });
}

/* ---------- conversions entrée ↔ ligne ---------- */
const txt = v => (v === null || v === undefined ? "" : String(v));
function versLigne(sec, k, v, maj) {
  const d = TABLES[sec], reste = { ...(v || {}) }, f = { Cle: k };
  delete reste.at;
  for (const [p, id, , o = {}] of d.cols) {
    const x = reste[p];
    if (x === undefined) f[id] = "";
    else if (o.json) f[id] = JSON.stringify(x);
    else if (typeof x === "string") f[id] = x;
    else continue; // valeur d'un autre type : gardée telle quelle dans Autres
    delete reste[p];
  }
  f.Autres = Object.keys(reste).length ? JSON.stringify(reste) : "";
  f.Maj = maj;
  return f;
}
function depuisLigne(sec, f) {
  const d = TABLES[sec];
  let v = {};
  try { if (f.Autres) v = JSON.parse(f.Autres); } catch { console.warn(`Grist ${d.id}/${f.Cle} : colonne Autres illisible, ignorée`); }
  for (const [p, id, , o = {}] of d.cols) {
    const x = txt(f[id]);
    if (x === "") continue;
    if (!o.json) { v[p] = x; continue; }
    try { v[p] = JSON.parse(x); } catch { console.warn(`Grist ${d.id}/${f.Cle} : ${id} n'est pas du JSON, ignoré`); }
  }
  if (AT_PROPRE.has(sec) && f.Maj) v.at = txt(f.Maj);
  return v;
}
const memeLigne = (a, b) => Object.keys(a).every(c => c === "Maj" || txt(a[c]) === txt(b[c]));
const journalLigne = e => {
  const f = { Cle: `${e.at}|${e.id}` };
  for (const [p, id, o = {}] of JOURNAL_COLS) f[id] = o.json ? JSON.stringify(e[p] || {}) : txt(e[p]);
  return f;
};
const journalEntree = f => {
  const e = {};
  for (const [p, id, o = {}] of JOURNAL_COLS) { const x = txt(f[id]); if (o.json) { try { e[p] = x ? JSON.parse(x) : {}; } catch { e[p] = {}; } } else e[p] = x; }
  return e;
};

/* ---------- synchronisation ---------- */
// sens : "sync" (deux sens), "pull" (Grist → fichier), "push" (fichier → Grist)
export function syncGrist(sens = "sync") {
  if (!gristConfigure()) throw new Error("Grist non configuré : définir GRIST_DOC_ID et GRIST_API_KEY (variables d'environnement ou .env)");
  return verrou(async () => {
    const S = await lireSuivi();
    const tables = await schema(sens !== "pull");
    const n = { recus: 0, envoyes: 0, notes_recues: 0, notes_envoyees: 0 };
    const envoi = {};
    const choisir = (cle, local, grist, tl) => {
      // renvoie "local", "grist" ou null (identiques)
      if (!grist) return local ? "local" : null;
      if (!local) return "grist";
      if (memeLigne(local, grist)) return null;
      return tl > txt(grist.Maj) ? "local" : "grist";
    };

    for (const [sec, d] of Object.entries(TABLES)) {
      const G = new Map((await lignes(d.id, tables)).map(f => [txt(f.Cle), f]));
      for (const k of new Set([...Object.keys(S[sec]), ...G.keys()])) {
        const tl = dateEntree(S, sec, k), L = S[sec][k] !== undefined ? versLigne(sec, k, S[sec][k], tl) : null, g = G.get(k);
        const qui = choisir(k, L, g, tl);
        if (qui === "local" && sens !== "pull") { (envoi[d.id] ??= []).push(L); n.envoyes++; }
        if (qui === "grist" && sens !== "push") {
          S[sec][k] = depuisLigne(sec, g); n.recus++;
          if (!AT_PROPRE.has(sec) && g.Maj) S.maj[`${sec}:${k}`] = txt(g.Maj);
        }
      }
    }

    const GP = new Map((await lignes("Parametres", tables)).map(f => [txt(f.Cle), f]));
    const locauxP = PARAMS.flatMap(sec => Object.keys(S[sec]).map(k => `${sec}:${k}`));
    for (const cle of new Set([...locauxP, ...GP.keys()])) {
      const i = cle.indexOf(":"), sec = cle.slice(0, i), k = cle.slice(i + 1);
      if (!PARAMS.includes(sec)) continue;
      const tl = S.maj[cle] || "", L = S[sec][k] !== undefined ? { Cle: cle, Valeur: JSON.stringify(S[sec][k]), Maj: tl } : null, g = GP.get(cle);
      const qui = choisir(cle, L, g, tl);
      if (qui === "local" && sens !== "pull") { (envoi.Parametres ??= []).push(L); n.envoyes++; }
      if (qui === "grist" && sens !== "push") {
        try { S[sec][k] = JSON.parse(txt(g.Valeur)); n.recus++; if (g.Maj) S.maj[cle] = txt(g.Maj); }
        catch { console.warn(`Grist Parametres/${cle} : Valeur n'est pas du JSON, ignorée`); }
      }
    }

    // journal : on ajoute ce qui manque de chaque côté, rien n'est jamais modifié ni supprimé
    const GJ = await lignes("Journal_recette", tables);
    const dejaG = new Set(GJ.map(f => txt(f.Cle)));
    if (sens !== "pull") { const nouv = S.recette.map(journalLigne).filter(f => !dejaG.has(f.Cle)); if (nouv.length) (envoi.Journal_recette = nouv), (n.notes_envoyees = nouv.length); }
    if (sens !== "push") { const avant = S.recette.length; S.recette = fusionJournal(S.recette, GJ.map(journalEntree)); n.notes_recues = S.recette.length - avant; }

    // signalements : même règle que le journal
    const GS = await lignes("Signalements", tables), cleS = e => `${e.at}|${e.sp}`;
    const dejaS = new Set(GS.map(f => txt(f.Cle))), ontS = new Set(S.signalements.map(cleS));
    if (sens !== "pull") { const nouv = S.signalements.filter(e => !dejaS.has(cleS(e))).map(e => ({ Cle: cleS(e), ...Object.fromEntries(SIG_COLS.map(([p, id]) => [id, txt(e[p])])) })); if (nouv.length) envoi.Signalements = nouv; }
    if (sens !== "push") S.signalements = [...S.signalements, ...GS.filter(f => !ontS.has(txt(f.Cle))).map(f => Object.fromEntries(SIG_COLS.map(([p, id]) => [p, txt(f[id])])))].sort((a, b) => (a.at < b.at ? -1 : 1));

    for (const [t, recs] of Object.entries(envoi)) await upsert(t, recs);
    if (sens !== "push") { S.grist = new Date().toISOString(); await ecrireSuivi(S); }
    return n;
  });
}

// node lib/grist.mjs [sync|pull|push]
if (import.meta.url === `file://${process.argv[1]}`) {
  const sens = process.argv[2] || "sync";
  if (!["sync", "pull", "push"].includes(sens)) { console.error("Usage : node lib/grist.mjs [sync|pull|push]"); process.exit(2); }
  try { console.log(`Grist (${sens}) :`, await syncGrist(sens)); }
  catch (e) { console.error(e.message); process.exit(1); }
}
