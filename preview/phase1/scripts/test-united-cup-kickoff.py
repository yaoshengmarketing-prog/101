#!/usr/bin/env python3
"""Offline regression: official time markers must retain their semantics."""
import importlib.util
import unittest
from pathlib import Path

path = Path(__file__).with_name("build-tennis-v2-batch.py")
spec = importlib.util.spec_from_file_location("tennis_batch", path)
batch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batch)


def session(home, away, city, venue, marker, first, second):
    return [home, "0 - 0", f"{city} - Group A", away, venue, "RR", marker,
            "H2H", "RR", *first[0].split(), "VS", *first[1].split(), "H2H", "RR",
            "Followed By", "H2H", "RR", *second[0].split(), "VS", *second[1].split(),
            "H2H", "RR", f"Followed By / Doubles Match - {home} vs {away}", "RR", "VS", "MIX"]


class TimeMarkers(unittest.TestCase):
    def test_schedule(self):
        tokens = ["Saturday, January 2, 2027"] + session(
            "FRA", "GBR", "Sydney", "Ken Rosewall Arena", "Starts at 10:30 am",
            ("Diane Parry", "Emma Raducanu"), ("Arthur Fils", "Arthur Fery")
        ) + session(
            "USA", "KAZ", "Perth", "RAC Arena", "Not Before 5:00 pm",
            ("Coco Gauff", "Yulia Putintseva"), ("Ben Shelton", "Alexander Shevchenko")
        )
        html = "<div>" + "".join(f"<span>{part}</span>" for part in tokens) + "</div>"
        matches = batch.parse_united_cup_day(html)
        self.assertEqual(len(matches), 4)
        self.assertEqual([(m["kickoffKind"], m["sessionOrder"], m["taiwanTime"]) for m in matches], [
            ("fixed", 0, "2027/1/2 07:30"),
            ("followed_by", 1, "2027/1/2 07:30"),
            ("not_before", 0, "2027/1/2 17:00"),
            ("followed_by", 1, "2027/1/2 17:00"),
        ])
        self.assertEqual(batch.featured_with_timing(matches[2])["kickoffKind"], "not_before")
        payload = {"match": {"event": "United Cup"}, "stats": 123}
        batch.set_match_timing(payload, matches[3])
        self.assertEqual(payload["match"]["kickoffKind"], "followed_by")
        self.assertEqual(payload["stats"], 123)
        self.assertEqual(sorted(matches[::-1], key=batch.match_sort_key), matches)


if __name__ == "__main__":
    unittest.main()
