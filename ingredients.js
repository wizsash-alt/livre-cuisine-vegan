// Repère les ingrédients dans la légende d'une vidéo (français ou anglais, avec ou sans retours à la ligne).
const HEAD = /(?:ingr[ée]dients?|il (?:te|vous) faut|you(?:['’]ll)? need|liste de courses?)(?!\p{L})/giu;
const STOP_WORDS = '(?:pr[ée]paration|instructions?|[ée]tapes?|recette|m[ée]thode?|method|directions?|steps?|r[ée]alisation|d[ée]roul[ée]|proc[ée]d[ée]|how to make(?: it)?|cuisson|marche [àa] suivre)';
const STOP = new RegExp(`(?:^|[\\s.!•*])${STOP_WORDS}[^\\p{L}\\n:]{0,6}(?:\\([^)\\n]*\\))?\\s*(?::|\\n|$)|\\n[^\\p{L}\\n]*${STOP_WORDS}(?!\\p{L})`, 'iu');
const BULLET = '[•·▪▫◦●○■□►▸➤✔✓★*]|\\p{Extended_Pictographic}\\uFE0F?';
const UNIT = '(?:kg|g|gr|grammes?|mg|ml|cl|dl|l|litres?|oz|lbs?|cups?|tbsp|tsp|c\\.|cc|cs|c[àa][sc]|cuill|tasses?|verres?|pinc[ée]es?|sachets?|bo[iî]tes?|tranches?|gousses?|poign[ée]es?|brins?|bottes?|cloves?)';
const QTY = '(?:\\d+(?:\\s*[.,/]\\s*\\d+)?|[½¼¾⅓⅔])';
const MEASURE = new RegExp(`^${QTY}\\s*(?:[-–à]\\s*${QTY}\\s*)?${UNIT}(?![\\p{L}])`, 'iu');
const COUNT = new RegExp(`^(?:${QTY}|une?|deux|trois|quatre|quelques|un peu)\\s+(?!x\\b)\\p{L}`, 'iu');
const NOT_FOOD = /^\d+\s*(?:°|min|mn|h\b|heures?|hours?|sec|jours?|days?|personnes?|portions?|parts?|fois|likes?|recettes?|ingr|[ée]tapes?|kcal|calories?)/iu;
const COOK = /^(?:(?:m[ée]lange|ajoute|verse|coupe|mixe|enfourne|pr[ée]chauffe|laisse|p[ée]tri[rs]|forme[rz]|rince|[ée]goutte|[ée]tale|d[ée]pose|place[rz]|r[ée]serve|incorpore|chauffe|r[ée]partis|badigeonne|parseme|pars[èe]me|fouette|[ée]crase|[ée]pluche|hache[rz]|recouvre|retourne|d[ée]moule|saupoudre|pr[ée]pare[rz]|sers\b|servez|servir|d[ée]guste|mettez|mettre)|(?:fai(?:re|s|tes)|cui(?:re|s|sez)|mets|dans|mix(?! d)|add|bake|cook|stir|preheat|combine|serve|pour|heat|place|blend|whisk|let|in a|fold|press|drain)(?!\p{L}))/iu;
const CTA = /^(?:enregistre|sauvegarde|abonne|partage|like|follow|save|share|comment|dis[- ]moi|tag|bon app[ée]tit|enjoy|astuces?|conseils?|notes?|tips?|conservation|valeurs|macros)(?!\p{L}{4})/iu;
const VERB = { test: t => (COOK.test(t) && !/^pour (?:la|le|les|l['’])/i.test(t)) || CTA.test(t) };
const PREP = /^(?:[ée]minc|hach|coup|r[âa]p|cuit|press|[ée]goutt|rinc|fondu|ti[èe]d|chopped|diced|minced|melted|drained)/iu;

const clean = s => s
  .replace(/[#@][\p{L}\p{N}_.]+/gu, '')
  .replace(new RegExp(`^(?:\\s|${BULLET}|[-–—,;:]|[\\u200d\\ufe0f])+|(?:\\s|${BULLET}|[-–—,;:.]|[\\u200d\\ufe0f])+$`, 'gu'), '')
  .replace(/\s+/g, ' ');
const hasQty = s => !NOT_FOOD.test(s) && (MEASURE.test(s) || COUNT.test(s));

function splitInline(s) {
  s = s.split(/\.\s+(?=\p{Lu})/u)[0]
    .replace(new RegExp(BULLET, 'gu'), '\n')
    .replace(new RegExp(`(?<!\\b(?:de|d['’]|ou|x|à|environ|\\+))\\s+(?=${QTY}\\s*${UNIT}(?!\\p{L}))`, 'giu'), '\n')
    .replace(/\s[-–—]\s|;\s*|,\s+/g, '\n');
  const out = [];
  for (const p of s.split('\n').map(x => x.trim()).filter(Boolean)) {
    if (out.length && PREP.test(p)) out[out.length - 1] += ', ' + p; else out.push(p);
  }
  return out;
}
function fromSection(text) {
  let s = text.replace(/^[^\S\n]*(?:\([^)\n]*\))?[^\S\n]*(?:(?:pour|for)\s+(?:[^:\n\d]{0,12})\d+[^\S\n]*(?:[-–à][^\S\n]*\d+[^\S\n]*)?\p{L}*)?[^\S\n]*(?:\([^)\n]*\))?[^\S\n]*[:\n]?/iu, '');
  const stop = s.search(STOP); if (stop >= 0) s = s.slice(0, stop);
  let rows = s.split('\n').map(x => x.trim());
  if (rows.filter(Boolean).length <= 1) rows = splitInline(s);
  else rows = rows.flatMap(r => new RegExp(`\\S.*(?:[•▪●✔✓]).*[•▪●✔✓]`, 'u').test(r) ? r.split(/[•▪●✔✓]/u) : [r]);
  const out = [];
  for (const row of rows) {
    if (!row) continue;
    if (/^#/.test(row)) break;
    if (/^\d+\s*[.)]\s+\p{L}/u.test(row) && out.length) break;
    const t = clean(row);
    if (!t || /:$/.test(row) || !/\p{L}{2}/u.test(t)) continue;
    if (t.length > 110 || (VERB.test(t) && !hasQty(t))) { if (out.length) break; continue; }
    out.push(t);
  }
  return out;
}
// « 1️⃣ » devient « 1. ».
const tidy = s => s.replace(/\r/g, '').replace(/(\d)\uFE0F?\u20E3\s*/gu, '$1. ').trim();
export function findIngredients(text = '') {
  text = tidy(text);
  let best = [];
  for (const m of text.matchAll(HEAD)) {
    const after = text.slice(m.index + m[0].length), found = fromSection(after);
    // « Ingrédients : » est un vrai titre, « les ingrédients sont simples » non.
    found.title = /^[^\S\n]*(?:[(:\n\d•-]|pour|for|$)/iu.test(after);
    const score = l => (l.title ? 1000 : 0) + l.filter(hasQty).length * 3 + l.length;
    if (found.length > 1 && score(found) > score(best)) best = found;
  }
  if (!best.length) {
    // Pas de titre « Ingrédients » : on garde seulement ce qui commence par une quantité.
    const rows = text.split('\n').filter(l => !/^\s*\d+\s*[.)]\s+\p{L}/u.test(l));
    best = rows.flatMap(l => { const t = clean(l); return t.length <= 80 && hasQty(t) ? [t] : splitInline(l).map(clean).filter(x => x.length <= 80 && MEASURE.test(x)); });
  }
  return [...new Set(best)].slice(0, 60);
}

/* ---------- Étapes ---------- */
const STEP_HEAD = /(?:pr[ée]paration|instructions?|[ée]tapes?|m[ée]thode?|method|directions?|steps?|r[ée]alisation|d[ée]roul[ée]|proc[ée]d[ée]|how to make(?: it)?|marche [àa] suivre)[^\p{L}\n:\d]{0,6}(?:\([^)\n]*\))?[^\S\n]*(?::|\n)/giu;
const NUMBERED = /^\s*\d+\s*[.)]\s*(?=\p{L})/u;
const DURATION = /^\s*(?:environ |~)?\d+\s*(?:min|mn|h\b|heures?|hours?)[^\n]{0,12}(?:\n|$)|^\s*\d+\s*(?:min|mn|h)\b/iu;
const stepText = s => s.replace(NUMBERED, '').replace(new RegExp(`^(?:\\s|${BULLET}|[-–—]|[\\u200d\\ufe0f])+`, 'gu'), '').replace(NUMBERED, '').replace(/[#@][\p{L}\p{N}_.]+/gu, '').replace(/\s+/g, ' ').trim();
function stepRows(s) {
  let rows = s.split('\n').filter(x => x.trim());
  if (rows.length === 1) {
    rows = s.split(/\s+(?=\d+\s*[.)]\s*\p{L})/u);
    if (rows.length === 1) rows = s.split(/(?<=[.!])\s+(?=\p{Lu})/u);
  }
  const out = [];
  for (const row of rows) {
    const t = stepText(row);
    if (/^\s*#/.test(row) || CTA.test(t)) break;
    if (/^(?:les )?ingr[ée]dients?(?!\p{L})/iu.test(t)) break;
    if (/\p{L}{2}/u.test(t) && !/:$/.test(t)) out.push(t);
  }
  return out;
}
export function findSteps(text = '') {
  text = tidy(text);
  for (const m of text.matchAll(STEP_HEAD)) {
    const after = text.slice(m.index + m[0].length);
    if (DURATION.test(after)) continue; // « Préparation : 10 min » est une durée
    const out = stepRows(after); if (out.length) return out.slice(0, 40);
  }
  const rows = text.split('\n'), first = rows.findIndex(r => NUMBERED.test(r));
  if (rows.filter(r => NUMBERED.test(r)).length > 1) return stepRows(rows.slice(first).join('\n')).slice(0, 40);
  const ing = findIngredients(text); if (!ing.length) return [];
  const last = Math.max(...ing.map(i => rows.findIndex(r => r.includes(i))));
  return last < 0 ? [] : rows.slice(last + 1).map(stepText).filter(t => COOK.test(t)).slice(0, 40);
}
export function findServings(text = '') {
  const m = text.match(/(\d+)(?:\s*(?:à|-|–)\s*(\d+))?\s*(personnes?|pers(?!\p{L})|people|persons?|portions?|servings?|parts?(?!\p{L}))/iu);
  if (!m || !+m[1]) return '';
  const unit = /^pe/i.test(m[3]) ? 'personne' : /^part/i.test(m[3]) ? 'part' : 'portion';
  return `${m[1]}${m[2] ? ' à ' + m[2] : ''} ${unit}${+(m[2] || m[1]) > 1 ? 's' : ''}`;
}

/* ---------- Portions ---------- */
const GLYPH = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3 };
const WORDS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4 };
const NUM = '(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+\\s?[½¼¾⅓⅔]|[½¼¾⅓⅔]|\\d+(?:[.,]\\d+)?)';
const RANGE = `(${NUM})(?:(\\s*(?:[-–]|à|ou)\\s*)(${NUM}))?`;
const value = s => {
  let m;
  if ((m = s.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/))) return +(m[1] || 0) + m[2] / m[3];
  if ((m = s.match(/^(\d*)\s?([½¼¾⅓⅔])$/))) return +(m[1] || 0) + GLYPH[m[2]];
  return +s.replace(',', '.');
};
function show(n, unit) {
  const dec = (x, d) => String(+x.toFixed(d)).replace('.', ',');
  if (/^(?:g|gr|grammes?|ml|mg)$/i.test(unit)) return dec(n, n >= 10 ? 0 : 1);
  if (/^(?:kg|l|litres?|cl|dl)$/i.test(unit)) return dec(n, 2);
  const whole = Math.floor(n + .04), rest = n - whole;
  if (Math.abs(rest) <= .04 && whole) return String(whole);
  const g = Object.entries(GLYPH).find(([, v]) => Math.abs(rest - v) <= .04);
  return g ? (whole || '') + g[0] : dec(n, n < 1 ? 2 : 1);
}
const scaleAll = (s, k, at) => s.replace(new RegExp(`${at}${RANGE}(\\s*)(${UNIT}(?!\\p{L}))`, 'giu'), (_, pre, a, sep, b, sp, u) => pre + show(value(a) * k, u) + (b ? sep + show(value(b) * k, u) : '') + sp + u);
// Accorde le mot compté : « 1 oignon » → « 2 oignons ».
const INVARIABLE = /^(?:kg|g|gr|mg|ml|cl|dl|l|oz|tbsp|tsp|cc|cs|c[àa][sc]|petite?|grande?|gros|grosse|beau|belle|bonne?|ananas|pois|radis|ma[ïi]s|noix|anis|d[eu]s?)$/i;
const agree = (s, from, to) => s.replace(/^(\s*)([\p{L}œ-]{3,})(?=[\s,(]|$)/u, (all, sp, w) => INVARIABLE.test(w) ? all
  : from < 2 && to >= 2 && !/[sxz]$/.test(w) ? sp + w + 's' : from >= 2 && to < 2 && /[^s]s$/.test(w) ? sp + w.slice(0, -1) : all);
export function scaleLine(line, k) {
  if (k === 1) return line;
  const m = line.match(new RegExp(`^${RANGE}(\\s*)(${UNIT}(?!\\p{L}))?(?!\\s*[%°\\d])`, 'iu'));
  if (m) {
    const u = m[5] || '', v = value(m[3] || m[1]), rest = u ? line.slice(m[0].length) : agree(line.slice(m[0].length), v, v * k);
    const head = show(value(m[1]) * k, u) + (m[3] ? m[2] + show(value(m[3]) * k, u) : '') + m[4] + agree(u, v, v * k);
    // « 1 tasse (200 g) » : l'équivalent suit. « 1 boîte de 400 g » : la boîte ne change pas de taille.
    return head + (u && !/^(?:bo[iî]te|sachet)/i.test(u) ? scaleAll(rest, k, '(^\\s*[(/]\\s*)') : rest);
  }
  const w = line.match(/^(une?|deux|trois|quatre)(?=\s)/i);
  if (w) { const v = WORDS[w[1].toLowerCase()]; return show(v * k, '') + agree(line.slice(w[0].length), v, v * k); }
  let done = false;
  return line.replace(new RegExp(`(^|[\\s(:])${RANGE}(\\s*)(${UNIT}(?!\\p{L}))`, 'iu'), (all, pre, a, sep, b, sp, u) => done ? all : (done = true, pre + show(value(a) * k, u) + (b ? sep + show(value(b) * k, u) : '') + sp + u));
}
export const hasMeasure = s => new RegExp(`(?:^|[\\s(])${NUM}\\s*${UNIT}(?!\\p{L})`, 'iu').test(s);
