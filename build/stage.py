#!/usr/bin/env python3
"""stage.py: put the Markdown pages into a TiddlyWiki folder, build/tw/ (git-ignored).

Follows drillgroup's delivery contract (one Markdown source, two TiddlyWiki modes) and the settings
of its workbook wiki: every page is a symlink to the Markdown file plus a <page>.meta file with the
TiddlyWiki fields. The title is the repository path, so relative Markdown links work on GitHub and,
through link-resolver.js, in the wiki.

Author: Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
"""
import hashlib, json, os, re, shutil, subprocess
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "build", "tw")
SITE = json.load(open(os.path.join(ROOT, "build", "site.json"), encoding="utf-8"))


def pages():
    """[(path, fields)] of every page of the wiki."""
    out = []
    for d in SITE["documents"]:
        w = f"wiki/{d['key']}"
        for f in sorted(os.listdir(os.path.join(ROOT, w))):
            if f.endswith(".md"):
                meta = open(os.path.join(ROOT, w, f + ".meta"), encoding="utf-8").read()
                out.append((f"{w}/{f}", dict(l.split(": ", 1) for l in meta.splitlines() if ": " in l)))
    for p in SITE["pages"]:
        head = re.search(r"^# (.+)$", open(os.path.join(ROOT, p), encoding="utf-8").read(), re.M)
        out.append((p, {"title": p, "type": "text/markdown", "caption": head[1], "tags": "wiki", "source-path": p}))
    return out


def stamp(args, path):
    s = subprocess.run(["git", "log", *args, "--format=%aI", "--", path], cwd=ROOT, capture_output=True, text=True).stdout.split()
    return datetime.fromisoformat(s[-1]).astimezone(timezone.utc).strftime("%Y%m%d%H%M%S000") if s else None


def main():
    shutil.rmtree(OUT, ignore_errors=True)               # holds only symlinks and generated files
    md = os.path.join(OUT, "tiddlers", "md")
    ps = pages()
    for p, fields in ps:
        dst = os.path.join(md, p)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        os.symlink(os.path.relpath(os.path.join(ROOT, p), os.path.dirname(dst)), dst)
        fields = dict(fields)
        fields["source-sha256"] = hashlib.sha256(open(os.path.join(ROOT, p), "rb").read()).hexdigest()
        src = fields["source-path"]
        for k, v in (("created", stamp(["--diff-filter=A"], src)), ("modified", stamp(["-1"], src))):
            if v:
                fields[k] = v
        open(dst + ".meta", "w", encoding="utf-8").write("".join(f"{k}: {v}\n" for k, v in fields.items()))
    settings = {
        "$:/SiteTitle": SITE["title"],
        "$:/SiteSubtitle": SITE["subtitle"],
        "$:/DefaultTiddlers": f"[[{SITE['default']}]]",
        "$:/intonation/repository": SITE["repository"],
        # drillgroup's workbook settings; the text must match exactly, without a newline
        "$:/palette": "$:/palettes/GruvboxDark",
        "$:/status/IsReadOnly": "no",
        "$:/config/PageControlButtons/Visibility/$:/core/ui/Buttons/import": "show",
        "$:/config/PageControlButtons/Visibility/$:/core/ui/Buttons/advanced-search": "show",
        "$:/config/Navigation/openLinkFromInsideRiver": "above",
        "$:/config/Navigation/openLinkFromOutsideRiver": "top",
        # no CamelCase links: "MathPix" or "FenderStrat" in the prose stay words
        "$:/config/markdown/renderWikiTextPragma": "\\rules only html entity syslink prettylink image prettyextlink "
            "commentblock commentinline macrocallblock macrocallinline transcludeblock transcludeinline "
            "filteredtranscludeblock filteredtranscludeinline",
    }
    json.dump([{"title": k, "text": v} for k, v in settings.items()],
              open(os.path.join(OUT, "tiddlers", "settings.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    for f in ("link-resolver.js", "link-resolver.js.meta"):
        shutil.copy(os.path.join(ROOT, "build", f), os.path.join(OUT, "tiddlers", f))
    json.dump({
        "description": SITE["title"],
        "plugins": ["tiddlywiki/" + x for x in ("tiddlyweb", "filesystem", "markdown", "katex", "highlight")],
        "themes": ["tiddlywiki/vanilla", "tiddlywiki/snowwhite"],
        "build": {"index": ["--render", "$:/plugins/tiddlywiki/tiddlyweb/save/offline", "index.html", "text/plain"]},
    }, open(os.path.join(OUT, "tiddlywiki.info"), "w"), indent=1)
    print(f"stage: {len(ps)} pages in build/tw")


if __name__ == "__main__":
    main()
