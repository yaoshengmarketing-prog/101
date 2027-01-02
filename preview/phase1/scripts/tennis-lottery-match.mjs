import table from './tennis-lottery-aliases.json' with {type:'json'};

const clean = value => String(value ?? '').trim();
function tokens(value) {
  let text = clean(value).normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (text.includes(',')) {
    const [last, ...first] = text.split(',');
    text = first.join(' ') + ' ' + last;
  } else if (text.includes('，')) {
    const [last, ...first] = text.split('，');
    text = first.join(' ') + ' ' + last;
  }
  return text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
}
export function tennisNameKey(value) {
  if (/[\/]/.test(clean(value))) return ''; // 雙打不當成單打。
  return tokens(value).join('');
}

const entries = Object.entries(table.players).map(([english, row]) => ({
  english, ids:(row.ids ?? []).map(String), site:row.site,
  names:[english, row.site, ...row.lottery], lottery:row.lottery[0] ?? '',
}));

function compatibleEnglish(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.length || !y.length) return false;
  if (x.join('') === y.join('')) return true;
  // 英文縮寫名＋完整姓氏，例如 C. Gauff／Coco Gauff。
  const initial = (short, full) => /^[a-z](?: [a-z]?)*$/.test(short[0] ?? '') &&
    short.length >= 2 && full.length >= 2 && short[0].length === 1 &&
    full[0].startsWith(short[0]) && short.slice(1).join('') === full.slice(1).join('') &&
    short.slice(1).join('').length > 1;
  return initial(x, y) || initial(y, x);
}

export function tennisPlayer(data, side) {
  const game = data.match ?? {};
  const player = data[side] ?? {};
  const english = game[side === 'jia' ? 'awayAliases' : 'homeAliases'] ?? [];
  const id = player.playerId ?? player.id ?? game[side + 'Id'];
  const base = [player.name, ...english].filter(Boolean);
  const baseKeys = new Set(base.map(tennisNameKey).filter(Boolean));
  const found = entries.filter(e =>
    (id != null && e.ids.includes(String(id))) ||
    [e.english, ...e.names].some(n => baseKeys.has(tennisNameKey(n))));
  const unique = found.length === 1 ? found[0] : null;
  return {
    names:[...base, ...(unique?.names ?? [])],
    english:english[0] ?? '',
    lottery:unique?.lottery ?? '',
    conflict:found.length > 1,
  };
}

export function sameTennisPlayer(player, captured) {
  if (player.conflict) return false;
  const key = tennisNameKey(captured);
  if (!key) return false;
  if (player.names.some(name => tennisNameKey(name) === key)) return true;
  // 舊資料使用 Aleksandr／Alexander Shevchenko 兩種拼法。
  const variants = name => tennisNameKey(name).replace(/^aleksandr(shevchenko)$/, 'alexander$1');
  if (player.names.some(name => variants(name) === variants(captured))) return true;
  return Boolean(player.english && compatibleEnglish(player.english, captured));
}

export function tennisMatches(data, date, rows) {
  const a = tennisPlayer(data, 'jia'), b = tennisPlayer(data, 'yi');
  const matches = [];
  if (!date) return matches;
  for (const row of rows) {
    if (row.idfosporttype !== 'TNS') continue;
    const t = Date.parse(row.tsstart);
    if (!Number.isFinite(t) || new Date(t + 8 * 3600000).toISOString().slice(0, 10) !== date) continue;
    const direct = sameTennisPlayer(a, row.participantname_away) && sameTennisPlayer(b, row.participantname_home);
    const reverse = sameTennisPlayer(a, row.participantname_home) && sameTennisPlayer(b, row.participantname_away);
    if (direct !== reverse) matches.push({row, reversed:reverse});
  }
  return matches;
}
