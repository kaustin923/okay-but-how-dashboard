"""Refresh the public studio channel's latest videos and view counts on GitHub."""
import argparse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.request import HTTPRedirectHandler, Request, build_opener
import xml.etree.ElementTree as ET

CHANNEL = "UCLbwaCjAvlOVcYvRpicZuLQ"
FEED = "https://www.youtube.com/feeds/videos.xml?channel_id=" + CHANNEL
REMOTE = "https://github.com/kaustin923/okay-but-how-dashboard.git"
REF = "refs/heads/live-data"
NS = {"a":"http://www.w3.org/2005/Atom", "y":"http://www.youtube.com/xml/schemas/2015",
      "m":"http://search.yahoo.com/mrss/"}


def iso(date):
    return date.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")


class FixedSource(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def capture():
    response = build_opener(FixedSource()).open(Request(FEED, headers={"Accept":"application/atom+xml"}), timeout=20)
    with response:
        body=response.read(512*1024+1)
        if len(body)>512*1024:
            raise ValueError("Channel feed exceeds 512 KB.")
        checked=datetime.now(timezone.utc)
        observed=min(checked,parsedate_to_datetime(response.headers["Date"])) if response.headers.get("Date") else checked
    root=ET.fromstring(body)
    if root.tag != "{"+NS["a"]+"}feed" or root.findtext("y:channelId", namespaces=NS) not in (CHANNEL, CHANNEL[2:]):
        raise ValueError("Unexpected public channel.")
    videos=[]
    seen=set()
    for entry in root.findall("a:entry",NS):
        video=entry.findtext("y:videoId",namespaces=NS)
        owner=entry.findtext("y:channelId",namespaces=NS)
        title=entry.findtext("a:title",namespaces=NS)
        when=entry.findtext("a:published",namespaces=NS)
        stats=entry.find("m:group/m:community/m:statistics",NS)
        if (owner!=CHANNEL or not re.fullmatch(r"[A-Za-z0-9_-]{11}",video or "")
                or video in seen or not title or not when):
            raise ValueError("Unexpected public video identity.")
        publish_date=datetime.fromisoformat(when.replace("Z","+00:00"))
        if publish_date.tzinfo is None or publish_date>checked:
            raise ValueError("Expected an already-released video.")
        raw=stats.get("views") if stats is not None else None
        views=int(raw) if raw is not None and re.fullmatch(r"[0-9]{1,15}",raw) else None
        videos.append({"id":video,"title":title.strip()[:250],"publishedAt":iso(publish_date),"views":views})
        seen.add(video)
    if not videos or len(videos)>15:
        raise ValueError("Expected one to fifteen entries in the verified public feed.")
    return {"channelId":CHANNEL,"checkedAt":iso(checked),"observedAt":iso(observed),"videos":videos}


def newest_source(previous, fresh):
    if not previous:
        return fresh
    # Different YouTube caches can return older feed bodies to a later request.
    # A successful check advances its own clock, while observed counts retain theirs.
    source=max((previous, fresh),key=lambda s:(s["observedAt"],s["checkedAt"]))
    return {**source,"checkedAt":max(previous["checkedAt"],fresh["checkedAt"])}


def publish(data):
    with tempfile.TemporaryDirectory(prefix="okay-public-youtube-") as temp:
        def git(*args,stdin=None,check=True):
            return subprocess.run(["git","-c","core.hooksPath=/dev/null",*args],cwd=temp,input=stdin,
                capture_output=True,check=check,env={**os.environ,"GIT_TERMINAL_PROMPT":"0"})
        git("init","--bare","--quiet")
        for _ in range(3):
            parent=[]
            previous=None
            if git("ls-remote",REMOTE,REF).stdout.strip():
                git("fetch","--depth=1",REMOTE,REF)
                tip=git("rev-parse","FETCH_HEAD").stdout.decode().strip()
                previous=json.loads(git("show",tip+":youtube.json").stdout)
                parent=["-p",tip]
            result=newest_source(previous,data)
            if result==previous:
                print("Kept the newer public feed check.")
                return
            body=(json.dumps(result,ensure_ascii=False,indent=2)+"\n").encode()
            blob=git("hash-object","-w","--stdin",stdin=body).stdout.decode().strip()
            tree=git("mktree",stdin=f"100644 blob {blob}\tyoutube.json\n".encode()).stdout.decode().strip()
            revision=git("-c","user.name=Okay But How Studio","-c","user.email=165967420+kaustin923@users.noreply.github.com",
                "commit-tree",tree,*parent,"-m","Check the public studio channel").stdout.decode().strip()
            if git("push","--quiet",REMOTE,revision+":"+REF,check=False).returncode==0:
                print(f"Published {len(data['videos'])} public YouTube readings at {data['checkedAt']} ({revision[:12]}).")
                return
        raise RuntimeError("Could not update the public live-data branch.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path)
    parser.add_argument("--publish",action="store_true")
    parser.add_argument("--merge", nargs=2, type=Path, metavar=("PREVIOUS", "FRESH"), help="Merge two published channel checks.")
    args=parser.parse_args()
    if not args.out and not args.publish: parser.error("Choose --out or --publish.")
    snapshot=newest_source(*(json.loads(p.read_text()) for p in args.merge)) if args.merge else capture()
    if args.out: args.out.write_text(json.dumps(snapshot,ensure_ascii=False,indent=2)+"\n")
    if args.publish: publish(snapshot)
