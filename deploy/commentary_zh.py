#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ESPN 英文逐条赛况 -> 中文规则翻译（队名/赛况用语中文，球员名保留英文）。
供 deploy/live-reporter.py 使用，只用标准库。"""
import re

TEAM_ZH = {
    "Real Madrid": "皇家马德里", "Barcelona": "巴塞罗那",
    "Manchester United": "曼联", "Manchester City": "曼城",
    "AC Milan": "AC米兰", "Inter Milan": "国际米兰", "Como": "科莫",
    "Liverpool": "利物浦", "Tottenham Hotspur": "热刺", "Arsenal": "阿森纳",
    "Chelsea": "切尔西", "Juventus": "尤文图斯", "AS Roma": "罗马", "Roma": "罗马",
    "Napoli": "那不勒斯", "Atlético Madrid": "马德里竞技",
    "Atletico Madrid": "马德里竞技", "Sevilla": "塞维利亚",
    "Real Sociedad": "皇家社会", "Villarreal": "比利亚雷亚尔",
    "Bayern Munich": "拜仁慕尼黑", "Borussia Dortmund": "多特蒙德",
    "Paris Saint-Germain": "巴黎圣日耳曼", "Newcastle United": "纽卡斯尔联",
}

# 固定短语（长句优先替换）
PHRASES = [
    ("First Half begins", "上半场开始"), ("Second Half begins", "下半场开始"),
    ("First Half ends", "上半场结束"), ("Second Half ends", "下半场结束"),
    ("Match ends", "比赛结束"), ("Extra time", "加时赛"),
    ("Fourth official has announced", "第四官员示意补时"),
    ("minutes of added time", "分钟"), ("minute of added time", "分钟"),
    ("Attempt saved", "射门被扑出"), ("Attempt blocked", "射门被封堵"),
    ("Attempt missed", "射门偏出"), ("Attempt", "射门"),
    ("left footed shot", "左脚射门"), ("right footed shot", "右脚射门"),
    ("header", "头球攻门"),
    ("from the centre of the box", "在禁区中央"),
    ("from very close range", "近距离"), ("from close range", "近距离"),
    ("from outside the box", "在禁区外"), ("from the left side of the box", "在禁区左侧"),
    ("from the right side of the box", "在禁区右侧"),
    ("from the left side of the six yard box", "在小禁区左侧"),
    ("from the right side of the six yard box", "在小禁区右侧"),
    ("from the centre of the six yard box", "在小禁区中央"),
    ("from a difficult angle on the left", "在左侧小角度"),
    ("from a difficult angle on the right", "在右侧小角度"),
    ("to the bottom left corner", "打入球门左下角"),
    ("to the bottom right corner", "打入球门右下角"),
    ("to the top left corner", "打入球门左上角"),
    ("to the top right corner", "打入球门右上角"),
    ("to the centre of the goal", "打入球门中路"),
    ("is saved in the top centre of the goal", "被门将托出横梁下方"),
    ("is saved in the bottom left corner", "被扑出左下角"),
    ("is saved in the bottom right corner", "被扑出右下角"),
    ("is saved", "被扑出"), ("is blocked", "被封堵"),
    ("misses to the left", "偏出左侧"), ("misses to the right", "偏出右侧"),
    ("is too high", "高出横梁"), ("hits the bar", "击中横梁"),
    ("hits the post", "击中立柱"), ("hits the left post", "击中左立柱"),
    ("hits the right post", "击中右立柱"),
    ("Assisted by", "助攻："), ("with a through ball", "直塞球"),
    ("with a cross", "传中"), ("following a corner", "角球后"),
    ("following a fast break", "反击中"), ("following a set piece situation", "定位球后"),
    ("Corner", "角球"), ("Conceded by", "由…送出："),
    ("Foul by", "犯规："), ("Foul", "犯规"),
    ("wins a free kick", "赢得任意球"), ("wins a corner", "赢得角球"),
    ("in the defensive half", "在本方半场"), ("in the attacking half", "在对方半场"),
    ("on the left wing", "在左路"), ("on the right wing", "在右路"),
    ("Offside", "越位"), ("Hand ball", "手球"),
    ("Penalty conceded", "送出点球"), ("Penalty saved", "点球被扑出"),
    ("Penalty missed", "点球罚失"), ("converts the penalty", "罚入点球"),
    ("Own Goal", "乌龙球"), ("Goal!", "进球！"), ("Goal", "进球"),
    ("Substitution", "换人"), ("replaces", "换下"),
    ("because of an injury", "因伤"), ("Delay in match", "比赛中断"),
    ("Delay over", "比赛恢复"), ("VAR Decision", "VAR 判定"),
    ("No Goal", "进球无效"), ("Lineups are announced", "首发名单公布"),
    ("players are warming up", "球员正在热身"),
    ("is shown the yellow card", "被出示黄牌"),
    ("is shown the red card", "被出示红牌"),
    ("for a bad foul", "因恶意犯规"), ("for a professional foul", "因战术犯规"),
    ("for hand ball", "因手球"), ("for time wasting", "因拖延时间"),
    ("for dissent", "因抗议判罚"),
    ("Yellow Card", "黄牌"), ("Red Card", "红牌"),
    ("free kick", "任意球"), ("throw-in", "界外球"),
    ("goal kick", "球门球"), ("kick-off", "开球"),
    ("takes a throw-in", "掷界外球"), ("crosses", "传中"),
    ("Completed pass", "传球成功"),
    ("from the left defensive corner", "在左路防守角区"),
    ("from the right defensive corner", "在右路防守角区"),
]

def translate(text):
    for en, zh in sorted(TEAM_ZH.items(), key=lambda x: -len(x[0])):
        text = text.replace(en, zh)
    for en, zh in PHRASES:
        text = text.replace(en, zh)
    text = text.replace(" .", "。").replace(".", "。").replace(", ", "，")
    text = text.replace(" by ", "，扑救者：")
    # "换人，AC米兰。A 换下 B。" -> "换人（AC米兰）：A 换下 B。"
    text = re.sub(r"换人，([^。]+)。\s*", r"换人（\1）：", text)
    text = re.sub(r"角球，([^。]+)。\s*由…送出：\s*", r"角球（\1），送出者：", text)
    text = re.sub(r"犯规：\s*([^。]+)。", r"\1 犯规。", text)
    return text

