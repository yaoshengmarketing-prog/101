import supplemental from '../data/football-preview-catalog.json' with { type:'json' };
import teamNames from '../data/team-names.json' with { type:'json' };
import oddsAliases from '../data/odds-team-aliases.json' with { type:'json' };
import xgIds from '../data/football-xg-ids.json' with { type:'json' };

// 共用對照優先，預覽聯賽只補尚未收錄的項目。
export const footballTeams = {...supplemental.teams,...teamNames.football};
export const footballOddsAliases = {
  english:{...supplemental.oddsAliases.english,...oddsAliases.english},
  taiwan:{...supplemental.oddsAliases.taiwan,...oddsAliases.taiwan},
};
export const footballXgLeagues = {...supplemental.xgLeagues,...xgIds.leagues};
