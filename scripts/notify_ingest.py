#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
사장님 지원금 레이더 — 신규 공고를 백엔드(Google Apps Script 웹 앱)로 넘기는 스크립트
==============================================================================

GitHub Actions(.github/workflows/daily.yml)에서 매일 아침
`scripts/fetch_sbiz24.py` 실행 **전에** 뽑아 둔 이전 공고 id 목록(--prev)과
갱신 후 `data/grants.json`(--data)을 비교해, 처음 보는 공고 id만 골라
`POST <endpoint>` 로 `{"action":"ingest","token":..., "announcements":[...]}` 를 보냅니다.

  · 토큰은 환경변수 RADAR_INGEST_TOKEN (GitHub 저장소 Secret → 워크플로 env)으로만 읽습니다.
  · 신규 공고가 0건이면 아무것도 보내지 않고 종료합니다.
  · 응답 JSON의 ok 가 true 일 때만 성공(exit 0)으로 봅니다. 실패하면 재시도 후 exit 1.
  · --baseline 은 메일 발송 없이 수집이력 시트에 기준선으로만 기록할 때 씁니다(수동 1회용).

사용 예:
  RADAR_INGEST_TOKEN=... python3 scripts/notify_ingest.py --prev prev_ids.json --data data/grants.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

DEFAULT_ENDPOINT = (
    "https://script.google.com/macros/s/"
    "AKfycbwMsPlFCLm5HqTBwuwl3D2p20CQ6qf8na094RNXUxgnU0T-7lFGIwKyarTnqkFMKPgpkQ/exec"
)
BATCH_SIZE = 200
TIMEOUT_SEC = 120


def load_prev_ids(path: str) -> set[str]:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, dict):
        data = data.get("ids") or []
    return {str(x) for x in data}


def to_announcement(g: dict) -> dict:
    return {
        "id": str(g.get("id") or ""),
        "gubun": g.get("gubun") or "",
        "source": g.get("source") or "",
        "title": g.get("title") or "",
        "org": g.get("org") or "",
        "region": g.get("region") or [],
        "regionText": g.get("regionText") or "",
        "category": g.get("category") or "",
        "funding": g.get("funding") or "",
        "fundingLabel": g.get("fundingLabel") or "",
        "status": g.get("statusRaw") or "",
        "period": g.get("periodText") or "",
        "openDate": g.get("openDate") or "",
        "closeDate": g.get("closeDate") or "",
        "deadline": g.get("closeDate") or "",
        "url": g.get("detailUrl") or "",
        "originalUrl": g.get("originalUrl") or "",
        "applyUrl": g.get("applyUrl") or "",
        "summary": (g.get("summary") or "")[:400],
        "target": g.get("target") or "",
        "targetGroup": g.get("targetGroup") or "",
        "keywords": (g.get("keywords") or [])[:20],
    }


def post_ingest(endpoint: str, payload: dict, retries: int = 3) -> dict:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    last_err = None
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(
            endpoint,
            data=body,
            method="POST",
            headers={
                "Content-Type": "text/plain;charset=utf-8",
                "Accept": "application/json",
                "User-Agent": "sbiz-radar-2027-daily-ingest (GitHub Actions)",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as res:
                text = res.read().decode("utf-8", errors="replace")
            return json.loads(text)
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last_err = e
            print(f"  ! ingest 요청 실패 ({attempt}/{retries}): {e}", file=sys.stderr)
            if attempt < retries:
                time.sleep(5 * attempt)
    raise RuntimeError(f"ingest request failed: {last_err}")


def main() -> int:
    ap = argparse.ArgumentParser(description="신규 공고를 Apps Script 백엔드(ingest)로 전달")
    ap.add_argument("--prev", required=True, help="이전 공고 id 목록 JSON 파일")
    ap.add_argument("--data", default="data/grants.json", help="갱신된 grants.json")
    ap.add_argument("--endpoint", default=DEFAULT_ENDPOINT, help="Apps Script 웹 앱 /exec URL")
    ap.add_argument("--baseline", action="store_true", help="메일 없이 수집이력에 기준선으로만 기록")
    ap.add_argument("--max-batches", type=int, default=5, help="요청당 200건, 한 실행에서 보낼 최대 배치 수")
    args = ap.parse_args()

    token = os.environ.get("RADAR_INGEST_TOKEN", "").strip()
    if not token:
        print("RADAR_INGEST_TOKEN 환경변수가 없습니다. 저장소 Secret 확인 필요.", file=sys.stderr)
        return 2

    prev_ids = load_prev_ids(args.prev)
    with open(args.data, encoding="utf-8") as f:
        data = json.load(f)
    grants = data.get("grants") or []
    new_grants = [g for g in grants if str(g.get("id") or "") and str(g.get("id")) not in prev_ids]
    print(f"이전 공고 {len(prev_ids)}건 · 현재 {len(grants)}건 · 신규 {len(new_grants)}건")

    if not new_grants:
        print("신규 공고가 없어 백엔드로 보내지 않습니다.")
        return 0
    if len(new_grants) > BATCH_SIZE * args.max_batches:
        print(f"신규가 너무 많아 앞 {BATCH_SIZE * args.max_batches}건만 보냅니다.", file=sys.stderr)
        new_grants = new_grants[: BATCH_SIZE * args.max_batches]

    total_new = 0
    total_alerted = 0
    total_skipped = 0
    for i in range(0, len(new_grants), BATCH_SIZE):
        batch = new_grants[i : i + BATCH_SIZE]
        payload = {
            "action": "ingest",
            "token": token,
            "announcements": [to_announcement(g) for g in batch],
        }
        if args.baseline:
            payload["baseline"] = True
        res = post_ingest(args.endpoint, payload)
        if not isinstance(res, dict) or not res.get("ok"):
            print(f"백엔드 응답 오류: {json.dumps(res, ensure_ascii=False)[:500]}", file=sys.stderr)
            return 1
        total_new += int(res.get("newCount") or 0)
        total_alerted += int(res.get("alerted") or 0)
        total_skipped += int(res.get("skippedSeen") or 0)
        print(
            f"  · 배치 {i // BATCH_SIZE + 1}: 보낸 {len(batch)}건 / 새로 처리 {res.get('newCount')}건"
            f" / 이미 본 id {res.get('skippedSeen')}건 / 알림 메일 {res.get('alerted')}통"
            + (f" / errors={res.get('errors')}" if res.get("errors") else "")
        )

    print(f"완료: 신규 처리 {total_new}건 · 알림 메일 {total_alerted}통 · 중복 건너뜀 {total_skipped}건")
    return 0


if __name__ == "__main__":
    sys.exit(main())
