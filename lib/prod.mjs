// Mises en production de DomiFa (lecture seule) :
//   jusqu'à v2.295.0 : déploiements GitHub de l'environnement « production » (gh CLI) ;
//   ensuite : déploiements GitLab de l'environnement « prod » du dépôt domifa-pic (glab CLI), où le projet a été déplacé.
// Un déploiement compte s'il n'a pas échoué (« inactive » = remplacé par un plus récent, donc bien passé en prod).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./data.mjs";

export const PROD_FILE = path.join(ROOT, "data/prod-deploiements.json");
// Le dépôt DomiFa voisin : domifa-pic (GitLab, à jour) de préférence, sinon l'ancien clone GitHub ; DOMIFA_DIR pour forcer.
export const DOMIFA =
  process.env.DOMIFA_DIR ??
  ["../domifa-pic", "../../domifa-pic", "../domifa", "../../domifa"].map(p => path.resolve(ROOT, p)).find(p => fs.existsSync(path.join(p, ".git"))) ??
  path.resolve(ROOT, "../domifa-pic");
const gh = (...a) => execFileSync("gh", a, { encoding: "utf8", maxBuffer: 32e6 });
const glab = (...a) => execFileSync("glab", a, { cwd: DOMIFA, encoding: "utf8", maxBuffer: 32e6 });

/** Mises en prod GitLab réussies, une par tag (la première). Vide si glab est indisponible ou si le dépôt n'est pas sur GitLab. */
function gitlabDeployments() {
  try {
    // Les 100 plus récentes (tri décroissant), remises dans l'ordre chronologique : en tri croissant, au-delà de 100
    // mises en prod, les dernières seraient perdues sans erreur.
    const deps = JSON.parse(glab("api", "projects/:id/deployments?environment=prod&status=success&order_by=created_at&sort=desc&per_page=100")).reverse();
    const vus = new Set();
    return deps.filter(d => /^v\d/.test(d.ref) && !vus.has(d.ref) && vus.add(d.ref))
      .map(d => ({ tag: d.ref, date: d.created_at.slice(0, 10), at: d.created_at, sha: d.sha, state: "success", forge: "gitlab" }));
  } catch (e) {
    console.warn("glab indisponible, mises en prod GitLab ignorées :", e.message.split("\n")[0]);
    return null;
  }
}

/** Relit les déploiements de production sur GitHub et les met en cache. Garde le cache si gh est indisponible. */
export async function fetchDeployments() {
  try {
    const deps = JSON.parse(gh("api", "repos/SocialGouv/domifa/deployments?environment=production&per_page=100"));
    const out = [];
    for (const d of deps) {
      if (!/^v\d/.test(d.ref)) continue;
      const st = JSON.parse(gh("api", `repos/SocialGouv/domifa/deployments/${d.id}/statuses?per_page=1`))[0]?.state || "?";
      out.push({ tag: d.ref, date: d.created_at.slice(0, 10), at: d.created_at, sha: d.sha, state: st });
      if (d.created_at < "2026-07-01") break; // inutile de remonter avant l'été 2026
    }
    const gl = gitlabDeployments();
    if (gl === null) { // on garde les mises en prod GitLab déjà relevées
      const cache = await readFile(PROD_FILE, "utf8").then(JSON.parse).catch(() => ({ deployments: [] }));
      out.push(...cache.deployments.filter(d => d.forge === "gitlab"));
    } else out.push(...gl.filter(d => !out.some(o => o.tag === d.tag)));
    out.sort((a, b) => b.at.localeCompare(a.at));
    const ok = out.filter(d => d.state !== "failure" && d.state !== "error");
    await writeFile(PROD_FILE, JSON.stringify({ fetched: new Date().toISOString(), deployments: out, ok }, null, 1));
    return ok;
  } catch (e) {
    console.warn("gh indisponible, cache des déploiements utilisé :", e.message.split("\n")[0]);
    return JSON.parse(await readFile(PROD_FILE, "utf8")).ok;
  }
}
