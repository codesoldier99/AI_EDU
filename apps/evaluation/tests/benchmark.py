"""从仓库根目录执行 python -m apps.evaluation.tests.benchmark --help。"""
import argparse
import asyncio
import csv
import hashlib
import json
import math
import os
import platform
import sys
import time
from datetime import datetime
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

import aiohttp

from apps.evaluation.database import initialize
from .bench_data import (GROUPS, RUBRIC_SNAPSHOT, USERS, check_database, entries, fixture,
                         label, mark)
from .bench_env import PG_BIN, database, db_version, identities, server

TARGETS = ("tasks", "page", "score")
LIMIT = 500


def stats(rows):
    times = sorted(r["ms"] for r in rows)
    if not times:
        return dict(count=0, errors=0, pass_p95=False)
    def percentile(p):
        return times[math.ceil(len(times)*p/100)-1]
    return dict(count=len(rows), errors=sum(not r["ok"] for r in rows), p50=percentile(50),
                p95=percentile(95), p99=percentile(99), maximum=times[-1],
                pass_p95=percentile(95) <= LIMIT)


def get_task(data, summary):
    if not isinstance(data, list) or any(set(row) != {"id", "summary", "rubric", "pages"}
           or row["rubric"] != RUBRIC_SNAPSHOT or row["pages"] != 1 for row in data):
        raise ValueError("unexpected_projection")
    if summary is None:
        return data
    found = [row["id"] for row in data if row["summary"] == summary]
    if len(found) != 1:
        raise ValueError("missing_or_duplicate")
    return found[0]


async def load(base, tokens, pages, rounds, samples):
    connector = aiohttp.TCPConnector(limit=len(USERS))
    async with aiohttp.ClientSession(connector=connector, trust_env=False,
                                     timeout=aiohttp.ClientTimeout(total=30)) as client:
        async def request(signal, turn, route, number, user, summary=None, key=None, value=None):
            path = "/mine"
            kwargs = {}
            if route == "page":
                path = f"/{key}/pages/1"
            if value is not None:
                path = f"/{key}/scores"
                kwargs = {"json": entries(value)}
            status, body, result, error = 0, b"", None, ""
            await signal.wait()
            start = time.perf_counter()
            try:
                async with client.request("POST" if kwargs else "GET", base+path, **kwargs,
                                          headers=tokens[user], allow_redirects=False) as response:
                    status = response.status
                    body = await response.read()
                    elapsed = time.perf_counter() - start
                    if status != 200 or response.headers.get("Cache-Control") != "no-store":
                        error = "http_or_cache"
                    elif route == "page":
                        if response.content_type != "image/png" or body != pages[summary]:
                            error = "invalid_page"
                    elif value is not None:
                        if json.loads(body)["data"] != {"saved": True}:
                            error = "not_saved"
                    else:
                        result = get_task(json.loads(body)["data"], summary)
                        if route == "empty" and result:
                            error = "unfinished_tasks"
            except (aiohttp.ClientError, TimeoutError, OSError, KeyError, ValueError, TypeError) as exc:
                elapsed = time.perf_counter() - start
                error = type(exc).__name__
            samples.append(dict(round=turn, route=route, seq=number, status=status,
                ms=round(elapsed*1000, 4), bytes=len(body), ok=not error, error=error))
            return result if not error else None

        async def wave(turn, route, jobs):
            signal = asyncio.Event()
            tasks = [asyncio.create_task(request(signal, turn, route, i+1, *job))
                     for i, job in enumerate(jobs)]
            await asyncio.sleep(0)
            signal.set()
            return await asyncio.gather(*tasks)

        for turn in range(1, rounds+1):
            tasks = [(u, label(turn, i//2)) for i, u in enumerate(USERS)]
            keys = await wave(turn, "tasks", tasks)
            await wave(turn, "page", [(u, name, k) for (u, name), k in zip(tasks, keys) if k])
            await wave(turn, "score", [(u, name, k, mark(i//2, i%2+1))
                for i, ((u, name), k) in enumerate(zip(tasks, keys)) if k])
            output = {route: stats([r for r in samples if r["round"] == turn and r["route"] == route])
                      for route in TARGETS}
            print("round", turn, "p95 ms", {k:v.get("p95") for k,v in output.items()}, flush=True)
        # 追加任务来自服务端随机分配，单独统计，不并入 100 人三组评审时延。
        jobs = [(u,) for u in USERS]
        extra = await wave(0, "find_extra", jobs)
        await wave(0, "third", [(u, job["summary"], job["id"], 3)
            for u, items in zip(USERS, extra) for job in (items or [])])
        await wave(0, "empty", jobs)


def summarize(samples, rounds, check):
    by_route = {k:stats([s for s in samples if s["route"] == k])
                for k in (*TARGETS, "find_extra", "third", "empty")}
    waves = [{k:stats([s for s in samples if s["round"] == i and s["route"] == k])
              for k in TARGETS} for i in range(1, rounds+1)]
    main = stats([r for r in samples if r["route"] in TARGETS])
    valid = (check["ok"] and all(r["ok"] for r in samples)
             and all(s["count"] == len(USERS) for wave in waves for s in wave.values())
             and by_route["find_extra"]["count"] == by_route["empty"]["count"] == len(USERS)
             and by_route["third"]["count"] == GROUPS*rounds//5)
    return dict(by_route=by_route, waves=waves, main=main, db=check,
                all_requests=len(samples), all_errors=sum(not r["ok"] for r in samples),
                valid=valid, passed=valid and all(by_route[k]["pass_p95"] for k in TARGETS),
                every_wave_passed=valid and all(s["pass_p95"] for w in waves for s in w.values()))


def main():
    parser = argparse.ArgumentParser(description="100 个模拟评审账号，独立进程，仅访问本机临时库")
    parser.add_argument("--backend", choices=["sqlite", "postgresql"], required=True)
    parser.add_argument("--pg-bin", type=Path, default=PG_BIN, help="包含 initdb 和 pg_ctl 的目录")
    parser.add_argument("--rounds", type=int, choices=range(1, 21), default=5)
    parser.add_argument("--output", type=Path, required=True, help="新的结果目录，禁止覆盖历史记录")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    samples = []
    with TemporaryDirectory(prefix="eval-bench-") as folder:
        tmp = Path(folder)
        with database(tmp, args.backend, args.pg_bin) as url:
            engine = initialize(url)
            try:
                dbv = db_version(engine)
                pages = fixture(engine, args.rounds)
                tokens = identities(tmp, USERS)
                with server(tmp, url) as base:
                    at = datetime.now().astimezone().isoformat(timespec="seconds")
                    start = time.perf_counter()
                    asyncio.run(load(base, tokens, pages, args.rounds, samples))
                    elapsed = time.perf_counter() - start
                check = check_database(engine, args.rounds)
            finally:
                engine.dispose()
    details = summarize(samples, args.rounds, check)
    raw = args.output / "requests.csv"
    with raw.open("w", encoding="utf-8", newline="") as f:
        out = csv.DictWriter(f, fieldnames=list(samples[0]), lineterminator="\n")
        out.writeheader()
        out.writerows(samples)
    versions = {name:version(name) for name in ("sqlalchemy", "psycopg", "uvicorn", "fastapi",
                                              "PyJWT", "aiohttp", "Pillow")}
    summary = dict(start=at, duration_s=round(elapsed, 3), os=platform.platform(),
        cpu_threads=os.cpu_count(), python=sys.version.split()[0], packages=versions,
        backend=args.backend, db_version=dbv, users=len(USERS), projects=GROUPS, rounds=args.rounds,
        versions=len(pages), page_bytes=[min(map(len, pages.values())), max(map(len, pages.values()))],
        limit_ms=LIMIT, csv_sha256=hashlib.sha256(raw.read_bytes()).hexdigest(), **details)
    (args.output/"summary.json").write_text(json.dumps(summary, indent=2)+"\n", encoding="utf-8")
    print("results:", details["main"], check, "passed:", details["passed"])
    return 0 if details["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
