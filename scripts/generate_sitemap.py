"""Generate frontend/public/sitemap.xml from the live product catalog.

Re-run this whenever products are added/removed, then commit the sitemap:
    python scripts/generate_sitemap.py
"""
import json
import re
import unicodedata
import urllib.request
from datetime import date
from pathlib import Path

BASE = "https://www.theaarshalabel.com"
API = "https://api.theaarshalabel.com/api/products"
OUT = Path(__file__).resolve().parent.parent / "frontend" / "public" / "sitemap.xml"


def slugify(s):
    """Clean-URL slug — keep identical to frontend/src/lib/slug.js and the
    _slugify in backend/server.py."""
    s = unicodedata.normalize("NFKD", s or "")
    s = s.encode("ascii", "ignore").decode("ascii")
    s = s.lower().replace("'", "")
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")

STATIC_PAGES = [
    ("/", "weekly", "1.0"),
    ("/shop", "weekly", "0.9"),
    ("/contact", "monthly", "0.4"),
    ("/shipping-policy", "yearly", "0.2"),
    ("/refund-policy", "yearly", "0.2"),
    ("/privacy-policy", "yearly", "0.2"),
    ("/terms", "yearly", "0.2"),
]

def main():
    with urllib.request.urlopen(API, timeout=30) as r:
        products = json.load(r)

    today = date.today().isoformat()
    urls = []
    for path, freq, prio in STATIC_PAGES:
        urls.append(f"""  <url>
    <loc>{BASE}{path}</loc>
    <lastmod>{today}</lastmod>
    <changefreq>{freq}</changefreq>
    <priority>{prio}</priority>
  </url>""")

    # Guard: slugs must be unique, else two products would share a URL.
    seen = {}
    for p in products:
        slug = slugify(p.get("name", "")) or p["product_id"]
        if slug in seen:
            print(f"  WARNING: duplicate slug '{slug}' for {p['product_id']} "
                  f"and {seen[slug]} — names collide, falling back to id")
            slug = p["product_id"]
        else:
            seen[slug] = p["product_id"]
        urls.append(f"""  <url>
    <loc>{BASE}/product/{slug}</loc>
    <lastmod>{today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>""")

    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
           + "\n".join(urls) + "\n</urlset>\n")
    OUT.write_text(xml, encoding="utf-8")
    print(f"Wrote {OUT} with {len(STATIC_PAGES)} pages + {len(products)} products")

if __name__ == "__main__":
    main()
