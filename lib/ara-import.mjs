// Import complet d'un rapport Ara (API publique, lecture seule) dans sources/ara/<id>/ :
//   rapport.json      la réponse de /api/reports/<id> (résultats, remarques, commentaires, échantillon, notes)
//   export.csv        /api/reports/<id>/exports/csv
//   declaration.json  /api/reports/<id>/declaration
//   images/<clé>.<ext>  chaque capture insérée dans un commentaire ou une note (/uploads/editor/<clé>/<fichier>)
//   manifest.json     date, tailles, nombre de captures, captures en échec
// Les captures peuvent montrer des données de l'environnement d'audit : elles restent dans ce dossier.
import { mkdir, writeFile, readFile, access } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./data.mjs";

const BASE = "https://ara.numerique.gouv.fr";
export const ARA_DIR = path.join(ROOT, "sources/ara");
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Toutes les images ProseMirror d'un rapport : commentaires de remarques, commentaires C/NA, notes. */
export function imagesOf(rep) {
  const out = new Set();
  const walk = n => { if (!n || typeof n !== "object") return; if (n.type === "image" && n.attrs?.src) out.add(n.attrs.src); (n.content || []).forEach(walk); };
  const doc = raw => { if (!raw) return; try { walk(JSON.parse(raw)); } catch { /* texte brut */ } };
  doc(rep.notes);
  for (const r of rep.results) { doc(r.compliantComment); doc(r.notApplicableComment); for (const it of r.notCompliantItems) doc(it.comment); }
  return [...out];
}
/** Nom de fichier local d'une capture : /uploads/editor/<clé>/image.png → <clé>.png */
export const localImage = src => { const m = src.match(/\/uploads\/[^/]+\/([^/]+)\/([^/?#]+)$/); return m ? `${m[1]}${path.extname(m[2]) || ".png"}` : null; };

async function get(url, as = "text") {
  const r = await fetch(url, { headers: { "user-agent": "rgaa-suivi-domifa (import local)" } });
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  return as === "buffer" ? Buffer.from(await r.arrayBuffer()) : r.text();
}

export async function importAra(id, { log = console.log } = {}) {
  const dir = path.join(ARA_DIR, id), imgDir = path.join(dir, "images");
  await mkdir(imgDir, { recursive: true });
  const json = await get(`${BASE}/api/reports/${id}`); const rep = JSON.parse(json);
  await writeFile(path.join(dir, "rapport.json"), json);
  const csv = await get(`${BASE}/api/reports/${id}/exports/csv`); await writeFile(path.join(dir, "export.csv"), csv);
  // dépôt public : l'email de l'auditrice n'est pas conservé
  const decl = (await get(`${BASE}/api/reports/${id}/declaration`).catch(e => JSON.stringify({ erreur: e.message })))
    .replace(/"auditorEmail":"[^"]*"/g, '"auditorEmail":null');
  await writeFile(path.join(dir, "declaration.json"), decl);
  const srcs = imagesOf(rep), failed = [];
  let fetched = 0, kept = 0;
  for (const src of srcs) {
    const name = localImage(src); if (!name) { failed.push(src); continue; }
    const f = path.join(imgDir, name);
    if (await access(f).then(() => true, () => false)) { kept++; continue; } // déjà là : les clés Ara sont uniques
    try { await writeFile(f, await get(BASE + src, "buffer")); fetched++; await sleep(150); }
    catch (e) { failed.push(src); log("  capture en échec :", src, e.message); }
  }
  const manifest = { id, procedure: rep.procedureName, importe: new Date().toISOString(), tailles: { rapport: json.length, csv: csv.length, declaration: decl.length }, captures: { total: srcs.length, telechargees: fetched, dejaPresentes: kept, echecs: failed } };
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1));
  log(`Ara ${id} : rapport ${Math.round(json.length / 1024)} Ko, CSV ${csv.length} o, ${srcs.length} captures (${fetched} nouvelles, ${kept} déjà là, ${failed.length} en échec)`);
  return manifest;
}

/** Lit le rapport importé (sources/ara/<id>/rapport.json), sinon l'ancien emplacement. */
export async function readReport(id, legacy) {
  try { return JSON.parse(await readFile(path.join(ARA_DIR, id, "rapport.json"), "utf8")); }
  catch { return JSON.parse(await readFile(legacy, "utf8")); }
}
export async function readManifest(id) {
  return JSON.parse(await readFile(path.join(ARA_DIR, id, "manifest.json"), "utf8").catch(() => "null"));
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const { ARA } = await import("./data.mjs");
  for (const id of Object.values(ARA)) await importAra(id);
}
