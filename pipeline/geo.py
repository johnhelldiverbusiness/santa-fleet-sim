"""Sphere geometry and time-zone window math. Mirrors web/js/geo.js and web/js/timewindow.js."""
import math
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

R_EARTH = 6371008.8  # m, IUGG mean Earth radius (R1)


def haversine_m(lat1, lon1, lat2, lon2, r=R_EARTH):
    """Great-circle distance on a sphere, degrees in, metres out."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1 - a)))  # atan2 form stays exact near antipodes


def utc_offset_minutes(tzid, local_dt):
    """UTC offset (minutes, east positive) in force at the given naive local wall-clock time."""
    aware = local_dt.replace(tzinfo=ZoneInfo(tzid))
    return int(aware.utcoffset().total_seconds() // 60)


def delivery_window_utc(tzid, date_local, start_min, end_min):
    """Delivery window for one zone, as minutes after date_local 00:00 UTC.

    start_min / end_min are local minutes after midnight; end is on the next local day
    if end_min <= start_min (e.g. 22:00 -> 05:00).
    """
    d = datetime.fromisoformat(date_local)
    start_local = d + timedelta(minutes=start_min)
    end_local = d + timedelta(minutes=end_min + (1440 if end_min <= start_min else 0))
    off_s = utc_offset_minutes(tzid, start_local)
    off_e = utc_offset_minutes(tzid, end_local)
    base = d.replace(tzinfo=timezone.utc)
    start_utc = start_local.replace(tzinfo=timezone.utc) - timedelta(minutes=off_s)
    end_utc = end_local.replace(tzinfo=timezone.utc) - timedelta(minutes=off_e)
    return (
        int((start_utc - base).total_seconds() // 60),
        int((end_utc - base).total_seconds() // 60),
        off_s,
        off_e,
    )
