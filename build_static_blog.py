#!/usr/bin/env python3
"""Pre-render blog posts to static HTML for SEO.
Reads public/blog/posts.json + public/blog/blog-post.html template,
writes public/blog/<post-id>.html with full article, canonical/og/schema.
Future posts: add to posts.json, run this, upload new page + blog.html + sitemap.xml.
"""
import html, json, re, pathlib
ROOT = pathlib.Path(__file__).parent
BASE = "https://getaibiztools.com"
posts = json.loads((ROOT/"public/blog/posts.json").read_text(encoding="utf-8"))
template = (ROOT/"public/blog/blog-post.html").read_text(encoding="utf-8")
def esc(s): return html.escape(str(s), quote=True)
for post in posts:
    url = f"{BASE}/{post['id']}.html"
    body = []
    for block in post["content"]:
        t, txt = block.get("type"), block.get("text","")
        if t == "heading": body.append(f'<h2 class="article-heading">{txt}</h2>')
        elif t == "intro": body.append(f'<div class="article-intro">{txt}</div>')
        elif t == "conclusion": body.append(f'<div class="article-conclusion"><strong>✅ Conclusion:</strong> {txt}</div>')
        elif t == "paragraph": body.append(f'<p class="article-paragraph">{txt}</p>')
        elif t == "list":
            items = block.get("items", [])
            body.append("<ul>" + "".join(f"<li>{i}</li>" for i in items) + "</ul>")
        else: body.append(f"<p>{txt}</p>")
    related = [p for p in posts if p["id"] != post["id"]][:3]
    rel = ('<div class="related-section"><h3>Related Articles</h3><div class="related-grid">'
           + "".join(f'<a class="related-card" href="{p["id"]}.html" style="text-decoration:none"><span class="r-emoji">{p["emoji"]}</span><div class="r-tag">{esc(p["category"])}</div><h4>{esc(p["title"])}</h4></a>' for p in related)
           + "</div></div>")
    article = (f'<div class="post-hero"><span class="post-emoji">{post["emoji"]}</span>'
               f'<div class="post-tag">{esc(post["category"])}</div>'
               f'<h1 class="post-title">{esc(post["title"])}</h1>'
               f'<div class="post-meta"><span>📅 {esc(post["date"])}</span><span>⏱ {esc(post["readTime"])}</span></div></div>'
               f'<div class="post-content">{"".join(body)}</div>' + rel)
    page = template
    page = page.replace("<title>Blog Post | AI Biz Tools</title>", f"<title>{esc(post['title'])} | AI Biz Tools</title>")
    page = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{esc(post["excerpt"])}">', page, count=1)
    schema = {"@context":"https://schema.org","@type":"Article","headline":post["title"],
              "description":post["excerpt"],"datePublished":post["date"],
              "author":{"@type":"Organization","name":"AI Biz Tools"},
              "publisher":{"@type":"Organization","name":"AI Biz Tools"},"mainEntityOfPage":url}
    head_extra = (f'<link rel="canonical" href="{url}">'
                  f'<meta property="og:url" content="{url}">'
                  f'<script type="application/ld+json">{json.dumps(schema)}</script>')
    page = page.replace("</head>", head_extra + "</head>", 1)
    page = page.replace('content="Blog Post | AI Biz Tools"', f'content="{esc(post["title"])} | AI Biz Tools"')
    # static article into wrap; drop the fetch/render script (keep menu + widget scripts)
    page = page.replace('<div style="text-align:center;padding:60px 0;color:#475569">Loading article...</div>', article)
    # remove render/fetch JS, keep toggleMenu + widget
    page = re.sub(r"function renderBlock.*?</script>", "</script>", page, count=1, flags=re.S)
    assert "posts.json" not in page and "Loading article" not in page
    assert post["title"] in page and url in page
    (ROOT/"public/blog"/f"{post['id']}.html").write_text(page, encoding="utf-8")
    print("wrote", post["id"])
# blog index cards -> static pages
idx = ROOT/"public/blog/blog.html"; s = idx.read_text(encoding="utf-8")
s = s.replace("window.location.href = `blog-post.html?id=${id}`;", "window.location.href = `${id}.html`;")
idx.write_text(s, encoding="utf-8"); print("blog index links static")
