"""Read external Vite entry points from the built HTML, rejecting unscoped URLs."""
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
parser.feed(Path(sys.argv[1]).read_text(encoding="utf-8"))
parser.close()
if set(parser.entries.values()) != {"js", "css"}:
    raise ValueError("Build requires module and stylesheet entries")
for url, kind in parser.entries.items():
    print(kind, url)
