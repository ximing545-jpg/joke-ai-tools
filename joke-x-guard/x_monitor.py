#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Joke X-Guard: local X rate-limit / account monitor. Python 3 stdlib only."""

from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

SHANGHAI = timezone(timedelta(hours=8))
HERE = Path(__file__).resolve().parent
API = "https://api.x.com/2"

SENSITIVE_WORDS = [
    "淫荡", "娇喘", "调教", "裸聊", "色情", "约炮", "福利姬", "擦边",
    "做爱", "黄片", "nsfw", "onlyfans", "porn", "sex",
]
MARKETING_WORDS = [
    "有福了", "不用绑卡", "限时抢", "加微信", "私信领取", "点击领取",
    "稳赚", "日入", "免费领取", "速来",
]

URL_RE = re.compile(
    r"(https?://[^\s]+)|((?:www\.)?(?:github\.com|fish\.audio|openrouter\.ai|replit\.com|x\.com|t\.co)/[^\s]*)|((?:github\.com|fish\.audio|openrouter\.ai|replit\.com)\b)",
    re.I,
)
HASHTAG_RE = re.compile(r"[#＃][^\s#＃]+")
EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002700-\U000027BF"
    "\U00002600-\U000026FF"
    "]+"
)


def now_shanghai() -> datetime:
    return datetime.now(SHANGHAI)


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        try:
            dt = datetime.strptime(text[:10], "%Y-%m-%d")
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=SHANGHAI)
    return dt.astimezone(SHANGHAI)


def fmt_time(dt: datetime | None) -> str:
    if dt is None:
        return ""
    return dt.astimezone(SHANGHAI).strftime("%Y-%m-%d %H:%M")


def detect_lang(text: str, hint: str | None = None) -> str:
    if not text:
        if hint == "ja":
            return "日文"
        return "未知"
    kana = len(re.findall(r"[\u3040-\u30ff]", text))
    han = len(re.findall(r"[\u4e00-\u9fff]", text))
    latin = len(re.findall(r"[A-Za-z]", text))
    labels = []
    if kana or hint == "ja":
        labels.append("日文")
    if han and not kana and hint != "ja":
        labels.append("中文")
    elif han and (kana or hint == "ja"):
        labels.append("中文")
    if latin >= 8 and latin > han:
        labels.append("英文")
    elif latin and not labels:
        labels.append("英文")
    if not labels:
        return "其他"
    # unique preserve order
    out = []
    for item in labels:
        if item not in out:
            out.append(item)
    return "/".join(out)


def extract_urls(tweet: dict) -> list[str]:
    found: list[str] = []
    guard = tweet.get("joke_guard") or {}
    entities = tweet.get("entities") or {}
    for url in entities.get("urls") or []:
        expanded = url.get("expanded_url") or url.get("display_url") or url.get("url")
        if expanded and "x.com/" not in expanded and "twitter.com/" not in expanded:
            found.append(expanded)
    note = tweet.get("note_tweet") or {}
    note_entities = (note.get("entities") or {})
    for url in note_entities.get("urls") or []:
        expanded = url.get("expanded_url") or url.get("display_url") or url.get("url")
        if expanded and expanded not in found:
            found.append(expanded)
    text = tweet_text(tweet)
    for match in URL_RE.finditer(text or ""):
        token = match.group(0)
        if token not in found and not any(token in item or item.endswith(token) for item in found):
            found.append(token)
    for host in guard.get("external_hosts_or_paths") or []:
        token = host if str(host).startswith("http") else "https://" + str(host)
        if token not in found:
            found.append(token)
    for host in guard.get("external_hosts") or []:
        token = host if str(host).startswith("http") else str(host)
        if not any(token in item for item in found):
            found.append(token)
    return found


def external_link_count(tweet: dict, urls: list[str]) -> int:
    guard = tweet.get("joke_guard") or {}
    counted = guard.get("external_link_count")
    if isinstance(counted, int):
        return max(counted, len(urls))
    return len(urls)


def hashtag_count(tweet: dict) -> int:
    guard = tweet.get("joke_guard") or {}
    if isinstance(guard.get("hashtag_count"), int):
        return guard["hashtag_count"]
    entities = tweet.get("entities") or {}
    tags = entities.get("hashtags") or []
    note = tweet.get("note_tweet") or {}
    tags = tags or ((note.get("entities") or {}).get("hashtags") or [])
    if tags:
        return len(tags)
    return len(HASHTAG_RE.findall(tweet_text(tweet) or ""))


def tweet_text(tweet: dict) -> str:
    note = tweet.get("note_tweet") or {}
    if isinstance(note, dict) and note.get("text"):
        return note["text"]
    return tweet.get("text") or ""


def media_type(tweet: dict, media_index: dict) -> str:
    guard = tweet.get("joke_guard") or {}
    if guard.get("media") == "video":
        return "短视频"
    if guard.get("media") == "image":
        return "图片"
    if guard.get("media") == "text":
        return "纯文字"
    if guard.get("kind") and "media" not in guard and not ((tweet.get("attachments") or {}).get("media_keys")):
        return "未注明"
    keys = ((tweet.get("attachments") or {}).get("media_keys")) or []
    types = [media_index.get(k) for k in keys if media_index.get(k)]
    if any(t in ("video", "animated_gif") for t in types):
        return "短视频"
    if any(t == "photo" for t in types):
        return "图片"
    if keys:
        return "媒体"
    return "纯文字"


def keyword_hits(text: str) -> dict:
    low = (text or "").lower()
    def hit(word: str) -> bool:
        w = word.lower()
        if re.fullmatch(r"[a-z]+", w):
            return re.search(rf"\b{re.escape(w)}\b", low) is not None
        return w in low
    sensitive = [w for w in SENSITIVE_WORDS if hit(w)]
    marketing = [w for w in MARKETING_WORDS if hit(w)]
    return {"sensitive": sensitive, "marketing": marketing}


def similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    return difflib.SequenceMatcher(None, a.strip(), b.strip()).ratio()


def classify_kind(tweet: dict, self_id: str, users_by_id: dict) -> str:
    guard = tweet.get("joke_guard") or {}
    if guard.get("kind") in ("main", "self_reply", "external_reply"):
        return guard["kind"]
    refs = tweet.get("referenced_tweets") or []
    replied = [r for r in refs if r.get("type") == "replied_to"]
    if not replied and not tweet.get("in_reply_to_user_id"):
        return "main"
    target_user = str(tweet.get("in_reply_to_user_id") or "")
    if target_user and self_id and target_user == str(self_id):
        return "self_reply"
    if target_user and self_id and target_user != str(self_id):
        return "external_reply"
    if guard.get("reply_target") == "external" or tweet.get("in_reply_to_username"):
        uname = (tweet.get("in_reply_to_username") or "").lstrip("@").lower()
        me = (users_by_id.get(str(self_id)) or {}).get("username", "").lower()
        if uname and me and uname != me:
            return "external_reply"
        if uname and me and uname == me:
            return "self_reply"
    if replied:
        return "reply"
    return "main"


def load_json(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def unwrap_snapshot(payload: dict) -> tuple[dict, list, dict, dict]:
    """Return user object, tweets, includes, pinned lookup."""
    if "user" in payload and isinstance(payload["user"], dict) and "data" in payload["user"]:
        user = payload["user"]["data"]
    elif "data" in payload and isinstance(payload["data"], dict) and "username" in payload["data"]:
        user = payload["data"]
    elif "username" in payload and "public_metrics" in payload:
        user = payload
    else:
        user = (payload.get("user") or {})
        if isinstance(user, dict) and "data" in user:
            user = user["data"]

    tweets_block = payload.get("tweets")
    if isinstance(tweets_block, dict):
        tweets = tweets_block.get("data") or []
        includes = tweets_block.get("includes") or {}
    elif isinstance(tweets_block, list):
        tweets = tweets_block
        includes = payload.get("includes") or {}
    elif isinstance(payload.get("data"), list):
        tweets = payload["data"]
        includes = payload.get("includes") or {}
    else:
        tweets = []
        includes = payload.get("includes") or {}

    pinned = payload.get("pinned_lookup") or {}
    return user or {}, tweets or [], includes or {}, pinned or {}


def pinned_status(user: dict, pinned_lookup: dict, tweets: list) -> dict:
    pinned_id = user.get("pinned_tweet_id")
    if not pinned_id:
        return {"pinned_tweet_id": None, "status": "none", "broken": False, "message": "未设置置顶帖"}
    errors = pinned_lookup.get("errors") or []
    for err in errors:
        rid = str(err.get("resource_id") or err.get("value") or "")
        title = str(err.get("title") or "")
        if rid == str(pinned_id) or "Not Found" in title:
            return {
                "pinned_tweet_id": str(pinned_id),
                "status": "not_found",
                "broken": True,
                "message": f"置顶帖失效：ID {pinned_id} 不存在",
            }
    data = pinned_lookup.get("data")
    if isinstance(data, dict) and str(data.get("id")) == str(pinned_id):
        return {
            "pinned_tweet_id": str(pinned_id),
            "status": "ok",
            "broken": False,
            "message": "置顶帖有效",
        }
    ids = {str(t.get("id")) for t in tweets}
    # If lookup was not performed, do not claim broken just because it is older than recent window.
    if pinned_lookup:
        if not data:
            return {
                "pinned_tweet_id": str(pinned_id),
                "status": "not_found",
                "broken": True,
                "message": f"置顶帖失效：ID {pinned_id} 不存在",
            }
    if str(pinned_id) in ids:
        return {
            "pinned_tweet_id": str(pinned_id),
            "status": "ok",
            "broken": False,
            "message": "置顶帖出现在近期帖子中",
        }
    return {
        "pinned_tweet_id": str(pinned_id),
        "status": "unchecked",
        "broken": False,
        "message": f"置顶帖 ID {pinned_id} 未单独核验",
    }


def find_bursts(posts: list[dict]) -> list[dict]:
    timed = [p for p in posts if p.get("_dt") is not None]
    timed.sort(key=lambda p: p["_dt"])
    windows = []
    n = len(timed)
    used_60 = set()
    for i in range(n):
        group = [timed[i]]
        for j in range(i + 1, n):
            if timed[j]["_dt"] - timed[i]["_dt"] <= timedelta(minutes=60):
                group.append(timed[j])
            else:
                break
        if len(group) >= 3:
            key = tuple(p["id"] for p in group)
            if key not in used_60:
                used_60.add(key)
                windows.append({
                    "rule": "60分钟内≥3条",
                    "start": fmt_time(group[0]["_dt"]),
                    "end": fmt_time(group[-1]["_dt"]),
                    "count": len(group),
                    "post_ids": [p["id"] for p in group],
                })
    # keep maximal 60-min windows only
    maximal = []
    for w in windows:
        ids = set(w["post_ids"])
        if any(ids < set(other["post_ids"]) for other in windows):
            continue
        maximal.append(w)
    five = []
    for i in range(n):
        group = [timed[i]]
        for j in range(i + 1, n):
            if timed[j]["_dt"] - timed[i]["_dt"] <= timedelta(minutes=5):
                group.append(timed[j])
            else:
                break
        if len(group) >= 2:
            five.append({
                "rule": "5分钟内≥2条",
                "start": fmt_time(group[0]["_dt"]),
                "end": fmt_time(group[-1]["_dt"]),
                "count": len(group),
                "post_ids": [p["id"] for p in group],
            })
    maximal_five = []
    for w in five:
        ids = set(w["post_ids"])
        if any(ids < set(other["post_ids"]) for other in five):
            continue
        maximal_five.append(w)
    return maximal + maximal_five


def diagnose(payload: dict, source: str, previous: dict | None = None) -> dict:
    user, tweets, includes, pinned_lookup = unwrap_snapshot(payload)
    meta = payload.get("snapshot_meta") or {}
    self_id = str(user.get("id") or "")
    users_by_id = {}
    for u in includes.get("users") or []:
        users_by_id[str(u.get("id"))] = u
    if self_id:
        users_by_id.setdefault(self_id, {"id": self_id, "username": user.get("username"), "name": user.get("name")})
    media_index = {}
    for m in includes.get("media") or []:
        media_index[m.get("media_key")] = m.get("type")

    posts = []
    for tw in tweets:
        dt = parse_time(tw.get("created_at"))
        text = tweet_text(tw)
        urls = extract_urls(tw)
        kind = classify_kind(tw, self_id, users_by_id)
        hits = keyword_hits(text)
        guard = tw.get("joke_guard") or {}
        metrics = tw.get("public_metrics") or {}
        item = {
            "id": str(tw.get("id")),
            "created_at": fmt_time(dt),
            "created_at_raw": tw.get("created_at"),
            "kind": kind,
            "kind_label": {"main": "主贴", "self_reply": "自评", "external_reply": "外部回复", "reply": "回复"}.get(kind, kind),
            "text": text,
            "text_note": guard.get("text_note"),
            "text_is_excerpt": bool(guard.get("text_is_excerpt")),
            "language": detect_lang(text, tw.get("lang") or guard.get("lang_hint")),
            "media": media_type(tw, media_index),
            "impression_count": metrics.get("impression_count"),
            "like_count": metrics.get("like_count"),
            "bookmark_count": metrics.get("bookmark_count"),
            "reply_count": metrics.get("reply_count"),
            "retweet_count": metrics.get("retweet_count"),
            "external_urls": urls,
            "external_link_count": external_link_count(tw, urls),
            "hashtag_count": hashtag_count(tw),
            "sensitive_hits": hits["sensitive"],
            "marketing_hits": hits["marketing"],
            "reply_to": None,
            "parent_impressions": guard.get("parent_impressions"),
            "in_reply_to_username": tw.get("in_reply_to_username"),
            "flags": [],
            "risk": "clean",
            "_dt": dt,
        }
        refs = tw.get("referenced_tweets") or []
        for ref in refs:
            if ref.get("type") == "replied_to":
                item["reply_to"] = str(ref.get("id"))
        posts.append(item)

    # duplicate self replies
    self_replies = [p for p in posts if p["kind"] == "self_reply"]
    duplicate_pairs = []
    for i in range(len(self_replies)):
        for j in range(i + 1, len(self_replies)):
            a, b = self_replies[i], self_replies[j]
            ratio = similarity(a["text"], b["text"])
            known = False
            # exact excerpt duplicates are still exact
            if a["text"] and a["text"] == b["text"]:
                ratio = 1.0
            if ratio >= 0.75:
                duplicate_pairs.append({
                    "a": a["id"],
                    "b": b["id"],
                    "similarity": round(ratio, 4),
                    "text": a["text"],
                })
                a["flags"].append("自评文案重复")
                b["flags"].append("自评文案重复")

    bursts = find_bursts(posts)
    burst_ids = set()
    for w in bursts:
        burst_ids.update(w["post_ids"])

    for p in posts:
        imp = p["impression_count"]
        if p["kind"] == "external_reply" and imp == 0:
            p["flags"].append("0曝光外部回复，疑似回复降权")
        if p["kind"] == "main" and p["external_link_count"] > 0:
            p["flags"].append("主贴含外链")
        if p["kind"] != "main" and p["external_link_count"] > 0:
            p["flags"].append("回复含外链")
        if p["hashtag_count"] > 2:
            p["flags"].append(f"话题标签 {p['hashtag_count']} 个")
        if p["sensitive_hits"]:
            p["flags"].append("敏感/擦边词：" + "、".join(p["sensitive_hits"]))
        if p["marketing_hits"]:
            p["flags"].append("营销诱导词：" + "、".join(p["marketing_hits"]))
        if p["id"] in burst_ids:
            p["flags"].append("处于短时高频连发时段")
        if p["media"] == "纯文字" and p["kind"] == "main":
            p["flags"].append("纯文字主贴")
        bangs = len(re.findall(r"[!！]", p["text"] or ""))
        emojis = len(EMOJI_RE.findall(p["text"] or ""))
        if bangs >= 3 or emojis >= 3:
            p["flags"].append("感叹号或表情偏密")

        if "0曝光外部回复，疑似回复降权" in p["flags"] or any(f.startswith("敏感") for f in p["flags"]):
            p["risk"] = "high"
        elif any(f in p["flags"] for f in ("主贴含外链", "自评文案重复")) or any(f.startswith("话题标签") for f in p["flags"]):
            p["risk"] = "medium"
        elif p["flags"]:
            p["risk"] = "low"
        else:
            p["risk"] = "clean"

    mains = [p for p in posts if p["kind"] == "main"]
    mains_with_link = [p for p in mains if p["external_link_count"] > 0]
    zero_ext = [p for p in posts if p["kind"] == "external_reply" and p["impression_count"] == 0]
    impressions = [p["impression_count"] for p in posts if isinstance(p["impression_count"], (int, float))]
    avg_imp = round(sum(impressions) / len(impressions), 2) if impressions else None
    pinned = pinned_status(user, pinned_lookup, tweets)
    sensitive_posts = [p for p in posts if p["sensitive_hits"]]
    hashtag_posts = [p for p in posts if p["hashtag_count"] > 2]
    burst_60 = [w for w in bursts if w["rule"].startswith("60")]
    burst_5 = [w for w in bursts if w["rule"].startswith("5")]

    score = 100
    deductions = []

    def cut(points: int, reason: str) -> None:
        nonlocal score
        score -= points
        deductions.append({"points": points, "reason": reason})

    if pinned.get("broken"):
        cut(8, "置顶帖失效")
    if zero_ext:
        cut(20, f"{len(zero_ext)} 条外部回复曝光为 0")
    if burst_60:
        cut(12, "60 分钟内连发 ≥3 条")
    if burst_5:
        cut(5, "5 分钟内连发 ≥2 条")
    if duplicate_pairs:
        cut(10, "自评文案重复")
    ratio = (len(mains_with_link) / len(mains)) if mains else 0.0
    if mains and ratio >= 0.5:
        cut(10, "主贴外链占比 ≥50%")
    elif mains_with_link:
        cut(5, "主贴含外链")
    if hashtag_posts:
        cut(min(6, 2 * len(hashtag_posts)), f"{len(hashtag_posts)} 条话题标签超过 2 个")
    if sensitive_posts:
        cut(min(12, 6 * len(sensitive_posts)), f"{len(sensitive_posts)} 条命中敏感/擦边词")
    if avg_imp is not None and avg_imp < 50 and len(posts) >= 5:
        cut(5, "近帖平均曝光低于 50")
    score = max(0, min(100, score))
    if score >= 75:
        label = "状态良好"
        tier = "safe"
    elif score >= 50:
        label = "轻度压流风险"
        tier = "warn"
    else:
        label = "高危限流预警"
        tier = "danger"

    metrics = user.get("public_metrics") or {}
    deltas = {
        "followers_count": None,
        "following_count": None,
        "tweet_count": None,
        "compared_with": None,
        "note": "首次快照，没有上一份历史可比",
    }
    if previous:
        prev_metrics = ((previous.get("account") or {}).get("public_metrics")) or {}
        for key in ("followers_count", "following_count", "tweet_count"):
            if isinstance(metrics.get(key), int) and isinstance(prev_metrics.get(key), int):
                deltas[key] = metrics[key] - prev_metrics[key]
        deltas["compared_with"] = previous.get("generated_at")
        deltas["note"] = "相对上一份历史快照的变化"

    alerts = []
    if zero_ext:
        ids = "、".join(p["id"] for p in zero_ext)
        parent = zero_ext[0].get("parent_impressions")
        extra = f"，对方原帖曝光 {parent}" if parent else ""
        alerts.append({
            "level": "high",
            "title": "外部回复 0 曝光",
            "detail": f"回复 {ids} 曝光为 0{extra}。这是典型的回复降权信号。",
            "action": "先停掉对外回复 12–24 小时，不要连续在大号评论区贴相似句式。恢复后每条回复写具体观点，避免链接和重复话术。",
        })
    if burst_60 or burst_5:
        spans = []
        if burst_5:
            w = max(burst_5, key=lambda x: x["count"])
            spans.append(f"最密时段 {w['start'][11:]}–{w['end'][11:]} 共 {w['count']} 条（{w['rule']}）")
        if burst_60:
            w = max(burst_60, key=lambda x: x["count"])
            spans.append(f"{w['start'][11:]}–{w['end'][11:]} 共 {w['count']} 条（{w['rule']}）")
        alerts.append({
            "level": "high",
            "title": "短时高频连发",
            "detail": "；".join(spans) + "。",
            "action": "停发 12–24 小时降频。之后主贴至少间隔 30 分钟，1 小时内不要超过 2 条。",
        })
    if duplicate_pairs:
        alerts.append({
            "level": "high",
            "title": "自评重复话术",
            "detail": f"发现 {len(duplicate_pairs)} 组相似度 ≥75% 的自评。重复粘贴同一段仓库链接话术，容易被判刷屏。",
            "action": "清理重复自评话术。每条自评改写成和主贴相关的一句补充，不要复制上一条。",
        })
    if mains_with_link:
        alerts.append({
            "level": "medium",
            "title": "主贴直挂外链",
            "detail": f"{len(mains)} 条主贴里有 {len(mains_with_link)} 条带外链，占比 {ratio:.0%}。",
            "action": "主贴去外链。链接放到自己的第一条评论，主贴只留内容和媒体。",
        })
    if sensitive_posts:
        words = sorted({w for p in sensitive_posts for w in p["sensitive_hits"]})
        alerts.append({
            "level": "high",
            "title": "敏感/擦边词",
            "detail": "命中：" + "、".join(words) + "。这类词容易触发内容降权。",
            "action": "删掉或改写含擦边词的帖和自评，后续标题不要用性暗示词博点击。",
        })
    if hashtag_posts:
        alerts.append({
            "level": "medium",
            "title": "话题标签堆砌",
            "detail": f"{len(hashtag_posts)} 条帖子的话题标签超过 2 个。",
            "action": "每条最多保留 1–2 个真正相关的标签，其余删掉。",
        })
    if pinned.get("broken"):
        alerts.append({
            "level": "medium",
            "title": "置顶帖失效",
            "detail": pinned["message"] + "。主页置顶指向已删除或不存在的帖。",
            "action": "到主页取消失效置顶，改置顶一条仍然存在、表现正常的帖子。",
        })
    if avg_imp is not None:
        alerts.append({
            "level": "medium" if avg_imp < 50 else "low",
            "title": "近期曝光",
            "detail": f"纳入统计的 {len(impressions)} 条平均曝光 {avg_imp}。",
            "action": "先处理上面的降权因素，再观察后续新帖曝光是否回到正常区间。",
        })

    burst_label = "无"
    if burst_5:
        w = max(burst_5, key=lambda x: x["count"])
        burst_label = f"{w['start'][11:]}–{w['end'][11:]} · {w['count']} 条"
    elif burst_60:
        w = max(burst_60, key=lambda x: x["count"])
        burst_label = f"{w['start'][11:]}–{w['end'][11:]} · {w['count']} 条"

    clean_posts = []
    for p in posts:
        q = dict(p)
        q.pop("_dt", None)
        q["url"] = f"https://x.com/{user.get('username') or 'i'}/status/{p['id']}"
        clean_posts.append(q)

    captured = meta.get("captured_at")
    generated = now_shanghai().isoformat(timespec="seconds")
    return {
        "schema": "joke-x-guard/v1",
        "generated_at": generated,
        "captured_at": captured,
        "source": source,
        "account": {
            "id": str(user.get("id") or ""),
            "name": user.get("name"),
            "username": user.get("username"),
            "verified": user.get("verified"),
            "verified_type": user.get("verified_type"),
            "created_at": user.get("created_at"),
            "description": user.get("description"),
            "pinned_tweet_id": user.get("pinned_tweet_id"),
            "pinned": pinned,
            "public_metrics": metrics,
        },
        "deltas": deltas,
        "summary": {
            "health_score": score,
            "health_label": label,
            "health_tier": tier,
            "posts_analyzed": len(posts),
            "avg_impressions": avg_imp,
            "impression_sum": sum(impressions) if impressions else 0,
            "zero_impression_external_replies": len(zero_ext),
            "main_posts": len(mains),
            "main_posts_with_external_url": len(mains_with_link),
            "main_post_external_url_ratio": round(ratio, 4),
            "burst_windows": bursts,
            "burst_label": burst_label,
            "duplicate_self_reply_pairs": len(duplicate_pairs),
            "duplicate_self_reply_posts": len({i for pair in duplicate_pairs for i in (pair["a"], pair["b"])}),
            "duplicate_pairs": duplicate_pairs,
            "hashtag_stuffing_posts": len(hashtag_posts),
            "sensitive_posts": len(sensitive_posts),
            "pinned_broken": bool(pinned.get("broken")),
            "deductions": deductions,
        },
        "alerts": alerts,
        "posts": clean_posts,
        "notes": [
            meta.get("note") or "",
            "健康分是本地规则分，不是 X 官方分数。",
        ],
    }


def api_get(path: str, token: str, params: dict | None = None) -> dict:
    url = API + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {token}",
        "User-Agent": "joke-x-guard/1.0",
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise SystemExit(f"X API 请求失败 HTTP {exc.code}: {body[:400]}") from exc
    except urllib.error.URLError as exc:
        raise SystemExit(f"X API 网络错误: {exc.reason}") from exc


def fetch_live(username: str, token: str, max_results: int) -> dict:
    username = username.lstrip("@")
    user_resp = api_get(
        f"/users/by/username/{urllib.parse.quote(username)}",
        token,
        {
            "user.fields": "created_at,description,public_metrics,verified,verified_type,pinned_tweet_id,profile_image_url",
        },
    )
    user = user_resp.get("data")
    if not user:
        raise SystemExit(f"找不到用户 @{username}: {json.dumps(user_resp, ensure_ascii=False)[:300]}")
    tweets_resp = api_get(
        f"/users/{user['id']}/tweets",
        token,
        {
            "max_results": str(max(5, min(100, max_results))),
            "tweet.fields": "created_at,public_metrics,entities,referenced_tweets,attachments,note_tweet,conversation_id,in_reply_to_user_id,lang",
            "expansions": "referenced_tweets.id,attachments.media_keys,referenced_tweets.id.author_id",
            "media.fields": "type",
        },
    )
    pinned_lookup = {}
    pinned_id = user.get("pinned_tweet_id")
    if pinned_id:
        pinned_lookup = api_get(
            f"/tweets/{pinned_id}",
            token,
            {"tweet.fields": "created_at,public_metrics"},
        )
    return {
        "snapshot_meta": {
            "captured_at": now_shanghai().isoformat(timespec="seconds"),
            "timezone": "Asia/Shanghai",
            "source": "X API v2",
        },
        "user": {"data": user},
        "pinned_lookup": pinned_lookup,
        "tweets": tweets_resp,
    }


def load_previous(history_path: Path, username: str) -> dict | None:
    if not history_path.exists():
        return None
    try:
        history = load_json(history_path)
    except (OSError, json.JSONDecodeError):
        return None
    items = history.get("snapshots") if isinstance(history, dict) else history
    if not isinstance(items, list):
        return None
    uname = (username or "").lstrip("@").lower()
    matched = [
        item for item in items
        if str(((item.get("account") or {}).get("username") or "")).lower() == uname
    ]
    return matched[-1] if matched else None


def append_history(history_path: Path, report: dict) -> None:
    history = {"snapshots": []}
    if history_path.exists():
        try:
            loaded = load_json(history_path)
            if isinstance(loaded, dict) and isinstance(loaded.get("snapshots"), list):
                history = loaded
            elif isinstance(loaded, list):
                history = {"snapshots": loaded}
        except (OSError, json.JSONDecodeError):
            history = {"snapshots": []}
    slim = {
        "generated_at": report.get("generated_at"),
        "captured_at": report.get("captured_at"),
        "account": {
            "username": (report.get("account") or {}).get("username"),
            "public_metrics": (report.get("account") or {}).get("public_metrics"),
        },
        "summary": {
            "health_score": (report.get("summary") or {}).get("health_score"),
            "avg_impressions": (report.get("summary") or {}).get("avg_impressions"),
        },
    }
    history["snapshots"].append(slim)
    history["snapshots"] = history["snapshots"][-50:]
    history_path.write_text(json.dumps(history, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def print_report(report: dict) -> None:
    acc = report["account"]
    sm = report["summary"]
    metrics = acc.get("public_metrics") or {}
    deltas = report.get("deltas") or {}
    fd = deltas.get("followers_count")
    delta_txt = "首次记录" if fd is None else (f"{fd:+d}")
    print("=" * 64)
    print("Joke X-Guard · 账号监测报告")
    print("=" * 64)
    print(f"账号      @{acc.get('username')}  {acc.get('name') or ''}")
    print(f"简介      {acc.get('description') or ''}")
    print(f"粉丝      {metrics.get('followers_count')}（变化 {delta_txt}）   关注 {metrics.get('following_count')}   帖子 {metrics.get('tweet_count')}")
    print(f"健康分    {sm.get('health_score')} / 100    {sm.get('health_label')}")
    pinned = acc.get("pinned") or {}
    print(f"置顶      {pinned.get('message')}")
    print(f"近帖      {sm.get('posts_analyzed')} 条   平均曝光 {sm.get('avg_impressions')}")
    print(f"0曝光外部回复  {sm.get('zero_impression_external_replies')}")
    print(f"主贴外链占比    {sm.get('main_posts_with_external_url')}/{sm.get('main_posts')} = {sm.get('main_post_external_url_ratio')}")
    print(f"连发时段        {sm.get('burst_label')}")
    print(f"自评重复组      {sm.get('duplicate_self_reply_pairs')}")
    print("-" * 64)
    print("风险告警")
    for alert in report.get("alerts") or []:
        print(f"[{alert.get('level')}] {alert.get('title')}：{alert.get('detail')}")
        print(f"    处理：{alert.get('action')}")
    print("-" * 64)
    print("逐帖")
    for p in report.get("posts") or []:
        flags = "；".join(p.get("flags") or []) or "未见明显风险标记"
        text = (p.get("text") or p.get("text_note") or "").replace("\n", " ")
        if len(text) > 36:
            text = text[:36] + "…"
        print(f"{p.get('created_at')}  {p.get('kind_label')}  曝光 {p.get('impression_count')}  {p.get('id')}")
        print(f"    {text}")
        print(f"    {flags}")
    print("=" * 64)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Joke X-Guard 本地账号监测（仅 Python 标准库）")
    parser.add_argument("--username", help="实时模式：X 用户名，需要环境变量 X_BEARER_TOKEN")
    parser.add_argument("--input", help="离线模式：已保存的 X JSON 快照")
    parser.add_argument("--out", default=str(HERE / "x_monitor_data.json"), help="诊断结果输出路径")
    parser.add_argument("--history", default=str(HERE / "history.json"), help="历史快照路径，用于计算粉丝变化")
    parser.add_argument("--max-results", type=int, default=15, help="实时模式拉取的近期帖子数，默认 15")
    parser.add_argument("--no-history", action="store_true", help="不写入 history.json")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not args.input and not args.username:
        print("请指定 --input 离线快照，或 --username 走 X API。", file=sys.stderr)
        return 2
    if args.input and args.username:
        print("请只选一种模式：--input 或 --username。", file=sys.stderr)
        return 2

    if args.input:
        path = Path(args.input)
        if not path.exists():
            print(f"找不到输入文件：{path}", file=sys.stderr)
            return 2
        payload = load_json(path)
        source = f"offline:{path.name}"
        username = ((unwrap_snapshot(payload)[0] or {}).get("username")) or ""
    else:
        token = os.environ.get("X_BEARER_TOKEN", "").strip()
        if not token:
            print("实时模式需要环境变量 X_BEARER_TOKEN。没有密钥时请用 --input 离线快照。", file=sys.stderr)
            return 2
        payload = fetch_live(args.username, token, args.max_results)
        source = "live:x-api-v2"
        username = args.username.lstrip("@")

    history_path = Path(args.history)
    previous = load_previous(history_path, username)
    report = diagnose(payload, source, previous)
    out = Path(args.out)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if not args.no_history:
        append_history(history_path, report)
    print_report(report)
    print(f"已写入 {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
