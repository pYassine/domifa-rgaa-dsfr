#!/usr/bin/env node
// Interface locale du suivi RGAA : http://127.0.0.1:4310
//   GET  /             interface (la page charge ensuite /data.json et /api/suivi derrière un écran de chargement)
//   GET  /data.json    audits, tickets, chantiers (recalculés au démarrage et après /api/refresh)
//   GET  /api/suivi    suivi de l'équipe, journal de recette compris (data/suivi.json)
//   PUT  /api/suivi    enregistre le suivi complet (le journal n'est pas touché)
//   GET  /api/recette  journal des notes de recette (section « recette » de data/suivi.json)
//   POST /api/recette  ajoute une note au journal (jamais réécrit)
//   POST /api/grist    synchronise data/suivi.json avec Grist (aussi fait au démarrage et après chaque enregistrement)
//   POST /api/refresh  retélécharge les rapports Ara puis recalcule
//   GET  /md/<espace>/<fichier>.md  briefs Markdown compacts (exports/, régénérés au démarrage et à chaque PUT /api/suivi)
//   POST /api/analyse  relit les mises en prod (gh, glab) et le code de ../domifa-pic, archive une analyse dans data/historique/
// Écoute uniquement sur 127.0.0.1 : rien n'est exposé sur le réseau.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, buildData, refreshAra, renderHtml, summary } from "./lib/data.mjs";
import { lireSuivi, ecrireSuivi, verrou, depuisInterface } from "./lib/suivi.mjs";
import { gristConfigure, syncGrist } from "./lib/grist.mjs";
import { writeMd } from "./lib/md.mjs";

const PORT = +(process.env.PORT || 4310);
let html = "", dataJson = "", info = "", DATA = null;
// exports Markdown : régénérés à partir des données et du suivi courant (sans bloquer la réponse)
const mdRefresh = async () => { try { await writeMd(DATA, await lireSuivi()); } catch (e) { console.error("exports Markdown :", e.message); } };

// Grist : synchronisation au démarrage, puis quelques secondes après chaque enregistrement
let gristTimer = null, gristEtat = gristConfigure() ? "en attente" : "non configuré";
const gristSync = async () => {
  try { const n = await syncGrist(); gristEtat = `synchronisé le ${new Date().toLocaleString("fr-FR")}`; console.log("Grist :", n); return n; }
  catch (e) { gristEtat = "échec : " + e.message; console.error("Grist :", e.message); throw e; }
};
const gristPlus = () => { if (!gristConfigure()) return; clearTimeout(gristTimer); gristTimer = setTimeout(() => gristSync().catch(() => {}), 3000); };

async function rebuild() {
  const data = DATA = await buildData();
  html = await renderHtml();
  dataJson = JSON.stringify(data);
  mdRefresh();
  info = summary(data);
  console.log(`[${new Date().toLocaleTimeString("fr-FR")}] données prêtes — ${info}`);
}
const readBody = req => new Promise((ok, ko) => { let b = ""; req.on("data", c => { b += c; if (b.length > 20e6) ko(new Error("trop gros")); }); req.on("end", () => ok(b)); req.on("error", ko); });
const send = (res, code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store" }); res.end(body); };

if (gristConfigure()) await gristSync().catch(() => console.error("Grist injoignable : on part du fichier local"));
await rebuild();
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/" && req.method === "GET") return send(res, 200, html, "text/html; charset=utf-8");
    if (url.pathname === "/data.json" && req.method === "GET") return send(res, 200, dataJson);
    // fichiers importés d'Ara (captures, CSV, déclaration) : uniquement sous sources/ara/<id>/, sans remontée de dossier
    const m = url.pathname.match(/^\/sources\/ara\/([A-Za-z0-9_-]+)\/(images\/[A-Za-z0-9_-]+\.(?:png|jpe?g|gif|webp)|export\.csv|declaration\.json)$/);
    if (m && req.method === "GET") {
      const f = path.join(ROOT, "sources/ara", m[1], m[2]);
      const type = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".csv": "text/csv; charset=utf-8", ".json": "application/json; charset=utf-8" }[path.extname(f).toLowerCase()];
      return readFile(f).then(b => { res.writeHead(200, { "content-type": type, "cache-control": "max-age=86400" }); res.end(b); }, () => send(res, 404, '{"error":"introuvable"}'));
    }
    const md = url.pathname.match(/^\/md\/(?:(domifa|mon)\/)?((?:tickets\/)?[A-Za-z0-9._-]+\.md)$/);
    if (md && req.method === "GET") return readFile(path.join(ROOT, "exports", md[1] || "", md[2]), "utf8").then(b => send(res, 200, b, "text/markdown; charset=utf-8"), () => send(res, 404, '{"error":"introuvable"}'));
    if (url.pathname === "/api/suivi" && req.method === "GET") return send(res, 200, JSON.stringify({ ...(await lireSuivi()), gristEtat }));
    if (url.pathname === "/api/suivi" && req.method === "PUT") {
      const obj = JSON.parse(await readBody(req));
      if (!obj || typeof obj !== "object" || typeof obj.items !== "object") return send(res, 400, '{"error":"format attendu : {items:{}}"}');
      delete obj.gristEtat;
      await verrou(async () => ecrireSuivi(depuisInterface(await lireSuivi(), obj)));
      mdRefresh(); gristPlus();
      return send(res, 200, '{"ok":true}');
    }
    if (url.pathname === "/api/recette" && req.method === "GET") return send(res, 200, JSON.stringify((await lireSuivi()).recette));
    if (url.pathname === "/api/recette" && req.method === "POST") {
      const o = JSON.parse(await readBody(req));
      if (!o || typeof o.id !== "string" || !["", "cours", "ok", "ko"].includes(o.s)) return send(res, 400, '{"error":"format attendu : {id, s, who, note}"}');
      const e = { at: new Date().toISOString(), id: o.id, s: o.s, who: String(o.who || "").slice(0, 120), note: String(o.note || "").slice(0, 4000), tests: o.tests || {}, acc: o.acc || {} };
      await verrou(async () => { const S = await lireSuivi(); S.recette.push(e); await ecrireSuivi(S); });
      gristPlus();
      return send(res, 200, JSON.stringify(e));
    }
    if (url.pathname === "/api/signalement" && req.method === "POST") {
      const o = JSON.parse(await readBody(req)), t = (x, n) => String(x || "").trim().slice(0, n);
      if (!o || !["domifa", "mon"].includes(o.sp) || !t(o.titre, 200)) return send(res, 400, '{"error":"format attendu : {sp, titre, page, crit, desc, who}"}');
      const e = { at: new Date().toISOString(), sp: o.sp, titre: t(o.titre, 200), page: t(o.page, 300), crit: /^\d{1,2}\.\d{1,2}$/.test(o.crit) ? o.crit : "", desc: t(o.desc, 5000), who: t(o.who, 80) };
      await verrou(async () => { const S = await lireSuivi(); S.signalements.push(e); await ecrireSuivi(S); });
      gristPlus();
      return send(res, 200, JSON.stringify(e));
    }
    if (url.pathname === "/api/grist" && req.method === "POST") {
      if (!gristConfigure()) return send(res, 400, JSON.stringify({ error: "Grist non configuré : définir GRIST_DOC_ID et GRIST_API_KEY dans .env puis relancer npm start" }));
      clearTimeout(gristTimer);
      return send(res, 200, JSON.stringify({ ok: true, ...(await gristSync()), gristEtat }));
    }
    if (url.pathname === "/api/refresh" && req.method === "POST") {
      const r = await refreshAra();
      await rebuild();
      return send(res, 200, JSON.stringify({ ok: true, ara: r, info }));
    }
    if (url.pathname === "/api/analyse" && req.method === "POST") {
      const { analyse } = await import("./lib/analyse.mjs");
      const { buildData } = await import("./lib/data.mjs");
      const r = await analyse(await buildData(), { label: `Analyse sur la prod (lancée depuis l'interface)` });
      await rebuild();
      return send(res, 200, JSON.stringify({ ok: true, ref: r.ref, counts: r.counts }));
    }
    send(res, 404, '{"error":"introuvable"}');
  } catch (e) {
    console.error(e);
    send(res, 500, JSON.stringify({ error: String(e.message || e) }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Interface RGAA : http://127.0.0.1:${PORT}`));
