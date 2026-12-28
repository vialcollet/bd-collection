// Exporte une collection bdovore vers docs/data.js (lecture seule).
// Usage : node sync.mjs   (identifiants lus dans .env, sinon demandés)
// API non officielle, d'après l'app mobile : https://github.com/jpouderoux/bdovore
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const ROOT = import.meta.dirname;
const BASE = process.env.BDOVORE_URL ?? 'https://www.bdovore.com';
const OUT = process.env.BDOVORE_OUT ?? path.join(ROOT, 'docs', 'data.js');
const CACHE = process.env.BDOVORE_CACHE ?? path.join(ROOT, '.cache.json');
const PAGE = 1000;
const CACHE_DAYS = 30;

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

function ask(label, hidden = false) {
  if (!process.stdin.isTTY) throw new Error('Identifiants absents : remplir .env, ou lancer le script dans un terminal.');
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(label, v => { rl.close(); if (hidden) console.log(); resolve(v); });
    if (hidden) rl._writeToOutput = () => {}; // n'affiche pas le mot de passe
  });
}

async function request(what, url, options = {}) {
  for (let attempt = 1; ; attempt++) {
    let res, text;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(90_000) });
      text = await res.text();
    } catch (e) {
      if (attempt < 3) { await new Promise(r => setTimeout(r, attempt * 1500)); continue; }
      throw new Error(`${what} : bdovore ne répond pas (${e.message})`);
    }
    if (res.status >= 500 && attempt < 3) { await new Promise(r => setTimeout(r, attempt * 1500)); continue; }
    try { return JSON.parse(text); }
    catch { throw new Error(`${what} : réponse inattendue de bdovore (HTTP ${res.status})`); }
  }
}

let token;
function get(data, params) {
  const q = new URLSearchParams({ data, ...(token && { API_TOKEN: token }), ...params });
  return request(data, `${BASE}/getjson?${q}`);
}

async function getAll(data, params, totalField, key) {
  const items = new Map();
  let total, received = 0;
  for (let page = 1; ; page++) {
    const json = await get(data, { ...params, page, length: PAGE });
    if (!Array.isArray(json?.data)) throw new Error(`${data} : format de réponse inconnu`);
    total ??= Number.parseInt(json[totalField]);
    received += json.data.length;
    const before = items.size;
    for (const it of json.data) items.set(key(it), it);
    if (items.size === before || (total >= 0 ? received >= total : json.data.length < PAGE)) break;
  }
  if (total >= 0 && received < total) console.warn(`  Attention, ${data} : ${received} reçus sur ${total} annoncés`);
  return [...items.values()];
}

const ENT = { amp: '&', quot: '"', lt: '<', gt: '>', nbsp: ' ', apos: "'" };
const plain = s => (s ?? '')
  .replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(#\d+|\w+);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(+e.slice(1)) : ENT[e] ?? m)
  .replace(/[ \t\r]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const person = s => !s || /^(<|aucun$)/i.test(s) ? null : s.split(', ').reverse().join(' ');
const label = s => !s || /^<.*>$/.test(s) ? null : s;
const num = v => Number(v) > 0 ? Number(v) : null;
const date = v => /^[12]\d{3}-\d\d-\d\d/.test(v ?? '') ? v.slice(0, 10) : null;

// Seuls ces champs sont publiés : ni prix d'achat, ni prêts, ni commentaires personnels.
const toAlbum = a => ({
  id: `${a.ID_TOME}-${a.ID_EDITION ?? 0}`, tome: Number(a.ID_TOME), serieId: Number(a.ID_SERIE),
  serie: a.NOM_SERIE ?? '', titre: a.TITRE_TOME ?? '', num: num(a.NUM_TOME),
  date: date(a.DATE_PARUTION_EDITION) ?? date(a.DTE_PARUTION), prix: num(a.PRIX_BDNET),
  couv: a.IMG_COUV || null, editeur: label(a.NOM_EDITEUR), ean: a.EAN_EDITION || a.ISBN_EDITION || null,
  auteurs: [...new Set([a.scpseudo, a.scapseudo, a.depseudo, a.deapseudo].map(person).filter(Boolean))],
  genre: a.NOM_GENRE ?? null, origine: a.ORIGINE ?? null, resume: plain(a.HISTOIRE_TOME) || null,
});
const toSerie = s => ({
  id: Number(s.ID_SERIE), nom: s.NOM_SERIE ?? '', couv: s.IMG_COUV_SERIE || null,
  statut: s.LIB_FLG_FINI_SERIE ?? null, tomes: num(s.NB_TOME),
  genre: s.NOM_GENRE ?? null, origine: s.ORIGINE ?? null,
});

// Complète les fiches à acheter dont l'API n'a pas donné le prix, la date ou la couverture.
async function complete(albums) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
  const now = Date.now();
  const todo = albums.filter(a => !a.prix || !a.date || !a.couv || !a.editeur);
  let next = 0, failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < todo.length) {
      const a = todo[next++];
      let hit = cache[a.id];
      if (!hit || now - hit.at > CACHE_DAYS * 864e5) {
        try {
          const list = await get('Album', { id_tome: a.tome, mode: 1 });
          hit = cache[a.id] = { at: now, album: list?.[0] ? toAlbum(list[0]) : null };
        } catch { failed++; continue; }
      }
      const known = hit.album;
      if (known?.tome === a.tome) for (const k in a) if (a[k] == null || a[k].length === 0) a[k] = known[k];
    }
  }));
  if (failed) console.warn(`  Attention : ${failed} fiches n'ont pas pu être complétées`);
  fs.writeFileSync(CACHE, JSON.stringify(cache));
}

async function main() {
  const user_login = process.env.BDOVORE_LOGIN || await ask('Pseudo bdovore : ');
  const user_password = process.env.BDOVORE_PASSWORD || await ask('Mot de passe : ', true);
  const auth = await request('Connexion', `${BASE}/auth/gettoken`, {
    method: 'POST', body: new URLSearchParams({ user_login, user_password }),
  });
  if (auth.Error || !auth.Token) throw new Error(auth.Error || 'Connexion refusée');
  token = auth.Token;
  console.log('Connecté. Lecture de la collection…');

  const albumKey = a => `${a.ID_TOME}-${a.ID_EDITION}`;
  const series = await getAll('Userserie', { mode: 2 }, 'nbserie', s => s.ID_SERIE);
  const all = await getAll('Useralbum', { mode: 2 }, 'nbTotal', albumKey);
  const wish = await getAll('Useralbum', { mode: 2, flg_achat: 'O' }, 'nbTotal', albumKey);
  const missing = await getAll('Albummanquant', { mode: 'all' }, 'nbmanquant', albumKey);

  // bdovore retire déjà les albums ignorés des manquants ; le marqueur des séries ignorées est dans Userserie.
  const excluded = new Set(series.filter(s => s.IS_EXCLU == 1).map(s => String(s.ID_SERIE)));
  const data = {
    maj: new Date().toISOString(),
    series: series.map(toSerie),
    albums: all.filter(a => a.FLG_ACHAT !== 'O').map(toAlbum),
    wishlist: wish.map(toAlbum),
    manquants: missing.filter(a => !excluded.has(String(a.ID_SERIE))).map(toAlbum),
  };
  if (!data.series.length && !data.albums.length && !data.wishlist.length)
    throw new Error('bdovore a renvoyé une collection vide : le site existant est conservé.');
  console.log('Complément des prix et dates…');
  await complete([...data.wishlist, ...data.manquants]);

  fs.writeFileSync(OUT, `window.BD = ${JSON.stringify(data)};\n`);
  console.log(`Terminé : ${data.series.length} séries, ${data.albums.length} albums, ` +
    `${data.manquants.length} à compléter, ${data.wishlist.length} en wishlist.`);
}

main().catch(e => { console.error(`Échec : ${e.message}`); process.exitCode = 1; });
