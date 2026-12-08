const optionCodes = {
  '1': {1:'home',2:'draw',3:'away'},
  '14': {1711:'home',1712:'draw',1713:'away'},
  '219': {4:'home',5:'away'},
  '223': {1714:'home',1715:'away'},
};
const totals = {12:'over',13:'under'};
const hadSides = {H:'home',A:'away',D:'draw'};
const participants = {1:'home',2:'away'};

export function lotteryNumber(value) {
  const text = String(value ?? '').trim();
  return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) && Number.isFinite(Number(text)) ? Number(text) : null;
}

export function lotteryPrice(selection) {
  const up = lotteryNumber(selection.currentpriceup), down = lotteryNumber(selection.currentpricedown);
  const price = lotteryNumber(selection.price) ?? (up !== null && up >= 0 && down > 0 ? 1 + up/down : null);
  return Number.isFinite(price) && price > 1 ? price : null;
}

export const lotterySelectionLine = name => /\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(name?.trim() ?? '');

export function lotterySide(selection, code, total, teams = {}) {
  if (!selection) return undefined;
  const reference = String(selection.externalreference ?? '').trim();
  const name = typeof selection.name === 'string' ? selection.name.trim() : '';
  if (total) return totals[reference] ?? (/^(?:大|Over\b)/i.test(name) ? 'over' :
    /^(?:小|Under\b)/i.test(name) ? 'under' : undefined);
  const side = optionCodes[code]?.[reference] ?? hadSides[selection.hadvalue] ?? participants[selection.competitornumber];
  if (side) return side;
  const team = name.replace(/\s+[+-]?(?:\d+(?:\.\d+)?|\.\d+|\d+:\d+)$/, '');
  if (team === teams.home && team !== teams.away) return 'home';
  if (team === teams.away && team !== teams.home) return 'away';
  if (/^(?:和局|Draw)$/i.test(team)) return 'draw';
}
