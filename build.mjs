#!/usr/bin/env node
// Site statique pour GitLab Pages :
//   public/index.html   l'interface (sans données : elle affiche un écran de chargement le temps de lire les deux JSON)
//   public/data.json    audits, tickets, chantiers
//   public/suivi.json   suivi de l'équipe, journal de recette compris (copie de data/suivi.json, synchronisé avec Grist)
//   public/sources/ara  captures, CSV et déclarations Ara
// En CI, `node lib/grist.mjs pull` met d'abord data/suivi.json à jour depuis Grist (si GRIST_DOC_ID et GRIST_API_KEY sont définis).
// Usage : node build.mjs [--out public] [--refresh] [--grist]   (--refresh retélécharge les rapports Ara, --grist lit Grist avant)
import { readFile, writeFile, mkdir, cp, rm } from "node:fs/promises";
import path from "node:path";
import { ROOT, buildData, refreshAra, renderHtml, summary } from "./lib/data.mjs";
import { lireSuivi } from "./lib/suivi.mjs";

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ""; };
const out = path.resolve(ROOT, arg("--out") || "public");

if (process.argv.includes("--refresh")) console.log("Ara rafraîchi :", await refreshAra());
if (process.argv.includes("--grist")) {
  const { syncGrist } = await import("./lib/grist.mjs");
  console.log("Grist lu :", await syncGrist("pull"));
}
const data = await buildData();
// data/grist-public.json { server, doc } : document Grist partagé en lecture publique, que la page publiée relit en direct
const gristPublic = await readFile(path.join(ROOT, "data/grist-public.json"), "utf8").then(JSON.parse).catch(() => null);
const suivi = { ...(await lireSuivi()), publie: new Date().toISOString(), ...(gristPublic?.doc ? { gristPublic } : {}) };
const html = await renderHtml();
const dataJson = JSON.stringify(data);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await writeFile(path.join(out, "index.html"), html);
await writeFile(path.join(out, "data.json"), dataJson);
await writeFile(path.join(out, "suivi.json"), JSON.stringify(suivi));
// captures, CSV et déclarations Ara : mêmes chemins relatifs que sous `npm start`
await cp(path.join(ROOT, "sources/ara"), path.join(out, "sources/ara"), { recursive: true });
const ko = s => Math.round(s.length / 1024) + " Ko";
console.log(`${path.relative(ROOT, out)}/ : index.html ${ko(html)}, data.json ${ko(dataJson)}, suivi.json ${suivi.recette.length} notes — ${summary(data)}`);
