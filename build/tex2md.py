#!/usr/bin/env python3
"""tex2md.py: turn the LaTeX documents in docs/ into Markdown wiki pages (one per section).

    python3 build/tex2md.py          # docs/*.tex -> wiki/<key>/*.md + *.md.meta

LaTeX is the source; the pages are derived and are never edited by hand. pandoc does the
conversion. Four things pandoc loses or cannot do are handled here:
  * \\SI, \\SIrange, \\si: pandoc silently drops units it does not know (\\cent, \\inch);
  * \\path{...}: dropped by pandoc, becomes code;
  * equation numbers: written as \\tag{n}, so \\eqref and the PDF numbering agree;
  * \\ref, \\eqref: the printed number, linked to the page that holds the target.
Every page gets a <page>.md.meta file with its TiddlyWiki fields (title = repository path).

Author: Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
"""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = json.load(open(os.path.join(ROOT, "build", "site.json"), encoding="utf-8"))
WRITER = "markdown_strict+pipe_tables+tex_math_dollars+backtick_code_blocks"

UNITS = {"hertz": "Hz", "second": "s", "metre": "m", "inch": "in", "cent": "cent", "dB": "dB"}
PREFIX = {"milli": "m", "kilo": "k", "micro": "µ", "centi": "c"}


def unit(u):
    out = ""
    for tok in re.findall(r"\\([A-Za-z]+)|([A-Za-z]+)", u):
        name = tok[0] or tok[1]
        if tok[0] and name not in UNITS and name not in PREFIX:
            sys.exit(f"tex2md: unknown unit \\{name}: add it to UNITS in build/tex2md.py")
        out += PREFIX.get(name) or UNITS.get(name) or name
    return out


def units(s, math):
    u = (lambda x: r"\mathrm{%s}" % unit(x)) if math else unit
    gap = r"\," if math else "~"
    s = re.sub(r"\\SIrange\{([^}]*)\}\{([^}]*)\}\{([^}]*)\}", lambda m: f"{m[1]}--{m[2]}{gap}{u(m[3])}", s)
    s = re.sub(r"\\SI\{([^}]*)\}\{([^}]*)\}", lambda m: f"{m[1]}{gap}{u(m[2])}", s)
    return re.sub(r"\\si\{([^}]*)\}", lambda m: u(m[1]), s)


MATH = re.compile(r"(\$[^$]+\$|\\begin\{(equation|align)\}.*?\\end\{\2\})", re.S)
VERB = re.compile(r"(\\begin\{verbatim\}.*?\\end\{verbatim\})", re.S)


def prepare(tex):
    out = []
    for i, part in enumerate(VERB.split(tex)):
        if i % 2:
            out.append(part); continue
        part = re.sub(r"(?<!\\)%[^\n]*", "", part)
        pos, res = 0, []
        for m in MATH.finditer(part):
            res += [units(part[pos:m.start()], False), units(m.group(0), True)]
            pos = m.end()
        part = "".join(res) + units(part[pos:], False)
        part = re.sub(r"\\path\{([^}]*)\}", lambda m: r"\texttt{%s}" % m[1].replace("_", r"\_"), part)
        part = re.sub(r"(\\begin\{thebibliography\})\{[^}]*\}", r"\1{}", part)      # its width argument is not text
        part = re.sub(r"https?://[^\s}]+", lambda m: m[0].replace("~", r"\textasciitilde{}"), part)
        out.append(part)
    return "".join(out)


def rows(body):
    """Split an align body at its own \\\\, not at those inside a nested environment."""
    out, depth, cur = [], 0, ""
    for tok in re.split(r"(\\begin\{[^}]*\}|\\end\{[^}]*\}|\\\\(?:\[[^\]]*\])?)", body):
        if tok.startswith(r"\begin"): depth += 1
        elif tok.startswith(r"\end"): depth -= 1
        if depth == 0 and tok.startswith("\\\\"):
            out.append(cur); cur = ""
        else:
            cur += tok
    return [r for r in out + [cur] if r.strip()]


def plain(inl):
    """Text of pandoc inlines."""
    s = ""
    for x in inl:
        t, c = x["t"], x.get("c")
        if t == "Str": s += c
        elif t in ("Space", "SoftBreak", "LineBreak"): s += " "
        elif t in ("Code", "Math"): s += c[1]
        elif t in ("Emph", "Strong"): s += plain(c)
        elif t in ("Span", "Link", "Quoted"): s += plain(c[1])
    return s


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


class Doc:
    def __init__(self, d):
        self.d, self.key = d, d["key"]
        self.labels, self.eqs = {}, []          # label -> (number, page file); [(number, latex, page)]
        self.neq = self.ntab = 0
        self.page = None

    # -- pass 1: number equations and tables, remember where every label sits
    def math(self, latex):
        m = re.match(r"\s*\\begin\{(equation|align)\}(.*)\\end\{\1\}\s*$", latex, re.S)
        if not m:
            return latex.strip()
        body = rows(m[2]) if m[1] == "align" else [m[2]]
        done = []
        for r in body:
            self.neq += 1
            for lab in re.findall(r"\\label\{([^}]*)\}", r):
                self.labels[lab] = (str(self.neq), self.page)
            r = re.sub(r"\\label\{[^}]*\}", "", r)
            r = re.sub(r"\s*\n\s*", "\n", r).strip()
            self.eqs.append((self.neq, r, self.page))
            done.append(r + r" \tag{%d}" % self.neq)
        return done[0] if m[1] == "equation" else "\\begin{align}\n" + " \\\\\n".join(done) + "\n\\end{align}"

    def walk(self, x, f):
        if isinstance(x, list):
            out = []
            for y in x:
                r = self.walk(y, f)
                out += r if isinstance(r, list) and isinstance(y, dict) and "t" in y else [r]
            return out
        if isinstance(x, dict):
            if "t" in x:
                r = f(x)
                if r is not None:
                    return r
            return {k: self.walk(v, f) for k, v in x.items()}
        return x

    def first(self, x):
        t, c = x["t"], x.get("c")
        if t == "Math":
            kind, latex = c
            if latex.strip() == r"\to":
                return {"t": "Str", "c": "→"}
            return {"t": "Math", "c": [kind, self.math(latex) if kind["t"] == "DisplayMath" else re.sub(r"\s*\n\s*", " ", latex)]}
        if t == "Table":
            self.ntab += 1
            attr, cap = c[0], c[1]
            if attr[0]:
                self.labels[attr[0]] = (str(self.ntab), self.page)
            text = [b for b in cap[1]]
            hattr, hrows = c[3]
            if len(hrows) != 1:                  # Markdown has exactly one header row; pandoc would leave it blank
                rows_ = hrows + c[4][0][2] + c[4][0][3]
                c[3], c[4][0][2], c[4][0][3] = [hattr, rows_[:1]], [], rows_[1:]
            c = [["", [], []], [None, []]] + c[2:]
            inl = text[0]["c"] if text else []
            head = {"t": "Para", "c": [{"t": "Strong", "c": [{"t": "Str", "c": f"Table {self.ntab}."}]}, {"t": "Space"}] + inl}
            return self.walk([head], self.first) + [{"t": "Table", "c": self.walk(c, self.first)}]
        if t == "Div":                           # table and theorem wrappers: keep the content only
            if c[0][0]:
                self.labels.setdefault(c[0][0], (str(self.ntab + 1), self.page))
            return self.walk(c[1], self.first)
        return None

    def second(self, x):
        if x["t"] == "Link":
            kv = dict(x["c"][0][2])
            if "reference" in kv:
                num, page = self.labels[kv["reference"]]
                text = f"({num})" if kv.get("reference-type") == "eqref" else num
                inl = [{"t": "Str", "c": text}]
                return {"t": "Link", "c": [["", [], []], inl, [page, ""]]} if page != self.page else {"t": "Str", "c": text}
        if x["t"] == "Span":
            return self.walk(x["c"][1], self.second)
        return None

    def render(self, blocks):
        j = dict(self.ast, blocks=blocks, meta={})
        p = subprocess.run(["pandoc", "-f", "json", "-t", WRITER, "--wrap=none", "--columns=100000"],
                           input=json.dumps(j), capture_output=True, text=True, check=True)
        s = p.stdout.replace("\u00a0", " ")
        return re.sub(r"[ \t]*\$\$(.+?)\$\$[ \t]*", lambda m: "\n\n$$\n" + m[1].strip() + "\n$$\n\n", s, flags=re.S)

    def write(self, name, title, body, extra=()):
        body = re.sub(r"\n{3,}", "\n\n", body).strip() + "\n"
        rel = f"wiki/{self.key}/{name}"
        path = os.path.join(ROOT, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w", encoding="utf-8").write(body)
        tags = " ".join(f"[[{t}]]" if " " in t else t for t in ["wiki", self.d["tag"], *extra])
        open(path + ".meta", "w", encoding="utf-8").write(
            f"title: {rel}\ntype: text/markdown\ncaption: {title}\ntags: {tags}\nsource-path: {self.d['tex']}\n")

    def build(self):
        out = os.path.join(ROOT, "wiki", self.key)
        for f in os.listdir(out) if os.path.isdir(out) else []:
            if f.endswith((".md", ".md.meta")):
                os.unlink(os.path.join(out, f))
        tex = prepare(open(os.path.join(ROOT, self.d["tex"]), encoding="utf-8").read())
        p = subprocess.run(["pandoc", "-f", "latex", "-t", "json"], input=tex, capture_output=True, text=True, check=True)
        if p.stderr.strip():
            print(p.stderr, file=sys.stderr)
        self.ast = json.loads(p.stdout)
        title = plain(self.ast["meta"]["title"]["c"])
        secs, n, sub = [], 0, 0
        for b in self.ast["blocks"]:
            if b["t"] == "Header":
                lvl, attr, inl = b["c"]
                if lvl == 1:
                    n, sub = n + 1, 0
                    name = plain(inl)
                    secs.append({"n": n, "title": name, "file": f"{n:02d}-{slug(name)}.md", "blocks": [], "id": attr[0]})
                    self.labels[attr[0]] = (str(n), secs[-1]["file"])
                    continue
                if lvl == 2:
                    sub += 1
                    self.labels[attr[0]] = (f"{n}.{sub}", secs[-1]["file"])
                    inl = [{"t": "Str", "c": f"{n}.{sub}"}, {"t": "Space"}] + inl
                b = {"t": "Header", "c": [min(lvl, 3), ["", [], []], inl]}
            if b["t"] == "Div" and "thebibliography" in b["c"][0][1]:
                items = [{"t": "BulletList", "c": [[x] for x in b["c"][1]]}]
                secs.append({"n": None, "title": "References", "file": "references.md", "blocks": items, "id": "refs"})
                continue
            if not secs:
                continue
            secs[-1]["blocks"].append(b)
        for s in secs:
            self.page = s["file"]
            s["blocks"] = self.walk(s["blocks"], self.first)
        head = lambda s: (f"{s['n']}. " if s["n"] else "") + s["title"]
        for i, s in enumerate(secs):
            self.page = s["file"]
            nav = [f"[{title}](README.md)"]
            if i: nav.append(f"[← {head(secs[i-1])}]({secs[i-1]['file']})")
            if i + 1 < len(secs): nav.append(f"[{head(secs[i+1])} →]({secs[i+1]['file']})")
            self.write(s["file"], head(s), f"# {head(s)}\n\n" + self.render(self.walk(s["blocks"], self.second)) + "\n\n---\n\n" + " · ".join(nav))
        self.page = "README.md"
        abstract = self.render(self.walk(self.walk(self.ast["meta"]["abstract"]["c"], self.first), self.second))
        pdf = self.d["tex"][:-4] + ".pdf"
        toc = "\n".join(f"- [{head(s)}]({s['file']})" for s in secs)
        self.write("README.md", title, f"# {title}\n\n{abstract}\n\n## Contents\n\n{toc}\n- [All numbered equations](equations.md)\n\n"
                   f"Source: [PDF](../../{pdf}) · [LaTeX](../../{self.d['tex']}) · [Start page](../README.md)", ["overview"])
        where = {s["file"]: head(s) for s in secs}
        lst = "\n\n".join(f"**({n})** [{where[p]}]({p})\n\n$$\n{re.sub(r'(?<!\\\\)&', '', l)}\n$$" if r"\begin" not in l
                          else f"**({n})** [{where[p]}]({p})\n\n$$\n{strip_align(l)}\n$$" for n, l, p in self.eqs)
        self.write("equations.md", "Equations: " + title, f"# Numbered equations\n\n{lst}\n\n---\n\n[{title}](README.md)", ["equations"])
        print(f"tex2md: {self.key}: {len(secs)} sections, {self.neq} numbered equations, {self.ntab} tables")
        return title


def strip_align(l):
    """Drop the alignment & of an align row, but keep those inside a nested environment."""
    out, depth = "", 0
    for tok in re.split(r"(\\begin\{[^}]*\}|\\end\{[^}]*\})", l):
        if tok.startswith(r"\begin"): depth += 1
        out += tok if depth or tok.startswith(r"\end") else tok.replace("&", "")
        if tok.startswith(r"\end"): depth -= 1
    return out


def main():
    for d in SITE["documents"]:
        Doc(d).build()


if __name__ == "__main__":
    main()
