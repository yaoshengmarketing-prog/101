const leagues = {
  nba: ['美國職籃', 'NBA - USA'],
  nfl: ['國家美式足球聯盟', 'NFL - USA'],
  nhl: ['國家冰球聯盟', '國家冰上曲棍球聯盟', 'NHL', 'NHL - USA'],
  khl: ['大陸冰球聯盟', '大陸冰上曲棍球聯盟', 'KHL'],
  'eng.1': ['英格蘭超級聯賽', 'Premier League - England'],
  'esp.1': ['西班牙甲級聯賽', 'LaLiga - Spain'],
  'ita.1': ['義大利甲級聯賽', 'Serie A - Italy'],
  'ger.1': ['德國甲級聯賽', 'Bundesliga - Germany'],
  'fra.1': ['法國甲級聯賽', 'Ligue 1 - France'],
  'jpn.1': ['日本甲級聯賽', 'J1 League - Japan'],
  'aus.1': ['澳洲A聯賽', 'A-League - Australia'],
  'uefa.champions': ['歐洲冠軍聯賽', 'UEFA Champions League - International Clubs'],
  'uefa.europa': ['歐洲聯賽', '歐足聯歐洲聯賽', '歐足總歐洲聯賽', 'UEFA Europa League - International Clubs'],
};

const byName = new Map(Object.entries(leagues).flatMap(([id,names]) => names.map(name => [name,id])));
export const lotteryLeague = name => typeof name === 'string' ? byName.get(name.trim()) : undefined;
