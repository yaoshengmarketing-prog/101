// 香港名以香港賽馬會為準。
import { footballTeams } from './football-catalog.mjs';

export const hongKongNames = Object.fromEntries(
  Object.entries(footballTeams).flatMap(([id, row]) => (
    row.hongKong ? [[Number(id), row.hongKong], [id, row.hongKong]] : []
  )),
);

// 本季與歐戰保留隊已全部寫入 team-names.json；此物件留空，供既有匯入保持相容。
export const additionalTeamNames = {};
