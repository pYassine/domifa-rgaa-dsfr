// Estimation de l'état EN PRODUCTION de chaque remarque, d'après le code de ../domifa-pic (lecture seule).
//  Référence : le dernier tag déployé en production (déploiements GitHub puis GitLab, voir lib/prod.mjs), pas master.
//  Étage 1 (automatique, « git ») : chaque remarque est rattachée à des fichiers (composant de la page, code du chantier,
//    fichier cité par ultra11y) ; on regarde si ces fichiers ont changé entre la prod du début de l'audit et la prod actuelle.
//      - aucun commit      → « present »     (code inchangé en prod : la remarque est presque sûrement toujours vraie)
//      - des commits       → « a-verifier »  (le code a bougé : à relire)
//      - aucun fichier     → « inconnu »
//  Étage 2 (« ia » ou « humain ») : verdicts posés après lecture du code (« corrige », « present », « partiel »), conservés
//    tant que le code ne rebouge pas ; pour un « corrige », on retrouve la mise en prod qui l'a livré (« fixedIn »).
//  Chaque analyse est archivée dans data/historique/ pour comparer les analyses entre elles.
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./data.mjs";
import { fetchDeployments, DOMIFA } from "./prod.mjs";

const PKG = { frontend: "packages/frontend/src/app", "frontend-modale": "packages/frontend/src/app", "portail-usagers": "packages/portail-usagers/src/app" };
export const EST_FILE = path.join(ROOT, "data/estimations.json");
export const HIST_DIR = path.join(ROOT, "data/historique");

const git = (...args) => execFileSync("git", ["-C", DOMIFA, ...args], { encoding: "utf8", maxBuffer: 64e6 }).trim();
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };
const parseLog = out => out ? out.split("\n").filter(Boolean).map(l => { const [h, d, ...s] = l.split("|"); return { h, d, s: s.join("|") }; }) : [];

// ref : un tag pas encore en prod (ex. celui de la préprod), compté comme s'il était livré ; env : son libellé
export async function analyse(data, { label = "", ref = "", env = "" } = {}) {
  const prev = await readFile(EST_FILE, "utf8").then(JSON.parse).catch(() => ({ items: {} }));
  const deps = (await fetchDeployments()).sort((a, b) => a.at.localeCompare(b.at));
  if (ref && !deps.some(d => d.tag === ref)) {
    const at = git("log", "-1", "--format=%cI", ref);
    deps.push({ tag: ref, date: at.slice(0, 10), at, env: env || "préprod" });
  }
  const prod = ref ? deps.find(d => d.tag === ref) : deps[deps.length - 1];
  const REF = prod.tag;
  const created = { D: data.audits.D.created || "2026-08-08", M: data.audits.M.created || "2026-08-06", U: data.audits.U.published };
  // prod en place au début de chaque audit = base de comparaison
  const baseOf = d => [...deps].reverse().find(x => x.date <= d) || deps[0];
  const base = Object.fromEntries(Object.entries(created).map(([k, d]) => [k, baseOf(d).tag]));
  const grepFiles = (pattern, dir) => (tryGit("grep", "-l", "-E", pattern, REF, "--", dir) || "").split("\n").filter(Boolean).map(l => l.replace(`${REF}:`, ""));

  // 1. fichiers de chaque écran
  const pageDirs = {};
  for (const c of data.cover) {
    const b = PKG[c.app]; if (!b) continue;
    const dirs = new Set();
    for (const cls of c.file.match(/\b[A-Z]\w*Component\b/g) || []) grepFiles(`export class ${cls}( |$)`, b).forEach(f => dirs.add(path.dirname(f)));
    for (const sel of c.file.match(/\bapp-[a-z-]+/g) || []) grepFiles(`selector: "${sel}"`, b).forEach(f => dirs.add(path.dirname(f)));
    for (const p of c.file.match(/modules\/[\w\/.-]+/g) || []) dirs.add(path.join(b, p).replace(/\.component\.ts$/, "").replace(/\/[^/]+\.ts$/, ""));
    pageDirs[c.key] = [...dirs];
  }
  // 2. code des chantiers
  const chDirs = {};
  for (const ch of data.chantiers) chDirs[ch.id] = ch.code.flatMap(s => s.match(/modules\/[\w\/.-]+/g) || []).map(p => path.join(PKG[ch.app || "frontend"], p));

  // 3. mises en prod depuis la plus ancienne base : commits livrés par chacune, par paquet
  const first = deps.findIndex(d => d.tag === [base.D, base.M].sort((a, b) => deps.findIndex(x => x.tag === a) - deps.findIndex(x => x.tag === b))[0]);
  const deploys = [];
  const commitTag = {};
  for (let i = first + 1; i < deps.length; i++) {
    const range = `${deps[i - 1].tag}..${deps[i].tag}`;
    const front = parseLog(tryGit("log", range, "--format=%h|%cs|%s", "--", "packages/frontend/src"));
    const mon = parseLog(tryGit("log", range, "--format=%h|%cs|%s", "--", "packages/portail-usagers/src"));
    [...front, ...mon].forEach(c => commitTag[c.h] ??= deps[i].tag);
    deploys.push({ tag: deps[i].tag, date: deps[i].date, prev: deps[i - 1].tag, front, mon });
  }
  const tagOfCommit = h => {
    if (commitTag[h]) return commitTag[h];
    for (const d of deploys) if (tryGit("merge-base", "--is-ancestor", h, d.tag) !== null) return (commitTag[h] = d.tag);
    return null;
  };

  // une personne peut committer sous plusieurs noms (pseudo GitHub, nom complet) : on regroupe par e-mail
  // et on garde le nom complet ; les e-mails ne sont pas écrits dans les données publiées
  const nameOf = {};
  for (const l of (tryGit("log", "--since=2026-01-01", "--format=%ae|%an") || "").split("\n")) {
    const [e, n] = l.split("|"); if (!e || !n) continue;
    if (!nameOf[e] || (/\s/.test(n) && !/\s/.test(nameOf[e]))) nameOf[e] = n;
  }
  const authorOf = h => { const l = tryGit("log", "-1", "--format=%ae|%an", h); if (!l) return null; const [e, n] = l.split("|"); return nameOf[e] || n; };

  const cache = new Map();
  const commitsOn = (files, from) => {
    const k = from + "|" + files.join(",");
    if (!cache.has(k)) cache.set(k, files.length ? parseLog(tryGit("log", `${from}..${REF}`, "--format=%h|%cs|%s", "--", ...files)) : []);
    return cache.get(k);
  };

  const items = {};
  for (const it of data.items) {
    if (it.renvoi) continue;
    const old = prev.items[it.id];
    const files = [...new Set([...(pageDirs[it.page] || []), ...(chDirs[it.chantier] || []),
      ...(it.src === "U" && it.file ? [path.join("packages/portail-usagers", it.file.split(":")[0])] : [])])];
    const commits = commitsOn(files, base[it.src]);
    const deployTags = [...new Set(commits.map(c => commitTag[c.h]).filter(Boolean))];
    const auto = { est: !files.length ? "inconnu" : commits.length ? "a-verifier" : "present", src: "git", files, commits: commits.slice(0, 8), nCommits: commits.length, deploys: deployTags };
    const keep = old && old.src !== "git" && (!commits.length || (old.at && commits[0].d <= old.at.slice(0, 10)));
    const x = keep ? { ...auto, ...old, files, commits: auto.commits, nCommits: auto.nCommits, deploys: deployTags } : auto;
    if (x.est === "corrige" || x.est === "partiel") {
      const hs = [...new Set((x.preuve || "").match(/\b[0-9a-f]{7,10}\b/g) || [])];
      const tags = hs.map(tagOfCommit).filter(Boolean);
      const sorted = [...tags].sort((a, b) => deps.findIndex(d => d.tag === a) - deps.findIndex(d => d.tag === b));
      x.fixedIn = sorted[sorted.length - 1] || null;
      // qui a corrigé : auteurs des commits cités en preuve
      x.auteurs = [...new Set(hs.map(authorOf).filter(Boolean))];
      if (!x.auteurs.length) delete x.auteurs;
      x.horsProd = hs.length > 0 && tags.length === 0; // corrigé dans un commit pas encore déployé
      if (!x.horsProd) delete x.horsProd;
    }
    items[it.id] = x;
  }
  const counts = Object.values(items).reduce((o, x) => ((o[x.est] = (o[x.est] || 0) + 1), o), {});
  const out = { generated: new Date().toISOString(), ref: `${REF} (${prod.env || "prod"} du ${prod.date}, ${git("rev-parse", "--short", REF)})`, prod: REF, prodDate: prod.date, ...(prod.env ? { env: prod.env } : {}), since: created, base, counts, deploys, items };
  await writeFile(EST_FILE, JSON.stringify(out, null, 1));
  await snapshot(out, label || `Analyse git sur ${REF}${prod.env ? ` (${prod.env})` : ""}`);
  return out;
}

/** Archive l'état des estimations : data/historique/<horodatage>.json */
export async function snapshot(est, label) {
  await mkdir(HIST_DIR, { recursive: true });
  const at = new Date().toISOString();
  const snap = { at, label, prod: est.prod || null, ref: est.ref, counts: est.counts,
    items: Object.fromEntries(Object.entries(est.items).map(([id, x]) => [id, x.horsProd ? "a-livrer" : x.est + (x.fixedIn ? "@" + x.fixedIn : "")])) };
  await writeFile(path.join(HIST_DIR, at.replace(/[:.]/g, "-") + ".json"), JSON.stringify(snap));
  return snap;
}
export async function readHistory() {
  const files = (await readdir(HIST_DIR).catch(() => [])).filter(f => f.endsWith(".json")).sort();
  return Promise.all(files.map(async f => JSON.parse(await readFile(path.join(HIST_DIR, f), "utf8"))));
}

/** Fusionne des fichiers de verdicts {id: {est, preuve, confiance}} (revue IA ou humaine) dans data/estimations.json. */
export async function importVerdicts(files, src = "ia", label = "") {
  const cur = JSON.parse(await readFile(EST_FILE, "utf8"));
  const at = new Date().toISOString();
  let n = 0;
  for (const f of files) {
    const v = JSON.parse(await readFile(f, "utf8"));
    for (const [id, x] of Object.entries(v)) {
      if (!cur.items[id] || !["corrige", "partiel", "present", "inconnu"].includes(x.est)) continue;
      const est = x.est === "inconnu" ? cur.items[id].est : x.est;
      cur.items[id] = { ...cur.items[id], est, src: x.est === "inconnu" ? cur.items[id].src : src, preuve: x.preuve, confiance: x.confiance, revue: x.est, at };
      n++;
    }
  }
  cur.counts = Object.values(cur.items).reduce((o, x) => ((o[x.est] = (o[x.est] || 0) + 1), o), {});
  cur.revue = at;
  await writeFile(EST_FILE, JSON.stringify(cur, null, 1));
  await snapshot(cur, label || `Revue ${src === "ia" ? "IA" : "humaine"} (${n} verdicts)`);
  return { n, counts: cur.counts };
}
