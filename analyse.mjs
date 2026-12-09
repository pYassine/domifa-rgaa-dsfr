#!/usr/bin/env node
// Estime l'état EN PRODUCTION des remarques d'après le code de ../domifa-pic (git + mises en prod GitHub puis GitLab, lecture seule)
// → data/estimations.json, et archive chaque passage dans data/historique/.
//   node analyse.mjs [--label "texte"]                 signal git sur le dernier tag déployé en prod
//   node analyse.mjs --verdicts a.json b.json [--humain] [--label "texte"]   fusionne des verdicts de revue
import { buildData } from "./lib/data.mjs";
import { analyse, importVerdicts } from "./lib/analyse.mjs";

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ""; };
const label = arg("--label");
const i = process.argv.indexOf("--verdicts");
if (i > 0) {
  const files = process.argv.slice(i + 1).filter((a, j, all) => !a.startsWith("--") && all[j - 1] !== "--label");
  console.log("Verdicts fusionnés :", await importVerdicts(files, process.argv.includes("--humain") ? "humain" : "ia", label));
} else {
  const r = await analyse(await buildData(), { label });
  console.log(`Analyse sur ${r.ref} :`, r.counts);
  console.log(`Mises en prod depuis l'audit : ${r.deploys.map(d => `${d.tag} (${d.date}, ${d.front.length} commits front, ${d.mon.length} portail)`).join(" · ")}`);
}
