"""Builds the public pages (privacy policy, user guide, support). pip install markdown; python docs/site/build.py"""
import pathlib, markdown
here = pathlib.Path(__file__).parent
T = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{t}</title><style>
body{{margin:0;background:#F7F1E4;color:#1F1B16;font:17px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}}main{{max-width:760px;margin:0 auto;padding:32px 22px 80px}}
nav{{display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center;padding-bottom:22px;border-bottom:1px solid #DDD2BD}}nav b{{display:flex;align-items:center;gap:10px;font-size:20px;margin-right:auto}}nav b a{{color:inherit;text-decoration:none}}
a{{color:#B23F06}}h1{{font-size:38px;line-height:1.15;letter-spacing:-.02em;margin:38px 0 14px}}h2{{font-size:24px;margin:40px 0 8px}}h3{{font-size:19px;margin:28px 0 6px}}li{{margin:6px 0}}</style></head><body><main>
<nav><b><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#1D7AFC"/><path d="M7 16.5V7.5l10 9V7.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><a href="/">Nexura</a></b><a href="/guide">User guide</a><a href="/support">Support</a><a href="/privacy">Privacy</a></nav>
{b}
</main></body></html>
"""
for name, src in {"index": here/"index.md", "guide": here/"guide.md", "support": here/"support.md", "privacy": here/"../../PRIVACY.md"}.items():
    text = src.read_text(encoding="utf-8")
    title = text.splitlines()[0].lstrip("# ")
    (here/"public"/f"{name}.html").write_text(T.format(t=title, b=markdown.markdown(text, extensions=["sane_lists"])), encoding="utf-8")
