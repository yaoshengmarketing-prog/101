// 共用隊名與預覽聯賽補充對照，台灣名以台灣運彩票面為準。
// 前端依 ESPN ID 查表，未命中時直接顯示當次來源原名。
import { footballTeams } from '../../preview/phase1/scripts/football-catalog.mjs';

export const TEAM_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(footballTeams).map(([id, row]) => [
    id,
    { sourceName: row.sourceName, zhTW: row.taiwan },
  ]),
));

export function teamDisplayName(team) {
  const id = String(team?.id ?? '');
  return TEAM_NAMES[id]?.zhTW || team?.name || '';
}

export function teamSourceName(team) {
  const id = String(team?.id ?? '');
  return team?.name || TEAM_NAMES[id]?.sourceName || '';
}
