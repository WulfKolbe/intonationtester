# Building the wiki

`index.html` is the whole wiki in one file: the report and the mathematics from `docs/`, the README and the recording guide. Download it and open it in a browser; no server is needed.

```bash
npm install tiddlywiki@5.4.1     # once
./build/build.sh                 # build index.html and check it
./build/build.sh serve           # or read the same pages at http://localhost:8081
python3 build/check-browser.py   # optional: open every page in headless Chromium
```

| Step | Script | Result |
|---|---|---|
| LaTeX to Markdown, one page per section | `tex2md.py` (pandoc) | `wiki/**/*.md` and `*.md.meta` |
| Markdown to TiddlyWiki folder | `stage.py` | `build/tw/` (not in git) |
| TiddlyWiki folder to one HTML file | TiddlyWiki 5.4.1 | `index.html` |
| Completeness check | `check.py` | stops the build on any problem |

Edit the LaTeX files, not the pages in `wiki/report/` and `wiki/math/`: those are overwritten. Compile the PDFs first, because the check compares every number in the PDF with the pages. `site.json` holds the titles and the list of documents.

What the build takes care of:

- **Units**: pandoc silently drops units it does not know (`\cent`, `\inch`). They are converted here, and an unknown unit stops the build.
- **File names** in `\path{}` are kept; pandoc drops them.
- **Equation numbers** match the PDF, and references link to the page with the equation.
- **Links** are ordinary relative Markdown links. They work on GitHub, and `link-resolver.js` makes them work inside the wiki; links to other files of the repository open on GitHub.
- **Formulas** are compiled with the same KaTeX that TiddlyWiki uses.

## Author

The files in `build/` and the start page `wiki/README.md` were written by Claude Opus 5.5 (Claude Code) for Wulf Alexander Kolbe, 2026. The link resolver and the TiddlyWiki settings are adapted from his drillgroup wiki.
