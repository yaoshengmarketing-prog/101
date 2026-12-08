import live from '../assets/live.js';
import {cornerLeagues,cornerPair,cornerSeason,completedCornerGames,readCornerJson} from './football-corners.mjs';

export const internationalCardLeagues = new Map([
  ['uefa.champions','歐冠'],['uefa.europa','歐霸'],['uefa.europa.conf','歐協聯'],
  ['fifa.world','世界盃'],['fifa.worldq.uefa','世足資格賽歐洲'],['fifa.worldq.afc','世足資格賽亞洲'],
  ['fifa.worldq.caf','世足資格賽非洲'],['fifa.worldq.concacaf','世足資格賽中北美洲'],
  ['fifa.worldq.conmebol','世足資格賽南美洲'],['fifa.worldq.ofc','世足資格賽大洋洲'],
  ['fifa.friendly','國家隊友誼賽'],
  ['uefa.euro','歐國盃'],['uefa.euroq','歐國盃資格賽'],['uefa.nations','歐洲國家聯賽'],
  ['concacaf.gold','美洲金盃'],['concacaf.nations.league','中北美洲國家聯賽'],
  ['conmebol.america','美洲盃'],['caf.nations','非洲國家盃'],['caf.nations_qual','非洲國家盃資格賽'],
  ['afc.asian.cup','亞洲盃'],['afc.cupq','亞洲盃資格賽'],
]);
export const domesticCardLeagues = new Set([...cornerLeagues.keys()].filter(id => !internationalCardLeagues.has(id)));
export const supplementalCardLeagues = [...internationalCardLeagues.keys()].filter(id => !cornerLeagues.has(id));
export const cardLeagueName = id => internationalCardLeagues.get(id) ?? cornerLeagues.get(id)?.name;
export const cardFixtureDirectory = 'football-card-fixtures';

export function scoreboardCardFixtures(payload,league,now) {
  if (!Array.isArray(payload?.events)) throw new Error('找不到 ESPN 賽程');
  return payload.events.flatMap(event => {
    const game = event.competitions?.[0], status = game?.status?.type;
    const kickoff = Date.parse(event.date);
    if (!/^\d+$/.test(String(event.id)) || !(kickoff < now) || status?.completed !== true ||
        /ABANDON|FORFEIT|SUSPEND|DELAY|CANCEL/i.test(status.name) ||
        league.startsWith('uefa.') && /qualif|prelim/i.test(event.season?.slug ?? '')) return [];
    const sides = ['home','away'].map(side => game.competitors?.find(row => row.homeAway === side));
    const teams = sides.map(row => String(row?.team?.id ?? ''));
    const espnScore = sides.map(row => /^\d+$/.test(row?.score ?? '') ? Number(row.score) : NaN);
    if (teams.some(id => !/^\d+$/.test(id) || Number(id) === 0) || teams[0] === teams[1] || !cornerPair(espnScore)) return [];
    const result = live.footballResult(game);
    const score = result.score?.toReversed() ?? espnScore;
    const shootout = result.periods?.shootout?.toReversed();
    const names = sides.map(({team}) => [...new Set([team.displayName,team.shortDisplayName,team.name,team.location].filter(Boolean))]);
    const endedAt = game.endDate ?? event.endDate;
    return [[league+'/'+event.id,{start:event.date,teams,score,names,espnSeason:Number(event.season?.year)||cornerSeason(event.date),
      ...(Date.parse(endedAt) > kickoff && Date.parse(endedAt) <= now ? {endedAt} : {}),
      ...(result.extended ? {extended:true} : {}),...(cornerPair(shootout) ? {shootout} : {}),
      ...(event.season?.slug ? {stage:event.season.slug} : {})}]];
  });
}

export async function completedCardGames(dataDir,season,now) {
  const [existing,supplemental] = await Promise.all([completedCornerGames(dataDir,season,now),
    readCornerJson(dataDir,cardFixtureDirectory,season+'.json')]);
  return {...Object.fromEntries(Object.entries(supplemental ?? {}).filter(([,row]) => Date.parse(row.start) < now)),...existing};
}
