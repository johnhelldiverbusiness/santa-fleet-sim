"""Town list for the Santa tracker: Natural Earth 1:10m populated places (public domain) -> web/data/places.json.

Input: data/raw/places/x/ne_10m_populated_places_simple.shp, from
https://naciscdn.org/naturalearth/10m/cultural/ne_10m_populated_places_simple.zip
"""
import json
import unicodedata
from pathlib import Path

import shapefile

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/raw/places/x/ne_10m_populated_places_simple.shp"


def ascii_name(s):
    """Upper-case letters a 1980s PC could show."""
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().upper().strip()


def main():
    rows = []
    with shapefile.Reader(str(SRC), encoding="utf-8") as r:
        for sr in r.iterShapeRecords():
            d = sr.record.as_dict()
            lon, lat = sr.shape.points[0]
            name = ascii_name(d.get("nameascii") or d["name"])
            if name:
                rows.append([name, ascii_name(d.get("adm1name") or ""), ascii_name(d.get("adm0name") or ""), round(lat, 3), round(lon, 3), int(max(0, d.get("pop_max") or 0))])
    rows.sort(key=lambda x: (-x[5], x[0]))
    out = ROOT / "web/data/places.json"
    out.write_text(json.dumps({"source": "Natural Earth 1:10m populated places (public domain)", "fields": ["name", "region", "country", "lat", "lon", "pop"], "places": rows}, separators=(",", ":")))
    print(len(rows), "places,", out.stat().st_size // 1024, "kB; first", rows[:3])


if __name__ == "__main__":
    main()
