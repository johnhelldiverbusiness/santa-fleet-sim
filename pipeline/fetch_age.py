"""Fetch national age structure from the World Bank API and compute the under-18 share per country.

under18 = pop(0-14) + share_of_15_19_under_18 * pop(15-19)
child_share = under18 / total population

Writes data/processed/age_by_country.json  {ISO3: {year, total, age0_14, age15_19, child_share}}
"""
import json
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.config import load_scenario, val  # noqa: E402

INDICATORS = {
    "total": "SP.POP.TOTL",
    "age0_14": "SP.POP.0014.TO",
    "f15_19": "SP.POP.1519.FE",
    "m15_19": "SP.POP.1519.MA",
}


def fetch_indicator(code, first_year, last_year):
    url = f"https://api.worldbank.org/v2/country/all/indicator/{code}"
    params = {"format": "json", "date": f"{first_year}:{last_year}", "per_page": 30000}
    r = requests.get(url, params=params, timeout=120)
    r.raise_for_status()
    meta, rows = r.json()
    out = {}
    for row in rows or []:
        iso3 = row.get("countryiso3code")
        if not iso3 or row["value"] is None:
            continue
        out.setdefault(iso3, {})[int(row["date"])] = float(row["value"])
    return out


def main():
    sc = load_scenario()
    ref_year = val(sc, "data.age_reference_year")
    k = val(sc, "data.share_of_15_19_under_18")
    series = {name: fetch_indicator(code, ref_year - 10, ref_year) for name, code in INDICATORS.items()}

    result = {}
    for iso3 in series["total"]:
        # newest year where all four indicators exist
        years = set(series["total"][iso3])
        for name in ("age0_14", "f15_19", "m15_19"):
            years &= set(series[name].get(iso3, {}))
        if not years:
            continue
        y = max(years)
        total = series["total"][iso3][y]
        a014 = series["age0_14"][iso3][y]
        a1519 = series["f15_19"][iso3][y] + series["m15_19"][iso3][y]
        if total <= 0:
            continue
        result[iso3] = {
            "year": y,
            "total": total,
            "age0_14": a014,
            "age15_19": a1519,
            "child_share": (a014 + k * a1519) / total,
        }

    out = ROOT / "data/processed/age_by_country.json"
    out.write_text(json.dumps(result, indent=1, sort_keys=True))
    print(f"{len(result)} countries/aggregates with age data -> {out}")


if __name__ == "__main__":
    main()
