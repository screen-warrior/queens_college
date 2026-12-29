"""Original vector illustrations in black, red and white. No photographs, no third-party art.

Each motif draws inside a 200 by 200 box centered on 0,0. A layout places it on a page.
"""

from __future__ import annotations

import math
import random
from html import escape

R, K, P, W = "#E71939", "#000000", "#FFC2CC", "#FFFFFF"
RED, PALE, SOLID, BLANK = f'fill="{R}"', f'fill="{P}"', f'fill="{K}"', f'fill="{W}"'


def rect(x, y, w, h, a="", r=0):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" {a}/>'


def circ(x, y, r, a=""):
    return f'<circle cx="{x}" cy="{y}" r="{r}" {a}/>'


def path(d, a=""):
    return f'<path d="{d}" {a}/>'


def lines(x1, x2, ys):
    return "".join(path(f"M{x1} {y}H{x2}") for y in ys)


MOTIFS = {
    "map": lambda: path("M-90 -60L-30 -80L30 -60L90 -80V60L30 80L-30 60L-90 80Z", BLANK)
    + path("M-30 -80V60M30 -60V80")
    + path("M-70 40Q-40 -20 0 10T70 -30", f'stroke="{R}" stroke-dasharray="12 10"')
    + circ(70, -30, 9, RED),
    "ball": lambda: circ(0, 0, 70, BLANK)
    + path("M-50 -49Q0 0 -50 49M50 -49Q0 0 50 49")
    + path("M-15 -68A70 70 0 0 1 -15 68Q30 0 -15 -68", PALE),
    "wheel": lambda: circ(0, 10, 62, BLANK)
    + circ(0, 10, 12, RED)
    + "".join(
        path(f"M0 10L{round(62 * math.cos(a))} {round(10 + 62 * math.sin(a))}")
        for a in [i * math.pi / 4 for i in range(8)]
    )
    + path("M44 -34L92 -86H60"),
    "notebook": lambda: rect(-72, -88, 144, 176, BLANK, 6)
    + path("M-44 -88V88", f'stroke="{R}"')
    + lines(-26, 52, [-52, -24, 4, 32, 60])
    + "".join(circ(-72, y, 6, BLANK) for y in (-60, -20, 20, 60)),
    "window": lambda: rect(-76, -86, 152, 166, BLANK)
    + path("M0 -86V80M-76 -4H76")
    + rect(-66, -76, 56, 62, PALE)
    + path("M-90 80H90")
    + path("M20 40L56 8M36 60L64 34"),
    "kettle": lambda: path("M-52 -20Q-60 70 -40 74H40Q60 70 52 -20Z", BLANK)
    + path("M-52 -20H52M-40 -20Q0 -52 40 -20")
    + path("M52 6Q92 0 88 -40")
    + path("M-52 0Q-104 6 -58 52")
    + circ(0, -46, 8, RED)
    + path("M88 -58Q78 -74 90 -88", f'stroke="{R}"'),
    "coat": lambda: path("M-30 -84L-84 -44L-64 -10L-50 -22V84H50V-22L64 -10L84 -44L30 -84Q0 -58 -30 -84Z", BLANK)
    + path("M0 -66V84")
    + "".join(circ(12, y, 5, RED) for y in (-30, 0, 30))
    + rect(-38, 24, 26, 26, PALE),
    "drum": lambda: path("M-60 -46V50Q0 84 60 50V-46", BLANK)
    + f'<ellipse cx="0" cy="-46" rx="60" ry="22" {PALE}/>'
    + path("M-60 0Q0 34 60 0", f'stroke="{R}"')
    + rect(-24, 10, 48, 26, BLANK),
    "sign": lambda: rect(-86, -70, 172, 96, BLANK, 4)
    + path("M0 26V90M-24 90H24")
    + path("M-62 -44H62")
    + path("M-62 -20H34M-62 2H50", f'stroke="{R}" stroke-width="9"'),
    "press": lambda: rect(-80, 34, 160, 34, SOLID)
    + path("M-56 34V-64H56V34")
    + rect(-40, -8, 80, 20, RED)
    + path("M0 -8V-64M0 -46L74 -88")
    + circ(76, -88, 9, BLANK)
    + rect(-48, 14, 96, 8, BLANK),
    "letter": lambda: rect(-86, -52, 172, 116, BLANK, 4)
    + path("M-86 -48L0 22L86 -48")
    + rect(44, 24, 28, 28, RED)
    + path("M-66 40H-14"),
    "clock": lambda: circ(0, 0, 80, BLANK)
    + "".join(
        path(
            f"M{round(66 * math.cos(a))} {round(66 * math.sin(a))}L{round(76 * math.cos(a))} {round(76 * math.sin(a))}"
        )
        for a in [i * math.pi / 6 for i in range(12)]
    )
    + path("M0 0V-52")
    + path("M0 0L36 18", f'stroke="{R}"')
    + circ(0, 0, 6, RED),
    "book": lambda: path("M0 -50Q-44 -78 -92 -58V54Q-44 36 0 64Q44 36 92 54V-58Q44 -78 0 -50Z", BLANK)
    + path("M0 -50V64")
    + path("M-72 -30Q-44 -40 -20 -26M-72 -4Q-44 -14 -20 0M-72 22Q-44 12 -20 26")
    + path("M20 -26Q44 -40 72 -30M20 0Q44 -14 72 -4", f'stroke="{R}"'),
    "key": lambda: circ(-52, 0, 34, BLANK)
    + circ(-52, 0, 12, RED)
    + path("M-18 0H84V30M52 0V22")
    + path("M-74 -28Q-96 -70 -60 -86", f'stroke="{R}"'),
    "chairs": lambda: "".join(
        f'<g transform="translate({x} 0)">' + path("M-20 -56V60M-20 6H24V60M-20 -56H-4V6") + "</g>"
        for x in (-62, 4, 70)
    )
    + path("M-82 6H-40", f'stroke="{R}" stroke-width="10"'),
    "boat": lambda: path("M-90 20H90L58 68H-58Z", BLANK)
    + rect(-46, -20, 74, 40, PALE)
    + path("M-6 -20V-78L48 -36H-6")
    + path("M-96 88Q-72 74 -48 88T0 88T48 88T96 88", f'stroke="{R}"')
    + "".join(circ(x, 0, 7, BLANK) for x in (-30, -8, 14)),
    "bowl": lambda: path("M-84 -6H84Q74 70 0 72Q-74 70 -84 -6Z", BLANK)
    + path("M-34 72H34")
    + path("M-56 24Q0 48 56 24", f'stroke="{R}"')
    + "".join(path(f"M{x} -26Q{x - 14} -44 {x} -58T{x} -88") for x in (-30, 0, 30)),
    "radio": lambda: rect(-88, -42, 176, 112, BLANK, 12)
    + circ(-40, 14, 32, PALE)
    + circ(-40, 14, 10, SOLID)
    + path("M14 -14H70M14 8H70")
    + path("M48 -26V20", f'stroke="{R}"')
    + circ(28, 44, 9, RED)
    + circ(60, 44, 9, BLANK)
    + path("M50 -42L82 -92"),
    "bell": lambda: path("M-60 44Q-42 20 -42 -18Q-42 -66 0 -66Q42 -66 42 -18Q42 20 60 44Z", BLANK)
    + circ(0, 62, 12, RED)
    + path("M0 -66V-86")
    + path("M-84 -20Q-96 6 -86 32M84 -20Q96 6 86 32", f'stroke="{R}"'),
    "ladder": lambda: path("M-42 88L-22 -88M42 88L22 -88")
    + "".join(
        path(f"M{-round(38 - i * 4)} {60 - i * 34}H{round(38 - i * 4)}", f'stroke="{R}"' if i == 2 else "")
        for i in range(5)
    ),
    "quilt": lambda: "".join(
        rect(-84 + c * 42, -84 + r * 42, 42, 42, (RED, BLANK, PALE, SOLID, BLANK)[(r * 3 + c * 2) % 5])
        for r in range(4)
        for c in range(4)
    ),
    "seed": lambda: rect(-56, -74, 112, 148, BLANK, 4)
    + path("M-56 -48H56")
    + path("M0 50V-6Q-34 -6 -34 -34Q0 -34 0 -6Q0 -22 30 -26Q30 2 0 6", PALE)
    + path("M-26 60H26", f'stroke="{R}"'),
    "route": lambda: "".join(
        rect(x, y, 44, 34, BLANK) for x, y in ((-90, -80), (-20, -76), (48, -60), (-64, 30), (24, 40))
    )
    + path("M-68 -40V-8H4V16H72V-14", f'stroke="{R}" stroke-width="7"')
    + circ(-68, -40, 9, RED)
    + circ(72, -14, 9, RED),
    "bridge": lambda: path("M-96 40H96M-50 40V-60M50 40V-60")
    + path("M-96 24Q-70 10 -50 -60Q0 44 50 -60Q70 10 96 24", f'stroke="{R}"')
    + "".join(path(f"M{x} 40V{y}") for x, y in ((-28, -14), (-10, 6), (10, 6), (28, -14)))
    + path("M-90 70Q-60 58 -30 70T30 70T90 70"),
    "lamp": lambda: path("M-46 -10L-24 -70H24L46 -10Z", PALE)
    + path("M0 -10V66M-34 66H34")
    + path("M-60 6L-76 20M60 6L76 20M0 10L0 24", f'stroke="{R}"')
    + path("M20 -10V18"),
    "loom": lambda: path("M-80 -84V84M80 -84V84M-80 -60H80M-80 64H80")
    + "".join(path(f"M{x} -60V64") for x in range(-60, 61, 20))
    + "".join(path(f"M-70 {y}H70", f'stroke="{R}" stroke-width="8"') for y in (24, 38, 52)),
    "mailbox": lambda: path("M-70 30V-20Q-70 -58 -34 -58H40Q74 -58 74 -20V30Z", BLANK)
    + path("M-34 -58Q0 -58 0 -20V30")
    + path("M0 30V90")
    + path("M40 -40V-86H66V-68H40", RED)
    + rect(-56, -14, 40, 24, PALE),
    "snow": lambda: "".join(
        f'<g transform="rotate({a})">' + path("M0 0V-84M0 -56L-20 -74M0 -56L20 -74M0 -30L-14 -42M0 -30L14 -42") + "</g>"
        for a in range(0, 360, 60)
    )
    + circ(0, 0, 10, RED),
    "bookmark": lambda: "".join(
        path(f"M{x} -80H{x + 30}V70L{x + 15} 54L{x} 70Z", a)
        for x, a in ((-82, BLANK), (-36, PALE), (10, BLANK), (56, RED))
    ),
    "sewing": lambda: path("M-84 60H84V36H-84Z", SOLID)
    + path("M-60 36V-54H64V-10H40V-26H-26V36", BLANK)
    + path("M52 -10V30", f'stroke="{R}"')
    + circ(74, -34, 16, BLANK)
    + rect(-20, -78, 18, 24, RED),
    "camera": lambda: rect(-88, -44, 176, 112, BLANK, 10)
    + path("M-40 -44L-26 -70H26L40 -44")
    + circ(0, 12, 40, PALE)
    + circ(0, 12, 18, SOLID)
    + circ(64, -20, 8, RED),
}


def _g(body: str, x: float, y: float, s: float, turn: float = 0) -> str:
    return f'<g transform="translate({x:.0f} {y:.0f}) rotate({turn:.1f}) scale({s})">{body}</g>'


def contour(rng: random.Random) -> str:
    y0 = rng.randint(330, 380)
    out = []
    for i in range(4):
        y, a, b = y0 + i * 26, rng.randint(-26, 26), rng.randint(-26, 26)
        out.append(
            path(f"M0 {y}C160 {y + a} 240 {y - a} 340 {y}S540 {y + b} 640 {y}", 'stroke="#C9C9C9" stroke-width="3"')
        )
    return "".join(out)


def _originals(key: str) -> str | None:
    """The six image records from the starter archive have their own compositions."""
    m = MOTIFS
    if key == "sketchbook":
        signs = "".join(
            rect(x, 70, 130, 90, BLANK)
            + "".join(
                path(f"M{x + 16} {y}H{x + 114}", f'stroke="{R if x == 255 else K}" stroke-width="{w}"') for y, w in rows
            )
            for x, rows in (
                (95, ((92, 10), (120, 4), (140, 4))),
                (255, ((92, 7), (116, 7), (140, 7))),
                (415, ((92, 4), (112, 4), (138, 10))),
            )
        )
        shop = (
            rect(130, 230, 380, 180, BLANK)
            + rect(130, 230, 380, 44, PALE)
            + rect(160, 296, 150, 90)
            + rect(400, 296, 70, 114)
            + circ(456, 356, 5, RED)
            + path("M110 410H530")
        )
        return (
            rect(60, 36, 520, 410, BLANK, 8)
            + signs
            + shop
            + path("M320 172V222M308 210L320 224L332 210", f'stroke="{R}"')
        )
    if key == "proof":
        sheets = "".join(
            f'<g transform="translate({x} {y}) rotate({t})">'
            + rect(-120, -150, 240, 300, BLANK)
            + path("M-86 -104H60", 'stroke-width="12"')
            + lines(-86, 86, [-60, -30, 0, 30, 60])
            + "</g>"
            for x, y, t in ((230, 250, -9), (330, 236, 3), (420, 250, 11))
        )
        return (
            sheets
            + path("M352 190Q380 172 404 196T452 196", f'stroke="{R}"')
            + path("M360 262L430 270M362 250L426 282", f'stroke="{R}"')
            + rect(470, 330, 36, 36, BLANK)
            + path("M476 346L486 358L504 330", f'stroke="{R}" stroke-width="7"')
        )
    if key == "room":
        seats = "".join(
            f'<g transform="translate({320 + 150 * math.cos(a):.0f} {270 + 105 * math.sin(a):.0f}) rotate({math.degrees(a) + 90:.0f})">'
            + rect(-24, -20, 48, 40, BLANK, 8)
            + path("M-24 -20H24", f'stroke="{R if i == 1 else K}" stroke-width="10"')
            + "</g>"
            for i, a in enumerate(i * math.pi / 3 for i in range(6))
        )
        return (
            rect(70, 60, 500, 370, BLANK)
            + path("M70 180V270", f'stroke="{W}" stroke-width="9"')
            + path("M70 180A90 90 0 0 1 160 270H70", 'stroke-dasharray="6 9"')
            + f'<ellipse cx="320" cy="270" rx="86" ry="54" {PALE}/>'
            + seats
            + rect(96, 76, 150, 36)
            + "".join(rect(104 + i * 16, 82, 10, 24, RED if i % 3 == 0 else "") for i in range(8))
        )
    if key == "bookmarks":
        inner = (
            _g(m["window"](), 0, 0, 0.42),
            _g(m["book"](), 0, 0, 0.42),
            path("M-36 6H36L22 28H-22ZM0 6V-36L26 -2", PALE),
            rect(-26, -40, 52, 80, PALE) + path("M-26 -40L10 -26V54L-26 40Z", RED),
        )
        return "".join(
            f'<g transform="translate({128 + i * 128} {240 + (i % 2) * 14}) rotate({(-4, 3, -2, 5)[i]})">'
            + path("M-48 -170H48V170L0 140L-48 170Z", BLANK)
            + f'<g transform="translate(0 -60)">{b}</g>'
            + circ(0, -150, 6, RED)
            + lines(-28, 28, [40, 62, 84])
            + "</g>"
            for i, b in enumerate(inner)
        )
    if key == "delivery":
        blocks = "".join(
            rect(x, y, 100, 76, a)
            for x, y, a in ((50, 330, BLANK), (170, 210, PALE), (290, 320, BLANK), (400, 170, PALE), (500, 60, BLANK))
        )
        return (
            blocks
            + path("M100 316V290H222V300H338V270H452V160H548V146", f'stroke="{R}" stroke-width="9"')
            + circ(100, 316, 15, RED)
            + circ(548, 146, 15, RED)
        )
    if key == "closing":
        return (
            _g(m["bell"](), 200, 210, 1.7)
            + "".join(rect(400, y, 60, 60, BLANK) + path(f"M480 {y + 20}H580M480 {y + 42}H550") for y in (90, 200, 310))
            + path("M410 120L426 138L452 100", f'stroke="{R}" stroke-width="8"')
        )
    return None


def draw(spec: dict, alt: str) -> str:
    """Return one standalone SVG document."""
    rng = random.Random(spec.get("seed", 1))
    motif = spec["motif"]
    body = _originals(motif)
    if body is None:
        art = MOTIFS[motif]()
        layout = spec.get("layout", 0) % 5
        if layout == 0:
            body = (
                contour(rng)
                + circ(rng.randint(420, 540), rng.randint(90, 140), 46, RED + ' stroke="none"')
                + _g(art, 300, 250, 1.75, rng.uniform(-4, 4))
            )
        elif layout == 1:
            body = rect(90, 40, 460, 400, BLANK) + rect(110, 60, 420, 360, 'stroke-width="2"') + _g(art, 320, 235, 1.55)
        elif layout == 2:
            body = (
                path("M213 0V480M427 0V480", 'stroke-width="2"')
                + rect(214, 0, 212, 480, 'fill="#FFF1F3" stroke="none"')
                + "".join(_g(art, x, 240, s, t) for x, s, t in ((107, 0.8, -8), (320, 1.02, 0), (533, 0.8, 8)))
            )
        elif layout == 3:
            body = "".join(
                _g(art, 120 + c * 200, 135 + r * 210, 0.74, rng.uniform(-14, 14)) for r in range(2) for c in range(3)
            )
        else:
            tilt = rng.uniform(-5, 5)
            body = (
                contour(rng)
                + f'<g transform="rotate({tilt:.1f} 320 240)">'
                + rect(150, 24, 340, 430, BLANK)
                + _g(art, 320, 180, 1.25)
                + lines(190, 450, [330, 360, 390])
                + path("M190 420H300", f'stroke="{R}"')
                + "</g>"
            )
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480" role="img">'
        f"<title>{escape(alt)}</title>" + f'<rect width="640" height="480" fill="#F7F7F7"/>'
        f'<g fill="none" stroke="{K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">{body}</g></svg>'
    )
