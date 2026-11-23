#!/usr/bin/env python3
"""Build the review site: gallery/dist/ = index + thumbnails + the seven mockups,
each with an "All mockups" button that links back to the index.

    python3 gallery/build.py        # then open gallery/dist/index.html

The repo mockups (../*.html) are left untouched; the button exists only in dist/.
To publish: send dist/index.html as the Artifact page, with dist/mockups/* and
dist/thumbs/* as its files (same relative paths).
"""
import os, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.dirname(HERE)           # mockups/
DIST = os.path.join(HERE, "dist")

SNIPPET = '''<style>
#ep-back{position:fixed;z-index:2147483000;left:max(12px,env(safe-area-inset-left,0px));bottom:max(12px,env(safe-area-inset-bottom,0px));
  display:inline-flex;align-items:center;gap:.4rem;min-height:44px;padding:0 1rem;border-radius:999px;background:#14272b;color:#fff;
  font:600 14px/1 system-ui,-apple-system,"Segoe UI",sans-serif;text-decoration:none;box-shadow:0 2px 10px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.35)}
#ep-back:hover{background:#1c6a66}
#ep-back:focus-visible{outline:3px solid #ffd23f;outline-offset:2px}
</style>
<a id="ep-back" href="../index.html">&larr; All mockups</a>
'''

shutil.rmtree(DIST, ignore_errors=True)
os.makedirs(os.path.join(DIST, "mockups"))
shutil.copy(os.path.join(HERE, "index.html"), DIST)
shutil.copytree(os.path.join(HERE, "thumbs"), os.path.join(DIST, "thumbs"))

for fn in sorted(os.listdir(SRC)):
    if not fn.endswith(".html"):
        continue
    with open(os.path.join(SRC, fn), encoding="utf-8") as f:
        html = f.read()
    assert html.count("<body>") == 1, f"{fn}: expected exactly one <body>"
    with open(os.path.join(DIST, "mockups", fn), "w", encoding="utf-8") as f:
        f.write(html.replace("<body>", "<body>\n" + SNIPPET, 1))
    print("built", fn)
