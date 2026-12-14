#!/usr/bin/env python3
"""check.py: is the built wiki complete? Exit 0 only when every check passes.

1. Every number printed in the PDFs is in the Markdown pages (as often as in the PDF, or more).
2. Equation numbers and links: every relative link of every page leads to a file.
3. Every formula compiles with the KaTeX that TiddlyWiki uses.
4. index.html holds every page with the exact text of its Markdown file, and the settings.

Author: Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
"""
import collections, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stage import ROOT, SITE, pages

bad = []
def say(name, problems, detail):
    print(f"{'ok  ' if not problems else 'FAIL'} {name}: {detail}")
    for p in problems[:15]:
        print("       " + str(p))
    bad.extend(problems)

read = lambda p: open(os.path.join(ROOT, p), encoding="utf-8").read()
ps = pages()

NUM = re.compile(r"\d+(?:\.\d+)?")
for d in SITE["documents"]:
    text = subprocess.run(["pdftotext", "-layout", os.path.join(ROOT, d["tex"][:-4] + ".pdf"), "-"], capture_output=True, text=True, check=True).stdout
    i = text.index("\n", text.rindex(" . . "))                       # the body starts after the table of contents
    body = "\n".join(l for l in text[i:].replace("\f", "\n").split("\n") if not re.fullmatch(r"\s*\d+\s*", l))
    want = collections.Counter(n for n in NUM.findall(body) if "." in n or len(n) > 1)
    md = "\n".join(read(p) for p, _ in ps if p.startswith(f"wiki/{d['key']}/") and not p.endswith(("equations.md", "/README.md")))
    have = collections.Counter(NUM.findall(md))
    miss = [f"{n}: {c} in the PDF, {have[n]} in the pages" for n, c in want.items() if have[n] < c]
    say(f"numbers of {d['tex'][:-4]}.pdf", miss, f"{sum(want.values())} printed, {len(miss)} short")

links, broken = 0, []
for p, _ in ps:
    for t in re.findall(r"\]\(([^)\s]+)\)", re.sub(r"```.*?```|`[^`]*`(?!\])|\$\$.*?\$\$", "", read(p), flags=re.S)):
        if re.match(r"[a-z]+:|#", t): continue
        links += 1
        if not os.path.exists(os.path.join(ROOT, os.path.dirname(p), t.split("#")[0])): broken.append(f"{p} -> {t}")
say("links", broken, f"{links} relative links")

math = []
for p, _ in ps:
    s = re.sub(r"```.*?```|`[^`]*`", "", read(p), flags=re.S)
    for m in re.finditer(r"\$\$(.+?)\$\$|(?<![\\$])\$([^$\n]+?)\$(?!\d)", s, re.S):
        math.append({"page": p, "latex": (m[1] or m[2]).strip(), "display": bool(m[1])})
tw = os.environ["TIDDLYWIKI_DIR"]
js = """const k=require(process.argv[1]);const bad=[];for(const m of JSON.parse(require('fs').readFileSync(0,'utf8'))){
try{k.renderToString(m.latex,{displayMode:m.display,throwOnError:true})}catch(e){bad.push(m.page+': '+e.message.slice(0,140))}}console.log(JSON.stringify(bad))"""
r = subprocess.run(["node", "-e", js, os.path.join(tw, "plugins/tiddlywiki/katex/files/katex.min.js")], input=json.dumps(math), capture_output=True, text=True, check=True)
say("formulas", json.loads(r.stdout), f"{len(math)} compiled with TiddlyWiki's KaTeX")

store = {}
for b in re.findall(r'<script class="tiddlywiki-tiddler-store" type="application/json">(.*?)</script>', read("index.html"), re.S):
    for t in json.loads(b):
        store[t["title"]] = t
say("index.html pages", [p for p, _ in ps if store.get(p, {}).get("text") != read(p)], f"{len(ps)} pages, text identical to the Markdown")
want = {t["title"]: t["text"] for t in json.load(open(os.path.join(ROOT, "build/tw/tiddlers/settings.json"), encoding="utf-8"))}
say("index.html settings", [k for k, v in want.items() if store.get(k, {}).get("text") != v or "\n" in v], f"{len(want)} settings")
need = ["$:/plugins/tiddlywiki/markdown", "$:/plugins/tiddlywiki/katex", "$:/intonation/link-resolver.js"]
say("index.html plugins", [k for k in need if k not in store], "markdown, katex, link resolver")
sys.exit(1 if bad else 0)
