import { findIngredients, findSteps, findServings, scaleLine, hasMeasure } from './ingredients.js';
const $ = s => document.querySelector(s);
const DEFAULT_CATS = ['Salé','Sucré','Pains','Petit-déj','Apéro','Entrées & salades','Soupes','Plats','Desserts','Goûters','Sauces','Fromages végétaux','Boissons'];
// La première version mettait un emoji devant ces noms ; ceux créés à la main ne changent pas.
const plain = name => { const n = name.replace(/^\p{Extended_Pictographic}\uFE0F? /u, ''); return DEFAULT_CATS.includes(n) ? n : name; };
const uid = () => crypto.randomUUID();

/* ---------- Stockage sur l'iPhone (IndexedDB) ---------- */
const dbp = new Promise((ok, ko) => {
  const r = indexedDB.open('livre-vegan', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('recipes', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
});
// Une écriture n'est confirmée qu'à la fin de la transaction.
async function tx(stores, mode, fn) {
  const t = (await dbp).transaction(stores, mode);
  return new Promise((ok, ko) => {
    const req = fn(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => ko(t.error || new Error('Écriture impossible'));
  });
}
// Safari refuse parfois les Blob dans IndexedDB : on range les octets bruts.
const pack = async r => ({ ...r, photo: r.photo ? { type: r.photo.type, bytes: await r.photo.arrayBuffer() } : null });
const unpack = r => ({ ...r, photo: r.photo ? new Blob([r.photo.bytes], { type: r.photo.type }) : null });
const putRecipe = async r => { const row = await pack(r); return tx('recipes', 'readwrite', t => t.objectStore('recipes').put(row)); };
const kvSet = (k, v) => tx('kv', 'readwrite', t => t.objectStore('kv').put(v, k));
const kvGet = k => tx('kv', 'readonly', t => t.objectStore('kv').get(k));

let recipes = [], cats = [], filters = new Set(), wake = null, lastBackup = 0, snooze = 0, shop = [], tab = '';

/* ---------- Petits outils ---------- */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else if (v !== null && v !== undefined) e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#i-' + name); s.append(u); return s;
}
const norm = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/g, 'oe').toLowerCase();
const lines = s => (s || '').split('\n').map(x => x.trim()).filter(Boolean);
const catNames = r => cats.filter(c => r.cats.includes(c.id)).map(c => c.name);
const urls = new Map();
function photoUrl(r) {
  const old = urls.get(r.id);
  if (old?.blob === r.photo) return old.url;
  if (old) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(r.photo);
  urls.set(r.id, { blob: r.photo, url }); return url;
}
const safeLink = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const fail = e => { console.error(e); alert('Ça n’a pas pu être enregistré. ' + (e?.name === 'QuotaExceededError' ? 'Il n’y a plus assez de place sur l’iPhone.' : 'Réessaie dans un instant.')); };

/* ---------- Accueil ---------- */
function toggleFilter(id) { filters.has(id) ? filters.delete(id) : filters.add(id); renderHome(); }
// Rappel : des recettes ne sont dans aucune copie, et il y en a plusieurs ou la copie a plus de deux semaines.
const DAY = 864e5;
function renderReminder() {
  const todo = recipes.filter(r => (r.updated || r.created) > lastBackup), n = todo.length;
  const since = lastBackup || Math.min(...todo.map(r => r.created));
  const due = n > 0 && Date.now() > snooze && (n >= 5 || Date.now() - since > 14 * DAY);
  $('#remind').hidden = !due;
  if (due) $('#remind-text').textContent = `${n} recette${n > 1 ? 's ne sont' : ' n’est'} pas encore dans ta sauvegarde. Garde une copie dans iCloud Drive pour ne rien perdre.`;
}
function renderHome() {
  const redo = tab === 'refaire', base = redo ? recipes.filter(r => r.redo) : recipes;
  $('#home-title').textContent = redo ? 'À refaire' : 'Mon livre vegan';
  $('#open-settings').hidden = $('#add').hidden = redo;
  renderReminder(); if (redo) $('#remind').hidden = true;
  const box = $('#chips'), x = box.scrollLeft;
  const used = id => base.filter(r => r.cats.includes(id)).length;
  const chip = (id, label, show) => (show || filters.has(id)) && h('button', { type: 'button', className: 'chip', 'aria-pressed': String(filters.has(id)), onclick: () => toggleFilter(id) }, label);
  box.replaceChildren(
    h('button', { type: 'button', className: 'chip', 'aria-pressed': String(!filters.size), onclick: () => { filters.clear(); renderHome(); } }, 'Tout'),
    ...[chip('fav', 'Favoris', base.some(r => r.fav)), chip('todo', 'À tester', base.some(r => !r.tested)),
      ...cats.map(c => chip(c.id, c.name, used(c.id)))].filter(Boolean));
  box.hidden = $('#search').hidden = !base.length;
  box.scrollLeft = x;

  const words = norm($('#search').value).split(/\s+/).filter(Boolean);
  const list = base.filter(r => {
    for (const f of filters) if (f === 'fav' ? !r.fav : f === 'todo' ? r.tested : !r.cats.includes(f)) return false;
    if (!words.length) return true;
    const hay = norm([r.title, r.desc, r.ing, r.steps, r.notes, ...catNames(r)].join(' '));
    return words.every(w => hay.includes(w));
  }).sort((a, b) => b.created - a.created);

  $('#count').textContent = base.length ? `${list.length} recette${list.length > 1 ? 's' : ''}` : '';
  $('#grid').replaceChildren(...(list.length ? list.map(card) : [base.length
    ? h('div', { className: 'empty' }, h('h2', {}, 'Aucune recette ici'), h('p', {}, 'Aucune ne correspond à tous ces critères.'),
        h('button', { type: 'button', onclick: () => { filters.clear(); $('#search').value = ''; renderHome(); } }, 'Tout afficher'))
    : redo ? h('div', { className: 'empty' }, h('h2', {}, 'Rien à refaire pour l’instant'), h('p', {}, 'Quand une recette t’a plu, ouvre-la et touche « À refaire ». Tu la retrouveras ici.'))
    : h('div', { className: 'empty' }, h('h2', {}, 'Ta première recette'), h('p', {}, 'Sur Instagram, touche Partager puis « Copier le lien ». Reviens ici et touche le bouton +.'))]));
}
function card(r) {
  return h('a', { className: 'card', href: '#/r/' + r.id },
    h('div', { className: 'shot' }, r.photo ? h('img', { src: photoUrl(r), alt: '', loading: 'lazy' }) : icon('leaf', 'leaf'), r.fav && icon('heart', 'fav')),
    h('h2', {}, r.title),
    h('p', {}, r.time || catNames(r)[0] || ''));
}

/* ---------- Portions ---------- */
let portion = { id: '', k: 1 };
const factor = r => portion.id === r.id ? portion.k : 1;
function servings(r) {
  const m = (r.serv || '').match(/(\d+)(?:\s*(?:à|-|–|ou)\s*\d+)?\s*(.*)/);
  return m && +m[1] ? { base: +m[1], unit: m[2] || 'portions' } : null;
}
function portionLabel(r) {
  const s = servings(r), k = factor(r); if (!s) return '× ' + String(k).replace('.', ',');
  const n = Math.round(s.base * k); return n + ' ' + (n === 1 ? s.unit.replace(/s$/, '') : s.unit.replace(/^(personne|portion|part)$/, '$1s'));
}
function portionBar(r) {
  const label = h('span', { role: 'status' }, portionLabel(r)), note = h('p', { className: 'hint' }, 'Les quantités écrites dans les étapes ne changent pas.');
  const minus = h('button', { type: 'button', className: 'icon', 'aria-label': 'Moins de portions', onclick: () => step(-1) }, '−');
  const plus = h('button', { type: 'button', className: 'icon', 'aria-label': 'Plus de portions', onclick: () => step(1) }, '+');
  const s = servings(r), sync = () => {
    const k = factor(r); label.textContent = portionLabel(r);
    minus.disabled = s ? Math.round(s.base * k) <= 1 : k <= .5; plus.disabled = s ? s.base * k >= 99 : k >= 10;
    note.hidden = k === 1 || !lines(r.steps).some(hasMeasure);
    document.querySelectorAll('#detail .ing span').forEach((e, i) => { e.textContent = scaleLine(lines(r.ing)[i], k); });
  };
  function step(d) { const k = factor(r); portion = { id: r.id, k: s ? (Math.round(s.base * k) + d) / s.base : k + d / 2 }; sync(); }
  sync();
  return [h('div', { className: 'portions', role: 'group', 'aria-label': 'Portions' }, minus, label, plus), note];
}

/* ---------- Fiche recette ---------- */
function renderDetail(r) {
  const section = (t, ...body) => h('section', {}, h('h2', {}, t), body);
  const flag = async (key) => { const n = { ...r, [key]: !r[key] }; try { await putRecipe(n); replace(n); renderDetail(n); } catch (e) { fail(e); } };
  const ing = lines(r.ing), steps = lines(r.steps), link = safeLink(r.url);
  $('#detail').replaceChildren(
    h('div', { className: 'hero' + (r.photo ? '' : ' none') },
      r.photo ? h('img', { src: photoUrl(r), alt: r.title }) : icon('leaf', 'leaf'),
      h('nav', {},
        h('button', { type: 'button', className: 'icon', 'aria-label': 'Retour aux recettes', onclick: goBack }, icon('back')),
        h('button', { type: 'button', className: 'icon', 'aria-label': 'Favori', 'aria-pressed': String(!!r.fav), onclick: () => flag('fav') }, icon('heart')),
        h('button', { type: 'button', onclick: () => openForm(r) }, 'Modifier'))),
    h('div', { className: 'content' },
      h('h1', {}, r.title),
      h('p', { className: 'meta' }, [r.time, r.serv, ...catNames(r)].filter(Boolean).join(', ')),
      h('div', { className: 'wrap' },
        link && h('a', { className: 'link', href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Voir la vidéo'),
        h('button', { type: 'button', onclick: () => openIngredients(r) }, 'Ajouter à la liste de courses'),
        h('button', { type: 'button', className: 'chip', 'aria-pressed': String(!!r.redo), onclick: () => flag('redo') }, 'À refaire'),
        h('button', { type: 'button', onclick: () => flag('tested') }, r.tested ? '✓ Testée' : 'Marquer testée'),
        'wakeLock' in navigator && h('button', { type: 'button', id: 'wake', 'aria-pressed': String(!!wake), onclick: toggleWake }, wakeLabel())),
      r.desc && !ing.length && !steps.length && section('Description', h('p', { className: 'prose' }, r.desc),
        (findIngredients(r.desc).length > 0 || findSteps(r.desc).length > 0) && h('p', {}, h('button', { type: 'button', onclick: () => openForm(r, true) }, 'Ranger les ingrédients et les étapes'))),
      ing.length > 0 && section('Ingrédients', portionBar(r), h('ul', { className: 'ing' }, ing.map(i => h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, scaleLine(i, factor(r)))))))),
      steps.length > 0 && section('Étapes', h('ol', { className: 'steps' }, steps.map(s => h('li', {}, s.replace(/^\d+\s*[.)-]\s+/, ''))))),
      r.notes && section('Mes notes', h('p', { className: 'prose' }, r.notes)),
      r.desc && (ing.length > 0 || steps.length > 0) && h('details', {}, h('summary', {}, 'Description', icon('plus')), h('p', { className: 'prose' }, r.desc)),
      h('div', { className: 'actions' }, h('button', { type: 'button', className: 'danger', onclick: () => remove(r) }, 'Supprimer la recette'))));
}
const replace = r => { const i = recipes.findIndex(x => x.id === r.id); i < 0 ? recipes.push(r) : recipes[i] = r; };
async function remove(r) {
  if (!confirm(`Supprimer « ${r.title} » ? Tu ne pourras pas la récupérer.`)) return;
  try { await tx('recipes', 'readwrite', t => t.objectStore('recipes').delete(r.id)); } catch (e) { return fail(e); }
  recipes = recipes.filter(x => x.id !== r.id); goBack();
}
const wakeLabel = () => wake ? 'Écran gardé allumé' : 'Garder l’écran allumé';
async function toggleWake() {
  try {
    if (wake) await wake.release();
    else { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; showWake(); }); }
  } catch { alert('L’iPhone refuse de garder l’écran allumé, souvent à cause du mode économie d’énergie.'); }
  showWake();
}
function showWake() { const b = $('#wake'); if (b) { b.textContent = wakeLabel(); b.setAttribute('aria-pressed', String(!!wake)); } }

/* ---------- Navigation ---------- */
let shown = '';
const scrolls = {}, goBack = () => { location.hash = '#/' + tab; };
function route() {
  const id = location.hash.match(/^#\/r\/(.+)/)?.[1], r = id && recipes.find(x => x.id === id);
  if (r) {
    if (shown === 'list') scrolls[tab] = scrollY;
    if (portion.id !== r.id) portion = { id: r.id, k: 1 };
    shown = 'detail'; renderDetail(r); $('#home').hidden = $('#shop').hidden = $('#tabs').hidden = true; $('#detail').hidden = false; scrollTo(0, 0);
  } else {
    wake?.release();
    if (shown === 'list') scrolls[tab] = scrollY;
    const next = location.hash.match(/^#\/(refaire|courses)$/)?.[1] || '';
    if (next !== tab) { filters.clear(); $('#search').value = ''; }
    tab = next; shown = 'list';
    for (const a of document.querySelectorAll('#tabs a')) a.getAttribute('href') === '#/' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    tab === 'courses' ? renderShop() : renderHome();
    $('#home').hidden = tab === 'courses'; $('#shop').hidden = tab !== 'courses'; $('#detail').hidden = true; $('#tabs').hidden = false;
    scrollTo(0, scrolls[tab] || 0);
  }
}

/* ---------- Liste de courses ---------- */
async function saveShop(next) {
  const old = shop; shop = next; renderShop();
  try { await kvSet('shop', next); return true; } catch (e) { shop = old; renderShop(); fail(e); return false; }
}
function shopBadge() { const n = shop.filter(i => !i.done).length; $('#shop-count').textContent = n ? ` (${n})` : ''; }
function renderShop() {
  shopBadge();
  const groups = new Map();
  for (const i of shop) { const k = i.rid || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
  const row = i => h('li', { className: 'item' },
    h('label', {}, h('input', { type: 'checkbox', checked: i.done, onchange: () => saveShop(shop.map(x => x.id === i.id ? { ...x, done: !x.done } : x)) }), h('span', {}, i.text)),
    h('button', { type: 'button', className: 'icon', 'aria-label': 'Retirer ' + i.text, onclick: () => saveShop(shop.filter(x => x.id !== i.id)) }, icon('plus')));
  $('#shop-list').replaceChildren(...(shop.length ? [...groups].map(([rid, items]) => h('section', {},
      h('h2', {}, rid && recipes.some(r => r.id === rid) ? h('a', { href: '#/r/' + rid }, items[0].from) : items[0].from || 'Autres articles'),
      h('ul', { className: 'ing' }, items.map(row))))
    : [h('div', { className: 'empty' }, h('h2', {}, 'Ta liste est vide'), h('p', {}, 'Ouvre une recette et touche « Ajouter à la liste de courses », ou écris un article ci-dessus.'))]));
  $('#shop-clear').hidden = !shop.some(i => i.done);
}
let ingFor = null;
function ingRow(text = '', src = '') {
  return h('li', { 'data-src': src },
    h('label', { className: 'tick' }, h('input', { type: 'checkbox', checked: true, 'aria-label': 'Prendre cette ligne' })),
    h('input', { type: 'text', value: text, maxLength: 120, 'aria-label': 'Ingrédient', autocomplete: 'off' }));
}
function openIngredients(r) {
  ingFor = r; const k = factor(r), own = lines(r.ing), found = own.length ? own : findIngredients(r.desc);
  $('#ing-hint').textContent = own.length ? (k === 1 ? '' : 'Quantités pour ' + portionLabel(r) + '. ') + 'Décoche ce que tu as déjà.'
    : found.length ? 'Trouvés dans la description. Vérifie-les, corrige si besoin et décoche ce que tu as déjà.'
    : r.desc ? 'Je n’ai pas trouvé d’ingrédients dans la description. Écris-les ici.' : 'Cette recette n’a pas de description. Écris les ingrédients ici.';
  $('#ing-err').textContent = '';
  $('#ing-rows').replaceChildren(...(found.length ? found.map(i => ingRow(scaleLine(i, k), i)) : [ingRow(), ingRow(), ingRow()]));
  $('#ing-dlg').showModal(); $('#ing-dlg').scrollTop = 0;
}
async function addIngredients(e) {
  e.preventDefault();
  const r = ingFor, texts = [...document.querySelectorAll('#ing-rows li')].filter(l => l.querySelector('[type=checkbox]').checked).map(l => { const text = l.querySelector('[type=text]').value.trim(); return { text, src: l.dataset.src || text }; }).filter(x => x.text);
  if (!texts.length) { $('#ing-err').textContent = 'Coche ou écris au moins un ingrédient.'; return; }
  // Un ingrédient de cette recette encore à acheter est mis à jour, pas ajouté deux fois.
  const next = [...shop];
  for (const { text, src } of texts) {
    const at = next.findIndex(i => i.rid === r.id && !i.done && (i.src || i.text) === src);
    if (at < 0) next.push({ id: uid(), text, src, done: false, rid: r.id, from: r.title }); else next[at] = { ...next[at], text, src };
  }
  if (!await saveShop(next)) return;
  $('#ing-dlg').close(); location.hash = '#/courses';
}

/* ---------- Récupération depuis le lien ---------- */
const timed = (u, ms = 20000) => fetch(u, { signal: AbortSignal.timeout(ms), referrerPolicy: 'no-referrer' });
const igCode = u => /instagram\.com/.test(u) && !/\/share\//.test(u) ? u.match(/\/(?:p|reels?|tv)\/([\w-]+)/)?.[1] : null;
async function image(url) {
  const r = await timed('https://images.weserv.nl/?w=1080&we&output=jpg&q=82&url=' + encodeURIComponent(url));
  const b = await r.blob();
  if (!r.ok || !b.type.startsWith('image/')) throw new Error('image');
  return b;
}
const media = code => image(`https://www.instagram.com/p/${code}/media/?size=l`);
async function preview(url) {
  const r = await timed('https://api.microlink.io/?url=' + encodeURIComponent(url));
  const j = await r.json(); if (!r.ok || j.status !== 'success') throw new Error('preview');
  return j.data;
}
export function cleanCaption(s = '') {
  s = s.trim();
  const m = s.match(/^[^:]*?(?:likes?|comments?|J’aime|commentaires?)[^:]*?:\s*["“«]\s*([\s\S]*)$/i) || s.match(/^[^:\n]* (?:on|sur) Instagram\s*:\s*["“«]\s*([\s\S]*)$/i);
  if (m) return m[1].replace(/\s*["”»]\.?\s*$/, '').trim();
  return /^[\d.,KMk]+ (likes|followers)/.test(s) ? '' : s;
}
export function titleFrom(caption) {
  let t = (caption.split('\n').find(l => /\p{L}{3}/u.test(l)) || '').replace(/#[\p{L}\p{N}_]+/gu, '').replace(/@/g, '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();
  const s = t.match(/^(.{8,70}?)(?:[.!?:]\s|\s[-–—|]\s)/u); if (s) t = s[1];
  if (t.length > 70) t = t.slice(0, 70).replace(/\s\S*$/, '') + '…';
  return t.replace(/[\s:!.,-]+$/, '');
}

/* ---------- Formulaire ---------- */
let edit = null, photo = null, manual = false, seq = 0, pending = null, lastUrl = '', start = '', previewUrl = '';
const F = { url: '#f-url', title: '#f-name', desc: '#f-desc', ing: '#f-ing', steps: '#f-steps', time: '#f-time', serv: '#f-serv', notes: '#f-notes' };
const picked = () => [...document.querySelectorAll('#f-cats [aria-pressed=true]')].map(b => b.dataset.id);
const snapshot = () => JSON.stringify([...Object.values(F).map(s => $(s).value), picked()]);
let startPhoto = null;

// Remplit uniquement les champs vides ; la description n'est jamais modifiée.
function sortCaption() {
  const text = $('#f-desc').value, got = [];
  const fill = (key, v, name) => { if (v && !$(F[key]).value.trim()) { $(F[key]).value = v; if (name) got.push(name); } };
  const ing = findIngredients(text), steps = findSteps(text);
  fill('ing', ing.join('\n'), `${ing.length} ingrédient${ing.length > 1 ? 's' : ''}`);
  fill('steps', steps.join('\n'), `${steps.length} étape${steps.length > 1 ? 's' : ''}`);
  fill('serv', findServings(text));
  if (got.length) { $('#f-more').open = true; sortMsg(`${got.join(' et ')} : vérifie-les ci-dessous.`); }
  return got.length > 0;
}
const sortMsg = t => { $('#f-sort-msg').textContent = t; };
const untouched = () => !$('#f-ing').value.trim() && !$('#f-steps').value.trim();
function openForm(r, sort) {
  edit = r || null; seq++; pending = null; manual = false;
  $('#form-title').textContent = r ? 'Modifier' : 'Nouvelle recette';
  for (const [k, s] of Object.entries(F)) $(s).value = r?.[k] || '';
  lastUrl = r?.url || '';
  const on = r ? r.cats : [...filters].filter(f => cats.some(c => c.id === f));
  $('#f-cats').replaceChildren(...cats.map(c => h('button', { type: 'button', className: 'chip', 'data-id': c.id, 'aria-pressed': String(on.includes(c.id)),
    onclick: e => { const b = e.currentTarget; b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); } }, c.name)));
  setPhoto(startPhoto = r?.photo || null); nameError(false); saving(false);
  status(r ? '' : 'Colle un lien Instagram : l’image et la légende se remplissent toutes seules.');
  $('#f-more').open = !!(r && (r.ing || r.steps || r.time || r.serv || r.notes));
  start = snapshot(); sortMsg(''); $('#form-dlg').showModal(); $('#form-dlg').scrollTop = 0;
  if (sort && sortCaption()) $('#f-sort').scrollIntoView();
}
const status = t => { $('#f-status').textContent = t; };
const saving = on => { $('#form-save').disabled = on; $('#form-save').textContent = on ? 'Un instant…' : 'Enregistrer'; };
function nameError(on) { $('#f-name-err').hidden = !on; $('#f-name').setAttribute('aria-invalid', String(on)); }
function setPhoto(b) {
  photo = b; if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = b ? URL.createObjectURL(b) : '';
  $('#f-preview').className = '';
  $('#f-preview').replaceChildren(b ? h('img', { src: previewUrl, alt: 'Image de la recette' }) : icon('leaf', 'leaf'));
  $('#f-nophoto').hidden = !b;
}
function closeForm() {
  if ((snapshot() !== start || photo !== startPhoto) && !confirm('Quitter sans enregistrer ? Ce que tu as écrit sera perdu.')) return;
  seq++; $('#form-dlg').close();
}
function lookup(force) {
  const raw = $('#f-url').value.trim(), url = safeLink(raw.match(/https?:\/\/\S+/)?.[0] || (/^(www\.)?instagram\.com\//.test(raw) ? 'https://' + raw : ''));
  if (!url) { if (raw || force) status('Ce lien n’est pas complet. Il doit commencer par https://'); return; }
  if (url !== raw) $('#f-url').value = url;
  if (!force && url === lastUrl) return;
  lastUrl = url; if (force) manual = false;
  const me = ++seq, live = () => me === seq;
  status('Je récupère l’image et la légende…'); $('#f-preview').classList.add('loading');
  const code = igCode(url), info = preview(url);
  const img = (async () => {
    if (code) try { return await media(code); } catch { /* on tente l'autre voie */ }
    const d = await info, c2 = igCode(d.url || '');
    if (!code && c2) try { return await media(c2); } catch { /* idem */ }
    if (!d.image?.url) throw new Error('image'); return image(d.image.url);
  })();
  const gotImg = img.then(b => { if (live() && !manual) setPhoto(b); return true; }, () => false);
  const gotText = info.then(d => {
    const cap = cleanCaption(d.description || '');
    if (!live() || !cap) return false;
    if (!$('#f-desc').value.trim()) { $('#f-desc').value = cap; if (untouched()) sortCaption(); }
    if (!$('#f-name').value.trim()) { $('#f-name').value = titleFrom(igCode(url) || /instagram/.test(url) ? cap : d.title || cap); if ($('#f-name').value) nameError(false); }
    return true;
  }).catch(() => false);
  pending = gotImg;
  Promise.all([gotImg, gotText]).then(([i, t]) => {
    if (!live()) return;
    $('#f-preview').classList.remove('loading'); pending = null;
    status(!navigator.onLine && !i ? 'Tu es hors ligne. Enregistre la recette, puis récupère l’image plus tard avec « Modifier ».'
      : i && t ? 'Image et légende récupérées. Vérifie le titre.'
      : i ? 'Image récupérée. La légende n’est pas disponible : copie-la depuis Instagram si tu la veux.'
      : t ? 'Légende récupérée, mais pas l’image. Choisis une photo ou une capture d’écran.'
      : 'Instagram ne donne rien pour ce lien (compte privé ou blocage temporaire). Choisis une capture d’écran à la place.');
  });
}
async function shrink(file) {
  const src = URL.createObjectURL(file);
  try {
    const i = new Image(); i.src = src; await i.decode();
    const k = Math.min(1, 1440 / Math.max(i.naturalWidth, i.naturalHeight));
    const c = h('canvas', { width: Math.round(i.naturalWidth * k), height: Math.round(i.naturalHeight * k) });
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    return await new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error('photo')), 'image/jpeg', .84));
  } finally { URL.revokeObjectURL(src); }
}
async function save(e) {
  e.preventDefault();
  if ($('#form-save').disabled) return;
  if (!$('#f-name').value.trim()) { nameError(true); $('#f-name').focus(); return; }
  saving(true);
  if (pending) { const me = seq; await pending; if (me !== seq) return saving(false); }
  const r = { created: Date.now(), fav: false, tested: false, redo: false, ...edit, id: edit?.id || uid(), cats: picked(), photo, updated: Date.now() };
  for (const [k, s] of Object.entries(F)) r[k] = $(s).value.trim();
  try { await putRecipe(r); } catch (err) { saving(false); return fail(err); }
  replace(r); seq++; $('#form-dlg').close(); saving(false);
  navigator.storage?.persist?.().catch(() => {});
  if (location.hash === '#/r/' + r.id) route(); else location.hash = '#/r/' + r.id;
}

/* ---------- Réglages : catégories et sauvegarde ---------- */
const saveCats = async next => { try { await kvSet('cats', next); cats = next; renderHome(); } catch (e) { fail(e); } renderCats(); };
function renderCats() {
  $('#cat-list').replaceChildren(...cats.map(c => h('li', { className: 'row' },
    h('input', { type: 'text', value: c.name, maxLength: 30, 'aria-label': 'Nom de la catégorie', onchange: e => { const name = e.target.value.trim(); name ? saveCats(cats.map(x => x.id === c.id ? { ...x, name } : x)) : renderCats(); } }),
    h('button', { type: 'button', className: 'icon', 'aria-label': 'Supprimer ' + c.name, onclick: () => {
      const n = recipes.filter(r => r.cats.includes(c.id)).length;
      if (n && !confirm(`Supprimer « ${c.name} » ? ${n} recette${n > 1 ? 's' : ''} y ${n > 1 ? 'sont rangées' : 'est rangée'}. Elles restent dans ton livre.`)) return;
      filters.delete(c.id); saveCats(cats.filter(x => x.id !== c.id)); } }, icon('plus')))));
}
async function openSettings() {
  renderCats(); $('#set-status').textContent = ''; const d = lastBackup;
  $('#last-backup').textContent = d ? 'Dernière copie : ' + new Date(d).toLocaleDateString('fr-FR', { dateStyle: 'long' }) + '.' : 'Aucune copie pour l’instant.';
  $('#settings').showModal();
}
const toData = b => new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ko(f.error); f.readAsDataURL(b); });
function fromData(s) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(s || ''); if (!m) return null;
  return new Blob([Uint8Array.from(atob(m[2]), c => c.charCodeAt(0))], { type: m[1] });
}
async function backup(say) {
  const at = Date.now();
  try {
    say('Je prépare la copie…');
    const data = { app: 'livre-vegan', version: 1, cats, shop, recipes: await Promise.all(recipes.map(async r => ({ ...r, photo: r.photo ? await toData(r.photo) : null }))) };
    const file = new File([JSON.stringify(data)], `livre-vegan-${new Date().toLocaleDateString('sv')}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else { const u = URL.createObjectURL(file); h('a', { href: u, download: file.name }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
    await kvSet('backup', at); lastBackup = at; renderReminder(); say(`Copie de ${recipes.length} recette${recipes.length > 1 ? 's' : ''} créée.`);
  } catch (e) { say(e.name === 'AbortError' ? 'Sauvegarde annulée.' : e.name === 'NotAllowedError' ? 'La copie est prête : touche encore « Sauvegarder ».' : 'La copie n’a pas pu être créée. Réessaie.'); }
}
async function restore(file) {
  const say = t => { $('#set-status').textContent = t; };
  let d; try { d = JSON.parse(await file.text()); if (d.app !== 'livre-vegan' || !Array.isArray(d.recipes) || !Array.isArray(d.cats)) throw 0; }
  catch { return say('Ce fichier n’est pas une copie de ton livre.'); }
  const str = v => typeof v === 'string' ? v : '';
  try {
    // Une catégorie déjà présente sous le même nom est réutilisée.
    const map = new Map(), nextCats = [...cats];
    for (const c of d.cats) { if (!str(c?.id) || !str(c.name)) continue;
      const same = nextCats.find(x => x.id === c.id) || nextCats.find(x => x.name === plain(c.name));
      if (same) map.set(c.id, same.id); else { nextCats.push({ id: c.id, name: plain(c.name) }); map.set(c.id, c.id); } }
    const list = d.recipes.filter(r => r && str(r.id) && str(r.title)).map(r => {
      const o = { id: r.id, created: Number(r.created) || Date.now(), fav: !!r.fav, tested: !!r.tested, redo: !!r.redo, updated: Number(r.updated) || 0, photo: fromData(r.photo), cats: [...new Set((Array.isArray(r.cats) ? r.cats : []).map(c => map.get(c)).filter(Boolean))] };
      for (const k of Object.keys(F)) o[k] = str(r[k]); return o; });
    const clash = list.filter(r => recipes.some(x => x.id === r.id)).length;
    if (clash && !confirm(`${clash} recette${clash > 1 ? 's sont déjà dans ton livre et seront remplacées' : ' est déjà dans ton livre et sera remplacée'} par la version de la copie. Continuer ?`)) return say('Restauration annulée.');
    const items = (Array.isArray(d.shop) ? d.shop : []).filter(i => i && str(i.id) && str(i.text) && !shop.some(x => x.id === i.id))
      .map(i => ({ id: i.id, text: i.text, src: str(i.src), done: !!i.done, rid: str(i.rid), from: str(i.from) }));
    const nextShop = [...shop, ...items], rows = await Promise.all(list.map(pack));
    await tx(['recipes', 'kv'], 'readwrite', t => { rows.forEach(r => t.objectStore('recipes').put(r)); t.objectStore('kv').put(nextCats, 'cats'); t.objectStore('kv').put(nextShop, 'shop'); });
    if (!recipes.length) { lastBackup = Date.now(); await kvSet('backup', lastBackup); }
    list.forEach(replace); cats = nextCats; shop = nextShop; shopBadge(); renderCats(); route(); say(`${list.length} recette${list.length > 1 ? 's restaurées' : ' restaurée'}.`);
  } catch (e) { console.error(e); say('La restauration a échoué. Tes recettes actuelles n’ont pas changé.'); }
}

/* ---------- Branchements ---------- */
$('#add').onclick = () => openForm();
$('#search').oninput = renderHome;
$('#open-settings').onclick = openSettings;
$('#set-close').onclick = () => $('#settings').close();
$('#export').onclick = () => backup(t => { $('#set-status').textContent = t; });
$('#remind-save').onclick = () => backup(t => { $('#remind-text').textContent = t; });
$('#remind-later').onclick = async () => { snooze = Date.now() + 3 * DAY; renderReminder(); try { await kvSet('snooze', snooze); } catch (e) { console.error(e); } };
$('#import').onclick = () => $('#import-file').click();
$('#import-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); };
$('#cat-add').onsubmit = e => { e.preventDefault(); const name = $('#cat-new').value.trim(); if (!name) return; $('#cat-new').value = ''; saveCats([...cats, { id: uid(), name }]); };
$('#form').onsubmit = save;
$('#form-cancel').onclick = closeForm;
$('#form-dlg').addEventListener('cancel', e => { if (e.target === e.currentTarget) { e.preventDefault(); closeForm(); } });
$('#f-name').oninput = () => nameError(false);
let typing; $('#f-url').oninput = () => { clearTimeout(typing); typing = setTimeout(() => { if ($('#form-dlg').open && $('#f-url').value.trim()) lookup(); }, 600); };
$('#f-paste').onclick = async () => {
  try { const t = await navigator.clipboard.readText(); if (!t.trim()) return status('Rien à coller. Copie d’abord le lien dans Instagram.'); $('#f-url').value = t.trim(); lookup(); }
  catch { status('Touche le champ du lien, puis « Coller ».'); $('#f-url').focus(); }
};
$('#f-desc').onchange = () => { if (!edit && untouched()) sortCaption(); };
$('#f-sort').onclick = () => { if (!sortCaption()) sortMsg(untouched() ? 'Rien trouvé dans la description. Tu peux les écrire ci-dessous.' : 'Les champs sont déjà remplis. Vide-les pour recommencer.'); };
$('#f-refetch').onclick = () => lookup(true);
$('#f-pick').onclick = () => $('#f-file').click();
$('#f-file').onchange = async e => {
  const f = e.target.files[0], owner = edit; e.target.value = ''; if (!f) return;
  manual = true;
  try { const b = await shrink(f); if ($('#form-dlg').open && owner === edit) setPhoto(b); } catch { status('Cette photo ne s’ouvre pas. Essaie avec une autre.'); }
};
$('#f-nophoto').onclick = () => { manual = true; setPhoto(null); };
$('#shop-add').onsubmit = e => { e.preventDefault(); const text = $('#shop-new').value.trim(); if (!text) return; $('#shop-new').value = ''; saveShop([...shop, { id: uid(), text, done: false, rid: '', from: '' }]); };
$('#shop-clear').onclick = () => saveShop(shop.filter(i => !i.done));
$('#ing-form').onsubmit = addIngredients;
$('#ing-cancel').onclick = () => $('#ing-dlg').close();
$('#ing-more').onclick = () => { const l = ingRow(); $('#ing-rows').append(l); l.querySelector('[type=text]').focus(); };
addEventListener('hashchange', route);

try {
  [recipes, cats, lastBackup = 0, snooze = 0, shop = []] = await Promise.all([tx('recipes', 'readonly', t => t.objectStore('recipes').getAll()), kvGet('cats'), kvGet('backup'), kvGet('snooze'), kvGet('shop')]);
  recipes = recipes.map(unpack);
  if (!cats) { cats = DEFAULT_CATS.map(name => ({ id: uid(), name })); await kvSet('cats', cats); }
  else if (cats.some(c => plain(c.name) !== c.name)) { cats = cats.map(c => ({ ...c, name: plain(c.name) })); await kvSet('cats', cats); }
  shopBadge(); route();
} catch (e) {
  console.error(e); $('#grid').textContent = 'Impossible d’ouvrir ton livre. Si tu es en navigation privée, ouvre l’appli normalement.'; $('#add').disabled = true;
}
$('#install').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
const VERSION = 7; // à augmenter en même temps que CACHE dans sw.js
$('#version').textContent = 'Version ' + VERSION;
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  let known = !!sw.controller, ready = false;
  // On ne recharge jamais pendant une saisie : on attend la fermeture de la fenêtre.
  const refresh = () => { if (ready && !document.querySelector('dialog[open]')) { ready = false; location.reload(); } };
  sw.addEventListener('controllerchange', () => { if (known) { ready = true; refresh(); } known = true; });
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('close', () => setTimeout(refresh, 300)));
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // iOS garde souvent l'appli ouverte en arrière-plan : on vérifie à chaque retour.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(console.error);
}
