"""Exact unit conversions (SI inside the code). Mirrors web/js/units.js; both are unit-tested."""
FT = 0.3048                 # m, exact (international foot, 1959)
MILE = 1609.344             # m, exact (statute mile)
NMI = 1852.0                # m, exact (nautical mile)
KNOT = NMI / 3600.0         # m/s
LB = 0.45359237             # kg, exact
US_GAL = 3.785411784e-3     # m^3, exact
KMH = 1000.0 / 3600.0       # m/s


def m_to_ft(m): return m / FT
def ft_to_m(ft): return ft * FT
def ms_to_kt(v): return v / KNOT
def kt_to_ms(v): return v * KNOT
def ms_to_kmh(v): return v / KMH
def ms_to_mph(v): return v * 3600.0 / MILE
def km_to_mi(km): return km * 1000.0 / MILE
def kg_to_lb(kg): return kg / LB
def k_to_c(k): return k - 273.15
def k_to_f(k): return (k - 273.15) * 9.0 / 5.0 + 32.0
