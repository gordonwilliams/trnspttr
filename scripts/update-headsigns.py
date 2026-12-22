#!/usr/bin/env python3
"""Refresh public/trip-headsigns.json from Transport Victoria GTFS Schedule.

Downloads GTFS.zip, extracts Metro (folder 2) and V/Line (folder 1)
trips.txt, and writes a compact trip_id -> trip_headsign mapping used by
functions/api/trains.js to show each live train's destination.
Run weekly: the static feed is a rolling ~30 days.
"""
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile
from datetime import date

URL = (
    "https://opendata.transport.vic.gov.au/dataset/"
    "3f4e292e-7f8a-4ffe-831f-1953be0fe448/resource/"
    "8af7737c-5c9e-4022-aa98-911aa04370a7/download/gtfs.zip"
)
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "trip-headsigns.json")


def main() -> int:
    tmp = "/tmp/trnspttr-gtfs.zip"
    print("Downloading GTFS Schedule…")
    urllib.request.urlretrieve(URL, tmp)
    mapping = {}
    with zipfile.ZipFile(tmp) as outer:
        for folder in ("1", "2"):  # 1 = V/Line, 2 = Metro
            inner_bytes = outer.read(f"{folder}/google_transit.zip")
            with zipfile.ZipFile(io.BytesIO(inner_bytes)) as inner:
                with inner.open("trips.txt") as f:
                    reader = csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))
                    for row in reader:
                        if row.get("trip_headsign"):
                            mapping[row["trip_id"]] = row["trip_headsign"]
    heads = sorted(set(mapping.values()))
    idx = {h: i for i, h in enumerate(heads)}
    compact = {
        "generated": date.today().isoformat(),
        "headsigns": heads,
        "trips": {k: idx[v] for k, v in mapping.items()},
    }
    with open(OUT, "w") as f:
        json.dump(compact, f, separators=(",", ":"))
    print(f"Wrote {len(mapping)} trips, {len(heads)} destinations to {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
