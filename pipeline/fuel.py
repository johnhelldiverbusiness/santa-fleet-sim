"""Fuel and refuelling physics for the SR-72S (Stage 4). SI units throughout.

Cruise burn (drag-power balance):
    D = m g / (L/D);  thrust power = D V = eta_o * mdot * LHV  =>  mdot = m g V / ((L/D) eta_o LHV)

Climb/descent use energy height E = h + V^2 / (2 g) (specific mechanical energy, metres):
  * idle glide:  dE/dt = -V / (L/D)          -> distance = (L/D) * dE exactly;
  * climb/accel: dE/dt = n_x V, n_x = (T-D)/W -> distance = dE / n_x exactly.
  Times use V ~ sqrt(2 g E) (kinetic energy dominates above Mach 2), giving
      t_glide = (L/D) (sqrt(2 E0/g) - sqrt(2 E1/g)),   t_accel = (sqrt(2 E1/g) - sqrt(2 E0/g)) / n_x.
  Climb fuel = m g dE / (eta_acc LHV).
"""
import math

from pipeline.atmos import tas_from_mach

G = 9.80665


def cruise_burn_kg_s(mass_kg, lift_to_drag, eta, v_ms, lhv_j_kg):
    return mass_kg * G * v_ms / (lift_to_drag * eta * lhv_j_kg)


def energy_height(h_m, v_ms):
    return h_m + v_ms * v_ms / (2 * G)


def glide(e0, e1, lift_to_drag):
    """Idle descent from energy height e0 down to e1 (e0 > e1): (time s, distance m)."""
    t = lift_to_drag * (math.sqrt(2 * e0 / G) - math.sqrt(2 * max(e1, 0) / G))
    return t, lift_to_drag * (e0 - e1)


def accelerate(e0, e1, excess_thrust_g):
    """Climb and accelerate from e0 up to e1: (time s, distance m)."""
    t = (math.sqrt(2 * e1 / G) - math.sqrt(2 * max(e0, 0) / G)) / excess_thrust_g
    return t, (e1 - e0) / excess_thrust_g


def accel_fuel_kg(mass_kg, e0, e1, eta_acc, lhv_j_kg):
    return mass_kg * G * (e1 - e0) / (eta_acc * lhv_j_kg)


class JetModel:
    """Derived SR-72S performance from scenario.json."""

    def __init__(self, sc):
        s = sc["fleet"]["sr72s"]
        v = lambda k: s[k]["value"]  # noqa: E731
        self.lhv = sc["fuel"]["special_fuel_lhv_mj_kg"]["value"] * 1e6
        self.zfw, self.usable, self.reserve = v("zero_fuel_mass_kg"), v("usable_fuel_kg"), v("reserve_fuel_kg")
        self.v = tas_from_mach(v("cruise_mach"), v("cruise_alt_m"))
        self.e_cruise = energy_height(v("cruise_alt_m"), self.v)
        r = sc["refuel"]
        self.v_ref = tas_from_mach(r["mach"]["value"], r["alt_m"]["value"])
        self.e_ref = energy_height(r["alt_m"]["value"], self.v_ref)
        # cruise burn at the mean cruise mass
        self.burn = cruise_burn_kg_s(self.zfw + self.usable / 2, v("cruise_lift_to_drag"),
                                     v("cruise_overall_efficiency"), self.v, self.lhv)
        self.burn_per_m = self.burn / self.v
        self.idle = v("idle_burn_fraction") * self.burn
        # descent cruise -> tanker
        self.desc_t, self.desc_d = glide(self.e_cruise, self.e_ref, v("glide_lift_to_drag"))
        self.desc_fuel = self.idle * self.desc_t
        # join + contact at Mach 0.8 (mass ~ zero-fuel + reserve, rising during transfer: use mid-transfer)
        self.sub_burn = cruise_burn_kg_s(self.zfw + (self.reserve + self.usable) / 2, v("subsonic_lift_to_drag"),
                                         v("subsonic_efficiency"), self.v_ref, self.lhv)
        self.join_t = r["join_min"]["value"] * 60
        self.join_fuel = self.sub_burn * self.join_t
        self.hookup_min_t = r["hookup_min"]["value"] * 60
        self.boom_rate = r["boom_rate_kg_min"]["value"] / 60
        # climb + accelerate back to cruise, starting full
        self.climb_t, self.climb_d = accelerate(self.e_ref, self.e_cruise, v("accel_excess_thrust_g"))
        self.climb_fuel = accel_fuel_kg(self.zfw + self.usable, self.e_ref, self.e_cruise, v("accel_efficiency"), self.lhv)
        # from the ground (take-off) to cruise
        self.to_t, self.to_d = accelerate(0.0, self.e_cruise, v("accel_excess_thrust_g"))
        self.to_fuel = accel_fuel_kg(self.zfw + self.usable, 0.0, self.e_cruise, v("accel_efficiency"), self.lhv)
        # cruise -> landing (idle glide to the ground)
        self.land_t, self.land_d = glide(self.e_cruise, 0.0, v("glide_lift_to_drag"))
        self.land_fuel = self.idle * self.land_t
        # fuel at which the jet must leave the route to refuel
        self.bingo = self.reserve + self.desc_fuel + self.join_fuel

    def contact(self, fuel_at_contact_kg):
        """Boom contact: (time s, transfer kg, fuel burned during contact kg). Tops up to full."""
        deficit = self.usable - fuel_at_contact_kg
        # the jet also burns fuel while on the boom: transfer = deficit + burn * t, and transfer <= boom_rate * t
        t = max(self.hookup_min_t, deficit / (self.boom_rate - self.sub_burn))
        burned = self.sub_burn * t
        return t, deficit + burned, burned

    def cycle(self):
        """One complete refuelling excursion from bingo on the route back to cruise on the route."""
        fuel_contact = self.bingo - self.desc_fuel - self.join_fuel
        ct, transfer, cburn = self.contact(fuel_contact)
        total_t = self.desc_t + self.join_t + ct + self.climb_t
        return {
            "descent_s": self.desc_t, "descent_km": self.desc_d / 1000, "descent_kg": self.desc_fuel,
            "join_s": self.join_t, "join_kg": self.join_fuel,
            "contact_s": ct, "contact_kg": cburn, "transfer_kg": transfer,
            "climb_s": self.climb_t, "climb_km": self.climb_d / 1000, "climb_kg": self.climb_fuel,
            "total_s": total_t,
            "fuel_after_kg": self.usable - self.climb_fuel,
            "cruise_between_s": (self.usable - self.climb_fuel - self.bingo) / self.burn,
        }

    def summary(self):
        return {
            "tas_ms": self.v, "burn_kg_s": self.burn, "burn_kg_h": self.burn * 3600, "burn_kg_km": self.burn_per_m * 1000,
            "refuel_tas_ms": self.v_ref, "bingo_kg": self.bingo, "usable_kg": self.usable, "reserve_kg": self.reserve,
            "takeoff_s": self.to_t, "takeoff_km": self.to_d / 1000, "takeoff_kg": self.to_fuel,
            "landing_s": self.land_t, "landing_km": self.land_d / 1000, "landing_kg": self.land_fuel,
            "subsonic_burn_kg_h": self.sub_burn * 3600,
            "cycle": self.cycle(),
        }


def sr71_reference_burn_kg_h(sc):
    r = sc["fleet"]["sr71_reference"]
    v = lambda k: r[k]["value"]  # noqa: E731
    tas = tas_from_mach(v("cruise_mach"), v("cruise_alt_m"))
    return 3600 * cruise_burn_kg_s(v("zero_fuel_mass_kg") + v("usable_fuel_kg") / 2, v("cruise_lift_to_drag"),
                                   v("cruise_overall_efficiency"), tas, sc["fuel"]["special_fuel_lhv_mj_kg"]["value"] * 1e6)
