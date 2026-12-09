#!/usr/bin/env node
// Interface locale du suivi RGAA : http://127.0.0.1:4310
//   GET  /             interface (données recalculées au démarrage et après /api/refresh)
//   GET  /api/suivi    suivi enregistré (data/suivi.json)
//   PUT  /api/suivi    enregistre le suivi complet
//   GET  /api/recette  journal des décisions de recette (data/recette-historique.jsonl, une ligne par décision)
//   POST /api/recette  ajoute une décision au journal (jamais réécrit)
//   POST /api/refresh  retélécharge les rapports Ara puis recalcule
//   GET  /md/<espace>/<fichier>.md  briefs Markdown compacts (exports/, régénérés au démarrage et à chaque PUT /api/suivi)
//   POST /api/analyse  relit les mises en prod (gh) et le code de ../domifa, archive une analyse dans data/historique/
// Écoute uniquement sur 127.0.0.1 : rien n'est exposé sur le réseau.
import { createServer } from "node:http";
import { readFile, writeFile, rename, appendFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, buildData, refreshAra, renderHtml, summary } from "./lib/data.mjs";
import { writeMd } from "./lib/md.mjs";

const PORT = +(process.env.PORT || 4310);
const SUIVI = path.join(ROOT, "data/suivi.json");
const JOURNAL = path.join(ROOT, "data/recette-historique.jsonl");
let html = "", info = "", DATA = null;
// exports Markdown : régénérés à partir des données et du suivi courant (sans bloquer la réponse)
const mdRefresh = async () => { try { await writeMd(DATA, JSON.parse(await readFile(SUIVI, "utf8").catch(() => '{"items":{}}'))); } catch (e) { console.error("exports Markdown :", e.message); } };

async function rebuild() {
  const data = DATA = await buildData();
  html = await renderHtml(data);
  mdRefresh();
  info = summary(data);
  console.log(`[${new Date().toLocaleTimeString("fr-FR")}] données prêtes — ${info}`);
}
const readBody = req => new Promise((ok, ko) => { let b = ""; req.on("data", c => { b += c; if (b.length > 20e6) ko(new Error("trop gros")); }); req.on("end", () => ok(b)); req.on("error", ko); });
const send = (res, code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store" }); res.end(body); };

await rebuild();
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/" && req.method === "GET") return send(res, 200, html, "text/html; charset=utf-8");
    // fichiers importés d'Ara (captures, CSV, déclaration) : uniquement sous sources/ara/<id>/, sans remontée de dossier
    const m = url.pathname.match(/^\/sources\/ara\/([A-Za-z0-9_-]+)\/(images\/[A-Za-z0-9_-]+\.(?:png|jpe?g|gif|webp)|export\.csv|declaration\.json)$/);
    if (m && req.method === "GET") {
      const f = path.join(ROOT, "sources/ara", m[1], m[2]);
      const type = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".csv": "text/csv; charset=utf-8", ".json": "application/json; charset=utf-8" }[path.extname(f).toLowerCase()];
      return readFile(f).then(b => { res.writeHead(200, { "content-type": type, "cache-control": "max-age=86400" }); res.end(b); }, () => send(res, 404, '{"error":"introuvable"}'));
    }
    const md = url.pathname.match(/^\/md\/(?:(domifa|mon)\/)?((?:tickets\/)?[A-Za-z0-9._-]+\.md)$/);
    if (md && req.method === "GET") return readFile(path.join(ROOT, "exports", md[1] || "", md[2]), "utf8").then(b => send(res, 200, b, "text/markdown; charset=utf-8"), () => send(res, 404, '{"error":"introuvable"}'));
    if (url.pathname === "/api/suivi" && req.method === "GET")
      return send(res, 200, await readFile(SUIVI, "utf8").catch(() => '{"items":{}}'));
    if (url.pathname === "/api/suivi" && req.method === "PUT") {
      const body = await readBody(req);
      const obj = JSON.parse(body);
      if (typeof obj !== "object" || typeof obj.items !== "object") return send(res, 400, '{"error":"format attendu : {items:{}}"}');
      await writeFile(SUIVI + ".tmp", JSON.stringify(obj, null, 1));
      await rename(SUIVI + ".tmp", SUIVI);
      mdRefresh();
      return send(res, 200, '{"ok":true}');
    }
    if (url.pathname === "/api/recette" && req.method === "GET") {
      const t = await readFile(JOURNAL, "utf8").catch(() => "");
      return send(res, 200, JSON.stringify(t.split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)));
    }
    if (url.pathname === "/api/recette" && req.method === "POST") {
      const o = JSON.parse(await readBody(req));
      if (!o || typeof o.id !== "string" || !["", "cours", "ok", "ko"].includes(o.s)) return send(res, 400, '{"error":"format attendu : {id, s, who, note}"}');
      const e = { at: new Date().toISOString(), id: o.id, s: o.s, who: String(o.who || "").slice(0, 120), note: String(o.note || "").slice(0, 4000), tests: o.tests || {}, acc: o.acc || {} };
      await appendFile(JOURNAL, JSON.stringify(e) + "\n");
      return send(res, 200, JSON.stringify(e));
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
