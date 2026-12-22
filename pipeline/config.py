"""Load scenario.json and read values by dotted path. Every tunable number comes from here."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_scenario(path=None):
    return json.loads(Path(path or ROOT / "scenario.json").read_text())


def val(sc, dotted):
    node = sc
    for part in dotted.split("."):
        node = node[part]
    if not isinstance(node, dict) or "value" not in node:
        raise KeyError(f"{dotted} is not a {{value, unit, note}} leaf")
    return node["value"]


def hhmm_to_minutes(s):
    h, m = s.split(":")
    return int(h) * 60 + int(m)
