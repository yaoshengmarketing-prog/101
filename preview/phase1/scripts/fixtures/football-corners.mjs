import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeCornerJson} from '../football-corners.mjs';

export const now = new Date('2026-12-07T07:00:00Z');
export const key = 'eng.1/123';
export const row = {start:'2026-12-06T15:00:00Z',teams:['359','370'],score:[2,1]};
export const ended = '2026-12-06T16:55:00Z';
export const play = (id,kind,half,team) => ({id:String(id),type:{type:kind},period:{number:half},
  ...(team ? {team:typeof team === 'string' ? {id:team} : team} : {})});

export function summary(id = '123', fixture = row, options = {}) {
  const first = {...play(1,'corner-awarded',1,'359'),clock:{displayValue:"45'+2'"}};
  const whistle = play(2,'halftime',1);
  const second = play(3,'corner-awarded',2,{displayName:'Fulham'});
  const regulation = {...play(4,'end-regular-time',2),wallclock:ended};
  const plays = [first,whistle,second,regulation,...(options.extra ?? [])];
  return {
    header:{id,season:{year:2026},competitions:[{id,date:fixture.start,status:{type:{
      name:options.status ?? 'STATUS_FULL_TIME',completed:true,
    }},competitors:[...fixture.teams].map((team,i) => ({homeAway:i ? 'away' : 'home',
      team:{id:team,displayName:i ? 'Fulham' : 'Arsenal'},score:String(fixture.score[i])})).reverse()}]},
    boxscore:{teams:fixture.teams.map((team,i) => ({team:{id:team},statistics:[
      {name:'wonCorners',displayValue:String((options.full ?? [1,1])[i])},
    ]})).reverse()},
    commentary:plays.map((play,sequence) => ({sequence,play})),
    keyEvents:[whistle,regulation],
  };
}

export async function fixtureDirectory(t, history = {[key]:row}, other = {}) {
  const dir = await mkdtemp(join(tmpdir(),'football-corners-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  await writeCornerJson(dir,['football-history','2026.json'],history);
  await writeCornerJson(dir,['status.json'],other);
  return dir;
}

export function fakeNetwork(fetcher) {
  let stamp = +now;
  const requestTimes = [];
  return {requestTimes,clock:() => stamp,wait:ms => { stamp += ms; },advance:ms => { stamp += ms; },
    fetcher:(url,options) => {
      requestTimes.push(stamp);
      return fetcher(url,options);
    }};
}
