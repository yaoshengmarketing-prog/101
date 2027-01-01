"""Coordinates for straight-line football travel from the previous match."""
import json
from math import isfinite
from pathlib import Path
import time
from unicodedata import normalize, combining
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# Exact venue IDs for two ESPN addresses that give a region or another city.
CITY_CORRECTIONS = {"10681": "Troyes", "3153": "Redcliffe"}
COUNTRIES = {
    "australia": "AU", "austria": "AT", "belgium": "BE", "czech republic": "CZ",
    "czechia": "CZ", "denmark": "DK", "england": "GB", "france": "FR", "germany": "DE",
    "greece": "GR", "italy": "IT", "japan": "JP", "monaco": "MC", "netherlands": "NL",
    "new zealand": "NZ", "norway": "NO", "poland": "PL", "portugal": "PT",
    "scotland": "GB", "spain": "ES", "switzerland": "CH", "turkey": "TR",
    "united kingdom": "GB", "wales": "GB",
}


def location_key(text):
    folded = "".join(c for c in normalize("NFKD", str(text or "").casefold()) if not combining(c))
    return " ".join(folded.replace("-", " ").split())


def venue_city(venue):
    return CITY_CORRECTIONS.get(str(venue.get("id"))) or (venue.get("address") or {}).get("city")


def coordinate_pair(lat, lon):
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if isfinite(lat) and isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180:
        return lat, lon
    return None


class VenueCoordinates:
    def __init__(self, path, *, offline=False):
        self.path = Path(path)
        self.rows = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else {}
        self.offline = offline
        self.stopped = False
        self.deadline = None
        self.attempted = set()
        self.dirty = False

    def geocode(self, city, country):
        country_code = COUNTRIES.get(location_key(country))
        if not city or not country_code:
            return None
        key = f"{country_code}/{location_key(city)}"
        if key in self.rows:
            return coordinate_pair(*self.rows[key]["point"])
        if self.offline or self.stopped or key in self.attempted:
            return None
        if self.deadline is None:
            self.deadline = time.monotonic() + 30
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            return None
        self.attempted.add(key)
        params = {"name": city, "countryCode": country_code, "count": 10, "language": "en"}
        request = Request("https://geocoding-api.open-meteo.com/v1/search?" + urlencode(params),
                          headers={"User-Agent": "Uncai101-Preview/1.0 (public football data batch)"})
        try:
            with urlopen(request, timeout=min(4, remaining)) as response:
                rows = json.load(response).get("results", [])
        except (OSError, ValueError) as err:
            if isinstance(err, HTTPError) and err.code in (403, 429):
                self.stopped = True
            print("足球場地定位失敗", city, err)
            return None
        exact = [row for row in rows if row.get("country_code") == country_code
                 and location_key(row.get("name")) == location_key(city)
                 and row.get("feature_code", "").startswith("PPL")]
        if not exact:
            return None
        # Select a municipality (or the principal populated place), never a
        # nearly matching town in another country.
        row = max(exact, key=lambda item: item.get("population") or 0)
        point = coordinate_pair(row.get("latitude"), row.get("longitude"))
        if point:
            self.rows[key] = {"point": point, "source": "Open-Meteo／GeoNames", "geonameId": row["id"]}
            self.dirty = True
        return point

    def save(self):
        if self.dirty:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temp = self.path.with_suffix(".tmp")
            temp.write_text(json.dumps(self.rows, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
            temp.replace(self.path)
            self.dirty = False
