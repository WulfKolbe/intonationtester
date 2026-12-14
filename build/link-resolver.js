/*\
title: $:/intonation/link-resolver.js
type: application/javascript
module-type: startup

Presentation-only resolver for relative Markdown links, taken from drillgroup's workbook wiki.
The Markdown keeps its GitHub-relative links ("../README.md", "../../docs/report.pdf"). Tiddler titles
are repository paths, so a relative link names a tiddler when that page is in the wiki: the click then
opens it. A link to any other file of the repository (PDF, data, source) opens on GitHub, so it works
wherever this HTML file is. No tiddler text is rewritten.

Adapted from drillgroup's workbook wiki by Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
\*/
(function () {
  "use strict";
  exports.name = "intonation-link-resolver";
  exports.platforms = ["browser"];
  exports.after = ["render"];
  exports.synchronous = true;

  function resolve(base, href) {
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.charAt(0) === "#" || href.charAt(0) === "/") return null;
    var frag = href.split("#")[0];
    if (!frag) return null;
    var parts = base.split("/").slice(0, -1).concat(frag.split("/")), out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === "" || parts[i] === ".") continue;
      if (parts[i] === "..") { if (out.length) out.pop(); continue; }
      out.push(parts[i]);
    }
    try { return decodeURIComponent(out.join("/")); } catch (e) { return out.join("/"); }
  }
  function frameTitle(node) {
    while (node && node !== document) {
      if (node.getAttribute && node.hasAttribute("data-tiddler-title")) return node.getAttribute("data-tiddler-title");
      node = node.parentNode;
    }
    return null;
  }
  function fixImages(root) {
    var imgs = root.querySelectorAll ? root.querySelectorAll("img[src]") : [];
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.getAttribute("data-workbook-resolved")) continue;
      var base = frameTitle(img), target = base ? resolve(base, img.getAttribute("src")) : null;
      if (!target) continue;
      var t = $tw.wiki.getTiddler(target);
      if (!t) continue;
      img.setAttribute("data-workbook-resolved", target);
      if (t.fields.type === "image/svg+xml") img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(t.fields.text || "");
      else if (t.fields.type && t.fields.type.indexOf("image/") === 0 && t.fields.text) img.src = "data:" + t.fields.type + ";base64," + t.fields.text;
    }
  }
  exports.startup = function () {
    document.addEventListener("click", function (ev) {
      var a = ev.target;
      while (a && a !== document && !(a.tagName && a.tagName.toLowerCase() === "a")) a = a.parentNode;
      if (!a || a === document) return;
      var base = frameTitle(a), target = base ? resolve(base, a.getAttribute("href")) : null;
      if (!target) return;
      if (!$tw.wiki.tiddlerExists(target)) {
        ev.preventDefault();
        ev.stopPropagation();
        window.open($tw.wiki.getTiddlerText("$:/intonation/repository") + target, "_blank", "noopener");
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      var story = new $tw.Story({ wiki: $tw.wiki });      /* the story API: an event from the root widget would not reach the navigator */
      story.addToStory(target, base, { openLinkFromInsideRiver: $tw.wiki.getTiddlerText("$:/config/Navigation/openLinkFromInsideRiver", "top") });
      story.addToHistory(target, a.getBoundingClientRect());
    }, true);
    fixImages(document);
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) for (var j = 0; j < muts[i].addedNodes.length; j++) {
        var n = muts[i].addedNodes[j];
        if (n.nodeType === 1) fixImages(n);
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
})();
