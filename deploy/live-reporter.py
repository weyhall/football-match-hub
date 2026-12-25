#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
实时比分抓取 + 上报
部署在 NAS，由 systemd timer 每分钟触发。
抓 ESPN scoreboard（NAS 出口不被风控），把进行中/刚完赛的比赛 POST 给 Worker，
推送逻辑统一在 Worker 侧，这里只负责取数据。

并发抓取各联赛，避免串行累加耗时（7 个联赛串行约 23s，并发约 3-5s）。
"""
import json
import os
import sys
import urllib.request
import urllib.error
import http.client
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

ESPN = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'uefa.europa']
PUSH_URL = os.environ.get('PUSH_URL', '')
SECRET = os.environ.get('PUSH_SECRET', '')
# 快照增量更新端点：默认从 PUSH_URL 派生出 /api/admin/patch-snapshot，沿用同一个 s=
PATCH_URL = os.environ.get('PATCH_URL', '')
# 中文逐条赛况端点：同样从 PUSH_URL 派生
COMMENTARY_URL = os.environ.get('COMMENTARY_URL', '')
if not COMMENTARY_URL and PUSH_URL:
    COMMENTARY_URL = PUSH_URL.replace('/api/tg/live', '/api/tg/commentary')
# ESPN summary 在 NAS 出口可能被 403；配了中转（如 Cloudflare Worker）就走中转：
# ESPN_RELAY=https://espn-relay.xxx.workers.dev  ->  /?league=<code>&event=<id>
ESPN_RELAY = os.environ.get('ESPN_RELAY', '').rstrip('/')
if not PATCH_URL and PUSH_URL:
    PATCH_URL = PUSH_URL.replace('/api/tg/live', '/api/admin/patch-snapshot')
PROXY = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy') or ''

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

# 完场推送时间窗：只上报开赛 4 小时内的完场比赛，避免把一堆历史场次推给用户
FINISH_WINDOW_H = 4


def get_json(url, timeout=10):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    opener = urllib.request.build_opener()
    if PROXY:
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({'http': PROXY, 'https': PROXY})
        )
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode('utf-8'))


def parse_score(side):
    """ESPN competitor.score 可能是 str 或 {value,displayValue}"""
    s = side.get('score')
    if isinstance(s, dict):
        s = s.get('value', s.get('displayValue'))
    if s is None or s == '':
        return None
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


def normalize_details(details):
    """ESPN comp.details -> 事件列表（进球/点球/乌龙/红黄牌），供推送渲染球员与判罚"""
    out = []
    for d in details or []:
        if not (d.get('scoringPlay') or d.get('redCard') or d.get('yellowCard')):
            continue
        typ = str((d.get('type') or {}).get('text') or '').lower()
        if d.get('ownGoal'):
            kind = 'og'
        elif d.get('penaltyKick') and d.get('scoringPlay'):
            kind = 'pen'
        elif d.get('scoringPlay'):
            kind = 'goal'
        elif d.get('redCard'):
            kind = 'yellow-red' if ('second' in typ or 'yellow' in typ) else 'red'
        else:
            kind = 'yellow'
        athletes = d.get('athletesInvolved') or []
        a = athletes[0] if athletes else {}
        clk = d.get('clock') or {}
        out.append({
            'clock': clk.get('displayValue') or '',
            'sec': int(clk.get('value') or 0),
            'kind': kind,
            'teamId': str((d.get('team') or {}).get('id') or ''),
            'playerId': str(a.get('id') or ''),
            'player': a.get('displayName') or a.get('shortName') or '',
        })
    out.sort(key=lambda x: x['sec'])
    return out


def parse_ko(ev):
    """比赛开赛时间 -> epoch 毫秒，解析不了返回 None"""
    raw = ev.get('date')
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace('Z', '+00:00')).timestamp() * 1000
    except (ValueError, AttributeError):
        return None


def fetch_league(lg):
    """抓单个联赛，返回 (lg, data)，失败返回 (lg, None)"""
    try:
        url = f'{ESPN_RELAY}/?league={lg}' if ESPN_RELAY else f'{ESPN}/{lg}/scoreboard'
        return lg, get_json(url)
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, http.client.HTTPException) as e:
        print(f'  ! {lg} fetch failed: {e}', file=sys.stderr)
    except json.JSONDecodeError as e:
        print(f'  ! {lg} bad json: {e}', file=sys.stderr)
    return lg, None


def collect():
    """并发抓取所有联赛，收集进行中（in）+ 刚完赛（post）的比赛"""
    live, finished = [], []
    now_ms = datetime.now(timezone.utc).timestamp() * 1000
    cutoff = now_ms - FINISH_WINDOW_H * 3600 * 1000

    with ThreadPoolExecutor(max_workers=min(8, len(LEAGUES))) as pool:
        results = list(pool.map(fetch_league, LEAGUES))

    for lg, data in results:
        if not data:
            continue
        league_name = (data.get('leagues') or [{}])[0].get('name') or lg
        for ev in data.get('events') or []:
            state = (ev.get('status') or {}).get('type', {}).get('state')
            if state not in ('in', 'post'):
                continue
            comp = (ev.get('competitions') or [{}])[0]
            competitors = comp.get('competitors') or []
            home = next((c for c in competitors if c.get('homeAway') == 'home'), None)
            away = next((c for c in competitors if c.get('homeAway') == 'away'), None)
            if not home or not away:
                continue

            item = {
                'id': str(ev.get('id') or ''),
                'leagueCode': lg,
                'league': league_name,
                'home': {
                    'id': str((home.get('team') or {}).get('id') or ''),
                    'name': (home.get('team') or {}).get('displayName') or '',
                    'score': parse_score(home),
                },
                'away': {
                    'id': str((away.get('team') or {}).get('id') or ''),
                    'name': (away.get('team') or {}).get('displayName') or '',
                    'score': parse_score(away),
                },
                'clock': ((comp.get('status') or {}).get('displayClock') or ''),
                'statusText': (ev.get('status') or {}).get('type', {}).get('description') or '',
                'status': state,
            }
            # 事件（进球球员/红黄牌）——scoreboard 已带，不必额外请求 summary
            details = normalize_details(comp.get('details'))
            if details:
                item['events'] = details

            if state == 'in':
                live.append(item)
            else:
                ko = parse_ko(ev)
                if ko is None or ko < cutoff:
                    continue          # 太老的完场不推
                item['finished'] = True
                finished.append(item)

    return live, finished


def push(matches, url=None):
    body = json.dumps({'matches': matches}).encode('utf-8')
    req = urllib.request.Request(
        url or PUSH_URL, data=body, method='POST',
        headers={'Content-Type': 'application/json', 'User-Agent': 'fmh-live-reporter'},
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.status, resp.read().decode('utf-8', 'replace')



def fetch_commentary(match):
    """抓一场进行中比赛的 ESPN summary commentary，翻译后返回上报结构；失败返回 None。
    只带最后 15 条，Worker 侧按 seq 去重，重复上报无害。"""
    try:
        from commentary_zh import translate
    except ImportError:
        return None
    lg, eid = match.get('leagueCode'), match.get('id')
    if not lg or not eid:
        return None
    url = (f'{ESPN_RELAY}/?league={lg}&event={eid}' if ESPN_RELAY
           else f'{ESPN}/{lg}/summary?event={eid}')
    try:
        data = get_json(url, timeout=15)
    except Exception as e:
        print(f'  ! commentary {eid} fetch failed: {e}', file=sys.stderr)
        return None
    comm = data.get('commentary') or []
    lines = []
    for i, c in enumerate(comm):
        text = (c.get('text') or '').strip()
        if not text:
            continue
        clock = ((c.get('time') or {}).get('displayValue') or '').strip()
        lines.append({'seq': i, 'text': (f"{clock} " if clock else '') + translate(text)})
    if not lines:
        return None
    return {
        'id': eid, 'leagueCode': lg, 'league': match.get('league'),
        'home': match.get('home'), 'away': match.get('away'),
        'lines': lines[-15:],
    }


def push_commentary(live):
    """并发抓进行中比赛的逐条赛况并上报 Worker（推送与开关判断都在 Worker 侧）。"""
    if not live or not COMMENTARY_URL:
        return None
    with ThreadPoolExecutor(max_workers=min(8, len(live))) as pool:
        items = [x for x in pool.map(fetch_commentary, live) if x]
    if not items:
        return None
    return push(items, COMMENTARY_URL)


def main():
    if not PUSH_URL or not SECRET:
        print('PUSH_URL / PUSH_SECRET 未配置', file=sys.stderr)
        return 2

    live, finished = collect()
    bj = datetime.now(timezone(timedelta(hours=8))).strftime('%H:%M:%S')

    if not live and not finished:
        print(f'[{bj}] 无进行中/刚完赛比赛')
        return 0

    msgs = []
    rc = 0

    # 1) 推送（进球/完场通知）
    try:
        code, text = push(live + finished)
        msgs.append(f'推送 HTTP {code} {text[:110]}')
        if code != 200:
            rc = 1
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        msgs.append(f'推送失败: {e}')
        rc = 1

    # 2) 顺带把比分写回网页快照（替代不可靠的 GitHub Actions cron）
    try:
        patch_url = PATCH_URL
        if patch_url:
            code2, text2 = push(live + finished, patch_url)
            msgs.append(f'快照 HTTP {code2} {text2[:110]}')
            if code2 != 200:
                rc = 1
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        msgs.append(f'快照更新失败: {e}')
        rc = 1

    # 3) 中文逐条赛况（只抓进行中；失败不影响上面两步）
    try:
        r3 = push_commentary(live)
        if r3:
            msgs.append(f'赛况 HTTP {r3[0]} {r3[1][:80]}')
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        msgs.append(f'赛况上报失败: {e}')

    print(f'[{bj}] 进行中{len(live)} 完场{len(finished)} | ' + ' | '.join(msgs))
    return rc


if __name__ == '__main__':
    sys.exit(main())
