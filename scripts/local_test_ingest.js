// Local (non-Apps-Script) harness: runs Code.gs against mocked Google services with QuickJS.
// Used only to sanity-check the ingest logic before deploying to Apps Script.

var SHEETS = {};   // name -> {rows: [[...]], id}
var MAILS = [];
var PROPS = {};
var NOW = '2027-01-01 17:00:00';

function Sheet(name, headers) {
  this.name = name;
  this.rows = [headers.slice()];
  this.id = Math.floor(Math.random() * 100000);
}
Sheet.prototype.getName = function () { return this.name; };
Sheet.prototype.getSheetId = function () { return this.id; };
Sheet.prototype.getLastRow = function () { return this.rows.length; };
Sheet.prototype.appendRow = function (vals) { this.rows.push(vals.slice()); };
Sheet.prototype.getRange = function (r, c, nr, nc) {
  nr = nr || 1; nc = nc || 1;
  var sh = this;
  return {
    getValues: function () {
      var out = [];
      for (var i = 0; i < nr; i++) {
        var row = [];
        for (var j = 0; j < nc; j++) {
          var src = sh.rows[r - 1 + i] || [];
          row.push(src[c - 1 + j] === undefined ? '' : src[c - 1 + j]);
        }
        out.push(row);
      }
      return out;
    },
    setValues: function (vals) {
      for (var i = 0; i < vals.length; i++) {
        while (sh.rows.length < r + i) sh.rows.push([]);
        for (var j = 0; j < vals[i].length; j++) {
          sh.rows[r - 1 + i][c - 1 + j] = vals[i][j];
        }
      }
      return this;
    },
    setFontWeight: function () { return this; },
    setBackground: function () { return this; },
    setFontColor: function () { return this; }
  };
};
Sheet.prototype.setFrozenRows = function () {};
Sheet.prototype.getRange1 = function () {};

var SS = {
  getSheets: function () { return Object.keys(SHEETS).map(function (k) { return SHEETS[k]; }); },
  getSheetByName: function (n) { return SHEETS[n] || null; },
  insertSheet: function (n) { SHEETS[n] = new Sheet(n, []); return SHEETS[n]; },
  getUrl: function () { return 'https://docs.google.com/spreadsheets/d/TEST/edit'; }
};

var SpreadsheetApp = {
  openById: function () { return SS; },
  create: function () { return SS; }
};
var PropertiesService = {
  getScriptProperties: function () {
    return {
      getProperty: function (k) { return PROPS[k] === undefined ? null : PROPS[k]; },
      setProperty: function (k, v) { PROPS[k] = String(v); }
    };
  }
};
var MailApp = {
  getRemainingDailyQuota: function () { return 100 - MAILS.length; },
  sendEmail: function (o) { MAILS.push({ to: o.to, subject: o.subject, body: o.body, name: o.name }); }
};
var Utilities = {
  formatDate: function (d, tz, fmt) { return NOW; },
  sleep: function () {}
};
var Session = { getScriptTimeZone: function () { return 'Asia/Seoul'; } };
var Logger = { log: function () {} };
var console = { log: function () {}, error: function () {} };
var ScriptApp = { getProjectTriggers: function () { return []; } };
var ContentService = {
  MimeType: { JSON: 'application/json' },
  createTextOutput: function (t) { return { text: t, setMimeType: function () { return this; } }; }
};
var UrlFetchApp = { fetch: function () { throw new Error('network disabled in test'); } };

// ---- load Code.gs ----
// (runner evaluates mocks, then Code.gs, then the tests below this marker)

function assert(cond, msg) {
  if (!cond) { throw new Error('ASSERT FAILED: ' + msg); }
}

function reset() {
  SHEETS = {};
  MAILS = [];
  PROPS = {};
  NOW = '2027-01-01 17:00:00';
  SHEETS['상담신청'] = new Sheet('상담신청', CONSULT_HEADERS);
  SHEETS['알림신청'] = new Sheet('알림신청', SUBSCRIBE_HEADERS);
  SHEETS['수집이력'] = new Sheet('수집이력', SEEN_HEADERS);
  PROPS[CONFIG.PROP_SS_ID] = 'TEST_SS_ID';
}

function ann(id, title, region, category, extra) {
  var a = {
    id: id, gubun: 'B', source: '유관기관 공고', title: title, org: '테스트기관',
    region: region, regionText: region.join('·'), category: category,
    funding: 'grant', fundingLabel: '보조금·지원사업', status: '신청가능',
    period: '2027-01-05 ~ 2027-01-31', openDate: '2027-01-05', closeDate: '2027-01-31',
    url: 'https://www.sbiz24.kr/#/extldPbanc/' + id, originalUrl: '', applyUrl: '',
    summary: '요약', target: '소상공인', targetGroup: '소상공인·자영업', keywords: ['경기', '임대료']
  };
  if (extra) for (var k in extra) a[k] = extra[k];
  return a;
}

reset();

// 1) unauthorized when no INGEST_TOKEN property
var r1 = handleIngest_({ token: 'whatever', announcements: [] });
assert(r1.ok === false && r1.error === 'unauthorized', 'no-token prop should be unauthorized');

// 2) wrong token
PROPS.INGEST_TOKEN = 'secret-token-123';
var r2 = handleIngest_({ token: 'wrong', announcements: [] });
assert(r2.ok === false && r2.error === 'unauthorized', 'wrong token unauthorized');

// 3) baseline records only, no mail
var r3 = handleIngest_({ token: 'secret-token-123', baseline: true,
  announcements: [ann('B1001', '기존 공고1', ['경기'], '보조금/바우처'), ann('SN200', '기존 공고2', ['전국'], '금융/대출')] });
assert(r3.ok === true && r3.recorded === 2 && r3.alerted === 0, 'baseline recorded=2');
assert(MAILS.length === 0, 'baseline sends no mail');
assert(SHEETS['수집이력'].getLastRow() === 3, 'seen rows = 2 + header');

// 4) ingest new announcement: subscribers
// active 전국/전체 subscriber
SHEETS['알림신청'].appendRow(['2027-01-01 10:00:00', '2027-01-01 10:00:00', 'active@example.com', '', '전체', '전체', '활성', 0, '']);
// active 경기 + 보조금/바우처 subscriber
SHEETS['알림신청'].appendRow(['2027-01-01 10:00:00', '2027-01-01 10:00:00', 'gyeonggi@example.com', '임대료', '경기', '보조금/바우처', '활성', 0, '']);
// inactive subscriber (중지)
SHEETS['알림신청'].appendRow(['2027-01-01 10:00:00', '2027-01-01 10:00:00', 'stopped@example.com', '', '전체', '전체', '중지', 0, '']);
// active but region mismatch (서울, and announcement is 경기-only)
SHEETS['알림신청'].appendRow(['2027-01-01 10:00:00', '2027-01-01 10:00:00', 'seoul@example.com', '', '서울', '전체', '활성', 0, '']);

MAILS = [];
var r4 = handleIngest_({ token: 'secret-token-123', announcements: [
  ann('B2002', '2027년 경기 소상공인 임대료 지원', ['경기'], '보조금/바우처', { keywords: ['경기', '임대료', '소상공인'] }),
  ann('B1001', '기존 공고1', ['경기'], '보조금/바우처')
] });
assert(r4.ok === true, 'ingest ok');
assert(r4.newCount === 1 && r4.skippedSeen === 1, 'new=1 skipped=1, got ' + r4.newCount + '/' + r4.skippedSeen);
var tos = MAILS.map(function (m) { return m.to; }).sort().join(',');
assert(tos === 'active@example.com,ddonghand@gmail.com,gyeonggi@example.com', 'recipients: ' + tos);
assert(r4.alerted === 2, 'alerted 2, got ' + r4.alerted);
var subj = MAILS.filter(function (m) { return m.to === 'ddonghand@gmail.com'; })[0].subject;
assert(subj.indexOf('새 공고 1건') >= 0, 'owner subject: ' + subj);
var body = MAILS.filter(function (m) { return m.to === 'gyeonggi@example.com'; })[0].body;
assert(body.indexOf('임대료 지원') >= 0 && body.indexOf('https://www.sbiz24.kr/#/extldPbanc/B2002') >= 0, 'subscriber body has title+link');
// alert count updated for the two alerted subscribers
var subRows = SHEETS['알림신청'].getRange(2, 1, 4, 9).getValues();
assert(subRows[0][7] === 1 && subRows[1][7] === 1, 'alert count incremented');
assert(subRows[2][7] === 0 && subRows[3][7] === 0, 'non-recipients not incremented');
assert(subRows[0][8].length > 0, 'last alert time set');

// 5) repeat same announcement -> no new mail
MAILS = [];
var r5 = handleIngest_({ token: 'secret-token-123', announcements: [ann('B2002', 'x', ['경기'], '보조금/바우처')] });
assert(r5.ok === true && r5.newCount === 0 && r5.mode === 'noop', 'repeat is noop');
assert(MAILS.length === 0, 'no mail on repeat');

// 6) 전국 announcement matches a region-specific subscriber
MAILS = [];
var r6 = handleIngest_({ token: 'secret-token-123', announcements: [ann('SN3003', '전국 대상 공고', ['전국'], '보조금/바우처')] });
var tos6 = MAILS.map(function (m) { return m.to; }).sort().join(',');
assert(tos6 === 'active@example.com,ddonghand@gmail.com,gyeonggi@example.com,seoul@example.com', '전국 recipients: ' + tos6);

// 7) doPost routing + JSON output
var out = doPost({ postData: { contents: JSON.stringify({ action: 'ingest', token: 'secret-token-123', announcements: [] }) } });
var parsed = JSON.parse(out.text);
assert(parsed.ok === true && parsed.mode === 'noop', 'doPost ingest route: ' + out.text);

// 8) bad payload
var out2 = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'ingest', token: 'secret-token-123' }) } }).text);
assert(out2.ok === false && out2.error === 'announcements must be an array', 'bad payload handled: ' + out2.text);

// 9) health still works
var out3 = JSON.parse(doGet({ parameter: { action: 'health' } }).text);
assert(out3.ok === true && out3.version === '1.1.0', 'health ' + out3.version);

'ALL TESTS PASSED';
