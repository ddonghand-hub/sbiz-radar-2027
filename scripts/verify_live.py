#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
사장님 지원금 레이더 — 새 Firebase Hosting 주소 라이브 검증 (Playwright, 390px 모바일)
  · https://sajang-radar.web.app/ 실제 페이지 로드: 콘솔/페이지 에러 0, 카드 렌더, data/grants.json 200
  · 상담 신청 폼 1건 실제 제출(→ Apps Script /exec → 시트·메일)
  · 스크린샷 downloads/sbiz-radar-2027-newurl.png
사용: python3 scripts/verify_live.py https://sajang-radar.web.app/
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT.parent.parent / "downloads"
URL = sys.argv[1] if len(sys.argv) > 1 else "https://sajang-radar.web.app/"


def main():
    report = {"url": URL, "console_errors": [], "page_errors": [], "failed_requests": [],
              "responses": {}, "steps": {}}
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                  is_mobile=True, has_touch=True, locale="ko-KR")
        page = ctx.new_page()
        page.on("console", lambda m: report["console_errors"].append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
        page.on("requestfailed", lambda r: report["failed_requests"].append(f"{r.url} :: {r.failure}"))

        def on_resp(r):
            if "grants.json" in r.url or r.url.rstrip("/") == URL.rstrip("/"):
                report["responses"][r.url] = r.status
        page.on("response", on_resp)

        page.goto(URL, wait_until="load")
        page.wait_for_selector("#cardList .card", timeout=20000)
        page.wait_for_timeout(1200)
        report["steps"]["title"] = page.title()
        report["steps"]["cards"] = page.locator("#cardList .card").count()
        report["steps"]["match_count"] = page.inner_text("#matchCount")
        report["steps"]["stamp"] = page.inner_text("body").split("\n")[0][:120]
        shot = OUT / "sbiz-radar-2027-newurl.png"
        page.screenshot(path=str(shot), full_page=False)
        report["steps"]["screenshot"] = str(shot)

        # 상담 신청 1건 실제 제출
        page.click("#openConsult")
        page.wait_for_selector("#consultModal:not([hidden])")
        page.fill("#consultName", "테스트 고객")
        page.fill("#consultPhone", "010-1234-5678")
        page.fill("#consultIndustry", "카페")
        page.select_option("#consultRegion", "경기")
        page.select_option("#consultCategory", "보조금/바우처")
        page.fill("#consultMessage", "새 주소(sajang-radar.web.app) 배포 확인 테스트입니다.")
        page.check("#consultConsent")
        page.click("#consultSubmit")
        page.wait_for_selector("#consultDone:not([hidden])", timeout=30000)
        page.wait_for_timeout(300)
        report["steps"]["consult_done_title"] = page.inner_text("#consultDone .done-title")
        report["steps"]["consult_done_summary"] = page.inner_text("#consultDoneSummary")
        page.screenshot(path=str(OUT / "sbiz-radar-2027-newurl-consult-done.png"), full_page=False)

        browser.close()
    print(json.dumps(report, ensure_ascii=False, indent=1))
    ok = (not report["console_errors"] and not report["page_errors"]
          and report["responses"].get("https://sajang-radar.web.app/data/grants.json") == 200
          and report["steps"].get("consult_done_title") == "상담 신청이 접수되었습니다"
          and report["steps"].get("cards", 0) > 0)
    print("RESULT:", "PASS" if ok else "CHECK")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
