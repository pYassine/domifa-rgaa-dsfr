#!/usr/bin/env node
// Tickets RGAA → Notion, au format de la base « DSFR - Retours PO & Accessibilité compilés ».
// Correspondances (colonnes, options, pages) : data/notion/correspondances.json
//
//   node lib/notion.mjs csv  [domifa|mon]            → data/notion/import-<espace>.csv + data/notion/fiches-<espace>/<ID>.md
//   node lib/notion.mjs push [domifa|mon]            → simulation : data/notion/envoi-<espace>.json (rien n'est envoyé)
//   NOTION_TOKEN=… NOTION_DB=…   node lib/notion.mjs push domifa --envoyer   → crée / met à jour les fiches dans la base
//   NOTION_TOKEN=… NOTION_PAGE=… node lib/notion.mjs push domifa --envoyer   → crée d'abord une base de test sous cette page
//
// Le corps d'une fiche (résumé, À faire en cases à cocher, Comment tester, critères d'acceptation, constats) n'est écrit
// qu'à la création : une fiche déjà présente (même « ID ticket ») ne voit que ses propriétés mises à jour.
import fs from "node:fs"; import path from "node:path";
import { buildData, ROOT } from "./data.mjs";

const [, , CMD = "csv", ESPACE = "domifa"] = process.argv;
const ENVOYER = process.argv.includes("--envoyer");
const OUT = path.join(ROOT, "data/notion");
const K = JSON.parse(fs.readFileSync(path.join(OUT, "correspondances.json"), "utf8")), C = K.colonnes;
const S = JSON.parse(fs.readFileSync(path.join(ROOT, "data/suivi.json"), "utf8"));
const D = await buildData();
const ITEM = Object.fromEntries(D.items.map(i => [i.id, i]));
const EST = D.estimations?.items || {};
const LABEL = Object.fromEntries(D.cover.map(c => [c.key, c.label]));

/* ---------- même logique que l'outil ---------- */
const tests = id => S.tk?.[id]?.tests || {}, todo = id => S.tk?.[id]?.todo || {};
function etat(t) {
  const v = t.tests.map((_, i) => tests(t.id)[i] || "");
  if (v.some(x => x === "ko")) return "ko";
  if (v.length && v.every(x => x === "ok")) return "ok";
  if (v.some(Boolean)) return "cours";
  if (S.rc?.[t.id]?.pret) return "pret";
  return Object.values(todo(t.id)).some(Boolean) ? "dev" : "afaire";
}
const ROUTE_RE = /(?:mon:)?(\/[a-z0-9\-\/:]*[a-z0-9:])/gi;
const url = r => K.preprod[ESPACE] + r.replace(/:[a-zA-Z]+/g, K.fauxId);
const urls = s => String(s).replace(ROUTE_RE, (m, r) => url(r));
// seuls les écrans connus de l'inventaire (data/inventaire-pages.json) ou de correspondances.json : pas les bouts de chemin cités dans le texte
const connue = r => r in LABEL || r in K.pages || (ESPACE === "mon" && ("mon:" + r) in LABEL);
const routes = t => [...new Set([...t.constatsCode.map(c => c.route), ...t.tests.map(x => x.ecran)].flatMap(s => [...String(s).matchAll(ROUTE_RE)].map(m => m[1])))].filter(connue);
const court = l => String(l).replace(/\s*\([^)]*\)/g, "").replace(/\s+[—–-]\s+/g, " / ").replace(/\s+\+\s+.*$/, "").trim();
const pageNotion = r => K.pages[r] ?? court(LABEL[r] ?? LABEL["mon:" + r] ?? r);
// écrans d'un ticket, les plus cités d'abord (constats puis tests)
const pagesDe = t => { const n = {}; [...t.constatsCode.map(c => c.route), ...t.tests.map(x => x.ecran)].forEach(s => [...String(s).matchAll(ROUTE_RE)].map(m => m[1]).filter(connue).forEach(r => { n[r] = (n[r] || 0) + 1; }));
  return Object.keys(n).sort((a, b) => n[b] - n[a]); };
function impact(t) {
  const imp = (t.constatsAudit || []).filter(id => EST[id]?.est !== "corrige").map(id => ITEM[id]?.impact).filter(Boolean);
  for (const k of ["B", "M", "m"]) if (imp.includes(k)) return K.impactAra[k];
  return K.impactPriorite[t.priorite] || "";
}
const TOUT = (CMD === "zip" || CMD === "push") && !process.argv.includes("--a-traiter");
const tickets = (D.tickets || []).filter(t => t.espace === ESPACE && (TOUT || K.verdicts.includes(t.verdict)))
  .sort((a, b) => a.critere.localeCompare(b.critere, "fr", { numeric: true }));

/* ---------- une fiche = des propriétés + un corps ---------- */
function proprietes(t) {
  const e = t.verdict === "rien" ? "rien" : etat(t);
  return {
    [C.titre]: `${t.titre} (RGAA ${t.critere})`,
    [C.etat]: K.etat[e],
    [C.recette]: K.recette[e] ?? "Non applicable",
    [C.typologie]: K.typologie,
    [C.impact]: impact(t),
    [C.regression]: K.regression[t.verdict] || "",
    [C.device]: K.deviceMobileSeul.includes(t.critere) ? ["Mobile"] : K.device,
    [C.page]: [...new Set(pagesDe(t).map(pageNotion))].slice(0, K.pagesMax || 99),
    [C.critere]: `RGAA ${t.critere} — ${D.referentiel?.[t.critere]?.titre || D.criteria?.find?.(c => c.id === t.critere)?.title || ""}`.replace(/ — $/, ""),
    [C.id]: t.id,
  };
}
// corps : liste de blocs simples, convertis ensuite en Markdown (import manuel) ou en blocs Notion (API)
function corps(t) {
  const b = [["p", t.resume]];
  const ecr = routes(t); if (ecr.length) b.push(["h", "Où tester (préprod, numéros de dossier fictifs)"], ...ecr.map(r => ["li", `${LABEL[r] || LABEL["mon:" + r] || r} : ${url(r)}`]));
  if (t.actions.length) b.push(["h", "À faire"], ...t.actions.map(a => ["todo", a]));
  if (t.tests.length) b.push(["h", "Comment tester"], ...t.tests.map(x => ["ol", `${urls(x.ecran)} — ${x.comment} Outil : ${x.outil}. Attendu : ${x.attendu}`]));
  if (t.acceptation.length) b.push(["h", "Critères d'acceptation"], ...t.acceptation.map(a => ["todo", a]));
  if (t.constatsCode.length) b.push(["h", "Pour le code (fichier:ligne)"], ...t.constatsCode.map(c => ["li", `${c.fichier}:${c.ligne} (${urls(c.route)}) — ${c.constat}`]));
  const rem = (t.constatsAudit || []); if (rem.length) b.push(["h", "Remarques de l'audit Ara"], ...rem.map(id => ["li", `${id} : ${ITEM[id]?.title || ""}`]));
  return b;
}
const md = t => [`# ${proprietes(t)[C.titre]}`, "", ...corps(t).map(([k, x]) => ({ p: x + "\n", h: `\n## ${x}\n`, li: `- ${x}`, ol: `1. ${x}`, todo: `- [ ] ${x}` })[k])].join("\n") + "\n";

/* ---------- fiche Markdown complète ---------- */
const lienMd = r => `[${r.replace(/:[a-zA-Z]+/g, K.fauxId)}](${url(r)})`;
const urlsMd = s => String(s).replace(ROUTE_RE, (m, r) => lienMd(r));
function captures(t) {
  const ids = [...new Set([...(t.constatsAudit || []), ...(t.liens || []).flatMap(l => l.ids || [])])];
  return ids.flatMap(id => [...String(ITEM[id]?.html || "").matchAll(/<img src="([^"]+)"/g)].map(m => ({ id, src: m[1] })));
}
const JOURNAL = (() => { try { return fs.readFileSync(path.join(ROOT, "data/recette-historique.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } })();
const SRC = { D: "Audit Ara DomiFa", M: "Audit Ara Mon DomiFa", U: "Analyse ultra11y" };
const CONTRE = { supported: "confirmée", partial: "confirmée avec réserve", refuted: "contredite puis corrigée", unsupported: "non tranchée" };
// Plan FIXE, identique pour toutes les fiches : les sections vides restent, avec « — », pour qu'on retrouve tout au même endroit.
const VERDICT = { "a-corriger": ["À corriger", "🔴"], "a-verifier": ["À vérifier à l'écran", "🟠"], recommandation: ["Recommandation", "💡"], rien: ["Rien à faire : vérifié conforme ou non applicable", "✅"] };
const tagCode = l => l.replace(/(\`[^\`]*\`)|(<\/?[a-zA-Z][^<>\n]{0,120}>)/g, (m, code, tag) => code || "\`" + tag + "\`");
function sections(t, dossierImages) {
  const [v, ico] = VERDICT[t.verdict] || [t.verdict, "•"];
  const ecr = pagesDe(t), caps = captures(t), notes = JOURNAL.filter(e => e.id === t.id), ref = D.referentiel?.[t.critere];
  const S = [], sec = (titre, lignes, opt = {}) => S.push({ titre, lignes: lignes.length ? lignes : [opt.vide || "—"], replie: !!opt.replie });
  sec("1. Le problème", [t.resume]);
  sec("2. À quoi ça ressemble (captures de l'audit, avant correction)", caps.length && dossierImages ? caps.map(c => `![${c.id}](${encodeURI(dossierImages + "/" + path.basename(c.src))})`) : [], { vide: "Pas de capture : défaut trouvé dans le code ou hors de l'échantillon audité." });
  sec("3. Où le voir (préprod)", ecr.length ? [...ecr.map(r => `- ${court(LABEL[r] || LABEL["mon:" + r] || r)} : ${lienMd(r)}`), ...(ecr.some(r => /:[a-zA-Z]/.test(r)) ? [`_Numéros de dossier fictifs (${K.fauxId}) : remplacez-les par un dossier de test._`] : [])] : [], { vide: "Toutes les pages, ou pas d'écran précis." });
  sec("4. Ce qu'il faut faire", t.actions.map(a => `- [ ] ${a}`), { vide: "Rien à corriger." });
  sec("5. Comment vérifier", t.tests.flatMap((x, i) => [`${i + 1}. **${urlsMd(x.ecran)}** : ${x.comment}`, `   Outil : ${x.outil}`, `   Attendu : ${x.attendu}`]), { vide: "Pas de vérification particulière." });
  sec("6. C'est terminé quand…", t.acceptation.map(a => `- [ ] ${a}`));
  sec("7. Notes de recette", notes.map(e => `- ${new Date(e.at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })} : ${String(e.note).replace(/\s+/g, " ")}`), { vide: "Pas encore de note." });
  sec("Pour le développeur : emplacements dans le code", t.constatsCode.map(c => `- \`${c.fichier}:${c.ligne}\` (${urlsMd(c.route)}) : ${c.constat}`), { replie: true });
  sec("Pour aller plus loin : audit, analyse, référentiel", [
    "**Remarques de l'audit Ara**", ...(t.constatsAudit || []).map(id => `- **${id}** — ${ITEM[id]?.title || ""} : ${String(ITEM[id]?.text || "").replace(/\s+/g, " ")}`), ...((t.constatsAudit || []).length ? [] : ["- Aucune remarque Ara sur ce critère."]),
    "**Ce que disent les audits**", ...Object.entries(t.audits || {}).map(([k, x]) => `- ${SRC[k] || k} : ${x}`),
    "**Fiabilité de l'analyse**", `- Analyse ${CONTRE[t.validation?.contre] || "non revérifiée"}.${t.validation?.note ? " " + t.validation.note : ""}`,
    ...(t.liens?.length ? ["**Liens avec d'autres critères**", ...t.liens.map(l => `- Critère ${l.critere} : ${l.note}${l.ids?.length ? " (" + l.ids.join(", ") + ")" : ""}`)] : []),
    ...(ref ? [`**Tests officiels du critère RGAA ${t.critere}**`, ...ref.tests.map(z => `- **${z.id}** ${z.question}${(z.conditions || []).length ? " " + z.conditions.join(" ") : ""}`), ...(ref.casParticuliers ? [`_Cas particuliers : ${String(ref.casParticuliers).replace(/\s+/g, " ")}_`] : [])] : []),
  ], { replie: true });
  const entete = `${ico} **${v}** · priorité ${t.priorite || "—"} · charge ${t.effort || "—"} · ${proprietes(t)[C.critere]}`;
  const pied = `Ticket ${t.id} · code de référence ${t.ref} · analyse du ${t.date || ""}`;
  return { entete, sections: S.map(x => ({ ...x, lignes: x.lignes.map(tagCode) })), pied: tagCode(pied), enteteMd: tagCode(entete) };
}
function ficheMd(t, dossierImages) {
  const f = sections(t, dossierImages);
  return [`# ${proprietes(t)[C.titre]}`, "", `> ${f.enteteMd}`, "", ...f.sections.flatMap(x => [`## ${x.titre}`, "", ...x.lignes, ""]), "---", "", f.pied].join("\n");
}

/* ---------- ZIP pour l'import Notion : la base + une page complète par ticket ---------- */
if (CMD === "zip") {
  const { createHash } = await import("node:crypto");
  const nomBase = `RGAA ${ESPACE === "mon" ? "Mon DomiFa" : "DomiFa"}`;
  const tmp = path.join(OUT, `zip-${ESPACE}`); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, nomBase), { recursive: true });
  const sur = s => String(s).normalize("NFC").replace(/[\/\\:*?"<>|#%]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
  const cols = Object.values(C), q = v => `"${String(Array.isArray(v) ? v.join(", ") : v ?? "").replace(/"/g, '""')}"`;
  const rows = [];
  for (const t of tickets) {
    const p = proprietes(t), base = `${sur(p[C.titre])} ${createHash("md5").update(t.id).digest("hex")}`;
    const caps = captures(t);
    if (caps.length) { fs.mkdirSync(path.join(tmp, nomBase, base), { recursive: true }); caps.forEach(c => { const f = path.join(ROOT, c.src); if (fs.existsSync(f)) fs.copyFileSync(f, path.join(tmp, nomBase, base, path.basename(c.src))); }); }
    fs.writeFileSync(path.join(tmp, nomBase, base + ".md"), ficheMd(t, caps.length ? base : ""));
    rows.push(cols.map(c => q(p[c])).join(","));
  }
  fs.writeFileSync(path.join(tmp, nomBase + ".csv"), "\ufeff" + [cols.map(q).join(","), ...rows].join("\n"));
  const zip = path.join(OUT, `notion-${ESPACE}.zip`); fs.rmSync(zip, { force: true });
  const { zipDossier } = await import("./zip-utf8.mjs"); zipDossier(tmp, zip);
  if (process.argv.includes("--complet")) { const z = path.join(OUT, "notion-rgaa-complet.zip"); zipDossier(tmp, z, { ajouter: true }); console.log("  ajouté à data/notion/notion-rgaa-complet.zip"); }
  console.log(`${tickets.length} tickets → data/notion/notion-${ESPACE}.zip (${(fs.statSync(zip).size / 1e6).toFixed(1)} Mo)`);
}

/* ---------- CSV (import manuel) ---------- */
if (CMD === "csv") {
  const cols = Object.values(C), q = v => `"${String(Array.isArray(v) ? v.join(", ") : v ?? "").replace(/"/g, '""')}"`;
  const rows = tickets.map(t => { const p = proprietes(t); return cols.map(c => q(p[c])).join(","); });
  fs.writeFileSync(path.join(OUT, `import-${ESPACE}.csv`), "﻿" + [cols.map(q).join(","), ...rows].join("\n"));
  const dir = path.join(OUT, `fiches-${ESPACE}`); fs.mkdirSync(dir, { recursive: true });
  tickets.forEach(t => fs.writeFileSync(path.join(dir, `${t.id}.md`), ficheMd(t, "")));
  const manquantes = [...new Set(tickets.flatMap(t => routes(t)).filter(r => !(r in K.pages)).map(r => `${r} → « ${pageNotion(r)} »`))];
  console.log(`${tickets.length} tickets → data/notion/import-${ESPACE}.csv et data/notion/fiches-${ESPACE}/*.md`);
  if (manquantes.length) console.log(`${manquantes.length} pages sans correspondance Notion (nom de l'outil utilisé) :\n  ` + manquantes.join("\n  "));
}

/* ---------- API Notion (espace de test) ---------- */
if (CMD === "push") {
  // clé : variable NOTION_TOKEN, sinon fichier local data/notion/.token (jamais versionné ni exporté)
  const TOKEN = process.env.NOTION_TOKEN || (() => { try { return fs.readFileSync(path.join(OUT, ".token"), "utf8").trim(); } catch { return ""; } })(), VERSION = "2022-06-28";
  const api = async (method, p, body) => {
    let derniere = "";
    for (let essai = 0; essai < 8; essai++) {
      const pause = ms => new Promise(s => setTimeout(s, ms));
      let r, txt;
      try { r = await fetch("https://api.notion.com/v1/" + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Notion-Version": VERSION, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); txt = await r.text(); }
      catch (e) { derniere = e.message; await pause(2000 * (essai + 1)); continue; }
      if (r.status === 429) { await pause(1000 * (Number(r.headers.get("retry-after")) || 2)); continue; }
      let j; try { j = JSON.parse(txt); } catch { derniere = `${r.status} réponse non JSON`; await pause(2000 * (essai + 1)); continue; }
      if (r.status >= 500) { derniere = `${r.status} ${j.message}`; await pause(2000 * (essai + 1)); continue; }
      if (!r.ok) throw new Error(`${method} ${p} : ${r.status} ${j.message}`);
      await pause(350); return j;
    }
    throw new Error(`${method} ${p} : échec après 8 essais (${derniere})`);
  };
  const rt = s => { const out = [], txt = String(s ?? ""); for (let i = 0; i < txt.length; i += 1900) out.push({ type: "text", text: { content: txt.slice(i, i + 1900) } }); return out.length ? out : [{ type: "text", text: { content: "" } }]; };
  const rtLiens = s => String(s).split(/(https?:\/\/\S+)/).filter(Boolean).flatMap(x => /^https?:\/\//.test(x) ? [{ type: "text", text: { content: x, link: { url: x } } }] : rt(x));
  const bloc = ([k, x]) => { const T = { p: "paragraph", h: "heading_2", li: "bulleted_list_item", ol: "numbered_list_item", todo: "to_do" }[k];
    return { object: "block", type: T, [T]: { rich_text: k === "h" ? rt(x) : rtLiens(x), ...(k === "todo" ? { checked: false } : {}) } }; };

  // schéma de la base cible (base existante) ou base de test créée sous NOTION_PAGE
  let schema;
  if (ENVOYER) {
    if (!TOKEN) throw new Error("clé Notion manquante : NOTION_TOKEN ou data/notion/.token");
    if (process.env.NOTION_DB) schema = (await api("GET", "databases/" + process.env.NOTION_DB)).properties;
    else if (process.env.NOTION_PAGE) {
      const sel = names => ({ options: [...new Set(names)].filter(Boolean).map(name => ({ name })) });
      const db = await api("POST", "databases", { parent: { type: "page_id", page_id: process.env.NOTION_PAGE }, title: rt(`RGAA ${ESPACE === "mon" ? "Mon DomiFa" : "DomiFa"} — tickets (test)`),
        properties: { [C.titre]: { title: {} }, [C.etat]: { select: sel(Object.values(K.etat)) }, [C.recette]: { select: sel(Object.values(K.recette)) }, [C.typologie]: { select: sel([K.typologie, "Fonctionnel"]) },
          [C.impact]: { select: sel(["Bloquant", "Majeur", "Mineur"]) }, [C.regression]: { select: sel(Object.values(K.regression)) }, [C.device]: { multi_select: sel(["Mobile", "Web"]) },
          [C.page]: { multi_select: {} }, [C.critere]: { rich_text: {} }, [C.id]: { rich_text: {} } } });
      process.env.NOTION_DB = db.id; schema = db.properties; console.log("Base de test créée :", db.url);
    } else throw new Error("NOTION_DB (base existante) ou NOTION_PAGE (page où créer une base de test) manquant");
  }
  // valeur d'une propriété selon son type réel dans Notion
  const relCache = {};
  const valeur = async (nom, v) => {
    const type = schema?.[nom]?.type || ({ [C.titre]: "title", [C.device]: "multi_select", [C.page]: "multi_select", [C.critere]: "rich_text", [C.id]: "rich_text" }[nom] || "select");
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) return null;
    if (type === "title") return { title: rt(v) };
    if (type === "rich_text") return { rich_text: rt(Array.isArray(v) ? v.join(", ") : v) };
    if (type === "url") return { url: v };
    if (type === "select") return { select: { name: String(v).slice(0, 100) } };
    if (type === "status") return { status: { name: v } };
    if (type === "multi_select") return { multi_select: [].concat(v).map(name => ({ name: String(name).replace(/,/g, " ").slice(0, 100) })) };
    if (type === "relation") { // pages liées retrouvées par leur titre dans la base reliée
      const dbRel = schema[nom].relation.database_id, ids = [];
      for (const titre of [].concat(v)) {
        const k = dbRel + "|" + titre;
        if (!(k in relCache)) { const r = await api("POST", `databases/${dbRel}/query`, { page_size: 100 }); const tp = Object.values(r.results[0]?.properties || {}).find(p => p.type === "title"); const nomTitre = Object.entries(r.results[0]?.properties || {}).find(([, p]) => p.type === "title")?.[0];
          const q = nomTitre ? await api("POST", `databases/${dbRel}/query`, { filter: { property: nomTitre, title: { equals: titre } } }) : { results: [] }; relCache[k] = q.results[0]?.id || null; void tp; }
        if (relCache[k]) ids.push({ id: relCache[k] }); else console.warn(`  page « ${titre} » absente de la base reliée : ignorée`);
      }
      return ids.length ? { relation: ids } : null;
    }
    return null;
  };
  // fiche Markdown complète → blocs Notion (titres, cases à cocher, listes, liens, code, gras, images)
  const inl = txt => { const out = []; String(txt).split(/(\*\*[^*]+\*\*|\`[^\`]+\`|\[[^\]]+\]\([^)]+\)|(?<![\w])_[^_]+_(?![\w]))/).filter(Boolean).forEach(x => {
      let m, ann = {}, content = x, link = null;
      if ((m = /^\*\*(.+)\*\*$/.exec(x))) { inl(m[1]).forEach(r => out.push({ ...r, annotations: { ...r.annotations, bold: true } })); return; }
      else if ((m = /^\`(.+)\`$/.exec(x))) { content = m[1]; ann.code = true; }
      else if ((m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(x))) { content = m[1]; link = { url: m[2] }; }
      else if ((m = /^_(.+)_$/.exec(x))) { content = m[1]; ann.italic = true; }
      for (let i = 0; i < content.length; i += 1900) out.push({ type: "text", text: { content: content.slice(i, i + 1900), ...(link ? { link } : {}) }, annotations: ann }); });
    return out; };
  async function lignesEnBlocs(lignes, parNom) {
    const blocs = [];
    for (const l of lignes) {
      if (!l.trim()) continue;
      let m;
      if ((m = /^!\[[^\]]*\]\(IMG\/([^)]+)\)/.exec(l))) { const f = parNom[decodeURI(m[1])]; const id = f && await televerser(path.join(ROOT, f)); if (id) blocs.push({ type: "image", image: { type: "file_upload", file_upload: { id } } }); }
      else if ((m = /^- \[ \] (.+)/.exec(l))) blocs.push({ type: "to_do", to_do: { rich_text: inl(m[1]), checked: false } });
      else if ((m = /^- (.+)/.exec(l))) blocs.push({ type: "bulleted_list_item", bulleted_list_item: { rich_text: inl(m[1]) } });
      else if ((m = /^\d+\. (.+)/.exec(l))) blocs.push({ type: "numbered_list_item", numbered_list_item: { rich_text: inl(m[1]) } });
      else if (/^\s{2,}\S/.test(l) && blocs.length) { const last = blocs[blocs.length - 1], rt0 = last[last.type].rich_text; if (rt0) rt0.push({ type: "text", text: { content: "\n" } }, ...inl(l.trim())); }
      else blocs.push({ type: "paragraph", paragraph: { rich_text: inl(l) } });
    }
    return blocs.map(x => ({ object: "block", ...x }));
  }
  async function blocsDe(t) {
    const parNom = Object.fromEntries(captures(t).map(c => [path.basename(c.src), c.src]));
    const f = sections(t, "IMG"), out = [{ object: "block", type: "callout", callout: { rich_text: inl(f.entete.replace(/^\S+\s/, "")), icon: { type: "emoji", emoji: (VERDICT[t.verdict] || ["", "📌"])[1] }, color: "gray_background" } }];
    for (const x of f.sections) {
      const enfants = await lignesEnBlocs(x.lignes, parNom);
      if (x.replie) out.push({ object: "block", type: "heading_2", heading_2: { rich_text: inl(x.titre), is_toggleable: true, children: enfants.slice(0, 100) } });
      else out.push({ object: "block", type: "heading_2", heading_2: { rich_text: inl(x.titre) } }, ...enfants);
    }
    out.push({ object: "block", type: "divider", divider: {} }, { object: "block", type: "paragraph", paragraph: { rich_text: inl(f.pied).map(r => ({ ...r, annotations: { ...r.annotations, color: "gray" } })) } });
    return out;
  }
  // nombre de blocs, enfants compris (limite de 1000 par requête Notion)
  const poids = b => 1 + (b[b.type]?.children || []).length;
  // téléversement d'une capture (API « file uploads » de Notion) ; en cas d'échec, la capture est simplement omise
  const deja_televerse = {};
  async function televerser(f) {
    if (!ENVOYER || !fs.existsSync(f)) return null;
    if (deja_televerse[f]) return deja_televerse[f];
    try {
      const type = /\.png$/i.test(f) ? "image/png" : /\.gif$/i.test(f) ? "image/gif" : "image/jpeg";
      const u = await api("POST", "file_uploads", { filename: path.basename(f), content_type: type });
      const fd = new FormData(); fd.append("file", new Blob([fs.readFileSync(f)], { type }), path.basename(f));
      let r; for (let essai = 0; essai < 4; essai++) { try { r = await fetch(u.upload_url || `https://api.notion.com/v1/file_uploads/${u.id}/send`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Notion-Version": VERSION }, body: fd }); if (r.ok || r.status < 500) break; } catch {} await new Promise(s => setTimeout(s, 2000 * (essai + 1))); }
      if (!r?.ok) throw new Error(r ? `envoi refusé (${r.status})` : "réseau");
      return (deja_televerse[f] = u.id);
    } catch (e) { console.warn("  capture non envoyée", path.basename(f), ":", e.message); return null; }
  }
  const ajouterBlocs = async (pageId, blocs) => { let lot = [], n = 0; for (const b of blocs) { if (lot.length >= 90 || n + poids(b) > 900) { await api("PATCH", `blocks/${pageId}/children`, { children: lot }); lot = []; n = 0; } lot.push(b); n += poids(b); } if (lot.length) await api("PATCH", `blocks/${pageId}/children`, { children: lot }); };
  const REMPLACER = process.argv.includes("--remplacer"), PROPS = process.argv.includes("--proprietes");
  const envoi = []; let n = { cree: 0, rempli: 0, garde: 0 };
  const erreurs = [];
  for (const t of tickets) try {
    const p = proprietes(t), props = {};
    for (const [nom, v] of Object.entries(p)) { if (ENVOYER && !schema[nom]) continue; const x = await valeur(nom, v); if (x) props[nom] = x; }
    const enfants = await blocsDe(t);
    if (!ENVOYER) { envoi.push({ id: t.id, properties: props, children: enfants }); continue; }
    const deja = await api("POST", `databases/${process.env.NOTION_DB}/query`, schema[C.id] ? { filter: { property: C.id, rich_text: { equals: t.id } } } : { filter: { property: C.titre, title: { equals: p[C.titre] } } });
    const page = deja.results[0];
    if (!page) { const np = await api("POST", "pages", { parent: { database_id: process.env.NOTION_DB }, properties: props }); await ajouterBlocs(np.id, enfants); n.cree++; console.log("créé", t.id); continue; }
    if (PROPS) await api("PATCH", "pages/" + page.id, { properties: props });
    const exist = await api("GET", `blocks/${page.id}/children?page_size=100`);
    if (exist.results.length && !REMPLACER) { n.garde++; console.log("déjà rempli, laissé tel quel", t.id); continue; }
    if (exist.results[0]?.type === "callout" && !process.argv.includes("--forcer")) { n.garde++; console.log("déjà au nouveau plan", t.id); continue; }
    // réécriture rapide : on archive l'ancienne fiche et on en recrée une (2 requêtes au lieu d'une suppression par bloc)
    if (exist.results.length) { await api("PATCH", "pages/" + page.id, { archived: true }); const np = await api("POST", "pages", { parent: { database_id: process.env.NOTION_DB }, properties: props }); await ajouterBlocs(np.id, enfants); }
    else await ajouterBlocs(page.id, enfants);
    n.rempli++; console.log("contenu écrit", t.id);
  } catch (e) { erreurs.push(t.id); console.warn("  ÉCHEC", t.id, ":", e.message, "(relancez la commande pour reprendre)"); }
  if (erreurs.length) console.log(`${erreurs.length} fiche(s) en échec : ${erreurs.join(", ")}. Relancez la même commande : les fiches déjà faites sont sautées.`);
  if (ENVOYER) console.log(`Terminé : ${n.rempli} fiches remplies, ${n.cree} créées, ${n.garde} déjà remplies laissées telles quelles (--remplacer pour les réécrire).`);
  if (!ENVOYER) { fs.writeFileSync(path.join(OUT, `envoi-${ESPACE}.json`), JSON.stringify(envoi, null, 2)); console.log(`Simulation : ${envoi.length} fiches → data/notion/envoi-${ESPACE}.json (rien n'a été envoyé). Ajoutez --envoyer avec NOTION_TOKEN et NOTION_DB ou NOTION_PAGE.`); }
}
