// Extrait du moteur ultra11y local le texte officiel RGAA 4.1.2 de chaque critère : tests numérotés et méthodologie.
// → data/rgaa-criteres.json (lu par lib/data.mjs). Usage : node lib/referentiel.mjs
import { execFileSync } from "node:child_process";
import { writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ROOT } from "./data.mjs";

async function engine() {
  const base = path.join(os.homedir(), ".claude/plugins/cache/ultra11y/ultra11y");
  const versions = (await readdir(base)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return path.join(base, versions.at(-1), "skills/ultra11y/scripts/ultra11y.mjs");
}
const clean = s => String(s || "").replace(/\[([^\]]+)\]\(#[^)]+\)/g, "$1").replace(/\s+/g, " ").trim();

const U = await engine();
const out = {};
for (let t = 1; t <= 13; t++) for (let c = 1; c <= 20; c++) {
  const id = `${t}.${c}`;
  let j;
  try { j = JSON.parse(execFileSync("node", [U, "criteria", "--standard", "rgaa", id, "--lang", "fr", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
  catch { continue; }
  const k = Array.isArray(j) ? j[0] : j;
  if (!k?.tests) continue;
  const meth = k.methodology || {};
  out[id] = {
    tests: Object.entries(k.tests).map(([n, v]) => {
      const [q, ...conds] = Array.isArray(v) ? v : [v];
      const m = meth[n];
      return { id: `${id}.${n}`, question: clean(q), conditions: conds.map(clean), methode: (Array.isArray(m) ? m : m ? [m] : []).map(clean) };
    }),
    casParticuliers: clean(Array.isArray(k.particularCases) ? k.particularCases.join(" ") : k.particularCases),
  };
}
await writeFile(path.join(ROOT, "data/rgaa-criteres.json"), JSON.stringify(out, null, 1));
console.log(`${Object.keys(out).length} critères extraits de ${U}`);
