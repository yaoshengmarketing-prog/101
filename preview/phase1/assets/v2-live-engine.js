(function (global) {
  "use strict";

  const INTERVAL = 5000;
  const WINDOW = 15 * 60 * 1000;
  const rank = { scheduled: 0, live: 1, final: 2 };
  const paths = {
    basketball: { nba: "basketball/nba", ncaam: "basketball/mens-college-basketball", ncaa: "basketball/mens-college-basketball" },
    football: Object.fromEntries(["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "uefa.europa"].map(id => [id, "soccer/" + id])),
    hockey: { nhl: "hockey/nhl" },
    tennis: { atp: "tennis/atp", wta: "tennis/wta" },
  };

  function state(status) {
    if (["live", "in", "進行中", "比賽中"].includes(status)) return "live";
    if (["final", "finished", "post", "已結束", "已完賽", "完賽"].includes(status)) return "final";
    return "scheduled";
  }

  function timestamp(value) {
    return typeof value === "number" ? value : Date.parse(value ?? "");
  }

  function snapshotTime(game) {
    const updated = timestamp(game.updatedAt);
    return Number.isFinite(updated) ? updated : timestamp(game.fetchedAt);
  }

  function score(value) {
    if (!["number", "string"].includes(typeof value) || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function mergeGameSnapshot(current, incoming) {
    if (!current) return incoming;
    if (!incoming) return current;
    const previous = state(current.status);
    const next = state(incoming.status);
    const previousTime = snapshotTime(current);
    const nextTime = snapshotTime(incoming);
    if (rank[next] < rank[previous] ||
        (Number.isFinite(previousTime) && Number.isFinite(nextTime) && nextTime < previousTime)) return current;

    const scoreKeys = ["awayScore", "homeScore"];
    const decreases = scoreKeys.some(key => {
      const before = score(current[key]);
      const after = score(incoming[key]);
      return before !== null && after !== null && after < before;
    });
    const newerFinal = next === "final" && Number.isFinite(nextTime) &&
      (!Number.isFinite(previousTime) || nextTime > previousTime);
    if (previous !== "scheduled" && decreases && !newerFinal) return current;

    const merged = { ...current, ...incoming };
    for (const key of [...scoreKeys, "periodScores", "awaySets", "homeSets"]) {
      if (incoming[key] == null || incoming[key] === "") merged[key] = current[key];
    }
    if (Number.isFinite(nextTime)) {
      // Keep one clock per accepted snapshot, even when the source changes.
      merged.updatedAt = nextTime;
    }
    return merged;
  }

  function kickoffAt(game) {
    const direct = timestamp(game.start || game.kickoff);
    if (Number.isFinite(direct)) return direct;
    const parts = String(game.taiwanDate || "").split(/[/-]/);
    const time = String(game.taiwanTime || "").match(/(?:^|\s)(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (parts.length !== 3 || !time) return NaN;
    const date = parts.map((part, index) => part.padStart(index === 0 ? 4 : 2, "0")).join("-");
    return Date.parse(`${date}T${time[1].padStart(2, "0")}:${time[2]}:00+08:00`);
  }

  function shouldPoll(games, now = Date.now()) {
    return games.some(game => state(game.status) === "live" ||
      (state(game.status) === "scheduled" && kickoffAt(game) - now <= WINDOW));
  }

  function retryDelay(failures) {
    return Math.min(60000, INTERVAL * 2 ** Math.max(0, failures - 1));
  }

  function scoreboardUrls(game) {
    const path = paths[game.sport]?.[game.leagueId];
    const kickoff = kickoffAt(game);
    if (!path || !Number.isFinite(kickoff)) return [];
    // Taiwan's calendar day overlaps two ESPN scoreboard days.
    const day = millis => new Date(millis).toISOString().slice(0, 10).replace(/-/g, "");
    const taiwanDay = Math.floor((kickoff + 8 * 3600000) / 86400000) * 86400000;
    const days = [day(taiwanDay - 86400000), day(taiwanDay)];
    const groups = path.endsWith("mens-college-basketball") ? "&groups=50&limit=300" : "";
    return days.map(date => `https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${date}${groups}`);
  }

  function normalized(value) {
    return String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  }

  function sameSide(aliases, competitor) {
    const team = competitor.team || competitor.athlete || {};
    const keys = [team.id, team.abbreviation, team.displayName, team.shortDisplayName, team.name, team.fullName].map(normalized);
    return aliases.some(alias => alias && keys.includes(normalized(alias)));
  }

  function competitions(payload, tennis) {
    return payload.events.flatMap(event => tennis
      ? [...(event.competitions || []), ...(event.groupings || []).flatMap(group => group.competitions || [])]
      : (event.competitions || []).map(comp => ({
        ...comp, eventId: event.id, date: comp.date || event.date, status: comp.status || event.status,
      })));
  }

  function teamAliases(game, side, table) {
    const team = game[side];
    const aliases = [team?.key, team?.id, team?.name, typeof team === "string" ? team : null,
      side === "away" ? game.jia : game.yi, ...(game[side + "Aliases"] || [])].filter(Boolean);
    const direct = aliases.find(value => Object.hasOwn(table, value));
    const keys = new Set(aliases.map(normalized).filter(Boolean));
    const matches = direct ? [[direct, table[direct]]] : Object.entries(table).filter(([key, row]) =>
      [key, row.english, row.sourceName, row.taiwan, row.espn, row.espnId, ...(row.aliases || [])]
        .some(value => keys.has(normalized(value))));
    if (matches.length !== 1) return aliases;
    const [[key, row]] = matches;
    return [...aliases, key, row.espn, row.espnId, row.english, row.sourceName];
  }

  let teamNamesRequest;
  function loadTeamNames() {
    if (!global.document) return {};
    teamNamesRequest ??= fetch("data/team-names.json", { signal: AbortSignal.timeout(3000) })
      .then(response => response.ok ? response.json() : {})
      .catch(() => ({}));
    return teamNamesRequest;
  }

  function matchCompetition(game, rows, catalog) {
    const tennis = game.sport === "tennis";
    const ids = [game.espnId, game.gameId, game.id, game.fileId]
      .map(id => String(id ?? "").match(/(?:^|[-/:])(\d+)$/)?.[1]).filter(Boolean);
    const kickoff = kickoffAt(game);
    const day = value => Math.floor((value + 8 * 3600000) / 86400000);
    const sameDate = comp => day(timestamp(comp.date || comp.startDate)) === day(kickoff);
    const table = catalog?.[game.leagueId] ?? catalog?.[game.sport] ?? {};
    const away = teamAliases(game, "away", table);
    const home = teamAliases(game, "home", table);
    const candidates = [];
    for (const comp of rows) {
      const sides = comp.competitors || [];
      if (sides.length !== 2) continue;
      const a = tennis ? sides[0] : sides.find(side => side.homeAway === "away");
      const h = tennis ? sides[1] : sides.find(side => side.homeAway === "home");
      if (!a || !h) continue;
      if (!tennis && ids.some(id => id === String(comp.id) || id === String(comp.eventId))) return [comp, a, h];
      const forward = sameSide(away, a) && sameSide(home, h);
      const reverse = tennis && sameSide(away, h) && sameSide(home, a);
      const ordered = reverse ? [comp, h, a] : [comp, a, h];
      // The hub stores numeric ESPN tennis IDs in the feed's competitor order.
      if (tennis && (ids.includes(String(comp.id)) || String(game.id) === String(comp.id))) return ordered;
      if ((forward || reverse) && sameDate(comp) &&
          !candidates.some(([candidate]) => comp.id != null && comp.id === candidate.id)) candidates.push(ordered);
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  function periodScores(away, home) {
    const lines = [away, home].map(side => new Map((side.linescores || []).map((line, index) =>
      [Number(line.period) || index + 1, score(line.displayValue) ?? score(line.value)])));
    const periods = [...new Set([...lines[0].keys(), ...lines[1].keys()])].sort((a, b) => a - b);
    return periods.map(period => ({ period, away: lines[0].get(period) ?? null, home: lines[1].get(period) ?? null }));
  }

  function footballHalves(comp, away, home, awayScore, homeScore) {
    const period = Number(comp.status.period);
    if (period < 1 || period > 2 || awayScore === null || homeScore === null || !Array.isArray(comp.details)) return [];
    const goals = [{ period: 1, away: 0, home: 0 }, { period: 2, away: 0, home: 0 }];
    for (const play of comp.details) {
      if (!play.scoringPlay || play.shootout) continue;
      const team = play.team?.id;
      const side = team != null && String(team) === String(away.team?.id) ? "away"
        : team != null && String(team) === String(home.team?.id) ? "home" : null;
      const minute = String(play.clock?.displayValue || "").match(/^(\d+)['′]/);
      const half = Number(play.period?.number ?? play.period) || (minute ? Number(minute[1]) <= 45 ? 1 : 2 : 0);
      if (!side || !goals[half - 1]) return [];
      goals[half - 1][side] += 1;
    }
    // Incomplete event details cannot establish a half-time score.
    if (goals[0].away + goals[1].away !== awayScore || goals[0].home + goals[1].home !== homeScore) return [];
    return goals.slice(0, period);
  }

  function scoreboardSnapshot(game, rows, fetchedAt, catalog) {
    const match = matchCompetition(game, rows, catalog);
    if (!match) return null;
    const [comp, away, home] = match;
    const type = comp.status?.type;
    if (!type || !["pre", "in", "post"].includes(type.state) ||
        (type.state === "post" && type.completed === false)) return null;
    const status = type.completed ? "final" : state(type.state);
    let periods = periodScores(away, home);
    const tennis = game.sport === "tennis";
    const sets = side => {
      const values = side.linescores || [];
      return values.some(line => typeof line.winner === "boolean")
        ? values.filter(line => line.winner === true).length : null;
    };
    const awayScore = status === "scheduled" ? null : tennis ? sets(away) ?? score(away.score) : score(away.score);
    const homeScore = status === "scheduled" ? null : tennis ? sets(home) ?? score(home.score) : score(home.score);
    if (!periods.length && game.sport === "football") periods = footballHalves(comp, away, home, awayScore, homeScore);
    const winnerSide = status === "final" ? away.winner ? "away" : home.winner ? "home" : "" : "";
    const detail = String(type.name || "");
    const finish = status === "final"
      ? /PENALTY|SHOOTOUT|_SO$/i.test(detail) ? "射門決勝" : /EXTRA|OVERTIME|_AET$|_OT$/i.test(detail) ? "延長" : game.finish || ""
      : "";
    const period = Number(comp.status.period) || (tennis ? periods.at(-1)?.period : null);
    return {
      status, awayScore, homeScore, winnerSide, finish, fetchedAt,
      updatedAt: comp.lastModified || comp.updatedAt || fetchedAt,
      period: period || "",
      clock: status === "live" && !tennis ? comp.status.displayClock || "" : "",
      ...(periods.length ? { periodScores: periods } : {}),
    };
  }

  async function fetchScoreboards(games, request = fetch, now = Date.now, catalog) {
    const groups = new Map();
    const requests = new Map();
    let needsStatic = false;

    async function fetchDay(url, tennis) {
      try {
        const response = await request(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (!response.ok) return { failed: response.status === 429 || response.status >= 500 };
        return { rows: competitions(await response.json(), tennis) };
      } catch {
        return { failed: true };
      }
    }

    for (const game of games) {
      const urls = scoreboardUrls(game);
      if (!urls.length) {
        needsStatic = true;
        continue;
      }
      const key = urls[0];
      if (!groups.has(key)) groups.set(key, { urls, members: [] });
      groups.get(key).members.push(game);
    }

    const updates = new Map();
    let failed = false;
    await Promise.all([...groups.values()].map(async ({ urls, members }) => {
      const days = await Promise.all(urls.map(url => {
        if (!requests.has(url)) requests.set(url, fetchDay(url, members[0].sport === "tennis"));
        return requests.get(url);
      }));
      if (days.every(day => !day.rows)) {
        needsStatic = true;
        if (days.some(day => day.failed)) failed = true;
        return;
      }
      const rows = days.flatMap(day => day.rows || []);
      const fetchedAt = now();
      for (const game of members) {
        let update = scoreboardSnapshot(game, rows, fetchedAt, catalog);
        if (!update && rows.length && catalog == null && game.sport !== "tennis") {
          update = scoreboardSnapshot(game, rows, fetchedAt, await loadTeamNames());
        }
        if (update) updates.set(game, update);
        else needsStatic = true;
      }
    }));
    return { updates, needsStatic, failed };
  }

  function startPolling({ games, refresh, document }) {
    let timer;
    let running = false;
    let resumePending = false;
    let failures = 0;
    const hidden = () => document.hidden;
    function schedule() {
      clearTimeout(timer);
      if (hidden()) return;
      const rows = games();
      if (shouldPoll(rows)) {
        timer = setTimeout(tick, retryDelay(failures));
        return;
      }
      const next = Math.min(...rows.filter(game => state(game.status) === "scheduled")
        .map(kickoffAt).filter(Number.isFinite));
      if (Number.isFinite(next)) timer = setTimeout(tick, Math.min(2147483647, Math.max(0, next - WINDOW - Date.now())));
    }
    async function tick(force = false) {
      if (hidden() || running) return;
      if (!force && !shouldPoll(games())) {
        schedule();
        return;
      }
      running = true;
      try {
        failures = await refresh() ? 0 : failures + 1;
      } catch {
        failures += 1;
      } finally {
        running = false;
        if (resumePending && !hidden()) {
          resumePending = false;
          void tick(true);
        } else {
          schedule();
        }
      }
    }
    document.addEventListener("visibilitychange", () => {
      clearTimeout(timer);
      if (hidden()) {
        resumePending = false;
      } else if (running) {
        resumePending = true;
      } else {
        void tick(true);
      }
    });
    schedule();
  }

  const api = { mergeGameSnapshot, shouldPoll, retryDelay, scoreboardUrls, fetchScoreboards, startPolling };
  if (typeof module !== "undefined" && module.exports) {
    exports.mergeGameSnapshot = mergeGameSnapshot;
    exports.shouldPoll = shouldPoll;
    exports.retryDelay = retryDelay;
    exports.scoreboardUrls = scoreboardUrls;
    exports.fetchScoreboards = fetchScoreboards;
    exports.startPolling = startPolling;
  } else {
    global.V2LiveEngine = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
