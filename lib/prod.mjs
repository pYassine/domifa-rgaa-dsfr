// Mises en production de DomiFa : déploiements GitHub de l'environnement « production » (lecture seule, gh CLI).
// Un déploiement compte s'il n'a pas échoué (« inactive » = remplacé par un plus récent, donc bien passé en prod).
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./data.mjs";

export const PROD_FILE = path.join(ROOT, "data/prod-deploiements.json");
const gh = (...a) => execFileSync("gh", a, { encoding: "utf8", maxBuffer: 32e6 });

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
    const ok = out.filter(d => d.state !== "failure" && d.state !== "error");
    await writeFile(PROD_FILE, JSON.stringify({ fetched: new Date().toISOString(), deployments: out, ok }, null, 1));
    return ok;
  } catch (e) {
    console.warn("gh indisponible, cache des déploiements utilisé :", e.message.split("\n")[0]);
    return JSON.parse(await readFile(PROD_FILE, "utf8")).ok;
  }
}
