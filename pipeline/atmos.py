"""International Standard Atmosphere (ISO 2533 / US Standard Atmosphere 1976) up to 47 km geopotential altitude.
Mirrors web/js/atmos.js. Returns SI: T [K], p [Pa], rho [kg/m^3], a [m/s]."""
import math

G0 = 9.80665          # m/s^2
R_AIR = 287.05287     # J/(kg K), specific gas constant for dry air (ISO 2533)
GAMMA = 1.4
R_EARTH_ATM = 6356766.0  # m, radius used to convert geometric to geopotential altitude
# base geopotential altitude [m], base temperature [K], lapse rate [K/m], base pressure [Pa]
LAYERS = [
    (0.0, 288.15, -0.0065, 101325.0),
    (11000.0, 216.65, 0.0, 22632.06),
    (20000.0, 216.65, 0.001, 5474.889),
    (32000.0, 228.65, 0.0028, 868.0187),
    (47000.0, 270.65, 0.0, 110.9063),
]


def geopotential(h_geometric):
    return R_EARTH_ATM * h_geometric / (R_EARTH_ATM + h_geometric)


def isa(h_geometric):
    h = geopotential(h_geometric)
    if h < 0 or h > 51000:
        raise ValueError("ISA implemented for 0-51 km")
    base = LAYERS[0]
    for layer in LAYERS:
        if h >= layer[0]:
            base = layer
    hb, tb, lapse, pb = base
    t = tb + lapse * (h - hb)
    if lapse == 0:
        p = pb * math.exp(-G0 * (h - hb) / (R_AIR * tb))
    else:
        p = pb * (t / tb) ** (-G0 / (lapse * R_AIR))
    rho = p / (R_AIR * t)
    a = math.sqrt(GAMMA * R_AIR * t)
    return {"T": t, "p": p, "rho": rho, "a": a}


def tas_from_mach(mach, h_geometric):
    return mach * isa(h_geometric)["a"]
