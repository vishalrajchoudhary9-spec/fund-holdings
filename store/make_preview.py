"""Builds a single-page web preview from the app (uses www/data/ as published files)."""
import pathlib, re
W = pathlib.Path(__file__).parent.parent / "www"
body = (W / "index.html").read_text().split("<!--app-start-->")[1].split("<!--app-end-->")[0]
css = (W / "styles.css").read_text() + ":root{--sat:0px}.top{top:env(safe-area-inset-top,0px)}body::before{content:'';position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);background:var(--card);z-index:10}"
page = ('<meta charset="utf-8">\n<title>Fund Holdings Compare</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n'
        f'<style>{css}</style>\n{body}\n<script>window.FH_CONFIG={{PREVIEW:true}}</script>\n<script>{(W / "app.js").read_text()}</script>\n')
(W.parent / "store/preview.html").write_text(page)
