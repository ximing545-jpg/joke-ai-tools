#!/usr/bin/env python3
"""Joke发前体检：免费开源的短视频发布前自查小工具。

用法：python3 check.py
按提示输入标题、钩子、封面字、标签和口播稿，工具会检查：
跨平台重复指纹、3秒钩子、标签、AI腔、封面字，并提醒30分钟删换规则。
"""
import hashlib
import json
import os
import re
import sys

HISTORY = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".joke_fingerprints.json")
AI_PHRASES = ["在这个快节奏的时代", "值得注意的是", "总而言之", "综上所述", "让我们一起", "赋能", "打造", "一站式", "不容错过", "干货满满", "家人们谁懂啊"]
HOOK_WORDS = ["免费", "不用", "别", "为什么", "怎么", "3", "三", "秒", "结果", "居然", "原来", "先别", "记住"]


def normalize(text):
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", text.lower())


def fingerprint(title, script):
    return hashlib.sha256(normalize(title + script).encode("utf-8")).hexdigest()[:16]


def load_history():
    if os.path.exists(HISTORY):
        try:
            with open(HISTORY, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return []
    return []


def save_history(items):
    with open(HISTORY, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)


def ask(label):
    try:
        return input(label).strip()
    except EOFError:
        return ""


def main():
    print("=== Joke发前体检（免费开源）===")
    platform = ask("平台（抖音/快手/其他）：") or "未填"
    title = ask("标题：")
    hook = ask("前3秒钩子（第一句话）：")
    cover = ask("封面大字（多行用 / 分隔）：")
    tags_raw = ask("标签（空格分隔，如 #AI工具 #免费工具）：")
    script = ask("口播稿（可只粘贴开头几句）：")
    issues = []
    tips = []

    # 跨平台重复指纹
    fp = fingerprint(title, script or hook)
    history = load_history()
    same = [h for h in history if h.get("fp") == fp]
    if same:
        where = "、".join(sorted({h.get("platform", "?") for h in same}))
        issues.append(f"跨平台重复指纹 {fp}：已在[{where}]发过高度相同的内容，换钩子/封面/标题再发，不要原样搬运。")
    else:
        tips.append(f"重复指纹 {fp}：历史里没查到相同内容。")

    # 钩子
    if not hook:
        issues.append("钩子为空：前3秒必须先给结果、冲突或问题，不要自我介绍。")
    else:
        if len(hook) > 30:
            issues.append(f"钩子偏长（{len(hook)}字）：压到30字内，第一句就说清好处。")
        if not any(w in hook for w in HOOK_WORDS):
            tips.append("钩子缺少抓人词：试试加入免费/不用/为什么/数字/结果等词。")
        if hook.startswith(("大家好", "今天给大家", "我是")):
            issues.append("钩子在自我介绍：删掉铺垫，结果前置。")

    # 标题
    if not title:
        issues.append("标题为空。")
    elif len(title) > 28:
        tips.append(f"标题偏长（{len(title)}字）：尽量28字内，短、具体、有好奇心。")

    # 标签
    tags = [t for t in re.split(r"[\s,，]+", tags_raw) if t]
    if not tags:
        issues.append("没有标签：加3到5个精准标签。")
    elif len(tags) < 3:
        tips.append(f"标签只有{len(tags)}个：建议3到5个（大类+精准+场景）。")
    elif len(tags) > 5:
        issues.append(f"标签有{len(tags)}个，太多：留3到5个最精准的。")
    if len(tags) != len(set(tags)):
        issues.append("标签有重复，删掉重复项。")

    # AI腔
    text = title + hook + script
    hit = [p for p in AI_PHRASES if p in text]
    if hit:
        issues.append("AI腔提醒：出现套话「" + "、".join(hit) + "」，换成自己平时说话的口语。")
    if text.count("！") + text.count("!") > 3:
        tips.append("感叹号偏多，容易显得用力过猛，留1到2个就够。")

    # 封面字
    lines = [x.strip() for x in cover.split("/") if x.strip()]
    if not lines:
        issues.append("封面大字为空：两行以内，一行好处一行对象。")
    else:
        if len(lines) > 2:
            issues.append(f"封面字有{len(lines)}行：压到两行以内，字要大。")
        for line in lines:
            if len(line) > 8:
                tips.append(f"封面字「{line}」偏长（{len(line)}字）：每行尽量8字内，缩小到列表大小也要看清。")

    print("\n--- 体检结果 ---")
    if issues:
        print("需要改：")
        for i in issues:
            print("  ✗", i)
    else:
        print("  ✓ 硬伤没查到，可以发。")
    if tips:
        print("建议：")
        for t in tips:
            print("  ·", t)
    print("\n30分钟删换提醒：发完30分钟内先看播放和评论，有错别字/违规立刻改或删；只是数据低不要删，先回复评论、等一等，复盘后再用新钩子新封面重做一条，不要原样删了重发。")

    if not same:
        history.append({"fp": fp, "platform": platform, "title": title})
        save_history(history)
        print(f"已把指纹 {fp} 记入本地历史，下次跨平台发布会自动比对。")
    return 1 if issues else 0


if __name__ == "__main__":
    sys.exit(main())
