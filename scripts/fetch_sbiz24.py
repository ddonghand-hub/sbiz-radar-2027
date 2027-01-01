#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
사장님 지원금 레이더 — 소상공인24(sbiz24.kr) 공개 API 수집 스크립트
====================================================================

소상공인24가 브라우저에 내려주는 공개 JSON API만 그대로 호출합니다.
(로그인·인증·키 없음. 우회 없음.)

  · 통합공고 목록  POST https://www.sbiz24.kr/api/combinePbanc/list   {"startRow":0,"endRow":100,"search":{}}
  · 상세(공단·지방정부 A/D)  GET https://www.sbiz24.kr/api/pbanc/{pbancSn}
  · 상세(유관기관 B)          GET https://www.sbiz24.kr/api/exltdPbanc/{pbancId}
  · 상세(대출상품 C)          GET https://www.sbiz24.kr/api/loanProduct/{pbancSn}

* 요청 사이에는 0.55초 이상 간격을 둡니다.
* 상세 응답은 raw/details_cache.json 에 캐시되어 재실행 시 다시 호출하지 않습니다.
* 결과는 data/grants.json 과 data/grants.js(window.__GRANTS__) 에 함께 저장됩니다.
  (grants.js 덕분에 index.html 을 file:// 로 바로 열어도 동작합니다.)

사용 예:
  python3 scripts/fetch_sbiz24.py                   # 목록 + '접수중/예정'만 상세 보강(매일 자동화용, 기본값)
  python3 scripts/fetch_sbiz24.py --detail all      # 전체 공고 상세 보강 (최초 1회 권장)
  python3 scripts/fetch_sbiz24.py --detail none     # 목록만 수집
  python3 scripts/fetch_sbiz24.py --limit 20        # 테스트용 일부만
  python3 scripts/fetch_sbiz24.py --out data/grants.json --cache raw/details_cache.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://www.sbiz24.kr"
DEFAULT_OUT = ROOT / "data" / "grants.json"
DEFAULT_JS = ROOT / "data" / "grants.js"
DEFAULT_CACHE = ROOT / "raw" / "details_cache.json"

HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "Origin-Method": "GET",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
    ),
    "Referer": "https://www.sbiz24.kr/",
}

INTERVAL_SEC = 0.5           # 요청 간 최소 간격 (0.5초 이상)
PAGE_SIZE = 100              # startRow/endRow 단위
TIMEOUT_SEC = 40
KST = dt.timezone(dt.timedelta(hours=9))

# ---------------------------------------------------------------------------
# 지역 표준화 (소상공인24 지역 태그 · 기관명 기준)
# ---------------------------------------------------------------------------
REGION_ORDER = [
    "서울", "경기", "인천", "부산", "대구", "대전", "울산", "세종",
    "강원", "충북", "충남", "전북", "전남광주", "경북", "경남", "제주",
]

TOKEN_TO_REGION = {
    "서울": "서울", "서울특별시": "서울",
    "부산": "부산", "부산광역시": "부산",
    "대구": "대구", "대구광역시": "대구",
    "인천": "인천", "인천광역시": "인천",
    "대전": "대전", "대전광역시": "대전",
    "울산": "울산", "울산광역시": "울산",
    "세종": "세종", "세종특별자치시": "세종",
    "경기": "경기", "경기도": "경기",
    "강원": "강원", "강원도": "강원", "강원특별자치도": "강원",
    "충북": "충북", "충청북도": "충북",
    "충남": "충남", "충청남도": "충남",
    "전북": "전북", "전라북도": "전북", "전북특별자치도": "전북",
    "전남광주": "전남광주", "전남": "전남광주", "광주": "전남광주",
    "전라남도": "전남광주", "광주광역시": "전남광주", "전남광주통합특별시": "전남광주",
    "경북": "경북", "경상북도": "경북",
    "경남": "경남", "경상남도": "경남",
    "제주": "제주", "제주특별자치도": "제주",
}

GOV_PREFIXES = sorted(TOKEN_TO_REGION.keys(), key=len, reverse=True)

# ---------------------------------------------------------------------------
# 분야·지원형태 분류 규칙
#   - 실데이터(제목·소상공인24 분류 필드)만 근거로 쓰는 편집 규칙.
#   - 원문 공고의 공식 분류가 아니라 탐색을 돕는 태그임을 README/화면에 명시.
# ---------------------------------------------------------------------------
CATEGORY_RULES = [
    ("폐업/재기", ["폐업", "재기", "희망리턴", "철거", "재창업", "사업정리", "점포정리", "위기 소상공인", "폐업지원"]),
    ("고용/보험", [
        "고용보험", "사회보험", "4대보험", "두루누리", "고용장려금", "고용안정", "고용창출",
        "일자리", "채용", "인력", "인건비", "근로자", "고용지원", "고용촉진", "육아휴직",
        "고용유지", "청년일자리", "일경험", "인턴십", "인턴", "산재보험", "화재보험",
    ]),
    ("금융/대출", [
        "대출", "융자", "보증", "이차보전", "이자", "정책자금", "운전자금", "시설자금",
        "창업자금", "육성자금", "경영안정자금", "투자유치", "사업자금", "긴급자금", "자금지원",
        "자금 운용", "금융", "이자보전",
    ]),
    ("기술/AI", [
        "AI", "인공지능", "디지털", "스마트", "기술", "R&D", "연구개발", "특허", "지식재산",
        "상표", "시제품", "사업화", "자동화", "전자상거래", "데이터", "반도체", "로봇",
        "바이오", "소프트웨어", "SW", "클라우드", "정보보호", "보안", "기술보호", "시험인증",
        "인증", "실증", "공정혁신",
    ]),
    ("보조금/바우처", [
        "바우처", "보조금", "지원금", "수수료", "컨설팅", "마케팅", "홍보", "판로", "전시회",
        "박람회", "수출", "무역", "교육", "멘토링", "배달", "임대료", "임차료", "부스", "디자인",
        "통역", "광고", "판로개척", "국제", "세무", "회계", "경영개선", "경영", "전통시장",
        "상권", "착한가격", "시설개선", "환경개선", "간판", "포장재", "메뉴판", "브랜드",
        "창업", "스타트업", "장비", "시설", "위생", "건강검진", "교체", "안전", "기획전",
        "판매장", "페어", "박람", "지원사업",
    ]),
]

# 소상공인24 유관기관 공고의 '지원분야(대)' → 레이더 분야
LCLSF_TO_CATEGORY = {
    "금융": "금융/대출",
    "인력": "고용/보험",
    "기술": "기술/AI",
    "수출": "보조금/바우처",
    "내수": "보조금/바우처",
    "경영": "보조금/바우처",
    "창업": "보조금/바우처",
}

FUNDING_LABEL = {
    "grant": "보조금·지원사업",
    "loan": "융자·대출",
    "guarantee": "보증",
}

SOURCE_LABEL = {
    "A": "소진공 공고",
    "B": "유관기관 공고",
    "C": "대출상품",
    "D": "지방정부 공고",
}

# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
_last_call = 0.0


def _throttle() -> None:
    global _last_call
    gap = time.time() - _last_call
    if gap < INTERVAL_SEC:
        time.sleep(INTERVAL_SEC - gap)
    _last_call = time.time()


def http_json(method: str, path: str, payload: dict | None = None, retries: int = 3):
    url = path if path.startswith("http") else BASE + path
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    last_err = None
    for attempt in range(1, retries + 1):
        _throttle()
        req = urllib.request.Request(url, data=data, headers=HEADERS, method=method)
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as res:
                raw = res.read().decode("utf-8", errors="replace")
            return json.loads(raw)
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last_err = e
            time.sleep(1.5 * attempt)
    raise RuntimeError(f"{method} {url} failed: {last_err}")


# ---------------------------------------------------------------------------
# 수집
# ---------------------------------------------------------------------------
def fetch_combined_list() -> tuple[list[dict], int]:
    """통합공고 목록 전체를 100건씩 나눠 수집."""
    rows: list[dict] = []
    total = None
    start = 0
    while True:
        body = {"startRow": start, "endRow": start + PAGE_SIZE, "search": {}}
        res = http_json("POST", "/api/combinePbanc/list", body)
        if not res.get("result"):
            raise RuntimeError(f"combinePbanc/list error: {res.get('message')}")
        default = res["data"]["default"]
        page = default.get("list") or []
        total = int(default.get("total") or 0)
        rows.extend(page)
        start += PAGE_SIZE
        print(f"  · 통합공고 목록 {len(rows)}/{total}")
        if not page or len(rows) >= total or start > total + PAGE_SIZE:
            break
    return rows, total or len(rows)


def detail_path(rec: dict) -> str | None:
    g = rec.get("pbancGubun")
    if g in ("A", "D") and rec.get("pbancSn"):
        return f"/api/pbanc/{rec['pbancSn']}"
    if g == "B" and rec.get("pbancId"):
        return f"/api/exltdPbanc/{rec['pbancId']}"
    if g == "C" and rec.get("pbancSn"):
        return f"/api/loanProduct/{rec['pbancSn']}"
    return None


def fetch_detail(rec: dict) -> dict:
    """상세 API 응답 중 화면에 쓸 필드만 추려 반환."""
    path = detail_path(rec)
    if not path:
        return {}
    res = http_json("GET", path)
    if not res.get("result"):
        return {}
    d = res.get("data", {}).get("default")
    if not isinstance(d, dict):
        return {}
    g = rec.get("pbancGubun")
    out: dict = {"fetched_at": dt.datetime.now(KST).isoformat(timespec="seconds")}
    if g in ("A", "D"):
        out.update({
            "rcptPd": d.get("rcptPd"),
            "bizPd": d.get("bizPd"),
            "dscsnAplyPd": d.get("dscsnAplyPd"),
            "sprtBizTypeNm": d.get("sprtBizTypeNm"),
            "pbancDtlCnText": clean_text(d.get("pbancDtlCn"), 4000),
            "keywords": d.get("ascTiCnList") or [],
            "applySiteUrl": d.get("bizAplySiteUrlAddr"),
            "mdfcnDt": d.get("mdfcnDt"),
        })
    elif g == "B":
        out.update({
            "rcptPd": None,
            "pbancUrlAddr": d.get("pbancUrlAddr"),
            "jrsdInstNm": d.get("jrsdInstNm"),
            "linkFlfmtInstNm": d.get("linkFlfmtInstNm"),
            "sprtFldLclsfNm": d.get("sprtFldLclsfNm"),
            "sprtFldMclsfNm": d.get("sprtFldMclsfNm"),
            "sprtTrgtNm": d.get("sprtTrgtNm"),
            "bizOutlText": clean_text(d.get("bizOutlCn"), 4000),
            "enqrNm": d.get("enqrNm"),
            "bizAplyMthdExpln": d.get("bizAplyMthdExpln"),
            "applySiteUrl": d.get("bizAplySiteUrlAddr"),
            "mdfcnDt": d.get("mdfcnDt") or d.get("linkRegDt"),
        })
    elif g == "C":
        keys = [
            "fncGdsNm", "trmtInstNm", "pvsnInstNm", "irVl", "irTypeVl", "loanLimitVl",
            "totalLoanPdCn", "rpmtMthdCn", "gdsOperPdCn", "trgtCn", "sprtTrgtDtlCndCn",
            "srvcPvsnRgnVl", "rfrnMttr", "joinMthdCn", "useUsgVl", "rltnSiteAddr",
            "mdwRpmtFeeCn", "odIntRtVl", "loanIntCstCn", "etcRfrncMttrCn",
        ]
        out.update({k: d.get(k) for k in keys})
        out["mdfcnDt"] = d.get("mdfcnDt") or d.get("regDt")
    return out


# ---------------------------------------------------------------------------
# 텍스트/날짜 정규화
# ---------------------------------------------------------------------------
def clean_text(html: str | None, limit: int = 4000) -> str:
    if not html:
        return ""
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</(p|div|li|tr|h[1-6]|section|article)>", "\n", t)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    t = html_lib.unescape(t)
    t = t.replace("\xa0", " ").replace("\u200b", "")
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r"\n\s*\n+", "\n", t)
    lines = [ln.strip() for ln in t.split("\n") if ln.strip()]
    t = "\n".join(lines)
    # 스팬 분리로 생긴 "2027 년" 같은 띄어쓰기 정리
    t = re.sub(r"(\d)\s+(년|월|일|개월|만원|억원|%)", r"\1\2", t)
    # 태그 제거 과정에서 생긴 괄호 안쪽 공백 정리 (예: 『 2027년도 → 『2027년도 )
    t = re.sub(r"([『「『（(\[])\s+", r"\1", t)
    t = re.sub(r"\s+([』」』）)\]])", r"\1", t)
    if len(t) > limit:
        t = t[:limit].rstrip() + "…"
    return t


def parse_date_range(text: str | None) -> tuple[str | None, str | None]:
    if not text:
        return None, None
    m = re.search(r"(\d{4}-\d{2}-\d{2})\s*[~〜-]\s*(\d{4}-\d{2}-\d{2})", text)
    if m:
        return m.group(1), m.group(2)
    return None, None


def parse_datetime_range(pair: dict | None) -> tuple[str | None, str | None, str | None, str | None]:
    if not isinstance(pair, dict):
        return None, None, None, None
    frm, to = pair.get("from"), pair.get("to")
    f_date = f_time = t_date = t_time = None
    if frm:
        m = re.match(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?", str(frm))
        if m:
            f_date, f_time = m.group(1), m.group(2)
    if to:
        m = re.match(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?", str(to))
        if m:
            t_date, t_time = m.group(1), m.group(2)
    return f_date, f_time, t_date, t_time


def derive_regions(rec: dict, detail: dict) -> list[str]:
    g = rec.get("pbancGubun")
    if g == "A":
        return ["전국"]
    if g == "B":
        tokens = [t.strip() for t in (rec.get("hstgNm") or "").split(",") if t.strip()]
        found = [t for t in tokens if t in TOKEN_TO_REGION and t not in ("전남광주통합특별시",)]
        mapped = []
        for t in found:
            r = TOKEN_TO_REGION[t]
            if r not in mapped:
                mapped.append(r)
        if len(mapped) >= 13:
            return ["전국"]
        if mapped:
            return [r for r in REGION_ORDER if r in mapped]
        return ["전국"]
    if g == "D":
        dep = rec.get("departNm") or ""
        for tok in GOV_PREFIXES:
            if dep.startswith(tok) or tok in dep:
                return [TOKEN_TO_REGION[tok]]
        return ["전국"]
    if g == "C":
        raw = (detail.get("srvcPvsnRgnVl") or "").strip()
        if not raw or "전국" in raw:
            return ["전국"]
        parts = re.split(r"[,/·\s]+", raw)
        mapped = []
        for p in parts:
            if p in TOKEN_TO_REGION and TOKEN_TO_REGION[p] not in mapped:
                mapped.append(TOKEN_TO_REGION[p])
        if len(mapped) >= 13:
            return ["전국"]
        return [r for r in REGION_ORDER if r in mapped] or ["전국"]
    return ["전국"]


def classify_category(rec: dict, detail: dict) -> str:
    title = rec.get("pbancNm") or ""
    biz_type = rec.get("bizType") or ""
    if biz_type == "대출상품":
        return "금융/대출"
    # 1) 폐업·재기 (제목에 직접 드러난 경우만)
    for kw in CATEGORY_RULES[0][1]:
        if kw in title:
            return "폐업/재기"
    # 2) 유관기관 공고의 소상공인24 '지원분야(대)' 분류를 우선 사용
    lc = detail.get("sprtFldLclsfNm")
    if lc and lc in LCLSF_TO_CATEGORY:
        return LCLSF_TO_CATEGORY[lc]
    # 3) 제목 키워드 규칙
    low = title.lower()
    for cat, kws in CATEGORY_RULES[1:]:
        for kw in kws:
            if kw.lower() in low:
                return cat
    return "기타"


def classify_funding(rec: dict, detail: dict) -> str:
    title = rec.get("pbancNm") or ""
    biz_type = rec.get("bizType") or ""
    if biz_type == "대출상품":
        return "loan"
    mc = detail.get("sprtFldMclsfNm") or ""
    if "보증" in mc:
        return "guarantee"
    if mc in ("융자", "대출"):
        return "loan"
    if any(k in title for k in ("대출", "융자")):
        return "loan"
    if "보증" in title and "보증료" not in title:
        return "guarantee"
    if any(k in title for k in ("이차보전", "자금", "이자지원", "이자 지원")):
        return "loan"
    return "grant"


def unesc(s) -> str:
    """API가 HTML 엔터티로 내려주는 제목·기관명 등을 원문 글자로 복원."""
    if not isinstance(s, str):
        return ""
    return html_lib.unescape(s).strip()


def target_group(target: str) -> str:
    """소상공인24 모집유형(지원대상)을 3개 묶음으로 정리."""
    tg = target or ""
    if "공급업체" in tg:
        return "기타·기관"
    if any(k in tg for k in ("소상공인", "소공인", "전통시장", "점포", "자영", "예비창업")):
        return "소상공인·자영업"
    if any(k in tg for k in ("중소기업", "창업벤처", "사회적기업", "여성기업", "장애인기업")):
        return "중소기업·창업"
    return "기타·기관"


def build_summary(rec: dict, detail: dict, funding: str) -> str:
    g = rec.get("pbancGubun")
    if g == "C":
        bits = []
        if detail.get("pvsnInstNm") or detail.get("trmtInstNm"):
            bits.append(" · ".join(x for x in [detail.get("pvsnInstNm"), detail.get("trmtInstNm")] if x))
        if detail.get("irVl"):
            bits.append(f"금리 {detail.get('irVl')}%({detail.get('irTypeVl') or '금리유형 미표기'})")
        if detail.get("loanLimitVl"):
            bits.append(f"한도 {detail.get('loanLimitVl')}만원")
        if detail.get("totalLoanPdCn"):
            bits.append(f"기간 {detail.get('totalLoanPdCn')}")
        if detail.get("rpmtMthdCn"):
            bits.append(f"상환 {detail.get('rpmtMthdCn')}")
        if detail.get("trgtCn"):
            bits.append(f"대상 {detail.get('trgtCn')}")
        if detail.get("sprtTrgtDtlCndCn") and detail.get("sprtTrgtDtlCndCn") not in ("-", "없음"):
            bits.append(f"상세조건 {detail.get('sprtTrgtDtlCndCn')}")
        return " / ".join(bits)[:600]
    text = detail.get("pbancDtlCnText") or detail.get("bizOutlText") or ""
    text = re.sub(r"\s*\n\s*", " ", text).strip()
    if len(text) > 600:
        text = text[:600].rstrip() + "…"
    return text


def normalize(rec: dict, detail: dict) -> dict:
    g = rec.get("pbancGubun")
    pbanc_id = rec.get("pbancId")
    pbanc_sn = rec.get("pbancSn")
    uid = pbanc_id or (f"SN{pbanc_sn}" if pbanc_sn is not None else None)

    # 접수기간: 상세 rcptPd(시간 포함) 우선, 없으면 목록 aplyPd
    open_date, open_time, close_date, close_time = parse_datetime_range(detail.get("rcptPd"))
    if not (open_date or close_date):
        open_date, close_date = parse_date_range(rec.get("aplyPd"))
    period_text = (rec.get("aplyPd") or "").strip()
    if (detail.get("rcptPd") or {}).get("from") and (detail.get("rcptPd") or {}).get("to"):
        period_text = f"{open_date} ~ {close_date}"

    if g == "A":
        detail_url = f"{BASE}/#/pbanc/{pbanc_sn}"
    elif g == "D":
        detail_url = f"{BASE}/#/lcgPbanc/{pbanc_sn}"
    elif g == "B":
        detail_url = f"{BASE}/#/extldPbanc/{pbanc_id}"
    elif g == "C":
        detail_url = f"{BASE}/#/loanProduct/{pbanc_sn}"
    else:
        detail_url = BASE

    category = classify_category(rec, detail)
    funding = classify_funding(rec, detail)
    regions = derive_regions(rec, detail)
    summary = unesc(clean_text(detail.get("pbancDtlCnText") or detail.get("bizOutlText") or "", 4000)) if g != "C" else ""
    if g == "C":
        summary = unesc(build_summary(rec, detail, funding))
    else:
        summary = re.sub(r"\s*\n\s*", " ", summary).strip()
        if len(summary) > 600:
            summary = summary[:600].rstrip() + "…"

    target = unesc(rec.get("rcrtTypeCdNm") or "")
    target_detail = ""
    if g == "B":
        target_detail = unesc(detail.get("sprtTrgtNm") or "")
    elif g == "C":
        target_detail = unesc(detail.get("trgtCn") or "")

    out = {
        "id": uid,
        "gubun": g,
        "source": SOURCE_LABEL.get(g, ""),
        "title": unesc(rec.get("pbancNm") or ""),
        "org": unesc(rec.get("departNm") or ""),
        "bizType": rec.get("bizType") or "",
        "target": target,
        "targetGroup": target_group(target),
        "targetDetail": target_detail if target_detail and target_detail != target else "",
        "periodText": period_text,
        "openDate": open_date,
        "openTime": open_time,
        "closeDate": close_date,
        "closeTime": close_time,
        "statusRaw": rec.get("aplyPsbltySe") or "",
        "region": regions,
        "regionText": "전국" if "전국" in regions else "·".join(regions),
        "category": category,
        "funding": funding,
        "fundingLabel": FUNDING_LABEL[funding],
        "summary": summary,
        "supportType": unesc(detail.get("sprtBizTypeNm") or ""),
        "supportField": " · ".join(x for x in [detail.get("sprtFldLclsfNm"), detail.get("sprtFldMclsfNm")] if x),
        "performer": unesc(detail.get("linkFlfmtInstNm") or detail.get("trmtInstNm") or ""),
        "contact": unesc(detail.get("enqrNm") or detail.get("rfrnMttr") or ""),
        "applyMethod": unesc(detail.get("bizAplyMthdExpln") or detail.get("joinMthdCn") or ""),
        "detailUrl": detail_url,
        "originalUrl": unesc(detail.get("pbancUrlAddr") or "") if g == "B" else "",
        "applyUrl": unesc(detail.get("applySiteUrl") or "") if g in ("A", "B") else "",
        "relatedUrl": unesc(detail.get("rltnSiteAddr") or "") if g == "C" else "",
        "loan": {
            "limit": detail.get("loanLimitVl"),
            "rate": detail.get("irVl"),
            "rateType": detail.get("irTypeVl"),
            "term": detail.get("totalLoanPdCn"),
            "repay": detail.get("rpmtMthdCn"),
            "operation": detail.get("gdsOperPdCn"),
            "target": unesc(detail.get("trgtCn") or ""),
            "condition": unesc(detail.get("sprtTrgtDtlCndCn") or ""),
            "fee": detail.get("mdwRpmtFeeCn"),
        } if g == "C" else None,
        "keywords": (rec.get("hstgNm") or "").split(",") if rec.get("hstgNm") else (detail.get("keywords") or []),
        "registeredAt": rec.get("regDt") or "",
        "updatedAt": detail.get("mdfcnDt") or "",
        "enriched": bool(detail),
    }
    if g == "C" and out["loan"]:
        out["loan"] = {k: v for k, v in out["loan"].items() if v not in (None, "", "-")}
        if not out["loan"]:
            out["loan"] = None
    # 키워드는 상위 일부만(JSON 크기 절약) — 화면에는 검색에만 사용
    kws = [unesc(str(k)) for k in (out["keywords"] or []) if str(k).strip()]
    out["keywords"] = kws[:40]
    return out


# ---------------------------------------------------------------------------
# 메인
# ---------------------------------------------------------------------------
def load_cache(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_cache(path: Path, cache: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description="소상공인24 공고 수집 → data/grants.json")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="출력 JSON 경로")
    ap.add_argument("--js", default=str(DEFAULT_JS), help="출력 JS 경로(window.__GRANTS__)")
    ap.add_argument("--cache", default=str(DEFAULT_CACHE), help="상세 응답 캐시 경로")
    ap.add_argument("--detail", choices=["all", "active", "none"], default="active",
                    help="상세 보강 범위 (기본 active: 신청가능/예정)")
    ap.add_argument("--limit", type=int, default=0, help="테스트용: 앞에서 N건만 처리")
    ap.add_argument("--refresh", action="store_true", help="캐시를 무시하고 상세를 다시 호출")
    args = ap.parse_args()

    out_path = Path(args.out)
    js_path = Path(args.js)
    cache_path = Path(args.cache)

    started = time.time()
    print("[1/3] 소상공인24 통합공고 목록 수집")
    raw_rows, total = fetch_combined_list()
    print(f"  · 목록 응답 {len(raw_rows)}행 / total={total}")

    # 중복 제거 (같은 pbancId/pbancSn 이 여러 번 내려오는 경우가 있음)
    uniq: dict[str, dict] = {}
    for r in raw_rows:
        key = r.get("pbancId") or (f"SN{r.get('pbancSn')}" if r.get("pbancSn") is not None else None)
        if key and key not in uniq:
            uniq[key] = r
    records = list(uniq.values())
    if args.limit:
        records = records[: args.limit]
    print(f"  · 중복 제거 후 {len(records)}건 (원본 {len(raw_rows)}행)")

    print("[2/3] 상세 정보 수집")
    cache = load_cache(cache_path)
    detail_ok = detail_fail = detail_cached = 0
    need_detail = []
    for rec in records:
        key = rec.get("pbancId") or f"SN{rec.get('pbancSn')}"
        if args.detail == "none":
            break
        if args.detail == "active" and rec.get("aplyPsbltySe") not in ("신청가능", "신청예정"):
            continue
        need_detail.append(rec)

    for i, rec in enumerate(need_detail, 1):
        key = rec.get("pbancId") or f"SN{rec.get('pbancSn')}"
        if not args.refresh and key in cache and cache[key].get("detail"):
            detail_cached += 1
            continue
        try:
            d = fetch_detail(rec)
            cache[key] = {"detail": d}
            detail_ok += 1
        except Exception as e:  # noqa: BLE001
            detail_fail += 1
            print(f"  ! 상세 실패 {key}: {e}")
            cache[key] = {"detail": {}}
        if i % 15 == 0 or i == len(need_detail):
            print(f"  · 상세 {i}/{len(need_detail)} (신규 {detail_ok}, 캐시 {detail_cached}, 실패 {detail_fail})")
            save_cache(cache_path, cache)
    if args.detail != "none":
        save_cache(cache_path, cache)

    print("[3/3] 정규화 및 저장")
    grants = []
    for rec in records:
        key = rec.get("pbancId") or f"SN{rec.get('pbancSn')}"
        detail = (cache.get(key) or {}).get("detail") or {}
        if args.detail == "none":
            detail = {}
        grants.append(normalize(rec, detail))

    # 목록 순서: 접수중 → 예정 → 기관문의 → 마감, 마감일 빠른 순
    def sort_key(g: dict):
        return (
            {"신청가능": 0, "신청예정": 1, "기관문의": 2, "신청마감": 3}.get(g["statusRaw"], 4),
            g["closeDate"] or "9999-12-31",
            g["openDate"] or "9999-12-31",
            g["title"],
        )

    grants.sort(key=sort_key)

    now = dt.datetime.now(KST)
    today = now.date()
    counts = {"open": 0, "upcoming": 0, "closed": 0, "rolling": 0, "closingSoon": 0}
    for g in grants:
        raw = g["statusRaw"]
        close = dt.date.fromisoformat(g["closeDate"]) if g["closeDate"] else None
        if raw == "신청마감" or (close and today > close):
            counts["closed"] += 1
        elif raw == "신청예정":
            counts["upcoming"] += 1
        elif close:
            counts["open"] += 1
            if (close - today).days <= 7:
                counts["closingSoon"] += 1
        else:
            counts["open"] += 1
            counts["rolling"] += 1

    meta = {
        "appName": "사장님 지원금 레이더",
        "slug": "sbiz-radar-2027",
        "generatedAt": now.isoformat(timespec="seconds"),
        "generatedDate": now.date().isoformat(),
        "source": "소상공인24 공개 API (조합: 통합공고 목록 / 상세)",
        "sourceName": "소상공인24",
        "sourceUrl": BASE,
        "apiEndpoints": [
            "POST /api/combinePbanc/list",
            "GET /api/pbanc/{pbancSn}",
            "GET /api/exltdPbanc/{pbancId}",
            "GET /api/loanProduct/{pbancSn}",
        ],
        "sampleData": False,
        "total": len(grants),
        "enrichedCount": sum(1 for g in grants if g["enriched"]),
        "countsAtFetch": counts,
        "classifyNote": "분야·지원형태 태그는 공고명·소상공인24 분류 필드를 바탕으로 한 탐색용 자동 분류입니다.",
        "disclaimer": "출처: 소상공인24 / 중소벤처기업부 2027년 통합공고 기준 · 신청 전 반드시 원문 공고를 확인하세요",
    }
    payload = {"meta": meta, "grants": grants}

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    js_path.write_text(
        "// Auto-generated by scripts/fetch_sbiz24.py — do not edit by hand.\n"
        "window.__GRANTS__ = " + json.dumps(payload, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )

    print(f"저장 완료: {out_path} ({out_path.stat().st_size/1024:.0f} KB)")
    print(f"저장 완료: {js_path} ({js_path.stat().st_size/1024:.0f} KB)")
    print(f"공고 {len(grants)}건 · 상세 {meta['enrichedCount']}건 · 상태 {counts}")
    print(f"소요 {time.time()-started:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
