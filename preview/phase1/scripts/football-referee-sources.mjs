import {footballTeams,footballOddsAliases} from './football-catalog.mjs';
import {csvFields,csvKickoff,csvTeamIds,goals} from './football-pregame-sources.mjs';
import {footballReferee} from './football-referee-names.mjs';
import {cornerPair} from './football-corners.mjs';
import {footballKey} from './sports.mjs';

const labels = {'eng.1':'Premier League','esp.1':'La Liga','ita.1':'Serie A','ger.1':'Bundesliga','fra.1':'Ligue 1',
  'jpn.1':'J1 League','aus.1':'A-League Men','uefa.champions':'UEFA Champions League','uefa.europa':'UEFA Europa League',
  'uefa.europa.conf':'UEFA Europa Conference League','fifa.world':'FIFA World Cup','fifa.friendly':'International Friendly',
  'fifa.worldq.uefa':'FIFA World Cup Qualifying','uefa.nations':'UEFA Nations League','fifa.worldq.playoff':'FIFA World Cup Qualifiers Inter-Confederation',
  'caf.nations':'Africa Cup of Nations','concacaf.gold':'CONCACAF Gold Cup'};
export const refereeSources = {
  observer:'https://www.referee.observer/matches',
  csv:'https://www.football-data.co.uk/mmz4281/',
  wiki:'https://en.wikipedia.org/wiki/',
  japan:'https://data.j-league.or.jp',
};

const entities = {'amp':'&','lt':'<','gt':'>','apos':"'",'quot':'"','nbsp':' ','ndash':'–','mdash':'—'};
export const refereeText = html => (html ?? '').replace(/<[^>]*>/g,'')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(match,key) => {
    if (key[0] !== '#') return entities[key] ?? match;
    const code = key[1]?.toLowerCase() === 'x' ? parseInt(key.slice(2),16) : Number(key.slice(1));
    return code <= 0x10FFFF ? String.fromCodePoint(code) : match;
  }).replace(/\s+/gu,' ').trim();

const cells = (html,tag = 'td') => [...html.matchAll(new RegExp('<'+tag+'\\b[^>]*>([\\s\\S]*?)</'+tag+'>','gi'))]
  .map(match => match[1]);
const capture = (html,pattern) => html.match(pattern)?.[1];
const localZones = {'eng.1':'Europe/London','esp.1':'Europe/Madrid','ita.1':'Europe/Rome','ger.1':'Europe/Berlin',
  'fra.1':'Europe/Paris','jpn.1':'Asia/Tokyo','aus.1':'Australia/Sydney','uefa.champions':'Europe/Zurich','uefa.europa':'Europe/Zurich'};
const localDay = Object.fromEntries(Object.entries(localZones).map(([league,timeZone]) =>
  [league,new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'})]));
const aliases = new Map(Object.entries(footballOddsAliases.english).map(([from,to]) => [footballKey(from),footballKey(to)]));
const nationalAliases = new Map([
  ['dr congo','congo dr'],['democratic republic of the congo','congo dr'],['united states of america','united states'],
  ['usa','united states'],['usmnt','united states'],['bosnia and herzegovina','bosnia herzegovina'],
  ['czechia','czech republic'],['turkiye','turkey'],['korea republic','south korea'],['republic of korea','south korea'],
  ['korea dpr','north korea'],['china pr','china'],['hong kong china','hong kong'],['cote d ivoire','ivory coast'],
  ['ir iran','iran'],['i r iran','iran'],['cabo verde','cape verde'],['kyrgyzstan','kyrgyz republic'],
  ['republic of ireland','ireland'],['the republic of ireland','ireland'],['eswatini','swaziland'],
  ['timor leste','east timor'],['macedonia','north macedonia'],['palestinian territories','palestine'],
  ['kosovo','kosovo'],['vietnam','viet nam'],['sao tome and principe','sao tome principe'],
  ['sao tome principe','sao tome principe'],['chinese taipei','taiwan'],['tahiti','tahiti'],
  ['syria','syrian arab republic'],['st kitts and nevis','saint kitts and nevis'],
  ['st vincent and the grenadines','saint vincent and the grenadines'],['st lucia','saint lucia'],
  ['st martin','saint martin'],['u s virgin islands','us virgin islands'],
]);
const teamKey = name => {
  const key = footballKey(name);
  return nationalAliases.get(key) ?? aliases.get(key) ?? key;
};
const also = {
  83:['FC Barcelona'], 85:['Celta','RC Celta','RC Celta de Vigo'], 86:['Real Madrid CF'], 96:['Deportivo Alavés'],
  97:['CA Osasuna','Club Atlético Osasuna'], 99:['Málaga CF'], 101:['Rayo Vallecano de Madrid'],
  102:['Villarreal CF'], 1538:['Levante UD'], 3751:['Elche CF'],
  94:['Valencia CF'], 243:['Sevilla FC'], 2922:['Getafe CF'], 1068:['Atlético de Madrid','Club Atlético de Madrid'],
  84:['RCD Mallorca','Real Mallorca'], 92:['Real Oviedo'], 9812:['Girona FC'], 6851:['Paris'],
  89:['Real Sociedad de Fútbol'], 88:['RCD Espanyol de Barcelona'], 93:['Athletic Club'],
  90:['RC Deportivo','Deportivo La Coruña','RC Deportivo de La Coruña','Deportivo de La Coruña'], 87:['R. Racing Club','Real Racing Club','Real Racing Club de Santander','Racing Club de Santander'], 244:['Real Betis Balompié'],
  160:['Paris Saint Germain','Paris SG','PSG','Paris Saint-Germain FC'], 167:['Olympique Lyonnais'], 176:['Olympique de Marseille','Olympique Marseille'],
  170:['ESTAC Troyes'], 6997:['Stade Brestois 29'], 169:['Stade Rennais FC','Rennes'],
  179:['Toulouse FC'], 174:['AS Monaco'], 2502:['OGC Nice'], 180:['RC Strasbourg Alsace'],
  7868:['Angers SCO'], 172:['AJ Auxerre'], 2697:['Le Mans FC'], 3236:['Havre AC'],
  132:['FC Bayern München','Bayern München','Bayern Munich'], 124:['Borussia Dortmund'], 125:['Eintracht Frankfurt'], 126:['SC Freiburg'], 127:['Hamburger SV'],
  122:['1. FC Köln'], 598:['1. FC Union Berlin'], 2950:['1. FSV Mainz 05'], 7911:['TSG Hoffenheim'],
  268:['Borussia Mönchengladbach','Bor. Mönchengladbach','Mönchengladbach','Gladbach',"Borussia M'gladbach"], 137:['SV Werder Bremen'], 10388:['SV Elversberg'],
  3307:['SC Paderborn 07','Paderborn 07','Paderborn'], 133:['FC Schalke 04'], 134:['VfB Stuttgart','Stuttgart'], 138:['VfL Wolfsburg'],
  103:['AC Milan'], 104:['AS Roma','Roma'], 105:['Atalanta BC'], 107:['Bologna FC 1909'], 109:['ACF Fiorentina'],
  111:['Juventus FC'], 110:['Internazionale','Inter Milan','FC Internazionale Milano'], 112:['SS Lazio'],
  113:['US Lecce'], 114:['SSC Napoli'], 115:['Parma Calcio 1913'], 118:['Udinese Calcio'],
  239:['Torino FC'], 2572:['Como 1907'], 2925:['Cagliari Calcio'], 3263:['Genoa CFC'], 3997:['US Sassuolo'],
  4007:['AC Monza'], 4057:['Frosinone Calcio'], 17530:['Venezia FC'],
  166:['Lille OSC','LOSC Lille','LOSC'], 510:['Viking','Viking Stavanger'], 142:['Feyenoord'],
  21922:['Sabah'], 2980:['Bodø/Glimt','FK Bodø/Glimt'], 4411:['LASK'], 437:['Porto'],
  987:['Lillestrøm','Lillestrøm SK'], 1010:['OFI','OFI Crete FC'], 147:['NEC','N.E.C.'],
  13083:["Hapoel Be'er Sheva"], 140:['AZ'], 2790:['Red Bull Salzburg','FC Salzburg'],
  909:['Copenhagen','FC Copenhagen','F.C. Copenhagen','København'],
  2528:['Kairat','FC Kairat'], 8169:['KuPS','Kuopion Palloseura'], 19243:['Drita'],
  11551:['Lausanne-Sport','FC Lausanne-Sport','Lausanne Sport'], 8250:['Breiðablik'],
  519:['Rapid Wien','SK Rapid Wien'], 8151:['Shkëndija','Shkendija'],
  11505:['Jagiellonia Białystok','Jagiellonia'],
  3611:['Gent'], 936:['Sint-Truiden'], 20703:["Inter Club d'Escaldes"],
  617:['Omonia'], 3362:['Celje'], 5807:['Union Saint-Gilloise','Union SG'], 3746:['Sturm Graz'],
  5321:['Adelaide','Adelaide United'], 5322:['Perth','Perth Glory'], 5323:['Newcastle','Newcastle Jets'],
  5325:['Central Coast','Central Coast Mariners'], 5326:['Brisbane','Brisbane Roar'],
  5327:['Sydney','Sydney FC'], 5328:['Melb. Victory','Melb Victory','Melbourne Victory'],
  8352:['Wellington','Wellington Phoenix'], 11143:['Melb. City','Melb City','Melbourne City'],
  13696:['Western Sydney','Western Sydney Wanderers','WS Wanderers'], 19340:['Macarthur'], 22344:['Auckland'],
};
const clubKey = name => teamKey(name).split(' ').filter(token =>
  !['fc','fk','ac','sc','sk','cf','afc','rc','rcd','as','ss','ud','ssv','calcio'].includes(token)).join(' ');
const teamVariants = names => names.filter(Boolean).flatMap(name => [teamKey(name),clubKey(name)]).filter(Boolean);
const englishTeams = new Map(Object.entries(footballTeams).map(([id,row]) => [id,
  new Set(teamVariants([row.english,row.sourceName,...Object.values(csvTeamIds).flatMap(names =>
    Object.keys(names).filter(name => String(names[name]) === id))]))]));

export const hasObserver = league => Object.hasOwn(labels,league);

export function observerUrl(league,from,to) {
  return refereeSources.observer+'?'+new URLSearchParams({competition:labels[league],dateFrom:from,dateTo:to});
}

export function parseObserverReferees(html) {
  const segments = html.split(/<h2\b[^>]*>/i).slice(1);
  return segments.flatMap(group => {
    const heading = group.split('</h2>',1)[0];
    const date = capture(heading,/dateFrom=(\d{4}-\d\d-\d\d)/);
    if (!date) return [];
    return [...group.matchAll(/<a\b[^>]*class="group mr-row"[^>]*href="\/match\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)]
      .flatMap(([,id,row]) => {
        const teams = [...row.matchAll(/<span class="mr-tn">([^<]+)<\/span>/g)].map(([,name]) => refereeText(name));
        const score = [...row.matchAll(/<span class="mr-sc">([^<]+)<\/span>/g)].map(([,value]) => goals(value));
        const name = refereeText(capture(row,/<span class="mr-rn"><b>([^<]+)<\/b>/));
        const clock = capture(row,/<span class="[^"]*tabular-nums">(\d\d:\d\d)<\/span>/);
        const zone = capture(row,/>(GMT(?:[+-]\d\d?(?::\d\d)?)?)<\/span>/);
        const hoursOffset = zone?.slice(3) || '+0';
        const [hours,minutes = '0'] = hoursOffset.slice(1).split(':');
        const offset = (Number(hours)*60+Number(minutes))*(hoursOffset[0] === '-' ? -1 : 1);
        const start = clock && zone ? new Date(Date.parse(date+'T'+clock+':00Z')-offset*60000).toISOString() : undefined;
        return name && teams.length === 2 ? [{date,start,teams,name,source:'observer',sourceId:id,
          ...(cornerPair(score) ? {score} : {})}] : [];
      });
  });
}

export function parseEnglishReferees(csv) {
  const [header,...lines] = csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const columns = csvFields(header);
  if (!['Date','Time','HomeTeam','AwayTeam','FTHG','FTAG','Referee'].every(key => columns.includes(key))) return [];
  return lines.flatMap(line => {
    const row = csvFields(line);
    const get = key => row[columns.indexOf(key)]?.trim();
    const start = csvKickoff(get('Date'),get('Time'));
    const teams = ['HomeTeam','AwayTeam'].map(key => csvTeamIds.E0[get(key)]);
    const score = ['FTHG','FTAG'].map(key => goals(get(key)));
    const name = get('Referee');
    return start && teams.every(Boolean) && cornerPair(score) && name ?
      [{start,ids:teams.map(String),score,name,source:'csv'}] : [];
  });
}

export function wikipediaRefereeUrl(league,season,stage = 'league_phase') {
  const tournament = {'uefa.champions':'Champions','uefa.europa':'Europa','uefa.europa.conf':'Conference'}[league];
  return refereeSources.wiki+encodeURIComponent(season+'–'+String(season+1).slice(-2)+'_UEFA_'+tournament+'_League_'+stage);
}

export function parseWikiReferees(html) {
  return html.split(/<div\b[^>]*class="footballbox"[^>]*>/).slice(1).flatMap(box => {
    const date = capture(box,/<span class="[^"]*dtstart[^"]*">(\d{4}-\d\d-\d\d)<\/span>/);
    const teams = ['fhome','faway'].map(side => {
      const cell = capture(box,new RegExp('<th class="'+side+'"[^>]*>([\\s\\S]*?)</th>'));
      return refereeText(cell?.replace(/<sup\b[\s\S]*?<\/sup>/g,''));
    });
    const score = refereeText(capture(box,/<th class="fscore"[^>]*>([\s\S]*?)<\/th>/))
      .match(/^(\d+)\s*[–−-]\s*(\d+)(?:\s*\((?:a\.e\.t\.|pen\.)\))?$/i)?.slice(1).map(Number);
    const name = refereeText(capture(box,/<div>Referee:\s*(?:<a\b[^>]*>)?([^<(]+?)(?:<\/a>|\s*\()/));
    return date && teams.every(Boolean) && name ? [{date,teams,name,source:'wiki',...(score ? {score} : {})}] : [];
  });
}

export const japanScheduleUrl = season => refereeSources.japan+'/SFMS01/search?competition_years='+season+'&competition_frame_ids=1';
export const japanMatchUrl = id => refereeSources.japan+'/SFMS02/?match_card_id='+id;
const japanTeams = {'福岡':'7107','神戸':'7477','広島':'7114','千葉':'7111','Ｃ大阪':'7109','岡山':'22522','Ｇ大阪':'7102',
  '浦和':'3385','名古屋':'7108','清水':'7104','東京Ｖ':'3393','川崎Ｆ':'7112','FC東京':'3384','町田':'22167',
  '柏':'7476','水戸':'131701','横浜FM':'7116','鹿島':'7115','長崎':'19001','京都':'21361','湘南':'6902','横浜FC':'7145','新潟':'7113'};
const jpTeams = new Map(Object.entries(japanTeams).map(([name,id]) => [name.normalize('NFKC'),id]));

export function parseJapanSchedule(html) {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([,row]) => {
    const fields = cells(row);
    const id = capture(fields[6] ?? '',/\/SFMS02\/\?match_card_id=(\d+)/);
    const parts = refereeText(fields[3]).match(/^(\d\d)\/(\d\d)\/(\d\d)/)?.slice(1);
    const ids = [fields[5],fields[7]].map(value => jpTeams.get(refereeText(value).normalize('NFKC')));
    const score = refereeText(fields[6]).match(/^(\d+)\s*-\s*(\d+)(?:\s*\(PK[^)]*\))?$/)?.slice(1).map(Number);
    return id && parts && ids.every(Boolean) && score ?
      [{date:'20'+parts.join('-'),ids,score,source:'japan',sourceId:id}] : [];
  });
}

export function parseJapanReferee(html) {
  const name = refereeText(capture(html,/<dt[^>]*>\s*主審\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/));
  return /^[\p{Script=Han}\p{Script=Katakana}ー]+(?: [\p{Script=Han}\p{Script=Katakana}ー]+)*$/u.test(name) ? name : null;
}

export function matchReferee(rows,league,fixture,{pending = false} = {}) {
  const kickoff = new Date(fixture.start);
  const date = localDay[league]?.format(kickoff);
  const possibleDates = date ? [date] : [-1,0,1].map(offset =>
    new Date(+kickoff+offset*86400000).toISOString().slice(0,10));
  const variants = fixture.teams.map((id,i) => new Set([...englishTeams.get(id) ?? [],
    ...teamVariants([...(also[id] ?? []),...(fixture.names?.[i] ?? [])])]));
  const matching = rows.filter(row => {
    const when = row.start && Date.parse(row.start) === Date.parse(fixture.start);
    if (!when && (!possibleDates.includes(row.date) || pending && row.start)) return false;
    if (pending ? row.score != null : !cornerPair(row.score) || !row.score.every((n,i) => n === fixture.score?.[i])) return false;
    if (row.ids) return row.ids.every((id,i) => id === fixture.teams[i]);
    return row.teams?.every((name,i) => teamVariants([name]).some(variant => variants[i].has(variant)));
  });
  const unique = new Map(matching.flatMap(row => {
    const referee = footballReferee(row.name);
    return referee ? [[referee.key,{...referee,source:row.source,...(row.sourceId ? {sourceId:row.sourceId} : {})}]] : [];
  }));
  return unique.size === 1 ? unique.values().next().value : null;
}

export function australianRoundUrl(season) {
  return 'https://www.ultimatealeague.com/matches/?season='+season+'-'+String(season+1).slice(-2);
}

export function parseAustralianLinks(html) {
  const matches = new Set([...html.matchAll(/href="https:\/\/www\.ultimatealeague\.com\/match\/\?match_id=(\d+)"/g)].map(m => m[1]));
  const previous = capture(html,/href="(https:\/\/www\.ultimatealeague\.com\/matches\/\?[^"]+\bround=\d+)"[^>]*>\s*(?:<[^>]+>\s*)*Prev\b/i);
  return {matches:[...matches],previous:previous && previous.replaceAll('&amp;','&')};
}

export const australianMatchUrl = id => 'https://www.ultimatealeague.com/match/?match_id='+id;

export function parseAustralianReferee(html,id) {
  const teams = refereeText(capture(html,/<h1\b[^>]*>([^<]+)/)).split(' vs ');
  const date = capture(html,/<h2>\s*Date\s*<\/h2>[\s\S]*?\b(\d\d\/\d\d\/\d{4})\b/);
  const name = refereeText(capture(html,/<h2>\s*Referee\s*<\/h2>[\s\S]*?<a\b[^>]*href="[^"]+referee_id=\d+"[^>]*>([^<]+)<\/a>/));
  const score = html.match(/>(\d+)\s+-\s+(\d+)</)?.slice(1).map(Number);
  return teams.length === 2 && date && cornerPair(score) && name ?
    {date:date.split('/').toReversed().join('-'),teams,score,name,source:'ultimate',sourceId:id} : null;
}

export const frenchRefereeIndex = 'https://ligue1.com/api/sitemap/sitemap-articles-l1-fr';
const frenchDays = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
const weekdayPattern = new RegExp('\\(('+frenchDays.join('|')+')\\b','i');
export function frenchRefereeArticles(xml,season) {
  const first = season+'-07-01';
  const matches = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].flatMap(([,row]) => {
    const url = capture(row,/<loc>(https:\/\/ligue1\.com\/fr\/articles\/[^<]+)<\/loc>/);
    const at = capture(row,/<(?:lastmod|news:publication_date)>(\d{4}-\d\d-\d\d)/);
    return url && at >= first && /les-arbitres-de-la-\d+\w*-journee-de-ligue-1-mc-donald-s/.test(url) ? [{url,at}] : [];
  });
  return matches.sort((a,b) => b.at.localeCompare(a.at)).map(({url}) => url);
}

export function parseFrenchReferees(html) {
  const published = capture(html,/<meta\b[^>]*property="article:published_time"[^>]*content="(\d{4}-\d\d-\d\d)/);
  if (!published) return [];
  const from = new Date(published);
  return cells(html,'p').flatMap(row => {
    const anchor = row.match(/<a\b[^>]*href="https:\/\/ligue1\.com\/fr\/match-sheet\/(l1_championship_match_\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    if (!anchor) return [];
    const teams = refereeText(anchor[2]).split(/\s*[–—]\s*/);
    const plain = refereeText(row.replace(/<br\s*\/?\s*>/gi,'\n'));
    const when = capture(plain,weekdayPattern);
    const name = capture(plain,/Arbitre principal\s*:\s*(.+?)(?:\s+Arbitres? assistants?\b|\s+4e arbitre\b|$)/i);
    if (teams.length !== 2 || !when || !name) return [];
    const days = (frenchDays.indexOf(when.toLowerCase())-from.getUTCDay()+7)%7;
    const date = new Date(+from+days*86400000).toISOString().slice(0,10);
    return [{date,teams,name,source:'ligue1',sourceId:anchor[1]}];
  });
}
