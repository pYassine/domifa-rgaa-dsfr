// Briefs Markdown compacts pour les développeurs et pour Claude (peu de tokens : ni HTML, ni captures, ni tableaux larges).
//   exports/README.md                       mode d'emploi
//   exports/<espace>/INDEX.md               un ticket par ligne : critère, priorité, charge, état, fichiers
//   exports/<espace>/par-fichier.md         points à corriger regroupés par fichier (fichier:ligne → constat)
//   exports/<espace>/tickets/<ID>.md        fiche d'un ticket : constats code, à faire, acceptation, tests
// Régénérés au démarrage du serveur et à chaque enregistrement du suivi ; `npm run md` pour le faire à la main.
import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./data.mjs";

export const ESPACES = { domifa: "DomiFa (packages/frontend)", mon: "Mon DomiFa (packages/portail-usagers)" };
const ETAT_L = { afaire: "à faire", dev: "en correction", pret: "prêt à recetter", cours: "en recette", ok: "validé", ko: "refusé" };
const VERDICT_L = { "a-corriger": "à corriger", "a-verifier": "à vérifier", recommandation: "recommandation" };
const PRIO = { haute: 0, moyenne: 1, basse: 2 };
const cmpCrit = (a, b) => { const [a1, a2] = a.split(".").map(Number), [b1, b2] = b.split(".").map(Number); return a1 - b1 || a2 - b2; };
const one = s => String(s ?? "").replace(/\s+/g, " ").trim();
const short = (s, n) => { s = one(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

// même logique que l'interface (app/template.html : rcStOf, tkEtat)
export function etat(t, S) {
  const tk = S.tk?.[t.id] || {}, tests = tk.tests || {}, rc = S.rc?.[t.id] || {};
  const v = (t.tests || []).map((_, i) => tests[i] || "");
  if (v.some(x => x === "ko")) return "ko";
  if (v.length && v.every(x => x === "ok")) return "ok";
  if (v.some(Boolean)) return "cours";
  if (rc.pret) return "pret";
  return Object.values(tk.todo || {}).some(Boolean) ? "dev" : "afaire";
}
export const tickets = (data, espace) => (data.tickets || []).filter(t => t.espace === espace && t.verdict !== "rien")
  .sort((a, b) => (PRIO[a.priorite] ?? 3) - (PRIO[b.priorite] ?? 3) || cmpCrit(a.critere, b.critere));
const loc = c => `${c.fichier}${c.ligne ? ":" + c.ligne : ""}`;
const critTitle = (data, id) => data.criteria.find(c => c.id === id)?.title || "";

export function ticketMd(data, S, t) {
  const tk = S.tk?.[t.id] || {}, todo = tk.todo || {}, items = Object.fromEntries(data.items.map(i => [i.id, i]));
  const L = [`# ${t.id} — RGAA ${t.critere} : ${one(t.titre)}`,
    `${ESPACES[t.espace]} · ${VERDICT_L[t.verdict] || t.verdict} · priorité ${t.priorite || "—"} · charge ${t.effort || "—"} · état ${ETAT_L[etat(t, S)]} · code lu sur ${t.ref}`,
    `Critère : ${critTitle(data, t.critere)}`, "", one(t.resume)];
  if (t.constatsCode?.length) L.push("", "## Où corriger", ...t.constatsCode.map(c => `- \`${loc(c)}\` (${c.route}${c.audite ? "" : ", écran non audité"}) — ${one(c.constat)}`));
  if (t.actions?.length) L.push("", "## À faire", ...t.actions.map((a, i) => `- [${todo[i] ? "x" : " "}] ${one(a)}`));
  if (t.acceptation?.length) L.push("", "## Acceptation", ...t.acceptation.map(a => `- ${one(a)}`));
  if (t.tests?.length) L.push("", "## Tests", ...t.tests.map(x => `- ${x.ref} · ${x.ecran} · ${one(x.comment)} → ${one(x.attendu)}`));
  const rem = (t.constatsAudit || []).map(id => items[id]).filter(Boolean);
  if (rem.length) L.push("", "## Remarques d'audit", ...rem.map(i => `- ${i.id} (${i.page}, ${({ B: "bloquant", M: "majeur", m: "mineur" })[i.impact] || "—"}) : ${short(i.text || i.title, 280)}`));
  if (t.liens?.length) L.push("", "## Lié", ...t.liens.map(l => `- ${l.critere} : ${one(l.note)}`));
  return L.join("\n") + "\n";
}

export function indexMd(data, S, espace) {
  const T = tickets(data, espace);
  const open = T.filter(t => etat(t, S) !== "ok");
  return [`# Tickets RGAA — ${ESPACES[espace]}`,
    `${T.length} tickets, ${open.length} non validés. Généré le ${new Date().toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} depuis rgaa/data (tickets.json + suivi.json).`,
    "Code : dépôt ../domifa (chemins relatifs à sa racine). Lire la fiche `tickets/<ID>.md` avant de corriger ; `par-fichier.md` pour tout ce qui touche un fichier.", "",
    "| ID | Crit. | Titre | Prio | Charge | État | Fichiers |", "|---|---|---|---|---|---|---|",
    ...T.map(t => `| ${t.id} | ${t.critere} | ${short(t.titre, 70).replace(/\|/g, "/")} | ${t.priorite || "—"} | ${t.effort || "—"} | ${ETAT_L[etat(t, S)]} | ${[...new Set((t.constatsCode || []).map(c => c.fichier.split("/").pop()))].slice(0, 3).join(", ")}${(t.constatsCode || []).length > 3 ? "…" : ""} |`)].join("\n") + "\n";
}

export function fichiersMd(data, S, espace) {
  const by = new Map();
  tickets(data, espace).filter(t => etat(t, S) !== "ok").forEach(t => (t.constatsCode || []).forEach(c => {
    (by.get(c.fichier) || by.set(c.fichier, []).get(c.fichier)).push({ t, c });
  }));
  const L = [`# Points à corriger par fichier — ${ESPACES[espace]}`, "Tickets non validés seulement. Format : ligne · ticket (critère) · constat.", ""];
  [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).forEach(([f, pts]) => {
    L.push(`## ${f}`, ...pts.sort((a, b) => (a.c.ligne || 0) - (b.c.ligne || 0)).map(({ t, c }) => `- l.${c.ligne || "?"} · ${t.id} (${t.critere}) · ${one(c.constat)}`), "");
  });
  return L.join("\n");
}

const README = `# Exports Markdown du suivi RGAA

Fichiers compacts pour corriger le code de DomiFa avec un minimum de contexte (pensés pour Claude) :

- \`<espace>/INDEX.md\` : la liste des tickets (un par critère RGAA), triée par priorité, avec leur état.
- \`<espace>/par-fichier.md\` : tous les points restants regroupés par fichier, avec la ligne.
- \`<espace>/tickets/<ID>.md\` : la fiche d'un ticket (où corriger, à faire, acceptation, tests).

Espaces : \`domifa\` (packages/frontend) et \`mon\` (packages/portail-usagers). Le code est dans \`../domifa\`.
Prompt type, depuis une session ouverte dans ../domifa :
« Lis ../domifa-tools/rgaa/exports/mon/tickets/MON-8.2.md et corrige ce ticket. »

Ne pas modifier ces fichiers : ils sont régénérés depuis rgaa/data à chaque enregistrement du suivi (ou \`npm run md\`).
`;

export async function writeMd(data, S) {
  const out = path.join(ROOT, "exports");
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "README.md"), README);
  for (const esp of Object.keys(ESPACES)) {
    const dir = path.join(out, esp);
    await rm(path.join(dir, "tickets"), { recursive: true, force: true });
    await mkdir(path.join(dir, "tickets"), { recursive: true });
    await writeFile(path.join(dir, "INDEX.md"), indexMd(data, S, esp));
    await writeFile(path.join(dir, "par-fichier.md"), fichiersMd(data, S, esp));
    for (const t of tickets(data, esp)) await writeFile(path.join(dir, "tickets", `${t.id}.md`), ticketMd(data, S, t));
  }
  return out;
}

// node lib/md.mjs
if (import.meta.url === `file://${process.argv[1]}`) {
  const { buildData } = await import("./data.mjs");
  const S = JSON.parse(await readFile(path.join(ROOT, "data/suivi.json"), "utf8").catch(() => '{"items":{}}'));
  const out = await writeMd(await buildData(), S);
  console.log(`Exports Markdown écrits dans ${path.relative(process.cwd(), out) || out}`);
}
