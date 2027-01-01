#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
사장님 지원금 레이더 — 상담·알림 폼 실동작 검증 (Playwright, 390px 모바일)
  · 로컬 http 서버로 work/sbiz-radar-2027 서빙
  · 상담 신청: 필수값 누락 오류 → 정상 제출 → 접수 완료 화면
  · 알림 신청: 제출 → 접수 완료 화면 → 같은 이메일 24시간 내 재신청(갱신)
  · 서버 차단(오프라인) 시 솔직한 실패 안내 확인
  · 콘솔/페이지 에러 0 확인, 스크린샷 downloads/sbiz-radar-2027-form-*.png
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent          # work/sbiz-radar-2027
OUT = ROOT.parent.parent / "downloads"                  # /workspace/downloads
TEST_EMAIL = "ddonghand+radar-test@gmail.com"


def serve(root: Path):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def shot(page, name):
    p = OUT / f"sbiz-radar-2027-form-{name}.png"
    page.screenshot(path=str(p), full_page=False)
    return str(p)


def main():
    httpd, port = serve(ROOT)
    url = f"http://127.0.0.1:{port}/index.html"
    report = {"url": url, "console_errors": [], "page_errors": [], "shots": [], "steps": {}}
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                  is_mobile=True, has_touch=True, locale="ko-KR")
        page = ctx.new_page()
        page.on("console", lambda m: report["console_errors"].append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: report["page_errors"].append(str(e)))

        page.goto(url, wait_until="load")
        page.wait_for_selector("#cardList .card", timeout=15000)
        report["steps"]["cards_loaded"] = page.locator("#cardList .card").count()
        report["steps"]["match_count"] = page.inner_text("#matchCount")
        report["steps"]["consult_button_visible"] = page.is_visible("#openConsult")

        # ---------- 1) 무료 상담 신청 ----------
        page.click("#openConsult")
        page.wait_for_selector("#consultModal:not([hidden])")
        page.wait_for_timeout(300)
        report["shots"].append(shot(page, "consult-modal"))

        # 필수값 누락 제출 → 오류 표시
        page.click("#consultSubmit")
        page.wait_for_timeout(200)
        errs = {
            "name": page.is_visible("#consultNameError"),
            "phone": page.is_visible("#consultPhoneError"),
            "consent": page.is_visible("#consultConsentError"),
        }
        report["steps"]["consult_empty_errors"] = errs
        report["shots"].append(shot(page, "consult-errors"))

        # 정상 입력 후 제출
        page.fill("#consultName", "테스트 고객")
        page.fill("#consultPhone", "010-1234-5678")
        page.fill("#consultIndustry", "카페")
        page.select_option("#consultRegion", "경기")
        page.select_option("#consultCategory", "보조금/바우처")
        page.fill("#consultMessage", "2027년 임차료 지원 사업을 신청할 수 있나요?")
        page.check("#consultConsent")
        page.click("#consultSubmit")
        page.wait_for_selector("#consultDone:not([hidden])", timeout=30000)
        page.wait_for_timeout(300)
        report["steps"]["consult_done_summary"] = page.inner_text("#consultDoneSummary")
        report["steps"]["consult_done_title"] = page.inner_text("#consultDone .done-title")
        report["shots"].append(shot(page, "consult-done"))
        page.click("#consultFinish")
        page.wait_for_selector("#consultModal[hidden]", state="attached")

        # ---------- 2) 알림 신청 ----------
        page.click("#openNotify")
        page.wait_for_selector("#notifyModal:not([hidden])")
        page.fill("#notifyEmail", TEST_EMAIL)
        page.fill("#notifyIndustry", "카페")
        page.select_option("#notifyRegion", "전체")
        page.select_option("#notifyCategory", "전체")
        page.wait_for_timeout(200)
        report["steps"]["notify_notice_text"] = page.inner_text("#notifyFormWrap .notice-box")[:120]
        report["shots"].append(shot(page, "notify-modal"))
        page.click("#notifySubmit")
        page.wait_for_selector("#notifyDone:not([hidden])", timeout=30000)
        page.wait_for_timeout(300)
        report["steps"]["notify_done_title"] = page.inner_text("#notifyDoneTitle")
        report["steps"]["notify_done_summary"] = page.inner_text("#doneSummary")
        report["steps"]["notify_done_note"] = page.inner_text("#notifyDoneNote")
        report["shots"].append(shot(page, "notify-done"))

        # 같은 이메일 24시간 내 재신청 → 행 갱신(서버 응답은 성공, 문구 동일)
        page.click("#notifyAgain")
        page.wait_for_selector("#notifyFormWrap:not([hidden])")
        page.fill("#notifyEmail", TEST_EMAIL)
        page.fill("#notifyIndustry", "카페")
        page.select_option("#notifyRegion", "경기")
        page.select_option("#notifyCategory", "보조금/바우처")
        page.click("#notifySubmit")
        page.wait_for_selector("#notifyDone:not([hidden])", timeout=30000)
        report["steps"]["notify_resubmit_title"] = page.inner_text("#notifyDoneTitle")
        report["steps"]["notify_resubmit_summary"] = page.inner_text("#doneSummary")
        page.click("#notifyFinish")
        page.wait_for_selector("#notifyModal[hidden]", state="attached")

        # ---------- 3) 서버 차단(오프라인) 시 솔직한 실패 안내 ----------
        ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                   is_mobile=True, has_touch=True, locale="ko-KR")
        ctx2.route("**/macros/s/**", lambda route: route.abort())
        page2 = ctx2.new_page()
        errs2 = {"console": [], "page": []}
        page2.on("console", lambda m: errs2["console"].append(m.text) if m.type == "error" else None)
        page2.on("pageerror", lambda e: errs2["page"].append(str(e)))
        page2.goto(url, wait_until="load")
        page2.wait_for_selector("#cardList .card", timeout=15000)

        page2.click("#openConsult")
        page2.wait_for_selector("#consultModal:not([hidden])")
        page2.fill("#consultName", "오프라인 테스트")
        page2.fill("#consultPhone", "010-9876-5432")
        page2.check("#consultConsent")
        page2.click("#consultSubmit")
        page2.wait_for_selector("#consultFormError:not([hidden])", timeout=20000)
        report["steps"]["offline_consult_error"] = page2.inner_text("#consultFormError")
        report["steps"]["offline_consult_done_hidden"] = page2.is_hidden("#consultDone")
        report["shots"].append(shot(page2, "consult-offline-error"))
        page2.click("#consultClose")
        page2.wait_for_selector("#consultModal[hidden]", state="attached")

        page2.click("#openNotify")
        page2.wait_for_selector("#notifyModal:not([hidden])")
        page2.fill("#notifyEmail", "offline-test@example.com")
        page2.click("#notifySubmit")
        page2.wait_for_selector("#notifyDone:not([hidden])", timeout=20000)
        report["steps"]["offline_notify_title"] = page2.inner_text("#notifyDoneTitle")
        report["steps"]["offline_notify_note"] = page2.inner_text("#notifyDoneNote")
        report["shots"].append(shot(page2, "notify-offline-fallback"))
        # 오프라인(의도적 차단) 콘솔 에러는 성공 흐름 검증에서 제외
        report["steps"]["offline_ctx_console_errors_expected"] = len(errs2["console"]) + len(errs2["page"])
        ctx2.close()

        browser.close()
    httpd.shutdown()
    print(json.dumps(report, ensure_ascii=False, indent=1))
    ok = (not report["console_errors"] and not report["page_errors"]
          and all(report["steps"]["consult_empty_errors"].values())
          and report["steps"]["notify_done_title"] == "알림 신청이 접수되었습니다"
          and report["steps"]["consult_done_title"] == "상담 신청이 접수되었습니다")
    print("RESULT:", "PASS" if ok else "CHECK")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
