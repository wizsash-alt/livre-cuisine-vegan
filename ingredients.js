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
const VERB = /^(?:m[ée]lange|ajoute|verse|fai(?:re|s|tes)|coupe|mixe|enfourne|pr[ée]chauffe|laisse|cui(?:re|s|sez)|mets|mettez|mettre|p[ée]tri|forme|sers|servez|servir|d[ée]guste|enregistre|abonne|partage|mix|add|bake|cook|stir|preheat|combine|serve|save|follow)/iu;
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
export function findIngredients(text = '') {
  text = text.replace(/\r/g, '').trim();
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
