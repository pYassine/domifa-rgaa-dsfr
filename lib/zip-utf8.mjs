// ZIP minimal sans dépendance, noms de fichiers en UTF-8 (NFC) avec le drapeau UTF-8 (bit 11) : les importeurs
// (Notion, Windows) lisent alors correctement les accents. Usage : zipDossier(dossierSource, fichierZip, { ajouter })
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib";
export function zipDossier(src, dest, { ajouter = false } = {}) {
  const entrees = ajouter && fs.existsSync(dest) ? lire(dest) : [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(src)) entrees.push({ nom: path.relative(src, f).split(path.sep).join("/").normalize("NFC"), data: fs.readFileSync(f) });
  const n = new Date(), DOS = (((n.getFullYear() - 1980) << 9 | (n.getMonth() + 1) << 5 | n.getDate()) << 16 | (n.getHours() << 11 | n.getMinutes() << 5 | (n.getSeconds() >> 1))) >>> 0;
  const locaux = [], centraux = []; let off = 0;
  for (const e of entrees) {
    const nom = Buffer.from(e.nom, "utf8"), crc = zlib.crc32(e.data), comp = zlib.deflateRawSync(e.data, { level: 9 });
    const [methode, corps] = comp.length < e.data.length ? [8, comp] : [0, e.data];
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(methode, 8);
    h.writeUInt32LE(DOS, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(corps.length, 18); h.writeUInt32LE(e.data.length, 22); h.writeUInt16LE(nom.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x031e, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(methode, 10);
    c.writeUInt32LE(DOS, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(corps.length, 20); c.writeUInt32LE(e.data.length, 24); c.writeUInt16LE(nom.length, 28);
    c.writeUInt32LE((0o100644 << 16) >>> 0, 38); c.writeUInt32LE(off, 42);
    locaux.push(h, nom, corps); centraux.push(c, nom); off += 30 + nom.length + corps.length;
  }
  const cd = Buffer.concat(centraux), fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entrees.length, 8); fin.writeUInt16LE(entrees.length, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(off, 16);
  fs.writeFileSync(dest, Buffer.concat([...locaux, cd, fin]));
  return entrees.length;
}
// relit un ZIP écrit par zipDossier (pour y ajouter un second dossier)
function lire(f) {
  const b = fs.readFileSync(f), out = []; let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) { const m = b.readUInt16LE(i + 8), cs = b.readUInt32LE(i + 18), n = b.readUInt16LE(i + 26), x = b.readUInt16LE(i + 28);
    const nom = b.slice(i + 30, i + 30 + n).toString("utf8"), d = b.slice(i + 30 + n + x, i + 30 + n + x + cs);
    out.push({ nom, data: m === 8 ? zlib.inflateRawSync(d) : d }); i += 30 + n + x + cs; }
  return out;
}
