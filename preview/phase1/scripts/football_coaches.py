"""Dated men's senior club coaching tenures from Wikidata."""
import json
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode
from urllib.request import Request, urlopen

try:
    from zhconv import convert
except ImportError:
    convert = None

# Reviewed senior men's club article titles, keyed by ESPN team ID. Do not
# resolve abbreviated ESPN names by fuzzy matching (e.g. Milan or Newcastle).
CLUB_ARTICLES = {
    "306": "Hull City A.F.C.", "331": "Brighton & Hove Albion F.C.",
    "337": "Brentford F.C.", "349": "AFC Bournemouth", "357": "Leeds United F.C.",
    "359": "Arsenal F.C.", "360": "Manchester United F.C.", "361": "Newcastle United F.C.",
    "362": "Aston Villa F.C.", "363": "Chelsea F.C.", "364": "Liverpool F.C.",
    "366": "Sunderland A.F.C.", "367": "Tottenham Hotspur F.C.", "368": "Everton F.C.",
    "370": "Fulham F.C.", "371": "West Ham United F.C.", "373": "Ipswich Town F.C.",
    "379": "Burnley F.C.", "380": "Wolverhampton Wanderers F.C.", "382": "Manchester City F.C.",
    "384": "Crystal Palace F.C.", "388": "Coventry City F.C.", "393": "Nottingham Forest F.C.",
    "83": "FC Barcelona", "86": "Real Madrid CF", "88": "RCD Espanyol", "89": "Real Sociedad",
    "94": "Valencia CF", "97": "CA Osasuna", "101": "Rayo Vallecano", "102": "Villarreal CF",
    "243": "Sevilla FC", "1068": "Atlético Madrid", "1538": "Levante UD", "2922": "Getafe CF",
    "103": "AC Milan", "104": "AS Roma", "105": "Atalanta BC", "109": "ACF Fiorentina",
    "110": "Inter Milan", "111": "Juventus FC", "112": "SS Lazio", "113": "US Lecce",
    "118": "Udinese Calcio", "239": "Torino FC", "2572": "Como 1907", "2925": "Cagliari Calcio",
    "3263": "Genoa CFC", "3997": "US Sassuolo Calcio", "4007": "AC Monza",
    "4057": "Frosinone Calcio", "17530": "Venezia FC",
    "160": "Paris Saint-Germain FC", "167": "Olympique Lyonnais", "169": "Stade Rennais FC",
    "170": "ES Troyes AC", "172": "AJ Auxerre", "174": "AS Monaco FC",
    "176": "Olympique de Marseille", "179": "Toulouse FC", "273": "FC Lorient",
    "2502": "OGC Nice", "2697": "Le Mans FC", "6997": "Stade Brestois 29", "7868": "Angers SCO",
    "5321": "Adelaide United FC", "5322": "Perth Glory FC", "5323": "Newcastle Jets FC",
    "5326": "Brisbane Roar FC", "5327": "Sydney FC", "5328": "Melbourne Victory FC",
    "8352": "Wellington Phoenix FC", "13696": "Western Sydney Wanderers FC",
    "19340": "Macarthur FC", "22344": "Auckland FC",
    "132": "Bayern Munich", "124": "Borussia Dortmund", "131": "Bayer 04 Leverkusen",
    "11420": "RB Leipzig", "125": "Eintracht Frankfurt", "134": "VfB Stuttgart",
    "126": "SC Freiburg", "3841": "FC Augsburg", "10388": "SV Elversberg",
    "7911": "TSG 1899 Hoffenheim", "137": "SV Werder Bremen", "122": "1. FC Köln",
    "2950": "1. FSV Mainz 05", "127": "Hamburger SV", "3307": "SC Paderborn 07",
    "133": "FC Schalke 04", "598": "1. FC Union Berlin", "268": "Borussia Mönchengladbach",
    "85": "RC Celta de Vigo", "87": "Racing de Santander", "90": "Deportivo de La Coruña",
    "93": "Athletic Bilbao", "96": "Deportivo Alavés", "99": "Málaga CF",
    "244": "Real Betis", "3751": "Elche CF", "107": "Bologna FC 1909",
    "114": "SSC Napoli", "115": "Parma Calcio 1913", "166": "Lille OSC",
    "175": "RC Lens", "180": "RC Strasbourg Alsace", "3236": "Le Havre AC", "6851": "Paris FC",
    "5325": "Central Coast Mariners FC", "11143": "Melbourne City FC",
    "142": "Feyenoord", "148": "PSV Eindhoven", "432": "Galatasaray S.K. (football)",
    "436": "Fenerbahçe S.K. (football)", "437": "FC Porto", "493": "FC Shakhtar Donetsk",
    "494": "SK Slavia Prague", "510": "Viking FK", "521": "ŠK Slovan Bratislava",
    "570": "Club Brugge KV", "887": "AEK Athens F.C.", "2250": "Sporting CP",
    "2980": "FK Bodø/Glimt", "4411": "LASK", "21922": "Sabah FC (Azerbaijan)",
}


def entity_data(deadline, **params):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("超過足球教練資料請求時間")
    query = urlencode({"action": "wbgetentities", "format": "json", **params})
    request = Request("https://www.wikidata.org/w/api.php?" + query, headers={
        "User-Agent": "Uncai101-Preview/1.0 (public football data batch)",
        "Accept": "application/json",
    })
    with urlopen(request, timeout=min(5, remaining)) as response:
        payload = json.load(response)
    entities = payload.get("entities") if isinstance(payload, dict) else None
    if not isinstance(entities, dict):
        raise ValueError("Wikidata 回應缺少條目")
    return entities


def claim_value(snak):
    return snak.get("datavalue", {}).get("value")


def claim_date(statement, field):
    values = statement.get("qualifiers", {}).get(field, [])
    dates = set()
    for snak in values:
        value = claim_value(snak)
        if value and value.get("precision", 0) >= 11:
            try:
                dates.add(date.fromisoformat(value["time"][1:11]).isoformat())
            except (KeyError, ValueError):
                pass
    return next(iter(dates)) if len(dates) == 1 else None


def parse_tenures(club):
    rows = {}
    for statement in club.get("claims", {}).get("P286", []):
        person = (claim_value(statement["mainsnak"]) or {}).get("id")
        rank = statement.get("rank")
        if not person or rank == "deprecated":
            continue
        start, end = (claim_date(statement, field) for field in ("P580", "P582"))
        qualifiers = statement.get("qualifiers", {})
        # A preferred statement can use an unknown end date for the active
        # coach. An imprecise stated end is never treated as open.
        ongoing_types = {"novalue", "somevalue"} if rank == "preferred" else {"novalue"}
        if end is None and any(snak.get("snaktype") not in ongoing_types for snak in qualifiers.get("P582", [])):
            continue
        if not start or end and end < start:
            continue
        key = (person, start, end)
        rows[key] = {"id": person, "start": start, "end": end,
                     "preferred": rank == "preferred" or rows.get(key, {}).get("preferred", False)}
    # Prefer a recorded end over an undated duplicate of the same tenure.
    closed = {(r["id"], r["start"]) for r in rows.values() if r["end"]}
    return sorted((r for r in rows.values() if r["end"] or (r["id"], r["start"]) not in closed),
                  key=lambda r: (r["start"], r["id"], r["end"] or ""), reverse=True)


def display_label(entity):
    labels = entity.get("labels", {})
    for key in ("zh-tw", "zh-hant", "zh"):
        if key in labels and (convert or key != "zh"):
            name = labels[key]["value"]
            converted = convert(name, "zh-tw") if convert else name
            # Keep transliteration characters that are also valid in Traditional Chinese.
            if len(converted) == len(name):
                converted = "".join(src if src in "里托" else dst for src, dst in zip(name, converted))
            return converted
    return labels.get("en", {}).get("value")


def refresh_coaches(path, team_ids, *, offline=False):
    """Refresh verified club identities in bounded batches. Keep last good rows."""
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    teams = old.copy()
    if offline:
        return teams
    now = datetime.now(timezone.utc)
    deadline = time.monotonic() + 45
    pending = []
    for team_id in sorted(team_ids & CLUB_ARTICLES.keys()):
        checked = old.get(team_id, {}).get("checkedAt")
        if not checked or (now - datetime.fromisoformat(checked)).days >= 1:
            pending.append(team_id)
    for offset in range(0, len(pending), 12):
        ids = pending[offset:offset + 12]
        try:
            clubs = entity_data(deadline, sites="enwiki", titles="|".join(CLUB_ARTICLES[i] for i in ids),
                                props="claims|sitelinks", sitefilter="enwiki")
            by_title = {c.get("sitelinks", {}).get("enwiki", {}).get("title"): c for c in clubs.values()}
            tenures, club_ids = {}, {}
            for team_id in ids:
                club = by_title.get(CLUB_ARTICLES[team_id])
                if not club:
                    continue
                espn_ids = {claim_value(r["mainsnak"]) for r in club.get("claims", {}).get("P13590", [])
                            if r.get("rank") != "deprecated"}
                if espn_ids - {None} and team_id not in espn_ids:
                    continue
                rows = parse_tenures(club)
                if rows:
                    # Current, recent, and last completed tenure suffice for a rolling batch.
                    cutoff = f"{now.year - 2}-01-01"
                    recent = [row for row in rows if not row["end"] or row["end"] >= cutoff]
                    older = [row for row in rows if row["end"] and row["end"] < cutoff]
                    tenures[team_id] = recent + sorted(older, key=lambda row: row["end"], reverse=True)[:1]
                    club_ids[team_id] = club["id"]
            people = sorted({row["id"] for rows in tenures.values() for row in rows})
            labels = {}
            # Most recent rows are used for the current coach and prior coach.
            for first in range(0, len(people), 50):
                entities = entity_data(deadline, ids="|".join(people[first:first + 50]),
                                       props="labels", languages="zh-tw|zh-hant|zh|en")
                labels.update({qid: display_label(entity) for qid, entity in entities.items()})
            for team_id, rows in tenures.items():
                named = [{**row, "name": labels[row["id"]]} for row in rows if labels.get(row["id"])]
                if named:
                    teams[team_id] = {"club": club_ids[team_id], "checkedAt": now.isoformat(timespec="seconds"),
                                      "tenures": named}
        except (OSError, ValueError, KeyError) as err:
            print("足球教練來源暫停，沿用已保存資料", err)
            break
    if teams != old:
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(teams, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        temp.replace(path)
    print(f"足球教練資料 {len(team_ids & teams.keys())}/{len(team_ids)} 隊")
    return teams


def coach_at(team, day):
    rows = team.get("tenures", [])
    active = [row for row in rows if row["start"] <= day and (not row["end"] or day < row["end"])]
    if not active:
        return None, None
    latest = max(row["start"] for row in active)
    if any(latest < row["start"] <= day and row["end"] and row["end"] <= day for row in rows):
        return None, None
    current = [row for row in active if row["start"] == latest]
    # If sources disagree on the same date, use a unique preferred person.
    preferred = [row for row in current if row["preferred"]]
    current = preferred or current
    if len({row["id"] for row in current}) != 1:
        return None, None
    coach = current[0]
    # A long gap in the statements does not establish who immediately preceded
    # the current coach. Allow one off-season when connecting dated tenures.
    earliest_end = (date.fromisoformat(coach["start"]) - timedelta(days=90)).isoformat()
    former = [row for row in rows if row["id"] != coach["id"] and row["start"] < coach["start"]
              and row["end"] and earliest_end <= row["end"] <= coach["start"]]
    end = max((row["end"] for row in former), default=None)
    last = [row for row in former if row["end"] == end]
    previous = last[0] if len({row["id"] for row in last}) == 1 else None
    return coach, previous


def coach_display(team, day, official=None):
    coach, previous = coach_at(team, day)
    # Dated club/league evidence corrects lagging records. A subsequently
    # documented appointment still takes precedence on the next batch.
    if official and official["countFrom"] <= day:
        verified = official.get("verifiedOn", official["countFrom"])
        newer = any(verified < row["start"] <= day for row in team.get("tenures", []))
        if not newer:
            return official
    if coach:
        def traditional(value):
            if not value or not convert:
                return value
            converted = convert(value, "zh-tw")
            if len(converted) == len(value):
                return "".join(src if src in "里托" else dst for src, dst in zip(value, converted))
            return converted

        return {"name": traditional(coach["name"]),
                "startDate": coach["start"], "countFrom": coach["start"],
                "previous": traditional(previous["name"]) if previous else None,
                "source": f"https://www.wikidata.org/wiki/{team['club']}#P286"}
    return {}
