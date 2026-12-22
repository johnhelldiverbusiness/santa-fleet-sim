"""Stage 2: UTC offset for every grid cell (land and sea) on the delivery night.

Writes web/data/tz_grid.bin: int16 little-endian, n_rows x n_cols (north row first), minutes east of UTC,
evaluated at local delivery start (DST changes during the night are checked in Stage 1 and there are none).
The globe uses it to draw the local-midnight band and the open-window shading along real zone borders.
"""
import json
import sys
from pathlib import Path

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.build_homes import load_zones  # noqa: E402
from pipeline.config import hhmm_to_minutes, load_scenario, val  # noqa: E402
from pipeline.geo import delivery_window_utc  # noqa: E402


def main():
    sc = load_scenario()
    cell = float(val(sc, "data.grid_deg"))
    n_rows, n_cols = int(round(180 / cell)), int(round(360 / cell))
    zones, geoms = load_zones()
    s_min = hhmm_to_minutes(val(sc, "delivery_window.local_start"))
    e_min = hhmm_to_minutes(val(sc, "delivery_window.local_end"))
    date = val(sc, "delivery_window.date_local")
    offsets = np.array([0] + [delivery_window_utc(z, date, s_min, e_min)[2] for z in zones], dtype=np.int16)

    ids = rasterize([(g, i + 1) for i, g in enumerate(geoms)], out_shape=(n_rows, n_cols),
                    transform=from_origin(-180, 90, cell, cell), fill=0, dtype="uint16")
    missing = ids == 0
    if missing.any():  # cell centres in polygon slivers: fall back to nautical time (15 deg per hour)
        lon = -180 + (np.arange(n_cols) + 0.5) * cell
        nautical = (np.round(lon / 15) * 60).astype(np.int16)
        grid = np.where(missing, nautical[None, :], offsets[ids])
    else:
        grid = offsets[ids]
    out = ROOT / "web/data/tz_grid.bin"
    out.write_bytes(grid.astype("<i2").tobytes())
    vals, counts = np.unique(grid, return_counts=True)
    print(f"{n_cols}x{n_rows} -> {out}; {missing.sum()} sliver cells; offsets {vals.min()/60:+.2f}..{vals.max()/60:+.2f} h,"
          f" {len(vals)} distinct")
    (ROOT / "web/data/tz_grid.json").write_text(json.dumps({"n_rows": n_rows, "n_cols": n_cols, "dtype": "<i2",
                                                             "unit": "minutes east of UTC"}))


if __name__ == "__main__":
    main()
