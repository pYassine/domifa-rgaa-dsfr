// Construit l'objet DATA du tableau de suivi RGAA à partir de :
//  - sources/ara-*.json            rapports Ara (API publique https://ara.numerique.gouv.fr/api/reports/<id>)
//  - ../../domifa/docs/audits/a11y-portail-usagers/{audit-latest,pages}.json + rgaa-*.md   audit ultra11y (lecture seule)
//  - data/inventaire-pages.json    inventaire des routes (lu dans ../domifa, maintenu à la main)
//  - data/chantiers-artefact.json  chantiers (« patates ») de l'artefact de plan
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// audit ultra11y de Mon DomiFa : copie versionnée de ../domifa/docs/audits/a11y-portail-usagers (npm run sync:ultra11y),
// pour que la page se construise sans le dépôt domifa (CI GitLab Pages)
const U11Y = path.join(ROOT, "sources/ultra11y");
export const ARA = { D: "pB1YPgPNy5lyZEjhQUOHH", M: "ZX0P55eVBZ2BJweJXBtGO" };
const ARA_FILES = {
  D: path.join(ROOT, `sources/ara-domifa-${ARA.D}.json`),
  M: path.join(ROOT, `sources/ara-mon-domifa-${ARA.M}.json`),
};
const THEMES = ["Images", "Cadres", "Couleurs", "Multimédia", "Tableaux", "Liens", "Scripts", "Éléments obligatoires",
  "Structuration de l'information", "Présentation de l'information", "Formulaires", "Navigation", "Consultation"];

const readJson = async f => JSON.parse(await readFile(f, "utf8"));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const unesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** Réimporte les rapports Ara en entier (rapport, CSV, déclaration, captures) dans sources/ara/<id>/. */
export async function refreshAra() {
  const { importAra } = await import("./ara-import.mjs");
  const out = {};
  for (const [k, id] of Object.entries(ARA)) { const m = await importAra(id); out[k] = m.captures; }
  return out;
}
let CUR_ARA = null; // rapport en cours de conversion, pour les chemins des captures

// ---------- ProseMirror (commentaires Ara) → HTML / texte ----------
function pmHtml(node) {
  if (!node) return "";
  const kids = (node.content || []).map(pmHtml).join("");
  switch (node.type) {
    case "text": {
      let s = esc(node.text || "");
      for (const m of node.marks || []) {
        if (m.type === "bold") s = `<strong>${s}</strong>`;
        else if (m.type === "italic") s = `<em>${s}</em>`;
        else if (m.type === "code") s = `<code>${s}</code>`;
        else if (m.type === "link") s = `<a href="${esc(m.attrs?.href || "#")}" target="_blank" rel="noopener">${s}</a>`;
      }
      return s;
    }
    case "doc": return kids;
    case "paragraph": return kids ? `<p>${kids}</p>` : "";
    case "heading": { const l = Math.min(6, (node.attrs?.level || 4) + 1); return `<h${l} class="fr-text--md fr-mb-1w">${kids}</h${l}>`; }
    case "bulletList": return `<ul>${kids}</ul>`;
    case "orderedList": return `<ol>${kids}</ol>`;
    case "listItem": return `<li>${kids}</li>`;
    case "codeBlock": return `<pre><code>${kids}</code></pre>`;
    case "blockquote": return `<blockquote>${kids}</blockquote>`;
    case "hardBreak": return "<br>";
    case "image": {
      const m = String(node.attrs?.src || "").match(/\/uploads\/[^/]+\/([^/]+)\/([^/?#]+)$/);
      if (!m || !CUR_ARA) return "[capture]";
      const f = `sources/ara/${CUR_ARA}/images/${m[1]}${path.extname(m[2]) || ".png"}`;
      return `<a class="ara-shot" href="${f}" target="_blank" rel="noopener"><img src="${f}" loading="lazy" alt="Capture jointe par l'auditeur ou l'auditrice${node.attrs?.alt && node.attrs.alt !== "image.png" ? " : " + esc(node.attrs.alt) : ""}"></a>`;
    }
    default: return kids;
  }
}
function pm(raw) {
  if (!raw) return ["", ""];
  let doc;
  try { doc = JSON.parse(raw); } catch { return [`<p>${esc(raw)}</p>`, raw]; }
  const h = pmHtml(doc);
  const txt = unesc(h.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  return [h, txt];
}

// ---------- classement automatique en chantiers ----------
const has = (rx, s) => rx.test(s);
function classifyFrontend(it) {
  const s = (it.title + " " + it.text).toLowerCase(), c = it.crit;
  if (c === "13.3") return "docs";
  if (has(/t[ée]l[ée]phone|indicatif|intl-tel/iu, s)) return "phone";
  if (has(/(^|[^\p{L}])dates?([^\p{L}]|$)|datepicker|calendrier|jj\/mm/iu, s)) return "date";
  if (has(/(^|[^\p{L}])notes?([^\p{L}]|$)/iu, s) && it.page.startsWith("/profil")) return "notes";
  if (has(/[ée]tape|[ée]tapier|stepper/iu, s)) return "stepper";
  if (has(/onglet|tablist|role=.?tab\b/iu, s)) return "tabs";
  if (c === "7.5" || has(/toast|message de statut|role=.?status|role=.?alert|aria-live/iu, s)) return "status";
  if (["9.2", "12.1"].includes(c) || has(/en-t[êe]te|header|burger|navbar|<nav|menu de navigation|lien.{0,4}d.[ée]vitement|pied de page|footer/iu, s)) return "header";
  if (c === "3.2" || has(/d[ée]sactiv|disabled/iu, s)) return "button";
  if (["11.5", "11.6"].includes(c)) return "fieldset";
  if (["10.4", "10.11", "10.12"].includes(c)) return "responsive";
  if (["12.8", "13.1"].includes(c)) return "focus";
  if (["11.10", "11.11", "10.2"].includes(c)) return "forms";
  if (["6.1", "11.1", "11.2", "11.9", "7.1"].includes(c)) return "labels";
  if (c.startsWith("5.") || ["8.2", "8.9", "9.1", "9.3", "12.6"].includes(c)) return "semantics";
  return "misc";
}
function classifyMon(it) {
  const p = it.page, f = it.file || "";
  if (p === "mon:/auth/login" || f.includes("usager-login")) return "mon-connexion";
  if (p.startsWith("mon:/account") || f.includes("usager-account")) return "mon-espace";
  if (p.startsWith("mon:/faq") || f.includes("/faq/")) return "mon-faq";
  if (p === "transverse:M" || f.includes("app.component")) return "mon-entete";
  return "mon-contenus";
}

export async function buildData() {
  const { readReport, readManifest } = await import("./ara-import.mjs");
  const ara = { D: await readReport(ARA.D, ARA_FILES.D), M: await readReport(ARA.M, ARA_FILES.M) };
  const uAudit = await readJson(path.join(U11Y, "audit-latest.json"));
  const uPages = await readJson(path.join(U11Y, "pages.json"));
  const uMd = await readFile(path.join(U11Y, "rgaa-2026-11-04.md"), "utf8").catch(() => "");
  const mU = uMd.match(/\((\d+) ÷ (\d+)\)/);
  const [U_C, U_APP] = mU ? [+mU[1], +mU[2]] : [null, null];
  const inv = (await readJson(path.join(ROOT, "data/inventaire-pages.json"))).pages;
  const art = await readJson(path.join(ROOT, "data/chantiers-artefact.json"));

  const criteria = uAudit.criteria.map(c => ({ id: c.id, theme: c.theme, title: c.title }));
  const critIds = criteria.map(c => c.id);

  // pages (clé = route de l'inventaire, préfixée « mon: » pour le portail usagers)
  const invKey = p => (p.app === "portail-usagers" ? "mon:" : "") + p.route;
  const byAra = new Map(), byU11y = new Map();
  for (const p of inv) {
    if (p.ara) byAra.set(`D:${p.ara}`, p.route);
    if (p.araMon) byAra.set(`M:${p.araMon}`, p.app === "frontend" ? p.route : "mon:" + p.route);
    if (p.u11y) byU11y.set(p.u11y, "mon:" + p.route);
  }
  const pages = {};
  for (const p of inv) pages[invKey(p)] = { key: invKey(p), label: p.label, app: p.app };
  pages["transverse:D"] = { key: "transverse:D", label: "Éléments transverses (DomiFa)", app: "frontend" };
  pages["transverse:M"] = { key: "transverse:M", label: "Éléments transverses (Mon DomiFa)", app: "portail-usagers" };
  pages["source:U"] = { key: "source:U", label: "Code source (sans page rendue)", app: "portail-usagers" };

  const STATUS = { COMPLIANT: "C", NOT_COMPLIANT: "NC", NOT_APPLICABLE: "NA" };
  const IMPACT = { BLOCKING: "B", MAJOR: "M", MINOR: "m" };
  const audits = {}, items = [];

  for (const [src, rep] of Object.entries(ara)) {
    CUR_ARA = ARA[src];
    const comments = {}; // commentaires de l'auditeur sur les critères conformes / non applicables
    const samples = [...rep.context.samples].sort((a, b) => a.order - b.order);
    const pid2key = Object.fromEntries(samples.map(s => [s.id, s.order === -1 ? `transverse:${src}` : byAra.get(`${src}:${s.id}`)]));
    const missing = samples.filter(s => !pid2key[s.id]).map(s => s.name);
    if (missing.length) throw new Error(`Échantillon Ara non relié à data/inventaire-pages.json : ${missing.join(", ")}`);
    const grid = {};
    for (const r of rep.results) {
      const cid = `${r.topic}.${r.criterium}`, key = pid2key[r.pageId];
      (grid[cid] ??= {})[key] = [STATUS[r.status] || "?", r.notCompliantItems.length];
      const cc = pm(r.compliantComment)[0], nc = pm(r.notApplicableComment)[0];
      if (cc || nc) (comments[cid] ??= {})[key] = { c: cc, na: nc };
      for (const it of r.notCompliantItems) {
        const [h, txt] = pm(it.comment);
        const title = (it.title || "").trim();
        const vide = !title && !txt;
        const renvoi = vide || (/(voir|cf\.?)\s+(les\s+)?[ée]l[ée]ments?\s+transverses?/iu.test(title + " " + txt) && txt.length < 80);
        items.push({ id: `${src}-${it.id}`, src, page: key, crit: cid, impact: IMPACT[it.userImpact] || null, qw: !!it.quickWin,
          title, html: h, text: txt.slice(0, 600), renvoi, vide });
      }
    }
    const glob = {};
    for (const cid of critIds) {
      const sts = Object.values(grid[cid] || {}).map(v => v[0]);
      glob[cid] = sts.includes("NC") ? "NC" : sts.includes("C") ? "C" : "NA";
    }
    audits[src] = {
      id: src, name: src === "D" ? "DomiFa (structures)" : "Mon DomiFa (domiciliés)", kind: "Ara — audit humain",
      ara: ARA[src], procedure: rep.procedureName,
      created: (rep.creationDate || "").slice(0, 10), published: (rep.publishDate || "").slice(0, 10), updated: (rep.updateDate || "").slice(0, 10),
      rate: rep.accessibilityRate, counts: rep.criteriaCount, env: rep.context.environments || [], tools: rep.context.tools || [],
      pages: samples.map(s => pid2key[s.id]), sampleNames: Object.fromEntries(samples.map(s => [pid2key[s.id], s.name])),
      grid, global: glob, notes: pm(rep.notes)[0], comments,
      fichiers: { csv: `sources/ara/${ARA[src]}/export.csv`, declaration: `sources/ara/${ARA[src]}/declaration.json`, manifest: await readManifest(ARA[src]) },
      url: `https://ara.numerique.gouv.fr/rapport/${ARA[src]}/details-des-non-conformites`,
    };
  }

  // ultra11y
  const uGrid = {}, uKeys = [], uNames = {};
  for (const pg of uPages.pages) {
    const key = byU11y.get(pg.id);
    uKeys.push(key); uNames[key] = pg.name;
    for (const c of pg.criteria) (uGrid[c.id] ??= {})[key] = [{ C: "C", NC: "NC", manual: "?" }[c.status] || c.status, (c.findings || []).length];
  }
  uKeys.push("source:U"); uNames["source:U"] = "Code source (sans page rendue)";
  uAudit.findings.forEach((f, i) => {
    const m = f.file.match(/\.ultra11y\/pages\/([^/]+)\//);
    const key = m ? byU11y.get(m[1]) : "source:U";
    const loc = m ? "" : `${f.file}:${f.line ?? ""}`;
    const cids = f.criteriaIds || [f.criteriaId];
    for (const cid of cids) {
      if (key === "source:U") { const cell = ((uGrid[cid] ??= {})["source:U"] ??= ["NC", 0]); cell[1]++; }
      items.push({
        id: `U-${i + 1}${cids.length === 1 ? "" : "-" + cid}`, src: "U", page: key, crit: cid,
        impact: { bloquant: "B", majeur: "M", mineur: "m" }[f.severity] || null, qw: false, advisory: !!f.advisory,
        title: f.message.slice(0, 160), text: f.message, file: loc, renvoi: false,
        html: `<p>${esc(f.message)}</p>`
          + (loc ? `<p><strong>Emplacement :</strong> <code>${esc(loc)}</code></p>` : "")
          + (f.selectorHint ? `<p><strong>Sélecteur :</strong> <code>${esc(f.selectorHint)}</code></p>` : "")
          + (f.snippet ? `<pre><code>${esc(f.snippet)}</code></pre>` : ""),
      });
    }
  });
  // Défauts nouveaux d'audits ultra11y postérieurs : numéros fixes (U-54…), versés sans toucher à U-1 à U-53.
  const uNew = (await readJson(path.join(U11Y, "nouveautes.json")).catch(() => ({ findings: [] }))).findings;
  for (const f of uNew) {
    const key = (f.page && byU11y.get(f.page)) || "source:U";
    const loc = `${f.file}:${f.line ?? ""}`;
    const cell = ((uGrid[f.criteriaId] ??= {})[key] ??= ["NC", 0]); cell[0] = "NC"; cell[1]++;
    items.push({
      id: f.id, src: "U", page: key, crit: f.criteriaId,
      impact: { bloquant: "B", majeur: "M", mineur: "m" }[f.severity] || null, qw: false, advisory: false,
      title: f.message.slice(0, 160), text: f.message, file: loc, renvoi: false,
      html: `<p>${esc(f.message)}</p><p><strong>Emplacement :</strong> <code>${esc(loc)}</code></p>`,
    });
  }
  // pages.json recopie le statut global du critère sur chaque page, même sans constat sur la page (« NC », 0 constat).
  // Une telle cellule n'est pas un constat de page : on la retire quand le critère a des constats ailleurs,
  // sinon elle resterait non conforme pour toujours et le critère ne pourrait jamais être estimé corrigé.
  for (const [cid, cells] of Object.entries(uGrid)) {
    const avec = new Set(items.filter(i => i.src === "U" && i.crit === cid).map(i => i.page));
    if (avec.size) for (const k of Object.keys(cells)) if (cells[k][0] === "NC" && !avec.has(k)) delete cells[k];
  }
  const uSt = s => ({ C: "C", NC: "NC", manual: "?" }[s]);
  audits.U = {
    id: "U", name: "Mon DomiFa — audit outillé (skill ultra11y)", kind: "ultra11y — audit outillé + agent",
    published: (uAudit.date || "").slice(0, 10), rate: uAudit.conformancePct,
    counts: { compliant: uAudit.criteria.filter(c => c.status === "C").length, notCompliant: uAudit.criteria.filter(c => c.status === "NC").length,
      toAssess: uAudit.criteria.filter(c => c.status === "manual").length, applicable: U_APP, base: U_C },
    pages: uKeys, sampleNames: uNames, grid: uGrid,
    global: Object.fromEntries(uAudit.criteria.map(c => [c.id, uNew.some(f => f.criteriaId === c.id) ? "NC" : uSt(c.status)])),
    justif: Object.fromEntries(uAudit.criteria.filter(c => c.status !== "C").map(c => [c.id, (c.justification || "").slice(0, 900)])),
    path: "../domifa/docs/audits/a11y-portail-usagers/rgaa-2026-11-04.md",
  };

  // chantiers
  const chantiers = [
    ...art.P.map(p => ({ id: p.id, name: p.name, app: "frontend", effort: p.effort, lever: p.lever || "", days: art.DAYS[p.id] || null,
      what: p.what || [], code: p.code || [], flip: p.flip || "" })),
    ...art.MON_P.map(p => ({ id: "mon-" + p.id, name: "Mon DomiFa — " + p.name, app: "portail-usagers", effort: p.effort, lever: "",
      days: art.MON_DAYS[p.id] || null, what: p.what || [], code: p.code || [], flip: "" })),
    { id: "a-classer", name: "À classer", app: "", effort: "", lever: "", days: null, what: [], code: [], flip: "" },
  ];
  for (const it of items)
    it.chantier = it.src === "U" || it.page.startsWith("mon:") || it.page === "transverse:M" ? classifyMon(it) : classifyFrontend(it);

  // couverture
  const zoneOf = p => {
    const r = p.route;
    if (p.app === "portail-stats" || p.app === "portail-admins") return "Applications non auditées";
    if (p.app === "portail-usagers") return r.startsWith("/account") ? "Mon DomiFa — espace connecté" : "Mon DomiFa — pages publiques";
    if (r.startsWith("/faq")) return "Aide (FAQ)";
    if (r.startsWith("/stats")) return "Statistiques publiques";
    if (r.startsWith("/structures/inscription") || r.startsWith("/structures/nouveau")) return "Inscription d'une structure";
    if (/^\/(connexion|users\/|accepter-cgu|renouveler-mot-de-passe|manage-users\/my-account)/.test(r)) return "Connexion et compte";
    if (r.startsWith("/usager")) return "Création du dossier";
    if (r.startsWith("/profil")) return "Dossier du domicilié";
    if (r.startsWith("/manage") && !r.startsWith("/manage-users") || r.startsWith("/import")) return "Gestion des domiciliés";
    if (r.startsWith("/portail-usagers")) return "Portail domiciliés (côté structure)";
    if (/^\/(structures|manage-users|structure-stats)/.test(r)) return "Paramètres de la structure";
    return "Site public";
  };
  const cover = inv.map(p => ({ ...p, key: invKey(p), zone: zoneOf(p),
    cover: p.ara || p.araMon ? "auditee" : p.u11y ? "outillee" : p.partiel ? "partielle" : p.gabarit ? "gabarit" : "non" }));

  const est = await readJson(path.join(ROOT, "data/estimations.json")).catch(() => null);
  const { readdir } = await import("node:fs/promises");
  const hdir = path.join(ROOT, "data/historique");
  const historique = await Promise.all((await readdir(hdir).catch(() => [])).filter(f => f.endsWith(".json")).sort().map(f => readJson(path.join(hdir, f))));
  return {
    built: new Date().toISOString().slice(0, 10), estimations: est, historique, tickets: araFaitFoi((await readJson(path.join(ROOT, "data/tickets.json")).catch(() => ({ tickets: [] }))).tickets, audits), referentiel: await readJson(path.join(ROOT, "data/rgaa-criteres.json")).catch(() => ({})), themes: THEMES, criteria, audits, pages, items, chantiers, cover,
    artefact: { QW: art.QW, WAVES: art.WAVES, UPG_NOW: art.UPG_NOW, UPG_NEXT: art.UPG_NEXT, CRIT: art.CRIT,
      MON_CRIT: art.MON_CRIT, MON_SHARED: art.MON_SHARED, url: "https://claude.ai/artifact/PmbJPphtV1R5ocUkkg2e1h" },
  };
}

/** Injecte DATA dans le gabarit. */
// embed : suivi intégré à la page publiée (build.mjs) ; absent sous `npm start`, où le suivi vient de /api/suivi
// RÈGLE : l'audit Ara (humain) fait foi. Aucune analyse outillée (ultra11y, relecture du code) ne peut reclasser un critère
// que Ara a jugé non conforme. Les tickets de data/tickets.json portent un verdict issu de ces analyses : s'il contredit
// Ara (« rien à faire », « recommandation », « à vérifier »), il est ramené à « à corriger » et l'avis de l'outil est
// conservé à part (verdictOutil), affiché comme un simple avis. Le ticket redevient ainsi visible et recettable.
export function araFaitFoi(tickets, audits) {
  for (const t of tickets) {
    const a = audits[t.espace === "mon" ? "M" : "D"];
    // dans l'autre sens : un critère que l'audit ne juge pas non conforme ne peut pas être « à corriger », c'est une recommandation
    if (a?.global?.[t.critere] !== "NC") { if (["a-corriger", "a-verifier"].includes(t.verdict)) { t.verdictOutil = t.verdict; t.verdict = "recommandation"; } continue; }
    if (t.verdict === "a-corriger") continue;
    const pages = Object.entries(a.grid[t.critere] || {}).filter(([, v]) => v[0] === "NC").map(([k]) => a.sampleNames?.[k] || k);
    t.verdictOutil = t.verdict;
    t.verdict = "a-corriger";
    t.araFaitFoi = t.araEnAttente || `L'audit Ara juge ce critère non conforme (${pages.join(", ")}). L'analyse outillée concluait « ${{ rien: "rien à faire", recommandation: "recommandation", "a-verifier": "à vérifier au rendu" }[t.verdictOutil] || t.verdictOutil} » : c'est un avis, il ne remplace pas l'audit.`;
  }
  return tickets;
}

// La page ne contient plus les données : elle charge data.json (audits, tickets) et le suivi au démarrage.
export async function renderHtml() {
  return readFile(path.join(ROOT, "app/template.html"), "utf8");
}

export function summary(data) {
  const count = (arr, f) => arr.reduce((o, x) => ((o[f(x)] = (o[f(x)] || 0) + 1), o), {});
  return `${data.items.length} remarques ${JSON.stringify(count(data.items, i => i.src))}, `
    + `${data.items.filter(i => i.src === "D" && !i.renvoi).length} utiles côté DomiFa, `
    + `${data.cover.length} pages inventoriées ${JSON.stringify(count(data.cover, c => c.cover))}`;
}
