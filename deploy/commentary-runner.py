#!/usr/bin/env python3
"""NAS 容器常驻：每 60 秒抓进行中比赛中文逐条赛况并上报 Worker。
只做赛况；实时比分/快照仍由原 live-reporter 链路负责，避免重复推送。"""
import importlib.util, os, time, sys
for _line in open(os.path.join(os.path.dirname(__file__), 'commentary.env'), encoding='utf-8'):
    _line = _line.strip()
    if '=' in _line and not _line.startswith('#'):
        _k, _v = _line.split('=', 1); os.environ.setdefault(_k, _v)
spec = importlib.util.spec_from_file_location('live_reporter', os.path.join(os.path.dirname(__file__), 'live-reporter.py'))
lr = importlib.util.module_from_spec(spec); spec.loader.exec_module(lr)
while True:
    try:
        live, _ = lr.collect()
        r = lr.push_commentary(live)
        print(f'live={len(live)} commentary={r}', flush=True)
    except Exception as e:
        print('err', e, file=sys.stderr, flush=True)
    time.sleep(60)
