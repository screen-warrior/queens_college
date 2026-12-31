"""Exact integer weighting. Used by the generator and again whenever a release is published."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable

import numpy as np

Ints = np.ndarray


def largest_remainder(total: int, weights: Ints) -> Ints:
    """Split one integer total by integer weights. Ties go to the lowest index."""
    w = weights.astype(np.int64)
    whole = int(w.sum())
    base = total * w // whole
    left = int(total - base.sum())
    order = np.lexsort((np.arange(len(w)), -(total * w % whole)))
    base[order[:left]] += 1
    return base


def split_groups(group: Ints, totals: Ints, factors: Ints) -> Ints:
    """Share totals[group] among each group's rows by factor. Every group adds up exactly."""
    order = np.argsort(group, kind="stable")
    g, f = group[order], factors[order].astype(np.int64)
    run = np.cumsum(f)
    first = np.r_[True, g[1:] != g[:-1]]
    before = np.maximum.accumulate(np.where(first, run - f, 0))
    size = np.bincount(g, weights=f, minlength=len(totals)).astype(np.int64)
    t, s, upto = totals[g].astype(np.int64), size[g], run - before
    out = np.empty(len(group), dtype=np.int64)
    out[order] = t * upto // s - t * (upto - f) // s
    return out


def smallest(home: Ints, weights: Ints, homes: int) -> Ints:
    """A household's weight is the smallest weight in it, so a count of households never exceeds the people in them."""
    out = np.full(homes, np.iinfo(np.int64).max)
    np.minimum.at(out, home, weights)
    return out


def recalibrate(db: sqlite3.Connection, pairs: Iterable[tuple[str, int]]) -> int:
    """Refresh area totals and every weight for the given county-years. The caller owns the transaction."""
    touched = 0
    for fips, year in sorted(set(pairs)):
        total, aapi = db.execute(
            "SELECT total_residents,aapi_residents FROM observation WHERE county_fips=? AND year=?", (fips, year)
        ).fetchone()
        zones = np.array(
            db.execute(
                "SELECT zone_no,aapi_weight,other_weight FROM zone WHERE county_fips=? ORDER BY zone_no", (fips,)
            ).fetchall()
        )
        n_aapi = largest_remainder(aapi, zones[:, 1])
        n_other = largest_remainder(total - aapi, zones[:, 2])
        homes = np.array(
            db.execute(
                "SELECT h.household_id,h.zone_no,h.factor,h.weight FROM household h JOIN zone z USING(zone_no) WHERE h.year=? AND z.county_fips=? ORDER BY h.household_id",
                (year, fips),
            ).fetchall()
        )
        people = np.array(
            db.execute(
                """SELECT p.person_id,p.household_id,p.aapi,p.weight FROM zone z CROSS JOIN household h ON h.year=? AND h.zone_no=z.zone_no
               CROSS JOIN person p ON p.household_id=h.household_id WHERE z.county_fips=?""",
                (year, fips),
            ).fetchall()
        )
        # Everyone in a household shares its factor. The generator does the same.
        home = np.searchsorted(homes[:, 0], people[:, 1])
        area = np.searchsorted(zones[:, 0], homes[:, 1])
        slot = area[home] * 2 + people[:, 2]
        weights = split_groups(slot, np.column_stack([n_other, n_aapi]).ravel(), homes[home, 2])
        changed = weights != people[:, 3]
        db.executemany(
            "UPDATE person SET weight=? WHERE person_id=?",
            zip(weights[changed].tolist(), people[changed, 0].tolist(), strict=True),
        )
        home_weights = smallest(home, weights, len(homes))
        moved = home_weights != homes[:, 3]
        db.executemany(
            "UPDATE household SET weight=? WHERE household_id=?",
            zip(home_weights[moved].tolist(), homes[moved, 0].tolist(), strict=True),
        )
        n_homes = np.bincount(area, weights=home_weights, minlength=len(zones)).astype(int)
        db.executemany(
            "REPLACE INTO zone_year VALUES(?,?,?,?,?)",
            zip(
                zones[:, 0].tolist(),
                [year] * len(zones),
                n_aapi.tolist(),
                n_other.tolist(),
                n_homes.tolist(),
                strict=True,
            ),
        )
        db.execute(
            "UPDATE observation SET total_households=? WHERE county_fips=? AND year=?", (int(n_homes.sum()), fips, year)
        )
        touched += int(changed.sum() + moved.sum())
    return touched
