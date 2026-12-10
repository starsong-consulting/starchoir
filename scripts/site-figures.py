#!/usr/bin/env python3
"""Regenerates the two inline SVG figures in site/index.html between their marker comments."""
import html
import math
import pathlib
import re

SITE = pathlib.Path(__file__).resolve().parent.parent / "site" / "index.html"


def score():
    x0, x1, t0, t1, now = 356, 1172, 9.0, 17.0, 15.6
    def x(t): return x0 + (t - t0) / (t1 - t0) * (x1 - x0)
    rows = [
        ("Migrate billing to the new API", "Claude Code, workstation", [(9.2, 10.6), (11.0, 12.9), (13.4, 15.5)], [10.7, 15.55]),
        ("Firmware log parser", "Pi, laptop", [(9.5, 11.8), (12.2, 14.1), (14.3, 15.45)], [11.9, 15.5]),
        ("Fix flaky upload test", "Pi, build-server", [(10.1, 12.4), (13.0, now)], [12.5]),
        ("Review release notes", "Codex, workstation", [(13.8, now)], []),
        ("Write parser fixtures", "Gemini CLI, laptop, thread", [(12.3, 13.9)], []),
        ("Docs site redesign", "Antigravity, workstation", [(9.0, 10.2), (10.8, 12.0)], [10.3]),
        ("Backup rotation script", "Pi, build-server", [(9.4, 9.9), (14.6, 15.2)], []),
    ]
    answers = [10.72, 11.92, 12.52]
    row, top = 46, 40
    bottom = top + row * len(rows) - 14
    out = [f'<svg viewBox="0 0 1200 {top + row * len(rows) + 40}" class="score" role="img" aria-label="A working day of seven agent sessions drawn as staves. Thick lines show when each session worked, circles show when it waited for an answer, and vertical lines show when you answered.">']
    for t in range(9, 18):
        if abs(t - now) > .6:
            out.append(f'<text x="{x(t):.1f}" y="{top - 18}" class="hour">{t:02d}:00</text>')
    for a in answers:
        out.append(f'<line x1="{x(a):.1f}" x2="{x(a):.1f}" y1="{top - 6}" y2="{bottom}" class="bar"/>')
    out.append(f'<line x1="{x(now):.1f}" x2="{x(now):.1f}" y1="{top - 30}" y2="{bottom}" class="now"/>')
    out.append(f'<text x="{x(now) + 8:.1f}" y="{top - 18}" class="nowlabel">now</text>')
    for i, (name, meta, work, waits) in enumerate(rows):
        y = top + i * row + 10
        out.append(f'<text x="0" y="{y - 1}" class="name">{html.escape(name)}</text>')
        out.append(f'<text x="0" y="{y + 16}" class="meta">{html.escape(meta)}</text>')
        out.append(f'<line x1="{x0}" x2="{x1}" y1="{y}" y2="{y}" class="staff"/>')
        for a, b in work:
            out.append(f'<line x1="{x(a):.1f}" x2="{x(b):.1f}" y1="{y}" y2="{y}" class="work"/>')
        for w in waits:
            out.append(f'<circle cx="{x(w):.1f}" cy="{y}" r="6.5" class="{"wait open" if w > 15 else "wait"}"/>')
    out.append(f'<text x="{x(answers[0]) + 6:.1f}" y="{bottom + 22}" class="barlabel">You answered three questions from a phone between 10:43 and 12:31.</text>')
    out.append('</svg>')
    return "\n".join(out)


def seating():
    cx, cy = 600, 470
    sections = [("workstation", 196, 250), ("laptop", 256, 304), ("build-server", 310, 344)]
    radii = [210, 300, 390]
    voices = {
        (0, 2, .25): ("Migrate billing to the new API", "Claude Code", "wait"),
        (0, 1, .7): ("Review release notes", "Codex", "busy"),
        (0, 0, .1): ("Docs site redesign", "Antigravity", "idle"),
        (1, 2, .6): ("Firmware log parser", "Pi", "wait"),
        (1, 1, .9): ("Write parser fixtures", "Gemini CLI", "idle"),
        (2, 1, .35): ("Fix flaky upload test", "Pi", "busy"),
        (2, 2, .8): ("Backup rotation script", "Pi", "idle"),
    }
    out = ['<svg viewBox="0 0 1200 610" class="seating" role="img" aria-label="Agent sessions seated in arcs by machine. Each connects out to the coordinator in the middle, which you reach from a browser or phone through your HTTPS proxy.">']
    for label, a0, a1 in sections:
        am = math.radians((a0 + a1) / 2)
        out.append(f'<text x="{cx + 425 * math.cos(am):.0f}" y="{cy + 425 * math.sin(am):.0f}" class="section">{label}</text>')
        for ri, r in enumerate(radii):
            n = 5 + ri * 2
            for k in range(n):
                a = math.radians(a0 + (a1 - a0) * (k + .5) / n)
                out.append(f'<circle cx="{cx + r * math.cos(a):.1f}" cy="{cy + r * math.sin(a):.1f}" r="2.2" class="seat"/>')
    marks = []
    for (si, ri, f), (name, harness, state) in voices.items():
        _, a0, a1 = sections[si]
        a = math.radians(a0 + (a1 - a0) * f)
        px, py = cx + radii[ri] * math.cos(a), cy + radii[ri] * math.sin(a)
        out.append(f'<line x1="{px:.1f}" y1="{py:.1f}" x2="{cx}" y2="{cy}" class="link {state}"/>')
        anchor = "end" if px < cx - 40 else "start"
        dx = -14 if anchor == "end" else 14
        marks.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="{8 if state == "wait" else 6}" class="v {state}"/>')
        marks.append(f'<text x="{px + dx:.1f}" y="{py - 2:.1f}" text-anchor="{anchor}" class="vname">{html.escape(name)}</text>')
        marks.append(f'<text x="{px + dx:.1f}" y="{py + 15:.1f}" text-anchor="{anchor}" class="vmeta">{harness}{", waiting for you" if state == "wait" else ""}</text>')
    out += marks
    out.append(f'<circle cx="{cx}" cy="{cy}" r="12" class="hub"/>')
    out.append(f'<text x="{cx + 22}" y="{cy + 5}" class="hublabel">coordinator on 127.0.0.1</text>')
    out.append(f'<line x1="{cx}" y1="{cy + 12}" x2="{cx}" y2="{cy + 104}" class="proxy"/>')
    out.append(f'<text x="{cx + 14}" y="{cy + 64}" class="vmeta">HTTPS proxy, e.g. Tailscale Serve</text>')
    out.append(f'<circle cx="{cx}" cy="{cy + 114}" r="9" class="you"/>')
    out.append(f'<text x="{cx + 22}" y="{cy + 119}" class="hublabel">you, in a browser or on a phone</text>')
    out.append('</svg>')
    return "\n".join(out)


page = SITE.read_text()
for name, svg in (("score", score()), ("seating", seating())):
    page, n = re.subn(rf"<!-- figure:{name} -->.*?<!-- /figure:{name} -->", lambda _: f"<!-- figure:{name} -->\n{svg}\n<!-- /figure:{name} -->", page, flags=re.S)
    if n != 1:
        raise SystemExit(f"marker for {name} not found")
SITE.write_text(page)
