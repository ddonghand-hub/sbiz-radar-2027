/* ==========================================================================
   사장님 지원금 레이더 — app.js
   데이터: data/grants.json (http) 또는 data/grants.js의 window.__GRANTS__ (file://)
   ========================================================================== */
(function () {
  'use strict';

  var REGIONS = ['전체', '서울', '경기', '인천', '부산', '대구', '대전', '울산', '세종',
                 '강원', '충북', '충남', '전북', '전남광주', '경북', '경남', '제주'];
  var CATEGORIES = ['전체', '금융/대출', '보조금/바우처', '기술/AI', '고용/보험', '폐업/재기', '기타'];
  var TARGETS = ['전체', '소상공인·자영업', '중소기업·창업', '기타·기관'];
  var DEFAULT_TARGET = '소상공인·자영업';
  var STATUS_LABEL = { open: '접수 중', upcoming: '접수 예정', all: '전체 상태' };
  var PAGE_SIZE = 12;
  var LS_SAVED = 'sbizRadar.saved.v1';
  var LS_NOTIFY = 'sbizRadar.notify.v1';
  var LS_CONSULT = 'sbizRadar.consult.v1';

  /* 백엔드: Google Apps Script 웹 앱(배포 URL). 이 상수 한 곳만 바꾸면 된다. */
  var API_ENDPOINT = 'https://script.google.com/macros/s/AKfycbwMsPlFCLm5HqTBwuwl3D2p20CQ6qf8na094RNXUxgnU0T-7lFGIwKyarTnqkFMKPgpkQ/exec';
  var API_TIMEOUT_MS = 15000;

  var state = {
    status: 'open',
    target: DEFAULT_TARGET,
    region: '전체',
    category: '전체',
    query: '',
    sort: 'deadline',
    savedOnly: false,
    limit: PAGE_SIZE
  };

  var DATA = null;
  var META = {};
  var enriched = [];       // [{ g, st, hay }]
  var saved = new Set();
  var today = '';
  var lastFocus = null;
  var toastTimer = null;
  var searchTimer = null;
  var currentDetailId = null;

  /* ---------- DOM ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var el = {};

  document.addEventListener('DOMContentLoaded', init);

  function cacheDom() {
    [
      'dataStamp', 'matchCount', 'matchCondition', 'statUrgent', 'statGrant', 'statLoan',
      'openNotify', 'searchInput', 'searchClear', 'todayLabel', 'statusSeg', 'targetChips',
      'targetPick', 'regionChips',
      'categoryChips', 'regionPick', 'categoryPick', 'activeFilterSummary', 'resetFilters',
      'resultCount', 'sortSelect', 'savedBanner', 'cardList', 'emptyState', 'emptyTitle',
      'emptyDesc', 'emptyReset', 'loadMore', 'footerMeta', 'savedToggle', 'savedCount',
      'backdrop', 'detailSheet', 'sheetBadges', 'sheetTitle', 'sheetOrg', 'sheetBody',
      'sheetActions', 'sheetClose', 'sheetScroll', 'notifyModal', 'notifyClose',
      'notifyFormWrap', 'notifyForm', 'notifyEmail', 'notifyIndustry', 'notifyRegion',
      'notifyCategory', 'emailError', 'subsList', 'notifyDone', 'doneSummary', 'notifyAgain',
      'notifyFinish', 'toast', 'notifySubmit', 'notifyDoneTitle', 'notifyDoneNoteTitle', 'notifyDoneNote',
      'openConsult', 'consultModal', 'consultClose', 'consultFormWrap', 'consultForm',
      'consultName', 'consultPhone', 'consultIndustry', 'consultRegion', 'consultCategory',
      'consultMessage', 'consultConsent', 'consultNameError', 'consultPhoneError',
      'consultConsentError', 'consultFormError', 'consultSubmit', 'consultDone',
      'consultDoneSummary', 'consultFinish'
    ].forEach(function (id) { el[id] = $(id); });
  }

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function kstToday() {
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    var get = function (t) { return parts.filter(function (p) { return p.type === t; })[0].value; };
    return get('year') + '-' + get('month') + '-' + get('day');
  }

  function toUtc(dateStr) {
    var p = dateStr.split('-').map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2]);
  }

  function dayDiff(fromStr, toStr) {
    return Math.round((toUtc(toStr) - toUtc(fromStr)) / 86400000);
  }

  function dotDate(str) { return (str || '').replace(/-/g, '.'); }

  function shortDate(str) {
    if (!str) return '';
    var p = str.split('-');
    return Number(p[1]) + '월 ' + Number(p[2]) + '일';
  }

  function rollingLabel(periodText) {
    var t = String(periodText || '').trim();
    if (t.indexOf('상시') >= 0 || t.indexOf('수시') >= 0 || t.indexOf('연중') >= 0) return '상시';
    if (t.indexOf('소진') >= 0) return '소진시';
    if (t.indexOf('완료') >= 0 || t.indexOf('마감') >= 0) return '마감시';
    if (t.indexOf('문의') >= 0) return '기관문의';
    if (t.indexOf('종료') >= 0) return '종료시';
    if (t.indexOf('선착순') >= 0) return '선착순';
    if (t.indexOf('추후') >= 0) return '추후 공지';
    if (t.indexOf('상이') >= 0) return '회차별 상이';
    return '상시';
  }

  function loadLS(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
  }

  function saveLS(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode 등 */ }
  }

  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2200);
  }

  /* ---------- 백엔드 연결 (Apps Script 웹 앱) ---------- */
  /* CORS preflight를 피하려고 text/plain으로 JSON 문자열을 보낸다. 서버는 헤더와 무관하게 JSON.parse. */
  function apiPost(payload) {
    if (!API_ENDPOINT || API_ENDPOINT.indexOf('/macros/s/') < 0 || API_ENDPOINT.indexOf('__') >= 0) {
      return Promise.reject(new Error('endpoint-not-configured'));
    }
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, API_TIMEOUT_MS) : null;
    function clearTimer() { if (timer) clearTimeout(timer); }
    return fetch(API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (data) {
      clearTimer();
      if (!data || data.ok !== true) throw new Error((data && data.error) || 'server-error');
      return data;
    }, function (err) {
      clearTimer();
      throw err;
    });
  }

  function pageInfo() {
    var page = '';
    try { page = String(location.href || '').slice(0, 300); } catch (e) {}
    var utm = '';
    try { utm = String(location.search || '').slice(0, 200); } catch (e2) {}
    return { page: page, utm: utm };
  }

  function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = busyText || '보내는 중…';
      btn.disabled = true;
    } else {
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
      btn.disabled = false;
    }
  }

  /* ---------- 데이터 로드 ---------- */
  function loadData() {
    if (location.protocol !== 'file:') {
      return fetch('data/grants.json', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .catch(function () {
          if (window.__GRANTS__) return window.__GRANTS__;
          throw new Error('데이터를 불러오지 못했습니다.');
        });
    }
    if (window.__GRANTS__) return Promise.resolve(window.__GRANTS__);
    return Promise.reject(new Error('데이터를 불러오지 못했습니다.'));
  }

  /*
   * 접수 상태는 소상공인24가 내려준 공식 상태값(aplyPsbltySe)을 우선 따르고,
   * D-day와 마감 임박 여부는 접수 마감일(closeDate)로 오늘(KST) 기준 계산합니다.
   *  - 신청가능/기관문의 → 접수 중  (단, 마감일이 지났으면 마감)
   *  - 신청예정 → 접수 예정
   *  - 신청마감 → 마감
   */
  function computeStatus(g) {
    var t = today;
    var raw = g.statusRaw;
    var toClose = g.closeDate ? dayDiff(t, g.closeDate) : null;

    if (raw === '신청마감' || (toClose !== null && toClose < 0)) {
      return { key: 'closed', dday: null, label: '마감', urgent: false };
    }
    if (raw === '신청예정') {
      var label = '접수 예정';
      if (g.openDate && g.openDate > t) {
        var dOpen = dayDiff(t, g.openDate);
        label = dOpen === 1 ? '내일 시작' : shortDate(g.openDate) + ' 시작';
      }
      return { key: 'upcoming', dday: null, label: label, urgent: false };
    }
    if (toClose !== null) {
      return { key: 'open', dday: toClose, label: toClose === 0 ? '오늘 마감' : 'D-' + toClose, urgent: toClose <= 7 };
    }
    return { key: 'open', dday: null, label: rollingLabel(g.periodText), urgent: false };
  }

  function buildHay(g) {
    return [
      g.title, g.org, g.target, g.targetDetail, g.category, g.fundingLabel,
      g.supportField, g.supportType, g.regionText, (g.keywords || []).join(' ')
    ].join(' ').toLowerCase();
  }

  /* ---------- 필터/정렬 ---------- */
  function isDefaultFilters() {
    return state.status === 'open' && state.target === DEFAULT_TARGET && state.region === '전체' &&
      state.category === '전체' && state.query === '' && !state.savedOnly;
  }

  function filtered() {
    var list;
    if (state.savedOnly) {
      list = enriched.filter(function (e) { return saved.has(e.g.id); });
      return sortList(list);
    }
    var tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    list = enriched.filter(function (e) {
      var g = e.g;
      if (state.status !== 'all' && e.st.key !== state.status) return false;
      if (state.target !== '전체' && g.targetGroup !== state.target) return false;
      if (state.region !== '전체') {
        var inRegion = g.region.indexOf('전국') >= 0 || g.region.indexOf(state.region) >= 0;
        if (!inRegion) return false;
      }
      if (state.category !== '전체' && g.category !== state.category) return false;
      if (tokens.length) {
        for (var i = 0; i < tokens.length; i++) {
          if (e.hay.indexOf(tokens[i]) < 0) return false;
        }
      }
      return true;
    });
    return sortList(list);
  }

  function sortList(list) {
    var rank = { open: 0, upcoming: 1, closed: 2 };
    var arr = list.slice();
    if (state.sort === 'latest') {
      return arr.sort(function (a, b) {
        return String(b.g.registeredAt || '').localeCompare(String(a.g.registeredAt || ''));
      });
    }
    return arr.sort(function (a, b) {
      var ra = rank[a.st.key], rb = rank[b.st.key];
      if (ra !== rb) return ra - rb;
      if (a.st.key === 'open') {
        var ca = a.g.closeDate || '9999-12-31', cb = b.g.closeDate || '9999-12-31';
        if (ca !== cb) return ca < cb ? -1 : 1;
        return String(b.g.registeredAt || '').localeCompare(String(a.g.registeredAt || ''));
      }
      if (a.st.key === 'upcoming') {
        var oa = a.g.openDate || '9999-12-31', ob = b.g.openDate || '9999-12-31';
        if (oa !== ob) return oa < ob ? -1 : 1;
        return String(b.g.registeredAt || '').localeCompare(String(a.g.registeredAt || ''));
      }
      var xa = a.g.closeDate || '', xb = b.g.closeDate || '';
      if (xa !== xb) return xa > xb ? -1 : 1;
      return 0;
    });
  }

  /* ---------- 그리기: 필터 칩 ---------- */
  function renderChipRow(container, items, current, onPick) {
    container.innerHTML = items.map(function (item) {
      var on = item === current;
      return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-value="' + esc(item) +
        '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(item) + '</button>';
    }).join('');
    container.querySelectorAll('.chip').forEach(function (btn) {
      btn.addEventListener('click', function () { onPick(btn.dataset.value); });
    });
    var active = container.querySelector('.chip.on');
    if (active && container.scrollWidth > container.clientWidth) {
      var target = active.offsetLeft - container.clientWidth / 2 + active.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }
  }

  function renderChips() {
    renderChipRow(el.targetChips, TARGETS, state.target, function (v) {
      state.savedOnly = false; state.target = v; state.limit = PAGE_SIZE; render();
    });
    renderChipRow(el.regionChips, REGIONS, state.region, function (v) {
      state.savedOnly = false; state.region = v; state.limit = PAGE_SIZE; render();
    });
    renderChipRow(el.categoryChips, CATEGORIES, state.category, function (v) {
      state.savedOnly = false; state.category = v; state.limit = PAGE_SIZE; render();
    });
  }

  /* ---------- 그리기: 카드 ---------- */
  function ddClass(st) {
    if (st.key === 'closed') return 'dd-closed';
    if (st.key === 'upcoming') return 'dd-upcoming';
    if (st.urgent) return 'dd-urgent';
    if (st.dday === null) return 'dd-rolling';
    return 'dd-open';
  }

  function fundingTag(g) {
    if (g.funding === 'loan') return '<span class="tag tag-loan" title="자동 분류(참고용)">융자·대출</span>';
    if (g.funding === 'guarantee') return '<span class="tag tag-guarantee" title="자동 분류(참고용)">보증</span>';
    return '<span class="tag tag-grant" title="자동 분류(참고용)">상환 불필요</span>';
  }

  function cardHtml(e) {
    var g = e.g, st = e.st;
    var isSaved = saved.has(g.id);
    var period = g.periodText || '기간 미표기';
    var targetTxt = g.targetDetail && g.targetDetail !== g.target ? (g.target + ' · ' + g.targetDetail) : g.target;

    return '' +
      '<article class="card" data-id="' + esc(g.id) + '">' +
        '<button type="button" class="card-main" aria-label="' + esc(g.title) + ' 상세 보기">' +
          '<div class="card-top">' +
            '<span class="dd-badge ' + ddClass(st) + '">' + esc(st.label) + '</span>' +
            '<span class="tag tag-cat">' + esc(g.category) + '</span>' +
            fundingTag(g) +
          '</div>' +
          '<h3 class="card-title">' + esc(g.title) + '</h3>' +
          '<p class="card-org">' + esc(g.org) +
            (targetTxt ? '<span class="org-dot">·</span><span class="org-target">' + esc(targetTxt) + '</span>' : '') +
          '</p>' +
          '<div class="card-meta">' +
            '<div class="meta-row">' + ICON.calendar + '<span>' + esc(period) + '</span></div>' +
            '<div class="meta-row">' + ICON.pin + '<span>' + esc(g.regionText) + ' · ' + esc(g.source) + '</span></div>' +
          '</div>' +
        '</button>' +
        '<button type="button" class="save-btn' + (isSaved ? ' on' : '') + '" data-save="' + esc(g.id) +
          '" aria-label="' + (isSaved ? '관심 공고에서 빼기' : '관심 공고 저장') + '" aria-pressed="' + (isSaved ? 'true' : 'false') + '">' +
          ICON.bookmark +
        '</button>' +
      '</article>';
  }

  var ICON = {
    bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 4.2A1.7 1.7 0 0 1 8.2 2.5h7.6a1.7 1.7 0 0 1 1.7 1.7V21l-5.5-3.3L6.5 21V4.2z"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.6"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V5A1.5 1.5 0 0 1 7.5 3.5z"/><path d="M14 3.5V8h4.5"/><path d="M9 12.5h6M9 16h4.5"/></svg>'
  };

  /* ---------- 그리기: 전체 ---------- */
  function render() {
    var list = filtered();
    var total = list.length;
    var shown = list.slice(0, state.limit);

    // 요약 카드 통계
    var urgent = 0, grantCnt = 0, loanCnt = 0;
    list.forEach(function (e) {
      if (e.st.key === 'open' && e.st.urgent) urgent++;
      if (e.g.funding === 'grant') grantCnt++; else loanCnt++;
    });
    el.matchCount.textContent = total.toLocaleString('ko-KR');
    el.statUrgent.textContent = urgent.toLocaleString('ko-KR');
    el.statGrant.textContent = grantCnt.toLocaleString('ko-KR');
    el.statLoan.textContent = loanCnt.toLocaleString('ko-KR');

    var condParts = [];
    if (state.savedOnly) {
      condParts.push('관심 공고');
    } else {
      condParts.push(state.target === '전체' ? '전체 대상' : state.target);
      condParts.push(state.region === '전체' ? '전국' : state.region);
      condParts.push(state.category === '전체' ? '전체 분야' : state.category);
      condParts.push(STATUS_LABEL[state.status]);
      if (state.query) condParts.push('"' + state.query + '"');
    }
    el.matchCondition.textContent = condParts.join(' · ');

    // 필터 상태 표시
    el.targetPick.textContent = state.target;
    el.regionPick.textContent = state.region;
    el.categoryPick.textContent = state.category;
    el.savedBanner.hidden = !state.savedOnly;
    el.savedToggle.classList.toggle('on', state.savedOnly);
    el.savedToggle.setAttribute('aria-pressed', state.savedOnly ? 'true' : 'false');

    if (state.savedOnly) {
      el.activeFilterSummary.innerHTML = '저장한 관심 공고 <b>' + total + '건</b>';
    } else if (isDefaultFilters()) {
      el.activeFilterSummary.innerHTML = '전체 <b>' + grantsCount() + '건</b> 수집 · ' + esc(DEFAULT_TARGET) + ' 접수 중 <b>' + total + '건</b>';
    } else {
      el.activeFilterSummary.innerHTML = '조건에 맞는 공고 <b>' + total + '건</b> / 전체 ' + grantsCount() + '건';
    }
    el.resetFilters.hidden = isDefaultFilters();

    // 리스트
    el.resultCount.textContent = total.toLocaleString('ko-KR');
    el.cardList.innerHTML = shown.map(cardHtml).join('');
    el.cardList.hidden = total === 0;

    // 더 보기
    var remain = total - shown.length;
    if (remain > 0) {
      el.loadMore.hidden = false;
      el.loadMore.textContent = '공고 더 보기 (' + remain.toLocaleString('ko-KR') + '건 남음)';
    } else {
      el.loadMore.hidden = true;
    }

    // 빈 상태
    if (total === 0) {
      el.emptyState.hidden = false;
      if (state.savedOnly) {
        el.emptyTitle.textContent = '저장한 관심 공고가 없어요';
        el.emptyDesc.textContent = saved.size === 0
          ? '공고 카드 오른쪽의 북마크를 누르면 여기에 모아볼 수 있어요.'
          : '관심 공고가 없습니다.';
        el.emptyReset.textContent = '전체 공고 보기';
      } else if (state.query) {
        el.emptyTitle.textContent = '검색 결과가 없어요';
        el.emptyDesc.textContent = '"' + state.query + '"에 맞는 공고를 찾지 못했어요. 검색어를 줄이거나 다른 표현으로 찾아보세요.';
        el.emptyReset.textContent = '검색어 지우기';
      } else {
        el.emptyTitle.textContent = '조건에 맞는 공고가 없어요';
        el.emptyDesc.textContent = '지역이나 분야를 넓히거나 상태를 "전체"로 바꿔보세요.';
        el.emptyReset.textContent = '조건 초기화';
      }
    } else {
      el.emptyState.hidden = true;
    }

    el.savedCount.textContent = saved.size;
  }

  function grantsCount() { return enriched.length; }

  /* ---------- 관심 공고 ---------- */
  function toggleSave(id, fromDetail) {
    if (!id) return;
    var on;
    if (saved.has(id)) { saved.delete(id); on = false; }
    else { saved.add(id); on = true; }
    saveLS(LS_SAVED, Array.from(saved));

    // 카드의 저장 버튼 갱신
    document.querySelectorAll('.save-btn[data-save="' + cssEsc(id) + '"]').forEach(function (b) {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', on ? '관심 공고에서 빼기' : '관심 공고 저장');
    });
    el.savedCount.textContent = saved.size;

    if (fromDetail === true && currentDetailId === id) {
      var btn = document.getElementById('sheetSaveBtn');
      if (btn) {
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.innerHTML = ICON.bookmark + '<span>' + (on ? '관심 공고 저장됨' : '관심 공고 저장') + '</span>';
      }
    }

    toast(on ? '관심 공고에 저장했어요' : '관심 공고에서 뺐어요');

    if (state.savedOnly) render();
  }

  function cssEsc(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /* ---------- 상세 바텀시트 ---------- */
  function periodDisplay(g) {
    if (g.openDate && g.closeDate) {
      var f = g.openDate + (g.openTime && g.openTime !== '00:00' ? ' ' + g.openTime : '');
      var t = g.closeDate + (g.closeTime && g.closeTime !== '00:00' ? ' ' + g.closeTime : '');
      return f + ' ~ ' + t;
    }
    return g.periodText || '기간 미표기';
  }

  function infoRow(label, valueHtml) {
    if (!valueHtml) return '';
    return '<div class="info-row"><dt>' + esc(label) + '</dt><dd>' + valueHtml + '</dd></div>';
  }

  function openDetail(id) {
    var e = enriched.filter(function (x) { return x.g.id === id; })[0];
    if (!e) return;
    var g = e.g, st = e.st;
    currentDetailId = id;
    lastFocus = document.activeElement;

    el.sheetBadges.innerHTML =
      '<span class="dd-badge ' + ddClass(st) + '">' + esc(st.label) + '</span>' +
      '<span class="tag tag-cat">' + esc(g.category) + '</span>' +
      fundingTag(g) +
      '<span class="tag tag-cat">' + esc(g.source) + '</span>';
    el.sheetTitle.textContent = g.title;
    el.sheetOrg.textContent = g.org;

    // 기본 정보
    var targetTxt = esc(g.target || '공고문 참고') +
      (g.targetDetail && g.targetDetail !== g.target ? ' <span style="font-weight:500;color:#667085">(' + esc(g.targetDetail) + ')</span>' : '');
    var rows = '';
    rows += infoRow('접수기간', esc(periodDisplay(g)));
    rows += infoRow('지원대상', targetTxt);
    rows += infoRow('지역', esc(g.regionText));
    rows += infoRow('지원형태', esc(g.fundingLabel) + ' <span style="font-weight:500;color:#8A94A6;font-size:11.5px">자동 분류(참고)</span>');
    rows += infoRow('분야', esc(g.category));
    if (g.supportType) rows += infoRow('지원사업유형', esc(g.supportType));
    if (g.supportField) rows += infoRow('지원분야', esc(g.supportField));
    if (g.performer) rows += infoRow('수행·취급기관', esc(g.performer));
    if (g.contact) rows += infoRow('문의처', esc(g.contact));
    if (g.applyMethod) rows += infoRow('신청방법', esc(g.applyMethod));
    if (g.registeredAt) rows += infoRow('공고등록', esc(dotDate(g.registeredAt.slice(0, 10))));

    var bodyHtml = '<dl class="info-card">' + rows + '</dl>';

    // 대출 상품 상세
    if (g.loan) {
      var L = g.loan;
      var items = [];
      if (L.rate) items.push(['금리', L.rate + '%' + (L.rateType ? ' (' + L.rateType + ')' : '')]);
      if (L.limit) items.push(['최대한도', L.limit + '만원']);
      if (L.term) items.push(['대출기간', L.term]);
      if (L.repay) items.push(['상환방법', L.repay]);
      if (L.operation) items.push(['운영기한', L.operation]);
      if (L.target) items.push(['대출대상', L.target]);
      if (L.fee && L.fee !== '-') items.push(['중도상환수수료', L.fee]);
      var loanHtml = items.map(function (it) {
        return '<div class="loan-item"><span class="loan-label">' + esc(it[0]) + '</span><span class="loan-value">' + esc(it[1]) + '</span></div>';
      }).join('');
      if (L.condition) {
        loanHtml += '<div class="loan-item wide"><span class="loan-label">지원대상 상세조건</span><span class="loan-value">' + esc(L.condition) + '</span></div>';
      }
      bodyHtml += '<div class="loan-grid">' + loanHtml + '</div>';
    }

    // 요약
    if (g.summary) {
      var long = g.summary.length > 260;
      bodyHtml += '<div class="summary-card">' +
        '<p class="summary-title">' + ICON.doc + '공고 내용 요약</p>' +
        '<p class="summary-text' + (long ? ' clamped' : '') + '" id="summaryText">' + esc(g.summary) + '</p>' +
        (long ? '<button type="button" class="summary-toggle" id="summaryToggle">전체 내용 보기</button>' : '') +
        '</div>';
    } else {
      bodyHtml += '<div class="summary-card"><p class="summary-title">' + ICON.doc + '공고 내용</p>' +
        '<p class="summary-text">이 공고의 상세 본문은 원문 공고에서 확인해 주세요.</p></div>';
    }

    el.sheetBody.innerHTML = bodyHtml;

    // 요약 펼치기
    var toggle = document.getElementById('summaryToggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var stEl = document.getElementById('summaryText');
        var clamped = stEl.classList.toggle('clamped');
        toggle.textContent = clamped ? '전체 내용 보기' : '접기';
      });
    }

    // 버튼
    var acts = '';
    acts += '<a class="btn-primary" href="' + esc(g.detailUrl) + '" target="_blank" rel="noopener noreferrer">' + ICON.ext + '<span>소상공인24에서 원문 공고 보기</span></a>';
    if (g.originalUrl) {
      acts += '<a class="btn-secondary" href="' + esc(g.originalUrl) + '" target="_blank" rel="noopener noreferrer">' + ICON.ext + '<span>기업마당 원문 공고 보기</span></a>';
    }
    if (g.applyUrl) {
      acts += '<a class="btn-secondary" href="' + esc(g.applyUrl) + '" target="_blank" rel="noopener noreferrer">' + ICON.ext + '<span>신청 페이지 바로가기</span></a>';
    }
    if (g.relatedUrl) {
      acts += '<a class="btn-secondary" href="' + esc(g.relatedUrl) + '" target="_blank" rel="noopener noreferrer">' + ICON.ext + '<span>관련 사이트 바로가기</span></a>';
    }
    var isSaved = saved.has(g.id);
    acts += '<button type="button" class="btn-save' + (isSaved ? ' on' : '') + '" id="sheetSaveBtn" aria-pressed="' + (isSaved ? 'true' : 'false') + '">' +
      ICON.bookmark + '<span>' + (isSaved ? '관심 공고 저장됨' : '관심 공고 저장') + '</span></button>';
    el.sheetActions.innerHTML = acts;

    document.getElementById('sheetSaveBtn').addEventListener('click', function () {
      toggleSave(g.id, true);
    });

    el.sheetScroll.scrollTop = 0;
    el.backdrop.hidden = false;
    el.detailSheet.hidden = false;
    document.body.classList.add('lock');
    el.sheetClose.focus({ preventScroll: true });
  }

  function closeDetail() {
    el.detailSheet.hidden = true;
    currentDetailId = null;
    maybeUnlock();
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus({ preventScroll: true });
  }

  /* ---------- 알림 신청 모달 ---------- */
  function openNotify() {
    lastFocus = document.activeElement;
    el.notifyDone.hidden = true;
    el.notifyFormWrap.hidden = false;
    el.emailError.hidden = true;
    el.notifyEmail.classList.remove('invalid');

    // 현재 필터를 기본값으로 채움
    if (!el.notifyRegion.dataset.ready) {
      el.notifyRegion.innerHTML = REGIONS.map(function (r) {
        return '<option value="' + esc(r) + '">' + esc(r === '전체' ? '전 지역' : r) + '</option>';
      }).join('');
      el.notifyCategory.innerHTML = CATEGORIES.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c === '전체' ? '전체 분야' : c) + '</option>';
      }).join('');
      el.notifyRegion.dataset.ready = '1';
    }
    el.notifyRegion.value = REGIONS.indexOf(state.region) >= 0 ? state.region : '전체';
    el.notifyCategory.value = CATEGORIES.indexOf(state.category) >= 0 ? state.category : '전체';

    var subs = loadLS(LS_NOTIFY, []);
    if (Array.isArray(subs) && subs.length) {
      el.notifyEmail.value = subs[subs.length - 1].email || '';
      el.notifyIndustry.value = subs[subs.length - 1].industry || '';
      renderSubs(subs);
    } else {
      el.subsList.hidden = true;
      el.subsList.innerHTML = '';
    }

    el.backdrop.hidden = false;
    el.notifyModal.hidden = false;
    document.body.classList.add('lock');
    el.notifyEmail.focus({ preventScroll: true });
  }

  function renderSubs(subs) {
    el.subsList.hidden = false;
    var html = '<p class="subs-title">이 기기에 저장된 알림 신청 ' + subs.length + '건</p>';
    subs.forEach(function (s, idx) {
      var cond = [s.region === '전체' ? '전 지역' : s.region, s.category === '전체' ? '전체 분야' : s.category];
      if (s.industry) cond.push(s.industry);
      html += '<div class="sub-item"><span><b>' + esc(s.email) + '</b><br>' + esc(cond.join(' · ')) + '</span>' +
        '<button type="button" data-sub-del="' + idx + '">삭제</button></div>';
    });
    el.subsList.innerHTML = html;
    el.subsList.querySelectorAll('[data-sub-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var subsNow = loadLS(LS_NOTIFY, []);
        subsNow.splice(Number(b.dataset.subDel), 1);
        saveLS(LS_NOTIFY, subsNow);
        if (subsNow.length) renderSubs(subsNow); else { el.subsList.hidden = true; el.subsList.innerHTML = ''; }
        toast('알림 신청을 삭제했어요');
      });
    });
  }

  var notifyBusy = false;
  var notifyLastOk = false;

  function submitNotify(ev) {
    ev.preventDefault();
    if (notifyBusy) return;
    var email = el.notifyEmail.value.trim();
    var ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
    el.emailError.hidden = ok;
    el.notifyEmail.classList.toggle('invalid', !ok);
    if (!ok) { el.notifyEmail.focus(); return; }

    var sub = {
      email: email,
      industry: el.notifyIndustry.value.trim(),
      region: el.notifyRegion.value,
      category: el.notifyCategory.value,
      createdAt: new Date().toISOString()
    };

    notifyBusy = true;
    setBusy(el.notifySubmit, true, '신청 중…');

    var info = pageInfo();
    apiPost({
      action: 'subscribe',
      email: sub.email,
      industry: sub.industry,
      region: sub.region,
      category: sub.category,
      page: info.page,
      utm: info.utm
    }).then(function () {
      sub.status = 'sent';
      saveNotifyLocal(sub);
      notifyLastOk = true;
      showNotifyDone(sub, true);
    }, function () {
      sub.status = 'saved-locally';
      saveNotifyLocal(sub);
      notifyLastOk = false;
      showNotifyDone(sub, false);
    }).then(function () {
      notifyBusy = false;
      setBusy(el.notifySubmit, false);
    });
  }

  function saveNotifyLocal(sub) {
    var subs = loadLS(LS_NOTIFY, []);
    if (!Array.isArray(subs)) subs = [];
    subs.push(sub);
    saveLS(LS_NOTIFY, subs);
  }

  function showNotifyDone(sub, sent) {
    el.notifyFormWrap.hidden = true;
    el.notifyDone.hidden = false;
    var cond = [sub.region === '전체' ? '전 지역' : sub.region, sub.category === '전체' ? '전체 분야' : sub.category];
    if (sub.industry) cond.push('업종 ' + sub.industry);
    el.doneSummary.textContent = sub.email + '\n' + cond.join(' · ');

    if (sent) {
      el.notifyDoneTitle.textContent = '알림 신청이 접수되었습니다';
      el.notifyDoneNoteTitle.textContent = '새 공고가 올라오면 이메일로 알려드려요';
      el.notifyDoneNote.innerHTML = '신청하신 조건에 맞는 새 공고가 확인되면 <b>신청하신 이메일</b>로 안내 메일을 보내드려요. 신청 내용은 오지웅 님의 구글 스프레드시트(알림신청)에 저장됩니다.';
    } else {
      el.notifyDoneTitle.textContent = '이 기기에만 저장됐어요';
      el.notifyDoneNoteTitle.textContent = '지금은 서버에 연결되지 않았어요';
      el.notifyDoneNote.innerHTML = '신청 내용이 서버로 전송되지 않아 <b>이 기기에만</b> 저장됐어요. 잠시 후 다시 시도해 주세요.';
    }
    el.notifyFinish.focus({ preventScroll: true });
  }

  function closeNotify() {
    el.notifyModal.hidden = true;
    maybeUnlock();
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus({ preventScroll: true });
  }

  function maybeUnlock() {
    if (el.detailSheet.hidden && el.notifyModal.hidden && el.consultModal.hidden) {
      el.backdrop.hidden = true;
      document.body.classList.remove('lock');
    }
  }

  /* ---------- 무료 상담 신청 모달 ---------- */
  var INTEREST_DEFAULT = '정부지원금 신청 도움';

  function interestBoxes() {
    if (!el.consultForm) return [];
    return Array.prototype.slice.call(el.consultForm.querySelectorAll('input[name="interestItem"]'));
  }

  /* '관심 있는 것' 체크값 → 배열. 아무것도 안 고르면 기본 '정부지원금 신청 도움' */
  function getConsultInterests() {
    var picked = [];
    interestBoxes().forEach(function (cb) {
      if (cb.checked && picked.indexOf(cb.value) < 0) picked.push(cb.value);
    });
    if (!picked.length) picked.push(INTEREST_DEFAULT);
    return picked;
  }

  function resetConsultInterests() {
    interestBoxes().forEach(function (cb) { cb.checked = false; });
  }

  function openConsult() {
    lastFocus = document.activeElement;
    el.consultDone.hidden = true;
    el.consultFormWrap.hidden = false;
    clearConsultErrors();
    resetConsultInterests();

    if (!el.consultRegion.dataset.ready) {
      el.consultRegion.innerHTML = REGIONS.map(function (r) {
        return '<option value="' + esc(r) + '">' + esc(r === '전체' ? '전 지역' : r) + '</option>';
      }).join('');
      el.consultCategory.innerHTML = CATEGORIES.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c === '전체' ? '전체 분야' : c) + '</option>';
      }).join('');
      el.consultRegion.dataset.ready = '1';
    }
    el.consultRegion.value = REGIONS.indexOf(state.region) >= 0 ? state.region : '전체';
    el.consultCategory.value = CATEGORIES.indexOf(state.category) >= 0 ? state.category : '전체';

    var draft = loadLS(LS_CONSULT, null);
    if (draft && typeof draft === 'object') {
      if (!el.consultName.value) el.consultName.value = draft.name || '';
      if (!el.consultPhone.value) el.consultPhone.value = draft.phone || '';
      if (!el.consultIndustry.value) el.consultIndustry.value = draft.industry || '';
    }

    el.backdrop.hidden = false;
    el.consultModal.hidden = false;
    document.body.classList.add('lock');
    el.consultName.focus({ preventScroll: true });
  }

  function closeConsult() {
    el.consultModal.hidden = true;
    maybeUnlock();
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus({ preventScroll: true });
  }

  function clearConsultErrors() {
    el.consultNameError.hidden = true;
    el.consultPhoneError.hidden = true;
    el.consultConsentError.hidden = true;
    el.consultFormError.hidden = true;
    el.consultFormError.textContent = '';
    el.consultName.classList.remove('invalid');
    el.consultPhone.classList.remove('invalid');
  }

  var consultBusy = false;

  function submitConsult(ev) {
    ev.preventDefault();
    if (consultBusy) return;
    clearConsultErrors();

    var name = el.consultName.value.trim();
    var phoneRaw = el.consultPhone.value.trim();
    var phoneDigits = phoneRaw.replace(/[^0-9]/g, '');
    var phoneOk = /^01[016789][0-9]{7,8}$/.test(phoneDigits);
    var consent = !!el.consultConsent.checked;

    var firstBad = null;
    if (!name) {
      el.consultNameError.hidden = false;
      el.consultName.classList.add('invalid');
      firstBad = firstBad || el.consultName;
    }
    if (!phoneOk) {
      el.consultPhoneError.hidden = false;
      el.consultPhone.classList.add('invalid');
      firstBad = firstBad || el.consultPhone;
    }
    if (!consent) {
      el.consultConsentError.hidden = false;
      firstBad = firstBad || el.consultConsent;
    }
    if (firstBad) { firstBad.focus({ preventScroll: true }); return; }

    var interests = getConsultInterests();
    var payload = {
      action: 'consult',
      name: name,
      phone: phoneRaw,
      industry: el.consultIndustry.value.trim(),
      region: el.consultRegion.value,
      category: el.consultCategory.value,
      interest: interests.join(', '),
      message: el.consultMessage.value.trim(),
      consent: true
    };
    var info = pageInfo();
    payload.page = info.page;
    payload.utm = info.utm;

    saveLS(LS_CONSULT, { name: name, phone: phoneRaw, industry: payload.industry });

    consultBusy = true;
    setBusy(el.consultSubmit, true, '신청 중…');
    apiPost(payload).then(function (res) {
      el.consultFormWrap.hidden = true;
      el.consultDone.hidden = false;
      var cond = [payload.region === '전체' ? '전 지역' : payload.region,
                  payload.category === '전체' ? '전체 분야' : payload.category];
      if (payload.industry) cond.push('업종 ' + payload.industry);
      el.consultDoneSummary.textContent = payload.name + ' 님 · ' + phoneRaw + '\n' + cond.join(' · ') +
        '\n관심 항목: ' + payload.interest +
        (res && res.receivedAt ? '\n접수 시각 ' + res.receivedAt + ' KST' : '');
      el.consultFinish.focus({ preventScroll: true });
    }, function () {
      el.consultFormError.textContent = '지금은 신청을 서버로 보내지 못했어요. 잠시 후 다시 시도해 주세요.';
      el.consultFormError.hidden = false;
    }).then(function () {
      consultBusy = false;
      setBusy(el.consultSubmit, false);
    });
  }

  /* ---------- 이벤트 ---------- */
  function bindEvents() {
    el.statusSeg.querySelectorAll('button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.savedOnly = false;
        state.status = btn.dataset.status;
        state.limit = PAGE_SIZE;
        el.statusSeg.querySelectorAll('button').forEach(function (b) {
          var on = b.dataset.status === state.status;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        render();
      });
    });

    el.searchInput.addEventListener('input', function () {
      var v = el.searchInput.value;
      el.searchClear.hidden = !v;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.savedOnly = false;
        state.query = v.trim();
        state.limit = PAGE_SIZE;
        render();
      }, 120);
    });

    el.searchClear.addEventListener('click', function () {
      el.searchInput.value = '';
      el.searchClear.hidden = true;
      state.query = '';
      state.limit = PAGE_SIZE;
      render();
      el.searchInput.focus();
    });

    el.sortSelect.addEventListener('change', function () {
      state.sort = el.sortSelect.value;
      render();
    });

    el.resetFilters.addEventListener('click', resetAll);
    el.emptyReset.addEventListener('click', function () {
      if (state.savedOnly) {
        state.savedOnly = false;
        state.limit = PAGE_SIZE;
        render();
      } else if (state.query) {
        el.searchInput.value = '';
        el.searchClear.hidden = true;
        state.query = '';
        state.limit = PAGE_SIZE;
        render();
      } else {
        resetAll();
      }
    });

    el.loadMore.addEventListener('click', function () {
      state.limit += PAGE_SIZE;
      render();
    });

    el.cardList.addEventListener('click', function (ev) {
      var saveBtn = ev.target.closest ? ev.target.closest('[data-save]') : null;
      if (saveBtn) {
        toggleSave(saveBtn.dataset.save, false);
        return;
      }
      var main = ev.target.closest ? ev.target.closest('.card-main') : null;
      if (main) {
        var card = main.closest('.card');
        if (card) openDetail(card.dataset.id);
      }
    });

    el.savedToggle.addEventListener('click', function () {
      state.savedOnly = !state.savedOnly;
      state.limit = PAGE_SIZE;
      render();
      if (state.savedOnly && saved.size === 0) {
        toast('아직 저장한 관심 공고가 없어요');
      }
    });

    el.sheetClose.addEventListener('click', closeDetail);
    el.openNotify.addEventListener('click', openNotify);
    el.notifyClose.addEventListener('click', closeNotify);
    el.notifyForm.addEventListener('submit', submitNotify);
    el.notifyAgain.addEventListener('click', function () {
      el.notifyDone.hidden = true;
      el.notifyFormWrap.hidden = false;
      el.notifyIndustry.value = '';
      el.notifyEmail.focus();
      var subs = loadLS(LS_NOTIFY, []);
      if (Array.isArray(subs) && subs.length) renderSubs(subs);
    });
    el.notifyFinish.addEventListener('click', function () {
      closeNotify();
      toast(notifyLastOk ? '알림 신청이 접수되었어요' : '이 기기에만 저장됐어요');
    });

    el.openConsult.addEventListener('click', openConsult);
    el.consultClose.addEventListener('click', closeConsult);
    el.consultForm.addEventListener('submit', submitConsult);
    el.consultFinish.addEventListener('click', function () {
      closeConsult();
      toast('상담 신청이 접수되었어요');
    });
    el.consultConsent.addEventListener('change', function () {
      if (el.consultConsent.checked) el.consultConsentError.hidden = true;
    });

    el.backdrop.addEventListener('click', function () {
      if (!el.detailSheet.hidden) closeDetail();
      if (!el.notifyModal.hidden) closeNotify();
      if (!el.consultModal.hidden) closeConsult();
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (!el.detailSheet.hidden) closeDetail();
        else if (!el.notifyModal.hidden) closeNotify();
        else if (!el.consultModal.hidden) closeConsult();
      }
    });
  }

  function resetAll() {
    state.status = 'open';
    state.target = DEFAULT_TARGET;
    state.region = '전체';
    state.category = '전체';
    state.query = '';
    state.savedOnly = false;
    state.limit = PAGE_SIZE;
    el.searchInput.value = '';
    el.searchClear.hidden = true;
    el.statusSeg.querySelectorAll('button').forEach(function (b) {
      var on = b.dataset.status === 'open';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderChips();
    render();
  }

  /* ---------- 초기화 ---------- */
  function init() {
    cacheDom();
    today = kstToday();
    el.todayLabel.textContent = dotDate(today);

    var savedArr = loadLS(LS_SAVED, []);
    saved = new Set(Array.isArray(savedArr) ? savedArr : []);

    loadData().then(function (data) {
      DATA = data || {};
      META = DATA.meta || {};
      var list = Array.isArray(DATA.grants) ? DATA.grants : [];
      enriched = list.map(function (g) {
        return { g: g, st: computeStatus(g), hay: buildHay(g) };
      });

      // 상단 데이터 스탬프
      var gen = META.generatedAt ? String(META.generatedAt).slice(0, 10) : today;
      el.dataStamp.textContent = '소상공인24 실제 공고 ' + (META.total || list.length).toLocaleString('ko-KR') + '건 · ' + dotDate(gen) + ' 수집';

      // 푸터 메타
      var metaTxt = '데이터 기준 ' + (META.generatedAt ? String(META.generatedAt).slice(0, 16).replace('T', ' ') : dotDate(today)) + ' KST' +
        ' · 상세 정보 ' + (META.enrichedCount || 0) + '/' + (META.total || list.length) + '건' +
        ' · 수집원: 소상공인24 공개 API' +
        (META.sampleData ? ' · 샘플 데이터 포함' : ' · 샘플 데이터 없음(실제 공고)');
      el.footerMeta.textContent = metaTxt;

      renderChips();
      bindEvents();
      render();
    }).catch(function (err) {
      el.dataStamp.textContent = '공고 데이터를 불러오지 못했습니다';
      el.emptyState.hidden = false;
      el.emptyTitle.textContent = '데이터를 불러오지 못했어요';
      el.emptyDesc.textContent = 'data/grants.json 파일이 함께 있는지 확인해 주세요.';
      el.emptyReset.hidden = true;
      console.error(err);
    });
  }
})();
