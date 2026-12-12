#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
全量刷新：补齐完场比赛的关键片段（events / 进球红黄牌）与积分榜。

与 live-reporter.py 的分工：
  live-reporter.py  每分钟：进行中比赛的比分实时回写（快、轻）
  full-refresh.py   每 10 分钟：近 10 天比赛的事件/积分榜全量刷新（重、慢）

为什么要单独一个：Worker 出口访问 ESPN 恒 403，只有 NAS 能直连；
而 patch-snapshot 只改比分，不碰 events/standings。缺了事件，
完场比赛点开「赛况与事件」就是空的。

流程：读线上快照 → 补抓 scoreboard(details) + standings → 整份 POST 回 push-snapshot
"""
import json
import os
import sys
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
V2 = 'https://site.web.api.espn.com/apis/v2/sports/soccer'
SEASON = 2026
LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'uefa.europa']

SNAPSHOT_URL = os.environ.get('SNAPSHOT_URL', 'https://sport.1007.us.ci/data/snapshot.json')
PUSH_URL = os.environ.get('PUSH_URL', '')
SECRET = os.environ.get('PUSH_SECRET', '')
# 快照上传端点：优先用显式配置，否则从 PUSH_URL 派生并沿用同一个 s=
PUSH_SNAPSHOT_URL = os.environ.get('PUSH_SNAPSHOT_URL', '')
if not PUSH_SNAPSHOT_URL and PUSH_URL:
    PUSH_SNAPSHOT_URL = PUSH_URL.replace('/api/tg/live', '/api/admin/push-snapshot')
PLAYER_ZH_URL = os.environ.get('PLAYER_ZH_URL', 'https://sport.1007.us.ci/data/player-zh.json')
PROXY = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy') or ''

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

MIN_DAYS = 10          # 回看窗口：近 10 天的比赛
OVERDUE_MIN = 90       # 开赛 90 分钟仍未完赛 → 视为逾期，需要重抓


def get_json(url, timeout=20):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    opener = urllib.request.build_opener()
    if PROXY:
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({'http': PROXY, 'https': PROXY})
        )
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode('utf-8'))


def parse_score(s):
    if s is None or s == '':
        return None
    if isinstance(s, dict):
        s = s.get('value', s.get('displayValue'))
    if s is None or s == '':
        return None
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


def normalize_details(details):
    """ESPN 的 comp.details -> 精简事件列表（进球/点球/乌龙/红黄牌）"""
    out = []
    for d in details or []:
        if not (d.get('scoringPlay') or d.get('redCard') or d.get('yellowCard')):
            continue
        if d.get('ownGoal'):
            kind = 'og'
        elif d.get('penaltyKick') and d.get('scoringPlay'):
            kind = 'pen'
        elif d.get('scoringPlay'):
            kind = 'goal'
        elif d.get('redCard'):
            typ = str((d.get('type') or {}).get('text') or '').lower()
            kind = 'yellow-red' if ('second' in typ or 'yellow' in typ) else 'red'
        else:
            kind = 'yellow'
        athletes = d.get('athletesInvolved') or [{}]
        a = athletes[0] if athletes else {}
        clk = d.get('clock') or {}
        out.append({
            'clock': clk.get('displayValue') or '',
            'sec': int(clk.get('value') or 0),
            'teamId': str((d.get('team') or {}).get('id') or ''),
            'kind': kind,
            'playerId': str(a.get('id') or ''),
            'player': a.get('displayName') or a.get('shortName') or '',
        })
    out.sort(key=lambda x: x['sec'])
    return out


def normalize_event(ev, league_code, team_name_by_id):
    comp = (ev.get('competitions') or [{}])[0]
    if not comp:
        return None
    cs = comp.get('competitors') or []
    home = next((c for c in cs if c.get('homeAway') == 'home'), None)
    away = next((c for c in cs if c.get('homeAway') == 'away'), None)
    if not home or not away:
        return None

    st = comp.get('status') or {}
    st_type = st.get('type') or {}
    state = st_type.get('state')
    played = state == 'post' and st_type.get('completed')
    has_score = bool(played) or state == 'in'

    # 转播信息
    tv = []
    for b in comp.get('broadcasts') or []:
        for n in (b.get('names') or []):
            if n not in tv:
                tv.append(n)
        sn = (b.get('media') or {}).get('shortName')
        if sn and sn not in tv:
            tv.append(sn)

    def side(c):
        t = c.get('team') or {}
        tid = t.get('id')
        en = t.get('displayName')
        logos = t.get('logos') or []
        return {
            'id': tid,
            'name': team_name_by_id.get(str(tid)) or en,
            'en': en,
            'abbr': t.get('abbreviation'),
            'logo': t.get('logo') or (logos[0].get('href') if logos else None),
            'score': parse_score(c.get('score')) if has_score else None,
            'win': (c.get('winner') is True) if played else None,
        }

    ko = ev.get('date')
    try:
        ko_iso = datetime.fromisoformat(ko.replace('Z', '+00:00')).astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')
    except (ValueError, AttributeError):
        ko_iso = ko

    return {
        'id': ev.get('id'),
        'league': league_code,
        'ko': ko_iso,
        'clock': (st.get('displayClock') or '') if state == 'in' else None,
        'home': side(home),
        'away': side(away),
        'status': state,
        'statusText': st_type.get('description'),
        'venue': (comp.get('venue') or {}).get('fullName') or None,
        'tv': tv,
        'events': normalize_details(comp.get('details')),
    }


def stat_val(entry, name, default=None):
    for s in entry.get('stats') or []:
        if s.get('name') == name:
            return s.get('displayValue')
    return default


def build_standings(data, team_name_by_id):
    try:
        entries = ((data.get('children') or [{}])[0].get('standings') or {}).get('entries') or []
    except (AttributeError, IndexError):
        return None
    if not entries:
        return None
    out = []
    for i, e in enumerate(entries):
        t = e.get('team') or {}
        logos = t.get('logos') or []
        gd = stat_val(e, 'pointDifferential') or '0'
        out.append({
            'rank': int(float(stat_val(e, 'rank') or (i + 1))),
            'team': {
                'id': t.get('id'),
                'name': team_name_by_id.get(str(t.get('id'))) or t.get('displayName'),
                'en': t.get('displayName'),
                'abbr': t.get('abbreviation'),
                'logo': (logos[0].get('href') if logos else t.get('logo')),
            },
            'played': int(float(stat_val(e, 'gamesPlayed') or 0)),
            'w': int(float(stat_val(e, 'wins') or 0)),
            'd': int(float(stat_val(e, 'ties') or 0)),
            'l': int(float(stat_val(e, 'losses') or 0)),
            'gf': int(float(stat_val(e, 'pointsFor') or 0)),
            'ga': int(float(stat_val(e, 'pointsAgainst') or 0)),
            'gd': gd,
            'pts': int(float(stat_val(e, 'points') or 0)),
            'form': stat_val(e, 'streak') or '',
        })
    out.sort(key=lambda x: x['rank'])
    return out


def refresh_league(lg, now_ms):
    """刷新单个联赛：scoreboard(details) + standings"""
    code = lg.get('code')
    if not code:
        return None

    team_name_by_id = {}
    for t in lg.get('teams') or []:
        if t.get('id') and t.get('name'):
            team_name_by_id[str(t['id'])] = t['name']

    min_ms = now_ms - MIN_DAYS * 86400 * 1000
    overdue_cutoff = now_ms - OVERDUE_MIN * 60 * 1000
    today = datetime.now(timezone.utc).strftime('%Y%m%d')
    yesterday = datetime.fromtimestamp((now_ms - 86400000) / 1000, timezone.utc).strftime('%Y%m%d')

    dates = {today, yesterday}
    fixtures = lg.get('fixtures') or []
    for f in fixtures:
        ko = f.get('ko')
        if not ko:
            continue
        try:
            ko_ms = datetime.fromisoformat(ko.replace('Z', '+00:00')).timestamp() * 1000
        except ValueError:
            continue
        if f.get('status') != 'post' and min_ms <= ko_ms <= overdue_cutoff:
            dates.add(datetime.fromtimestamp(ko_ms / 1000, timezone.utc).strftime('%Y%m%d'))

    by_id = {}
    for f in fixtures:
        by_id[str(f.get('id'))] = f

    updated = 0
    for d in sorted(dates):
        try:
            data = get_json(f'{SITE}/{code}/scoreboard?dates={d}')
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
            print(f'  ! [{code}] {d} failed: {e}', file=sys.stderr)
            continue
        except json.JSONDecodeError as e:
            print(f'  ! [{code}] {d} bad json: {e}', file=sys.stderr)
            continue

        for raw in data.get('events') or []:
            norm = normalize_event(raw, code, team_name_by_id)
            if not norm or not norm.get('id'):
                continue
            key = str(norm['id'])
            prev = by_id.get(key)
            # 本次没抓到事件就保留旧的，避免把已有 key 片段清空
            if not norm['events'] and prev and prev.get('events'):
                norm['events'] = prev['events']
            by_id[key] = norm
            updated += 1

    lg['fixtures'] = sorted(by_id.values(), key=lambda x: x.get('ko') or '')

    try:
        st = get_json(f'{V2}/{code}/standings?season={SEASON}')
        rows = build_standings(st, team_name_by_id)
        if rows:
            lg['standings'] = rows
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        print(f'  ! [{code}] standings failed: {e}', file=sys.stderr)
    except json.JSONDecodeError as e:
        print(f'  ! [{code}] standings bad json: {e}', file=sys.stderr)

    still = 0
    for f in lg['fixtures']:
        if f.get('status') == 'post':
            continue
        try:
            ko_ms = datetime.fromisoformat((f.get('ko') or '').replace('Z', '+00:00')).timestamp() * 1000
        except (ValueError, AttributeError):
            continue
        if min_ms <= ko_ms <= overdue_cutoff:
            still += 1
    return {'code': code, 'updated': updated, 'stale': still, 'standings': len(lg.get('standings') or [])}


def make_lite(snap):
    """复刻 split-snapshot.mjs：去掉 roster，只留 rosterCount"""
    lite = dict(snap)
    lite['lite'] = True
    leagues = []
    for l in snap.get('leagues') or []:
        nl = dict(l)
        teams = []
        for t in l.get('teams') or []:
            nt = {k: v for k, v in t.items() if k != 'roster'}
            r = t.get('roster')
            nt['rosterCount'] = len(r) if isinstance(r, list) else (nt.get('rosterCount') or 0)
            teams.append(nt)
        nl['teams'] = teams
        leagues.append(nl)
    lite['leagues'] = leagues
    return lite


def post_json(url, payload, timeout=180):
    body = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(
        url, data=body, method='POST',
        headers={'Content-Type': 'application/json', 'User-Agent': 'fmh-full-refresh'},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode('utf-8', 'replace')


def main():
    if not PUSH_SNAPSHOT_URL or not SECRET:
        print('PUSH_SNAPSHOT_URL / PUSH_SECRET 未配置', file=sys.stderr)
        return 2

    bj = lambda: datetime.now(timezone(timedelta(hours=8))).strftime('%H:%M:%S')

    # 1) 读线上快照（含最新 patch 过的比分，避免用本地旧文件覆盖回去）
    try:
        snap = get_json(SNAPSHOT_URL, timeout=90)
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, json.JSONDecodeError) as e:
        print(f'[{bj()}] 读取快照失败: {e}', file=sys.stderr)
        return 1

    now_ms = datetime.now(timezone.utc).timestamp() * 1000
    leagues = snap.get('leagues') or []
    if not leagues:
        print(f'[{bj()}] 快照为空', file=sys.stderr)
        return 1

    # 2) 并发刷新各联赛
    results = []
    with ThreadPoolExecutor(max_workers=min(4, len(leagues))) as pool:
        for r in pool.map(refresh_league, leagues, [now_ms] * len(leagues)):
            if r:
                results.append(r)

    # 3) 竞态保护：抓取耗时约 80s，期间 live-reporter 可能已 patch 进更新的比分。
    #    回写前重读一次，把「进行中且状态更新」的场次用最新值覆盖回来，避免比分短暂回退。
    try:
        fresh = get_json(SNAPSHOT_URL, timeout=60)
        fresh_by_id = {}
        for lg2 in fresh.get('leagues') or []:
            for f2 in lg2.get('fixtures') or []:
                if f2.get('status') == 'in':
                    fresh_by_id[str(f2.get('id'))] = f2
        if fresh_by_id:
            fixed = 0
            for lg2 in snap.get('leagues') or []:
                for f2 in lg2.get('fixtures') or []:
                    nf = fresh_by_id.get(str(f2.get('id')))
                    if not nf:
                        continue
                    # 仅在新数据状态更靠后（仍进行中且有比分）时采用
                    if f2.get('status') == 'in' and nf.get('home', {}).get('score') is not None:
                        if (nf['home']['score'], nf['away']['score']) != (f2.get('home', {}).get('score'), f2.get('away', {}).get('score')):
                            f2['home']['score'] = nf['home']['score']
                            f2['away']['score'] = nf['away']['score']
                            if nf.get('clock'):
                                f2['clock'] = nf['clock']
                            fixed += 1
            if fixed:
                print(f'  · 竞态保护：以最新比分修正 {fixed} 场进行中比赛')
    except Exception as e:
        print(f'  ! 竞态重读跳过: {e}', file=sys.stderr)

    snap['generatedAt'] = datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
    lite = make_lite(snap)

    # 4) 球员中文名表一并带上（表很小，避免被 push-snapshot 的空值覆盖）
    player_zh = None
    try:
        player_zh = get_json(PLAYER_ZH_URL, timeout=30)
    except Exception as e:
        print(f'  ! player-zh 跳过: {e}', file=sys.stderr)

    payload = {'snapshot': snap, 'lite': lite}
    if player_zh and player_zh.get('names'):
        payload['playerZh'] = player_zh

    # 4) 整份回写 R2（--dry-run 只打印统计，不写线上）
    if '--dry-run' in sys.argv:
        print(f'[{bj()}] DRY-RUN 未上传 | snapshot {len(json.dumps(snap))/1048576:.2f}MB '
              f'lite {len(json.dumps(lite))/1048576:.2f}MB')
        detail = ' '.join(f"{r['code']}:{r['updated']}/{r['standings']}" for r in results)
        print(f'  {detail}')
        return 0

    try:
        code, text = post_json(PUSH_SNAPSHOT_URL, payload)
        ok = code == 200
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        print(f'[{bj()}] 上传失败: {e}', file=sys.stderr)
        return 1

    detail = ' '.join(f"{r['code']}:{r['updated']}/{r['standings']}" for r in results)
    print(f'[{bj()}] 全量刷新 {len(results)} 联赛 → HTTP {code} {text[:120]} | {detail}')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
