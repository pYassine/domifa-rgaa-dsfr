#!/usr/bin/env node
// Site statique pour GitLab Pages : écrit public/index.html (+ captures et fichiers Ara utilisés par la page).
// Le suivi de l'équipe (data/suivi.json) et le journal de recette sont intégrés à la page : tout le monde voit le même état.
// Une modification faite sur la page publiée reste dans le navigateur de la personne (pas de serveur) :
// pour la partager, la faire avec `npm start` puis committer data/suivi.json.
// Usage : node build.mjs [--out public] [--refresh]   (--refresh retélécharge d'abord les rapports Ara)
import { writeFile, readFile, mkdir, cp, rm } from "node:fs/promises";
import path from "node:path";
import { ROOT, buildData, refreshAra, renderHtml, summary } from "./lib/data.mjs";

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ""; };
const out = path.resolve(ROOT, arg("--out") || "public");

if (process.argv.includes("--refresh")) console.log("Ara rafraîchi :", await refreshAra());
const data = await buildData();
const suivi = JSON.parse(await readFile(path.join(ROOT, "data/suivi.json"), "utf8").catch(() => '{"items":{}}'));
const recette = (await readFile(path.join(ROOT, "data/recette-historique.jsonl"), "utf8").catch(() => ""))
  .split("\n").filter(Boolean).map(l => JSON.parse(l));
const html = await renderHtml(data, { suivi, recette, publie: new Date().toISOString() });

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await writeFile(path.join(out, "index.html"), html);
// captures, CSV et déclarations Ara : mêmes chemins relatifs que sous `npm start`
await cp(path.join(ROOT, "sources/ara"), path.join(out, "sources/ara"), { recursive: true });
console.log(`${path.relative(ROOT, out)}/index.html : ${Math.round(html.length / 1024)} Ko — ${summary(data)}`);
