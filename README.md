# 🏛️ 사장님 지원금 레이더 (`sbiz-radar-2027`)

**2027년 소상공인 지원금·대출·바우처 공고를 한 화면에서 매칭·필터·저장하는 모바일 웹 MVP.**
소상공인24(`sbiz24.kr`) 공개 JSON API에서 실제로 수집한 공고 **698건**을 그대로 사용합니다. 샘플·더미 데이터 없음.

- 🌐 **공개 주소**: **https://sajang-radar.web.app** (Firebase Hosting, 2027-01-01 추가) — 예전 주소 https://ddonghand-hub.github.io/sbiz-radar-2027/ (GitHub Pages)도 같은 내용으로 계속 열립니다.
- 💻 **저장소(공개)**: https://github.com/ddonghand-hub/sbiz-radar-2027 — `backend/Code.gs` 등 백엔드 파일은 올리지 않습니다(`.gitignore`).
- ⏰ **매일 07:00 KST 자동 갱신**: GitHub Actions(`.github/workflows/daily.yml`)가 소상공인24를 다시 수집해 `data/grants.json`·`data/grants.js`를 커밋 → GitHub Pages 자동 재배포 + **Firebase Hosting(`sajang-radar.web.app`)에도 자동 배포**, 새 공고는 백엔드(`action:"ingest"`)로 넘겨 알림 메일 발송

- 모바일 퍼스트(최대 폭 480px 중앙 정렬, PC에서도 깔끔한 카드 셸)
- 빌드 없는 단일 정적 웹(HTML/CSS/JS) → 파일 두 번 눌러 열어도(`file://`) 되고, GitHub Pages·Firebase Hosting에 그대로 올라감
- 화이트/소프트 그레이 배경 + 짙은 네이비/로열 블루 포인트 (Pretendard), 모눈·점선 같은 장식 없음

---

## 1. 파일 구성

```
sbiz-radar-2027/
├── index.html                 # 화면 구조 (앱바 · 매칭 요약 · 3초 필터 · 리스트 · 상세 바텀시트 · 알림 모달)
├── styles.css                 # 디자인 토큰/스타일
├── app.js                     # 데이터 로드 · 필터 · 정렬 · D-day 계산 · 저장 · 모달 로직
├── data/
│   ├── grants.json            # 수집·정규화된 공고 데이터 (698건, 약 1.59MB)
│   └── grants.js              # 같은 데이터를 window.__GRANTS__ 로 감싼 파일 (file:// 오픈용)
├── scripts/
│   ├── fetch_sbiz24.py        # 소상공인24 API 수집 스크립트 (매일 자동 갱신용)
│   ├── notify_ingest.py       # 신규 공고 id만 골라 백엔드 /exec(action:"ingest")로 전달
│   └── local_test_ingest.js   # ingest 로직 로컬 목 테스트 (QuickJS)
├── .github/workflows/daily.yml # 매일 07:00 KST 자동 수집 · ingest · 커밋 · 푸시
├── .nojekyll                  # GitHub Pages 정적 파일 그대로 서빙
├── firebase.json              # (선택) Firebase Hosting 설정
└── README.md
```

> `backend/Code.gs`(Apps Script 백엔드 사본)와 `raw/`(상세 캐시)는 `.gitignore`로 저장소에서 제외됩니다. `backend/`는 로컬 작업 사본 전용입니다.

---

## 2. 실제 데이터 수집 결과 (2027-01-01 15:52 KST 기준)

### 호출한 공개 API (인증·키 없음, 우회 없음, 요청 간 0.5초 이상 간격)

| 용도 | 메서드 · 경로 | 비고 |
|---|---|---|
| 통합공고 목록 | `POST https://www.sbiz24.kr/api/combinePbanc/list` — `{"startRow":0,"endRow":100,"search":{}}` | 100건씩 8페이지(총 723행) |
| 상세(소진공·지방정부, A·D) | `GET https://www.sbiz24.kr/api/pbanc/{pbancSn}` | 접수기간(시간 포함)·지원사업유형·공고 본문 |
| 상세(유관기관, B) | `GET https://www.sbiz24.kr/api/exltdPbanc/{pbancId}` | 기업마당 원문 URL·지원분야·문의처·신청방법 |
| 상세(대출상품, C) | `GET https://www.sbiz24.kr/api/loanProduct/{pbancSn}` | 금리·한도·기간·상환방법·대상 |

공통 헤더: `Content-Type: application/json`, `Accept: application/json`, `Origin-Method: GET`, 일반 브라우저 `User-Agent`, `Referer: https://www.sbiz24.kr/`

> 참고: 브리프에 적힌 `POST /api/pbanc/sbiz24PbancList`에 빈 `search`만 넣으면 서버가 `500 INTERNAL_SERVER_ERROR`를 반환합니다(소상공인24 웹 화면도 `searchValue`·`departNmListDisplay` 등 전체 필터 필드를 함께 보냅니다). 그래서 **통합공고 목록 API(`/api/combinePbanc/list`)** 로 소진공·유관기관·지방정부·대출상품을 한 번에 수집했고, 상세는 위 3개 상세 API로 보강했습니다. 모두 무인증으로 정상 응답(HTTP 200)했습니다.

### 수집 규모

- 목록 응답 **723행** → `pbancId`/`pbancSn` 중복 제거 후 **고유 공고 698건**
  - 소진공 공고(A) 237 · 유관기관 공고(B) 395 · 대출상품(C) 42 · 지방정부 공고(D) 24
- 상세 보강 **698 / 698건 성공 (실패 0)**
- 원문 링크: 전 건 소상공인24 상세 URL 보유, 유관기관 394건은 기업마당 원문 URL 추가, 204건은 신청 페이지 URL 추가

### 수집 시점 상태 (소상공인24 `aplyPsbltySe` + 마감일 기준)

| 구분 | 건수 |
|---|---|
| 접수 중 (`신청가능` 428 + `기관문의` 17) | **445** (이 중 마감일 없이 상시·소진시 접수 372) |
| 접수 예정 (`신청예정`) | **47** |
| 마감 (`신청마감`·마감일 경과) | **206** |
| 마감 임박(접수 중 & D-7 이내) | **28** |

### 지원형태 비중 (자동 분류, 참고용)

| 지원형태 | 건수 | 비중 |
|---|---|---|
| 보조금·지원사업 (`grant`, 상환 불필요 유형) | **533** | 76.4% |
| 융자·대출 (`loan`) | **125** | 17.9% |
| 보증 (`guarantee`) | **40** | 5.7% |

### 분야 비중 (자동 분류, 참고용)

| 분야 | 건수 |
|---|---|
| 보조금/바우처 | 268 |
| 금융/대출 | 161 |
| 기타 | 93 |
| 기술/AI | 80 |
| 고용/보험 | 68 |
| 폐업/재기 | 28 |

### 지원대상 묶음 (`targetGroup`)

| 묶음 | 건수 | 기준 (`rcrtTypeCdNm`) |
|---|---|---|
| 소상공인·자영업 | 301 | 소상공인, 소상공인/예비창업자, 예비창업자, 전통시장, 점포철거, 소공인 등 |
| 중소기업·창업 | 284 | 중소기업, 창업벤처, 사회적기업, 여성기업, 장애인기업 |
| 기타·기관 | 113 | 기타(서민금융 대출상품 등), 위탁기관, 수행기관, 컨설턴트, 회계법인, 강사, 공급업체 |

- 지역: 전국 공고 362건, 나머지는 서울·경기·인천·부산·대구·대전·울산·세종·강원·충북·충남·전북·**전남광주**·경북·경남·제주 (소상공인24 지역 태그 기준, `광주`/`전남` 태그는 2027 통합 표기인 `전남광주`로 묶음)

---

## 3. 화면 기능

1. **실시간 매칭 요약 카드** — 현재 필터에 맞는 공고 수, 마감 임박(D-7 이내) 수, 상환 불필요(보조금·지원사업) vs 융자·대출(보증 포함) 수가 필터를 누를 때마다 갱신됩니다.
2. **3초 필터**
   - 상태: 접수 중 / 접수 예정 / 전체
   - 지원대상: 전체 / **소상공인·자영업(기본값)** / 중소기업·창업 / 기타·기관
   - 지역: 전체 + 16개 시·도 가로 스크롤 칩 (전국 공고는 어느 지역을 골라도 포함)
   - 분야: 전체 / 금융·대출 / 보조금·바우처 / 기술·AI / 고용·보험 / 폐업·재기 / 기타
   - 키워드 검색(공고명·기관·대상·키워드)
   - 조건 초기화, 정렬(마감임박순·최신등록순), 12건씩 "더 보기"
3. **공고 카드 & 상세 바텀시트** — D-day 배지(오늘 마감·D-n·시작일·상시·마감), 분야/지원형태 배지, 소관기관·지원대상, 접수기간, 지역. 상세에서는 접수기간(시각 포함), 지원대상, 지역, 지원형태, 분야, 지원사업유형·지원분야, 수행·취급기관, 문의처, 신청방법, 공고 요약(펼치기), 대출상품이면 금리·한도·기간·상환방법 그리드, **원문 공고 바로가기 버튼**(소상공인24 / 기업마당 / 신청 페이지), **관심 공고 저장**.
4. **관심 공고 저장(localStorage)** — 카드 북마크 또는 상세 시트에서 저장, 상단 "관심" 버튼으로 저장한 공고만 모아보기. 새로고침·재방문에도 유지.
5. **알림 신청 모달(수익화 퍼널 데모)** — "내 조건에 맞는 새 공고, 알림 받기" → 이메일(필수)·업종·관심 지역·관심 분야 입력 → localStorage 저장. **"지금은 실제 카톡·이메일 발송 서버가 연결되어 있지 않아 이 기기에만 저장됩니다"** 를 폼과 완료 화면 양쪽에 명시. 신청 내역 목록·삭제 지원.
6. **하단 고지** — `출처: 소상공인24 / 중소벤처기업부 2027년 통합공고 기준 · 신청 전 반드시 원문 공고를 확인하세요` + 데이터 기준 시각·상세 보강 건수·자동 분류 참고 안내.

### 날짜 계산 방식

- "오늘"은 **Asia/Seoul 기준 오늘 날짜**로 방문 시점에 계산하므로, 정적 배포 후에도 D-day·마감 임박 표시가 자동으로 맞습니다.
- 접수 상태는 소상공인24가 내려준 공식 상태값(`aplyPsbltySe`)을 우선 따르고, 마감일이 지났으면 마감으로 처리합니다. D-day는 접수 마감일(`closeDate`)로 계산합니다.
- 소상공인24 원본에서 접수기간과 상태 표기가 서로 어긋나는 공고(예: 기간은 2026-02~2027-02인데 상태가 `신청예정`인 소공인특화지원센터 모집 40건)는 **원본 상태 표기를 그대로 존중**했습니다.

---

## 4. 자동 분류 규칙 (탐색용 · 참고용)

원문 공고의 공식 분류가 아니라 화면 탐색을 돕는 태그입니다. 상세 화면과 푸터에 "자동 분류(참고)"라고 표시합니다.

- **분야(`category`)**
  1. `bizType == 대출상품` → `금융/대출`
  2. 제목에 폐업·재기·희망리턴·철거·재창업·사업정리·점포정리·위기 소상공인 → `폐업/재기`
  3. 유관기관 공고의 소상공인24 `지원분야(대)`(금융·인력·기술·수출·내수·경영·창업) 매핑
  4. 제목 키워드 규칙(고용/보험 → 금융/대출 → 기술/AI → 보조금/바우처 → 기타) (`scripts/fetch_sbiz24.py`의 `CATEGORY_RULES`)
- **지원형태(`funding`)**: 대출상품·제목의 대출/융자/자금/이차보전 또는 소상공인24 중분류 `융자` → `loan`, 중분류·제목의 보증 → `guarantee`, 그 외 → `grant(보조금·지원사업)`
- **지역(`region`)**: 유관기관 공고는 해시태그의 16개 시·도 토큰(13개 이상이면 전국), 지방정부 공고는 기관명, 대출상품은 `서비스제공지역`, 소진공 공고는 전국
- **지원대상(`targetGroup`)**: `rcrtTypeCdNm`을 3개 묶음으로 정리

> 실제 지원 대상·상환 여부·금액·마감은 원문 공고를 기준으로 확인해야 합니다.

---

## 5. 로컬에서 열기

```bash
# 방법 1) 그냥 파일 열기 (grants.js 사용)
open index.html            # 또는 브라우저로 더블클릭

# 방법 2) 로컬 서버 (grants.json 새로 받아옴)
cd sbiz-radar-2027
python3 -m http.server 8000
# → http://localhost:8000/index.html
```

---

## 6. 데이터 갱신 (매일 자동화)

### 스크립트 직접 실행

```bash
python3 scripts/fetch_sbiz24.py                   # 목록 + '접수중/예정'만 상세 보강 (기본, 매일 자동화용)
python3 scripts/fetch_sbiz24.py --detail all      # 전체 공고 상세 보강 (최초 1회 권장, 약 6~7분)
python3 scripts/fetch_sbiz24.py --detail none     # 목록만
python3 scripts/fetch_sbiz24.py --refresh         # 상세 캐시 무시하고 다시 호출
python3 scripts/fetch_sbiz24.py --limit 20        # 테스트용
```

- 요청 간 **0.5초 이상** 간격을 지키며, 상세 응답은 `raw/details_cache.json`에 캐시되어 재실행 시 이어서 진행됩니다.
- 결과는 `data/grants.json`과 `data/grants.js`에 **함께** 저장됩니다.
- 표준 라이브러리만 사용(별도 pip 설치 불필요, Python 3.10+).

### GitHub Actions 매일 자동 갱신 (실제 적용된 워크플로 — `.github/workflows/daily.yml`)

- 트리거: `schedule: cron "0 22 * * *"` (= 매일 07:00 KST) + `workflow_dispatch`(수동 실행)
- 흐름: 체크아웃 → Python 3.12 → 상세 캐시 복원(`actions/cache`, `raw/details_cache.json`) → 이전 `grants.json`의 공고 id 스냅샷 → `python3 scripts/fetch_sbiz24.py --detail all` → `python3 scripts/notify_ingest.py --prev … --data data/grants.json` → 변경 있으면 `data/grants.json`·`data/grants.js` 커밋·푸시 → 상세 캐시 저장
- **신규 공고 알림**: 갱신 전 id 집합과 비교해 새 id만 `POST /exec {"action":"ingest","token":…,"announcements":[…]}`로 전송합니다. 토큰은 저장소 Secret **`RADAR_INGEST_TOKEN`** → 워크플로 env `RADAR_INGEST_TOKEN`으로만 참조하며, Apps Script의 스크립트 속성 `INGEST_TOKEN`과 같아야 합니다.
- `ingest` 단계가 실패하면 커밋을 건너뛰어 다음 실행에서 같은 신규 공고를 다시 보냅니다(백엔드는 `수집이력` 시트로 중복 발송을 막음).
- 상세 캐시 덕분에 첫 실행만 약 11분(698건 상세 수집), 이후 실행은 약 20초 안에 끝납니다.

### 로컬 crontab 예시

```cron
0 7 * * * cd /path/to/sbiz-radar-2027 && /usr/bin/python3 scripts/fetch_sbiz24.py --detail all >> fetch.log 2>&1
```

### Firebase Hosting 배포 (2027-01-01 적용 — 공개 주소 `https://sajang-radar.web.app`)

- Firebase 프로젝트 `sajang-radar`(표시 이름 sajang-support-radar, Spark 무료)의 기본 사이트가 곧 `https://sajang-radar.web.app`.
- 수동 배포: 사이트 파일만 있는 폴더에서 `firebase deploy --only hosting --project sajang-radar`.
- 자동 배포: 워크플로 마지막 두 단계 — `Authenticate to Google Cloud (OIDC)`(google-github-actions/auth@v2) → `npx --yes firebase-tools@15 deploy --only hosting --project sajang-radar --non-interactive`. 매일 갱신 커밋 뒤에 바로 실행됩니다.
- 인증: **GitHub OIDC → 서비스 계정**(키·토큰 저장 없음). 서비스 계정 `firebase-host-deployer@sajang-radar.iam.gserviceaccount.com`, Workload Identity Pool `github` / provider `github-oidc`(제공자 `https://token.actions.githubusercontent.com`, 조건 `assertion.repository_owner == 'ddonghand-hub'`, 바인딩은 `attribute.repository/ddonghand-hub/sbiz-radar-2027`만), 프로젝트 역할 `roles/firebasehosting.admin`·`roles/serviceusage.serviceUsageConsumer`·`roles/firebase.viewer`. 워크플로에 `id-token: write` 권한 추가.
- `firebase.json`: `public "."`, `ignore` = `firebase.json`, `**/.*`, `**/.*/**`, `.git/**`, `.github/**`, `raw/**`, `scripts/**`, `backend/**`, `README.md`, `insurance-plan.md`, `*.md`, `*.zip` → 배포되는 파일은 `index.html`·`styles.css`·`app.js`·`data/grants.json`·`data/grants.js` 5개뿐입니다. `/data/**`에는 `Cache-Control: no-cache, max-age=0`.

정적 파일만 있으므로 배포 후 별도 서버 로직 없이 동작합니다.

---

## 7. `data/grants.json` 스키마

```jsonc
{
  "meta": {
    "appName": "사장님 지원금 레이더",
    "slug": "sbiz-radar-2027",
    "generatedAt": "2027-01-01T15:52:36+09:00",
    "generatedDate": "2027-01-01",
    "source": "소상공인24 공개 API (통합공고 목록 / 상세)",
    "sourceUrl": "https://www.sbiz24.kr",
    "apiEndpoints": ["POST /api/combinePbanc/list", "GET /api/pbanc/{pbancSn}", "GET /api/exltdPbanc/{pbancId}", "GET /api/loanProduct/{pbancSn}"],
    "sampleData": false,
    "total": 698,
    "enrichedCount": 698,
    "countsAtFetch": { "open": 445, "upcoming": 47, "closed": 206, "rolling": 372, "closingSoon": 28 },
    "classifyNote": "…",
    "disclaimer": "출처: 소상공인24 / 중소벤처기업부 2027년 통합공고 기준 · 신청 전 반드시 원문 공고를 확인하세요"
  },
  "grants": [
    {
      "id": "SN872",                       // pbancId 또는 SN+pbancSn
      "gubun": "A",                        // A 소진공 / B 유관기관 / C 대출상품 / D 지방정부
      "source": "소진공 공고",
      "title": "…", "org": "소상공인시장진흥공단",
      "bizType": "공단지원사업",
      "target": "소상공인", "targetGroup": "소상공인·자영업", "targetDetail": "",
      "periodText": "2026-12-09 ~ 2027-01-08",
      "openDate": "2026-12-09", "openTime": "10:00", "closeDate": "2027-01-08", "closeTime": "17:00",
      "statusRaw": "신청가능",
      "region": ["전국"], "regionText": "전국",
      "category": "폐업/재기", "funding": "grant", "fundingLabel": "보조금·지원사업",
      "summary": "공고 본문에서 HTML을 걷어낸 요약(최대 600자)",
      "supportType": "희망리턴패키지-재기사업화", "supportField": "",
      "performer": "", "contact": "", "applyMethod": "",
      "detailUrl": "https://www.sbiz24.kr/#/pbanc/872",
      "originalUrl": "", "applyUrl": "", "relatedUrl": "",
      "loan": null,                        // 대출상품(C)만 {limit, rate, rateType, term, repay, operation, target, condition, fee}
      "keywords": ["…"],
      "registeredAt": "2026-12-08T…", "updatedAt": "…", "enriched": true
    }
  ]
}
```

---

## 8. 검증 결과 (Playwright · Chromium 159, 390px 모바일 뷰포트)

`57 / 57` 체크 통과:

- 초기 화면: 매칭 128건(소상공인·자영업 · 전국 · 전체 분야 · 접수 중), 마감 임박 2건, 상환 불필요 56건 + 융자·대출 72건 = 128건, 카드 12장, "더 보기(116건 남음)", 가로 오버플로 없음, 콘솔·페이지 예외 0
- 필터: 지원대상(전체 445건 ↔ 소상공인·자영업 128건), 지역(경기 30건), 분야(고용/보험 1건), 상태(접수 예정·전체), 검색("바우처" 34건), 조건 초기화, 정렬(최신등록순), 더 보기(24장), 결과 없음 빈 상태
- 상세: 바텀시트 열림·제목 일치·원문 링크(`https://www.sbiz24.kr/#/pbanc/872`)·정보 행 7개·요약, 유관기관 공고는 기업마당 원문 링크까지, 대출상품은 금리·한도 그리드 8칸
- 저장: 상세에서 저장 → localStorage 1건 → 상단 카운트 1 → 새로고침 후 유지 → 카드 북마크 on → "관심 공고만 보기" 1건
- 알림: 모달 열림 → 잘못된 이메일 오류 표시 → 정상 제출 → 완료 화면·localStorage 1건 저장 → 닫기
- `file://`로 직접 열어도 동작(128건, 예외 없음)
- 데스크톱 1280px: 480px 중앙 정렬, 가로 오버플로 없음
- **배포 후 라이브(GitHub Pages) 점검**: 콘솔 에러 0, `grants.json` 200, 카드 12·매칭 128건, 상담 신청 폼 실제 제출 성공(11장)

스크린샷:
- `downloads/sbiz-radar-2027-home.png` — 상단 헤더 + 매칭 요약 + 필터 + 공고 리스트
- `downloads/sbiz-radar-2027-detail.png` — 공고 상세 바텀시트
- `downloads/sbiz-radar-2027-notify.png` — (보너스) 알림 신청 완료 모달

---

## 9. 한계와 주의사항

- ~~**알림 발송 백엔드 미연결**~~ → **2027-01-01 연결됨(10장 참고)**: 상담·알림 신청은 Apps Script 웹 앱 → 구글 스프레드시트 → 알림 메일로 실제 동작합니다.
- ~~**매일 자동 신규 공고 조회 막힘**~~ → **2027-01-01 해결(11장)**: 구글 서버가 소상공인24 접속을 막으므로, GitHub Actions가 매일 수집한 뒤 새 공고만 백엔드 `ingest`로 넘깁니다.
- **자동 분류는 참고용**: `category`·`funding`·`targetGroup`은 공고명과 소상공인24 분류 필드를 바탕으로 한 규칙 기반 분류이므로, "상환 불필요" 배지가 실제 무상 지원을 보장하지 않습니다.
- **원본 상태 표기 우선**: 접수 상태는 소상공인24의 `신청가능/신청예정/신청마감/기관문의` 값을 따릅니다. 일부 공고는 접수기간과 상태가 어긋나 보일 수 있으니 원문 확인이 필요합니다.
- **원문 링크**: 소상공인24 상세는 해시 라우트(`#/pbanc/{sn}` 등)라 자바스크립트가 켜진 브라우저에서 열려야 합니다.
- **데이터 크기**: `grants.json` 1.59MB(전체 698건 상세 포함). 그대로 서빙 가능하며, gzip 적용 시 약 300KB 수준입니다.
- **공개 배포**: **https://sajang-radar.web.app**(Firebase Hosting, 매일 자동 배포)과 https://ddonghand-hub.github.io/sbiz-radar-2027/(GitHub Pages)에 같은 내용으로 배포되어 있습니다(11장).
- 수집 시점(2027-01-01 15:52 KST) 이후 새 공고·마감 변화는 `scripts/fetch_sbiz24.py` 재실행으로 갱신됩니다.

---

## 10. 백엔드 연결 (2027-01-01 추가) — 상담 신청 · 알림 신청 실동작

프런트의 상담 신청·알림 신청 폼이 **Google Apps Script 웹 앱**으로 실제 전송되고, 신청 내용이 오지웅 님 구글 계정의 스프레드시트에 쌓이며 알림 메일이 발송됩니다. (무료 한도만 사용 — Firebase Cloud Functions/Blaze 미사용)

### 구성

| 항목 | 값 |
|---|---|
| Apps Script 프로젝트 | `사장님지원금레이더_백엔드` — https://script.google.com/home/projects/1Dzppxcka3gESTC6o2YOgFXOF3e5rdwk5pgUybAeYIXVaK31ljX3Mh9_9/edit |
| 웹 앱 실행 URL (`/exec`) | `https://script.google.com/macros/s/AKfycbwMsPlFCLm5HqTBwuwl3D2p20CQ6qf8na094RNXUxgnU0T-7lFGIwKyarTnqkFMKPgpkQ/exec` |
| 스프레드시트 | `사장님 지원금 레이더 — 신청 접수` — https://docs.google.com/spreadsheets/d/1ueC9mxE_Cym2KGUlWH03lFNFzs7PpTipity1LhDqE7g/edit |
| 백엔드 소스 사본 | `backend/Code.gs` (Apps Script 편집기의 Code.gs와 동일) |
| 프런트 설정 위치 | `app.js` 상단 `var API_ENDPOINT = '…/exec';` 한 곳 |

- 배포: 실행 계정 `나(ddonghand@gmail.com)`, 액세스 `모든 사용자`(Anyone). 배포 버전 5(2027-01-01 17:22 KST, 상담 `관심항목` 추가). 배포 ID는 그대로라 `/exec` URL 변동 없음.
- 스프레드시트 시트 3개: `상담신청`(접수시각·이름·휴대폰·업종·지역·관심분야·문의·유입경로·상태·**관심항목**) / `알림신청`(접수시각·최근갱신시각·이메일·업종·지역·관심분야·상태·알림횟수·마지막알림시각) / `수집이력`(자동 점검용 내부 시트). 각 시트 1행 헤더는 고정·굵게. `관심항목`(J열)은 기존 시트에 헤더가 없으면 첫 상담 요청 때 오른쪽에 자동으로 덧붙는다.

### API

- `POST /exec` — 본문은 **JSON 문자열을 `Content-Type: text/plain;charset=utf-8`로** 보냄(CORS preflight 회피). 서버는 헤더와 무관하게 `JSON.parse`.
  - `{"action":"consult", name, phone, industry, region, category, interest, message, consent:true, page, utm}`
    → 검증(이름/휴대폰 형식/동의) → `상담신청` 시트 기록 → 오지웅 님께 알림 메일 1통(`🔔 [지원금 레이더] 새 상담 신청 — {이름}`, 시트 링크 포함).
    - `category` = '관심 분야' 셀렉트(보조금/바우처·금융/대출 등) → `관심분야` 열.
    - `interest` = **'관심 있는 것'** 복수 선택을 콤마로 이은 문자열(예: `정부지원금 신청 도움, 사장님 보험 점검`) → `관심항목` 열(J열). 알려진 선택지(정부지원금 신청 도움 / 사장님 보험 점검)만 정리해 기록하고, 비어 있으면 기본 `정부지원금 신청 도움`. 알림 메일 본문에도 `· 관심 항목:` 줄로 찍힌다. (예전 요청처럼 `category` 없이 `interest`에 분야가 오면 그대로 `관심분야`로 받는 호환 유지)
  - `{"action":"subscribe", email, industry, region, category, page, utm}`
    → 검증(이메일 형식) → `알림신청` 시트 기록(같은 이메일 24시간 내 재신청은 새 행 없이 갱신) → **새 신청일 때만** 오지웅 님께 가벼운 알림 1통.
  - `{"action":"ingest", token, announcements:[{id,title,org,region[],regionText,category,funding,fundingLabel,status,period,openDate,closeDate,deadline,url,originalUrl,applyUrl,summary,target,targetGroup,keywords[],gubun}], baseline?:true}`
    → 토큰을 스크립트 속성 `INGEST_TOKEN`과 비교(다르면 `{"ok":false,"error":"unauthorized"}`) → `수집이력` 시트에서 이미 본 id는 건너뜀 → 새 id만 기록 → **상태=활성** 신청자 중 지역(전국 또는 신청 지역)·분야(전체 또는 일치)·업종 키워드(있으면)가 맞는 사람에게 공고 알림 메일(공고명·기관·접수기간·원문 링크) → 오지웅 님(ddonghand@gmail.com)께 신규 공고 요약 1통. 회당 최대 25통·`MailApp.getRemainingDailyQuota()` 확인·알림횟수/마지막알림시각 갱신. `baseline:true`는 메일 없이 `수집이력`에 기준선으로만 기록.
    예시 응답: `{"ok":true,"mode":"ingest","received":2,"newCount":1,"skippedSeen":1,"alerted":1,"skipped":0,"mailQuotaBefore":88,"mailQuotaAfter":86,"errors":[]}`
  - 오류 응답: `{"ok":false,"error":"…","field":"name|phone|email|consent"}`
  - 시트 기록 시 `=`,`+`,`-`,`@`,`\t`로 시작하는 값은 앞에 `'`를 붙여 수식 실행을 막음.
- `GET /exec?action=health` → `{"ok":true,"service":"sbiz-radar-2027-backend","version":"1.2.0","time":"…","timezone":"Asia/Seoul","spreadsheetReady":true}`
- 2027-01-01 수정: 알림 메일 수신자를 `donghand@gmail.com` → **`ddonghand@gmail.com`(오지웅 님 실제 계정)** 로 고쳤습니다. 또 지역 매칭에서 `전국` 공고가 특정 지역 신청자와도 맞도록, 알림 대상은 `상태=활성`만 받도록 고쳤습니다.

### 프런트 동작

- 상담 신청: 홈 요약 카드의 **`무료 상담 신청하기`** 버튼 → 모달(이름·휴대폰·업종·지역·관심 분야·**관심 있는 것**·한 줄 문의·개인정보 수집 동의) → 접수 완료 화면(서버가 돌려준 접수 시각 표시). 서버에 닿지 않으면 완료 화면을 띄우지 않고 “지금은 신청을 서버로 보내지 못했어요” 오류를 보여줌.
  - **관심 있는 것**(2027-01-01 추가): `정부지원금 신청 도움` / `사장님 보험 점검 (화재·배상책임·휴업 등)` 두 개 체크 칩(복수 선택). 아무것도 안 고르면 기본 `정부지원금 신청 도움`. 아래에 “보험 점검은 현재 보장(화재·배상책임·휴업 등)이 비어 있지 않은지 정리해 드리는 상담이에요. 가입을 강요하지 않습니다.” 안내 한 줄. 보험료 비교·가입 권유·수익 보장 표현은 넣지 않음.
  - 수익화 연결: 상담 신청 리드의 `관심항목`이 `사장님 보험 점검`이면 소상공인 보험(화재·배상책임·휴업 등) 점검 연결 대상으로 본다.
- 알림 신청: 성공하면 “알림 신청이 접수되었습니다”, 실패하면 “이 기기에만 저장됐어요”로 솔직하게 구분.
- 캐시버스터: `index.html`에서 `styles.css?v=20270101c`, `app.js?v=20270101c`.
- 검증 스크립트: `scripts/verify_forms.py` (Playwright, 390px ×2). 실행: `LD_LIBRARY_PATH=/workspace/work/libs/usr/lib/x86_64-linux-gnu:/workspace/work/libs/lib/x86_64-linux-gnu python3 scripts/verify_forms.py`

### 매일 자동 갱신 + 신규 공고 알림 — GitHub Actions + `ingest`로 해결

- **구글 서버(Apps Script)는 소상공인24에 접속할 수 없습니다.** `UrlFetchApp`으로 `www.sbiz24.kr` 호출 시 `Exception: 사용할 수 없는 주소`가 나므로, 매일 조회는 GitHub Actions가 맡습니다. (`dailyRefresh()`·`installDailyTrigger()`는 편집기에서 직접 실행할 수 있는 대체 경로로 남아 있고, 트리거는 꺼 둔 상태입니다 — 오류 메일 방지)
- 흐름: GitHub Actions가 `fetch_sbiz24.py --detail all` → 이전 id 집합과 비교해 신규 id만 `notify_ingest.py` → `POST /exec` `action:"ingest"` → `ingest` 저장·매칭 발송.
- `수집이력` 시트에는 2027-01-01 기준 기존 공고 698건을 기준선으로 기록해 두었습니다(메일 없음). 이후 새 id가 들어올 때만 알림이 갑니다.
- `testAlertPipeline()`은 네트워크 없이 매칭·발송 로직만 가짜 공고 2건으로 시험하는 함수입니다(조건에 맞는 신청자 1명에게 실제 메일 발송).
- `scripts/local_test_ingest.js`: QuickJS 목(mock)으로 `handleIngest_`의 토큰 거부·기준선·지역/분야/업종 매칭·중복 id 건너뛰기·`doPost` 라우팅을 점검하는 로컬 테스트(결과: ALL TESTS PASSED).

---

## 11. 배포 · 매일 자동화 (2027-01-01 완료)

| 항목 | 내용 |
|---|---|
| 저장소 | https://github.com/ddonghand-hub/sbiz-radar-2027 (공개, 기본 브랜치 `main`) |
| 공개 사이트 | **https://sajang-radar.web.app** — Firebase Hosting, 프로젝트 `sajang-radar`(Spark 무료), 매일 자동 배포 |
| 공개 사이트(옛 주소) | https://ddonghand-hub.github.io/sbiz-radar-2027/ — GitHub Pages, `main` 브랜치 `/(root)`, HTTPS 강제, `.nojekyll` (같은 내용, 계속 유지) |
| 매일 자동 수집 | `.github/workflows/daily.yml` — `cron "0 22 * * *"`(07:00 KST) + `workflow_dispatch` |
| 저장소 Secret | `RADAR_INGEST_TOKEN` (Actions → Secrets) → 워크플로 env `RADAR_INGEST_TOKEN` |
| Apps Script 스크립트 속성 | `INGEST_TOKEN` (같은 값), 기존 `RADAR_SPREADSHEET_ID` |
| 배포 방식 | GitHub Pages(푸시 시 자동) + **Firebase Hosting 자동 배포**(워크플로 `Authenticate to Google Cloud (OIDC)` → `firebase deploy --only hosting --project sajang-radar`). GitHub Secret 추가 없음(OIDC, `id-token: write`) |

### 검증 기록 (2027-01-01)

- **워크플로 1차(`workflow_dispatch`, run 53110077126)**: 러너에서 소상공인24 접속 성공(목록 723행 → 고유 698건, 상세 698/698, 11분 9초). 이 실행은 Secret 설정 전에 시작되어 ingest 단계에서 `RADAR_INGEST_TOKEN`이 비어 실패 → 커밋 건너뜀(데이터 손상 없음), 상세 캐시는 저장됨.
- **워크플로 2차(run 53111573952)**: 캐시 복원으로 수집 16.5초, 신규 0건(전송 생략), `chore: daily sbiz24 grants update 2027-01-01` 커밋 `e12d70c` 푸시 성공 → Pages 자동 재빌드(44초) → 라이브 `data/grants.json`의 `generatedAt`이 `2027-01-01T17:13:47+09:00`로 갱신된 것 확인.
- **`ingest` 실동작 테스트**: 가짜 공고 2건(`TEST-INGEST-0001`, `TEST-INGEST-0002`)과 임시 알림 신청자(경기·보조금/바우처·업종 키워드 임대료)로 확인 — 업종 불일치 시 발송 0통, 일치 시 `alerted:1`, 중복 id는 `skippedSeen:1`. 메일 수신 확인: 오지웅 님 요약(`[지원금 레이더] 새 공고 1건 · 알림 1통 발송`, `신청 조건에 맞는 새 공고 1건`, `새 공고 1건 · 알림 0통 발송`), `알림신청` 행의 알림횟수 1·마지막알림시각 갱신 확인. **테스트 후 `수집이력`의 TEST 행 2개·`알림신청` 테스트 행·테스트 메일 3통·임시 Google Doc 모두 삭제/휴지통 처리.**
- **라이브 점검(Playwright 390×844)**: https://ddonghand-hub.github.io/sbiz-radar-2027/ — 콘솔 에러 0·페이지 예외 0, `data/grants.json` 200, 카드 12장, 매칭 128건, 데이터 스탬프 "소상공인24 실제 공고 698건", 상담 신청 1건 실제 제출 → 완료 화면·`상담신청` 시트 1행 기록 → 알림 메일 수신 → 이후 행/메일 삭제. 스크린샷: `downloads/sbiz-radar-2027-live.png`, `downloads/sbiz-radar-2027-live-consult.png`
- `backend/Code.gs`는 공개 사이트에서 404(`https://ddonghand-hub.github.io/sbiz-radar-2027/backend/Code.gs`), 저장소 파일 목록에도 없음.
- **새 주소 배포·검증(2027-01-01 17:31~17:38 KST)** — https://sajang-radar.web.app : Cloud Shell에서 사이트 파일만 zip으로 올려 첫 배포(5개 파일) → Playwright 라이브 점검 **PASS**(콘솔·페이지 에러 0, `data/grants.json` 200, 카드 12장·매칭 128건, 상담 신청 1건 실제 제출 → 완료 화면 "접수 시각 2027-01-01 17:32:36 KST"·`상담신청` 시트 1행·알림 메일 1통 → 테스트 행 clear·메일 trash). 스크린샷 `downloads/sbiz-radar-2027-newurl.png`. README.md·firebase.json·`.git`·`.github`·`scripts`·`backend` 모두 404.
- **자동 배포 첫 실행(`workflow_dispatch`, run 53114095109)**: 성공. 커밋 `da074e8`("chore: daily sbiz24 grants update 2027-01-01", 17:37:39 KST) → 배포 스텝 `found 60 files`(체크아웃에 `.git`·`.github`가 포함되어 `**/.*`만으로는 부족했음) → `firebase.json` ignore를 `**/.*/**`·`.git/**`·`.github/**`로 보강 후 재실행에서 5개 파일만 배포 확인. 새 주소 `data/grants.json`의 `meta.generatedAt` = `2027-01-01T17:37:38+09:00`(GitHub Pages와 동일) 확인.

### 남은 일 · 주의

- `INGEST_TOKEN`·`RADAR_INGEST_TOKEN` 회전이 필요해지면 Apps Script 스크립트 속성과 GitHub Secret을 **같은 값으로 함께** 바꿔야 합니다.
- GitHub Actions 로그·저장소는 공개이므로 Secret 값은 로그에 찍히지 않도록 스크립트가 토큰을 출력하지 않습니다.
- 소상공인24 접속이 구글 서버에서 열리면 `dailyRefresh()` 트리거를 켜는 것으로 백업 경로를 쓸 수 있지만, 현재는 GitHub Actions 단일 경로입니다.
