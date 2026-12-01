"""List scoped Vite entry points and emitted brand images for public smoke checks."""
from html.parser import HTMLParser
from pathlib import Path
import re
import sys


class EntryAssets(HTMLParser):
    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "script" and attrs.get("type") == "module":
            self.add(attrs.get("src"), "js")
        if tag == "link" and "stylesheet" in attrs.get("rel", "").split():
            self.add(attrs.get("href"), "css")

    def add(self, url, kind):
        if not url or not re.fullmatch(r"/assets/[A-Za-z0-9_-]+\." + kind, url):
            raise ValueError(f"Invalid {kind} entry URL")
        self.entries[url] = kind


parser = EntryAssets()
parser.entries = {}
index = Path(sys.argv[1])
parser.feed(index.read_text(encoding="utf-8"))
parser.close()
if set(parser.entries.values()) != {"js", "css"}:
    raise ValueError("Build requires module and stylesheet entries")
for image in sorted((index.parent / "assets").glob("*.png")):
    parser.add(f"/assets/{image.name}", "png")
for url, kind in parser.entries.items():
    print(kind, url)
