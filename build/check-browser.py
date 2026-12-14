#!/usr/bin/env python3
"""check-browser.py [FILE_OR_URL]: open every wiki page in headless Chromium.

Checks that each page shows its heading, that every formula is rendered without an error, that
relative links open the right page inside the wiki, that links to other repository files go to
GitHub, and that the page reports no errors. Needs python3-playwright with its Chromium.

Author: Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
"""
import os, re, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stage import ROOT, SITE, pages

url = sys.argv[1] if len(sys.argv) > 1 else "file://" + os.path.join(ROOT, "index.html")
bad = []
def say(name, ok, detail=""):
    print(f"{'ok  ' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}")
    if not ok: bad.append(name)

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1300, "height": 1000})
    errors = []
    def console(m):
        where = m.location.get("url", "")
        # TiddlyWiki asks its own address with OPTIONS whether it can save there; GitHub Pages answers 405
        save_probe = "status of 405" in m.text and where.split("#")[0] == url.split("#")[0]
        if m.type == "error" and "favicon" not in where and not save_probe:
            errors.append(f"{m.text} {where}")
    pg.on("console", console)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(url)
    frame = lambda t: pg.locator(f'.tc-tiddler-frame[data-tiddler-title="{t}"]')
    frame(SITE["default"]).wait_for(timeout=60000)
    say("start page", True, SITE["default"])
    total = 0
    for t, f in pages():
        pg.evaluate("t => { const s = new $tw.Story({wiki: $tw.wiki}); s.saveStoryList([t]); }", t)
        frame(t).wait_for(timeout=15000)
        pg.wait_for_timeout(150)
        fr = frame(t)
        src = re.sub(r"```.*?```|`[^`]*`", "", open(os.path.join(ROOT, t), encoding="utf-8").read(), flags=re.S)
        want = len(re.findall(r"\$\$.+?\$\$|(?<![\\$])\$[^$\n]+?\$(?!\d)", src, re.S))
        got, err = fr.locator(".katex").count(), fr.locator(".katex-error, .tc-error").count()
        missing = fr.locator(".tc-tiddler-body a.tc-tiddlylink-missing").count()
        h1 = fr.locator("h1").first.inner_text()
        tables = len(re.findall(r"^\|:?-[:\-| ]+\|$", src, re.M))
        ok = got == want and not err and not missing and h1 and fr.locator(".tc-tiddler-body table").count() == tables
        total += got
        if not ok: say(t, False, f"{got} of {want} formulas, {err} errors, {missing} missing links, {fr.locator('table').count()} of {tables} tables, h1 {h1!r}")
    say("pages", not bad, f"{len(pages())} opened, {total} formulas rendered")
    pg.evaluate("t => { const s = new $tw.Story({wiki: $tw.wiki}); s.saveStoryList([t]); }", SITE["default"])
    frame(SITE["default"]).locator('a[href="report/README.md"]').click()
    frame("wiki/report/README.md").wait_for(timeout=10000)
    frame("wiki/report/README.md").locator('a[href="03-results.md"]').click()
    frame("wiki/report/03-results.md").wait_for(timeout=10000)
    say("links between pages", pg.url.split("#")[0] == url.split("#")[0], "start page -> report -> results")
    opened = []
    pg.evaluate("() => { window.__o = []; window.open = u => { window.__o.push(u); }; }")
    frame("wiki/report/README.md").locator('a[href$=".pdf"]').click()
    opened = pg.evaluate("window.__o")
    say("link to the PDF", opened == [SITE["repository"] + "docs/intonation-report.pdf"], str(opened))
    say("no page errors", not errors, "; ".join(errors[:3]))
    pg.evaluate("t => { const s = new $tw.Story({wiki: $tw.wiki}); s.saveStoryList([t]); }", "wiki/report/03-results.md")
    pg.wait_for_timeout(500)
    shots = os.path.join(ROOT, "build", "tw")
    pg.screenshot(path=os.path.join(shots, "results.png"))
    pg.evaluate("t => { const s = new $tw.Story({wiki: $tw.wiki}); s.saveStoryList([t]); }", "wiki/math/03-sub-sample-pitch-estimation.md")
    pg.wait_for_timeout(500)
    pg.screenshot(path=os.path.join(shots, "math.png"))
    b.close()
sys.exit(1 if bad else 0)
