import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLogs, classify, countEvents, funnelOf, countCreated, judgeChecks, judgeCsp, judgeSignals, judgeWatch, isWaitingInquiry,
  isWriteReq, lpBeaconLines,
} from '../src/metrics.mjs';
import { windowsOf, formatReport, formatFailure, dayLabel, formatFeedbackItems, formatInquiryItems } from '../src/format.mjs';

// CloudFront 標準ログの1行（タブ区切り。使う列だけ埋める）
const line = ({ date, time, ip, uri, method = 'GET', ua = 'Mozilla/5.0%20(iPhone;%20CPU%20iPhone%20OS%2017_0)', q = '-', ref = '-' }) =>
  [date, time, 'NRT', '100', ip, method, 'app.kurofukubo.com', uri, '200', ref, ua, q].join('\t');

test('JST の 10:00 実行は前日分、18:00 実行は当日分を数える', () => {
  const morning = windowsOf('morning', Date.parse('2026-09-17T10:00:03+09:00'));
  assert.equal(morning.accessDate, '2026-09-16');
  assert.equal(morning.prevAt, Date.parse('2026-09-16T18:00:00+09:00'));
  assert.deepEqual(morning.yesterdayRange, [Date.parse('2026-09-16T00:00:00+09:00'), Date.parse('2026-09-17T00:00:00+09:00')]);
  assert.equal(morning.retentionDates.length, 30);
  assert.equal(morning.retentionDates[0], '2026-09-16');
  assert.equal(morning.retentionDates.at(-1), '2026-08-18');
  assert.equal(morning.prevLabel, '9/16 18:00');

  const evening = windowsOf('evening', Date.parse('2026-09-17T18:00:02+09:00'));
  assert.equal(evening.accessDate, '2026-09-17');
  assert.equal(evening.prevAt, Date.parse('2026-09-17T10:00:00+09:00'));
  assert.equal(evening.yesterdayRange, null);
  assert.equal(evening.retentionDates, null);

  // JST 0時台は UTC では前日。ログのファイル名(UTC日)に当日分が含まれること
  assert.ok(morning.logUtcDates.includes('2026-09-17') && morning.logUtcDates.includes('2026-08-16') && !morning.logUtcDates.includes('2026-08-15'));
  assert.throws(() => windowsOf('noon', Date.now()));
});

test('dayLabel は曜日付き', () => {
  assert.equal(dayLabel('2026-09-17'), '9/17(木)');
});

test('ログ: UTC→JST の日付振り分け、ボット・自分の除外、イベント数', () => {
  const text = [
    '#Version: 1.0',
    // JST 9/17 08:00（UTC 9/16 23:00）の人間
    line({ date: '2026-09-16', time: '23:00:00', ip: '1.1.1.1', uri: '/' }),
    line({ date: '2026-09-16', time: '23:00:05', ip: '1.1.1.1', uri: '/_e/app_first' }),
    line({ date: '2026-09-16', time: '23:01:00', ip: '1.1.1.1', uri: '/_e/guest_first' }),
    // ボットUA
    line({ date: '2026-09-16', time: '23:02:00', ip: '2.2.2.2', uri: '/', ua: 'Googlebot/2.1' }),
    // 自分（selftest を送った IP は期間外の行でも自分扱い）
    line({ date: '2026-08-01', time: '00:00:00', ip: '3.3.3.3', uri: '/', q: 'selftest=1' }),
    line({ date: '2026-09-16', time: '23:03:00', ip: '3.3.3.3', uri: '/' }),
    line({ date: '2026-09-16', time: '23:03:01', ip: '3.3.3.3', uri: '/_e/app_first' }),
    // JST 9/16（期間外）
    line({ date: '2026-09-16', time: '10:00:00', ip: '4.4.4.4', uri: '/' }),
  ].join('\n');
  const { rows, selfIps } = parseLogs([text], new Set(['2026-09-17']));
  assert.ok(selfIps.has('3.3.3.3'));
  const c = classify(rows, selfIps);
  assert.equal(c.humanOpens.length, 1);
  assert.equal(c.botOpens.length, 1);
  assert.equal(c.selfOpens.length, 1);
  const ev = countEvents(rows, c.isBot, c.isSelf);
  assert.deepEqual(ev.total, { app_first: 1, guest_first: 1 });
  const { funnel } = funnelOf(ev.total);
  assert.deepEqual(funnel.map((f) => f.count), [1, 1, 0, 0]);
});

test('同一秒に3回以上のオープンはボット扱い', () => {
  const t = { date: '2026-09-16', time: '23:00:00', ip: '5.5.5.5', uri: '/' };
  const { rows, selfIps } = parseLogs([[line(t), line(t), line(t)].join('\n')], new Set(['2026-09-17']));
  assert.equal(classify(rows, selfIps).humanOpens.length, 0);
});

test('オープンは GET だけを人間に数える（HEAD の監視・POST は除外）', () => {
  // Discord レポートの監視は UA が node の HEAD。BOT の正規表現には当たらない
  const text = [
    line({ date: '2026-09-16', time: '23:00:00', ip: '1.1.1.1', uri: '/' }),
    line({ date: '2026-09-16', time: '23:00:01', ip: '2.2.2.2', uri: '/', method: 'HEAD', ua: 'node' }),
    line({ date: '2026-09-16', time: '23:00:02', ip: '3.3.3.3', uri: '/', method: 'POST' }),
    line({ date: '2026-09-16', time: '23:00:03', ip: '4.4.4.4', uri: '/index.html', method: 'OPTIONS' }),
  ].join('\n');
  const { rows, selfIps } = parseLogs([text], new Set(['2026-09-17']));
  const c = classify(rows, selfIps);
  assert.equal(c.humanOpens.length, 1);
  assert.equal(c.humanOpens[0].ip, '1.1.1.1');
  assert.equal(c.botOpens.length, 3);
  assert.equal(c.isNonGet(rows[1]), true);
  assert.equal(c.isNonGet(rows[0]), false);
});

test('GET 以外でもイベントのビーコンは数える（CSP 違反の報告は利用者のイベントに入れない）', () => {
  const text = [
    line({ date: '2026-09-16', time: '23:00:00', ip: '1.1.1.1', uri: '/_e/app_first' }),
    line({ date: '2026-09-16', time: '23:00:01', ip: '1.1.1.1', uri: '/_e/csp-report', method: 'POST' }),
    line({ date: '2026-09-16', time: '23:00:02', ip: '2.2.2.2', uri: '/_e/csp-report', method: 'POST' }),
    // 別の日の分（期間外）は数えない
    line({ date: '2026-09-10', time: '03:00:00', ip: '2.2.2.2', uri: '/_e/csp-report', method: 'POST' }),
  ].join('\n');
  const { rows, selfIps } = parseLogs([text], new Set(['2026-09-17']));
  const c = classify(rows, selfIps);
  const ev = countEvents(rows, c.isBot, c.isSelf);
  assert.deepEqual(ev.total, { app_first: 1 });
  assert.equal(ev.cspReports, 2);
});

test('記帳の判定: ステージ名（/prod）付きの path で、書き込みだけを数える', () => {
  // 実ログの path は API Gateway のステージ名が付く。付いていない形も許す
  assert.equal(isWriteReq('POST', '/prod/api/journals'), true);
  assert.equal(isWriteReq('PUT', '/prod/api/journals/89586ceb-b6a1'), true);
  assert.equal(isWriteReq('POST', '/prod/api/encdata'), true);   // E2E 暗号化の利用者
  assert.equal(isWriteReq('POST', '/prod/api/import'), true);    // まとめての取り込み
  assert.equal(isWriteReq('POST', '/api/journals'), true);
  assert.equal(isWriteReq('GET', '/prod/api/journals'), false);
  assert.equal(isWriteReq('GET', '/prod/api/encdata'), false);
  assert.equal(isWriteReq('POST', '/prod/api/accounts'), false); // 科目の追加は記帳ではない
  assert.equal(isWriteReq('POST', '/prod/api/journals-x'), false);
});

test('登録数は未確認を除き、[from, to) で数える', () => {
  const users = [
    ['CONFIRMED', '2026-09-17T00:59:59.000Z', 'a'],
    ['CONFIRMED', '2026-09-17T01:00:00.000Z', 'Google_1'],
    ['UNCONFIRMED', '2026-09-17T02:00:00.000Z', 'b'],
    ['EXTERNAL_PROVIDER', '2026-09-17T08:59:59.000Z', 'SignInWithApple_1'],
    ['CONFIRMED', '2026-09-17T09:00:00.000Z', 'c'],
  ];
  // 10:00 JST = 01:00Z 〜 18:00 JST = 09:00Z
  assert.equal(countCreated(users, Date.parse('2026-09-17T01:00:00Z'), Date.parse('2026-09-17T09:00:00Z')), 2);
});

test('状態の判定', () => {
  const now = Date.parse('2026-09-17T10:00:00Z');
  const ok = judgeChecks({
    pool: { EmailSendingAccount: 'COGNITO_DEFAULT' }, sesProduction: false,
    unconfirmedCreated: [], cleanupLastTs: now - 7 * 3600000,
  }, now).checks;
  assert.deepEqual(ok.map((x) => x.level), ['ok', 'ok', 'ok']);

  const ng = judgeChecks({
    pool: { EmailSendingAccount: 'DEVELOPER' }, sesProduction: false,
    unconfirmedCreated: ['2026-09-13T00:00:00Z'], cleanupLastTs: null,
  }, now).checks;
  assert.deepEqual(ng.map((x) => x.level), ['bad', 'warn', 'warn']);

  const failed = judgeChecks({ pool: null, sesProduction: null, unconfirmedCreated: null, cleanupLastTs: undefined }, now).checks;
  assert.ok(failed.every((x) => x.level === 'warn' && x.value === '取得できず'));

  assert.equal(judgeCsp({ csp: 'enforce' }).level, 'ok');
  assert.equal(judgeCsp({ csp: 'report-only' }).level, 'bad');
  assert.equal(judgeCsp(null).level, 'warn');

  const s = { requests: 1000, err5: 1, err4: 0, p99: 1500, lambdaErrors: 0, lambdaInvocations: 900, lambdaThrottles: 0, ddbThrottles: 0, errorRate: 0.1 };
  assert.deepEqual(judgeSignals(s).map((x) => x.level), ['bad', 'warn', 'ok', 'ok', 'ok']);
  assert.equal(judgeSignals(null)[0].level, 'warn');
});

test('返信待ちは「未終了かつ最後がユーザー発言」', () => {
  assert.equal(isWaitingInquiry({ status: 'open', lastFrom: 'user' }), true);
  assert.equal(isWaitingInquiry({ status: 'open', lastFrom: 'staff' }), false);
  assert.equal(isWaitingInquiry({ status: 'closed', lastFrom: 'user' }), false);
});

const report = (slot, over = {}) => ({
  window: windowsOf(slot, Date.parse(slot === 'morning' ? '2026-09-17T10:00:00+09:00' : '2026-09-17T18:00:00+09:00')),
  status: [{ level: 'ok', label: 'x', value: 'y', note: null }],
  users: { total: 128, unconfirmed: 1, google: 71, apple: 9, email: 48, sincePrev: 2, yesterday: slot === 'morning' ? 3 : null },
  access: { human: 97, distinct: 64, bot: 212, self: 18 },
  funnel: [
    { label: '新規訪問', count: 41 }, { label: 'ゲスト開始', count: 12 },
    { label: '初めて記帳', count: 7 }, { label: '初回ログイン(端末別)', count: 3 },
  ],
  retention: slot === 'morning' ? [{ label: '1日後', count: 18, rate: 22.4 }, { label: '7日後', count: 9, rate: 11 }, { label: '30日後', count: 3, rate: 3.7 }] : null,
  pending: { inquiriesWaiting: 1, feedbackNew: 0 },
  ...over,
});

test('朝の文面: 前日・継続あり・異常なしは緑', () => {
  const p = formatReport(report('morning'));
  const e = p.embeds[0];
  assert.equal(e.title, '🟢 kurofukubo 定時レポート 9/17(木) 10:00');
  assert.equal(e.color, 0x15a06a);
  assert.deepEqual(p.allowed_mentions, { parse: [] });
  assert.match(e.description, /^\*\*異常なし\*\*/);
  assert.match(e.description, /前回（9\/16 18:00）から \+2人 ／ 昨日 \+3人/);
  assert.match(e.description, /アクセス 昨日（9\/16\(水\)）/);
  assert.match(e.description, /→ゲスト開始 12人（29%）/);
  assert.match(e.description, /1日後 18人（22%） ／ 7日後 9人（11%） ／ 30日後 3人（4%）/);
});

test('夕方の文面: 当日途中・獲得の流れあり・継続なし、注意は黄で先頭に並ぶ', () => {
  const p = formatReport(report('evening', {
    status: [{ level: 'warn', label: '未確認のまま滞留', value: '2件 / 最長 3.4日', note: '掃除ジョブが次回削除します' }],
  }), { test: true });
  const e = p.embeds[0];
  assert.equal(e.title, '【テスト】🟡 kurofukubo 定時レポート 9/17(木) 18:00');
  assert.equal(e.color, 0xc98a12);
  assert.match(e.description, /^\*\*注意 1件\*\*\n▲ 未確認のまま滞留：2件 \/ 最長 3.4日（掃除ジョブが次回削除します）/);
  assert.match(e.description, /獲得の流れ 今日（9\/17\(木\) 途中）/);
  assert.match(e.description, /前回（10:00）から \+2人\n/);
  assert.doesNotMatch(e.description, /継続/);
});

test('取得できなかった項目は「取得できず」、要対応は赤', () => {
  const p = formatReport(report('morning', {
    status: [{ level: 'bad', label: 'エラー率（5xx）', value: '0.25%', note: null }, { level: 'warn', label: 'a', value: 'b', note: null }],
    users: null, access: null, funnel: null, retention: null, pending: { inquiriesWaiting: null, feedbackNew: 2 },
  }));
  const e = p.embeds[0];
  assert.equal(e.color, 0xe0556a);
  assert.match(e.description, /^\*\*要対応 1件\*\*（注意 1件）\n✕ エラー率（5xx）：0.25%\n▲ a：b/);
  assert.equal(e.description.match(/取得できず/g).length, 5);
});

test('失敗通知', () => {
  const p = formatFailure('evening', Date.parse('2026-09-17T18:00:00+09:00'), new Error('boom'));
  assert.match(p.embeds[0].title, /18:00$/);
  assert.match(p.embeds[0].description, /集計に失敗しました\*\*\nboom/);
});

test('新着通知の文面: ご意見は本文のみ、問い合わせは件名と最後の発言', () => {
  const [fb] = formatFeedbackItems([{ sk: 'FEEDBACK#2026-09-17T05:00:00.000Z#u1', timestamp: '2026-09-17T05:00:00.000Z', body: '予算の入力がしづらい' }]);
  assert.equal(fb.embeds.length, 1);
  assert.equal(fb.embeds[0].title, '🗣 新しいご意見');
  assert.equal(fb.embeds[0].description, '予算の入力がしづらい');
  assert.equal(fb.embeds[0].footer.text, '9/17(木) 14:00'); // JST
  assert.deepEqual(fb.allowed_mentions, { parse: [] });

  const [inq] = formatInquiryItems([
    { sub: '3fa85f64', subject: 'CSVが取り込めない', status: 'open', updatedAt: '2026-09-17T05:00:00.000Z', isNew: true, lastFrom: 'user', lastBody: '文字化けします' },
    { sub: '3fa85f64', subject: 'CSVが取り込めない', status: 'open', updatedAt: '2026-09-17T06:00:00.000Z', isNew: false, lastFrom: 'user', lastBody: 'まだ直りません' },
  ]);
  assert.equal(inq.embeds.length, 2);
  assert.equal(inq.embeds[0].title, '✉ 新しい問い合わせ');
  assert.equal(inq.embeds[1].title, '✉ 問い合わせに返信がありました');
  assert.match(inq.embeds[0].description, /\*\*CSVが取り込めない\*\*\n文字化けします/);
  assert.match(inq.embeds[0].description, /利用者 3fa85f64 ／ 状態 対応中/);
});

test('長い本文は切って「続きはダッシュボード」を付ける', () => {
  const [p] = formatFeedbackItems([{ timestamp: '2026-09-17T05:00:00.000Z', body: 'あ'.repeat(2000) }]);
  assert.ok(p.embeds[0].description.length < 1600);
  assert.match(p.embeds[0].description, /…（続きはダッシュボード）$/);
});

test('11件以上は複数のメッセージに分ける（Discord の上限）', () => {
  const items = Array.from({ length: 23 }, (_, i) => ({ timestamp: '2026-09-17T05:00:00.000Z', body: `x${i}` }));
  const msgs = formatFeedbackItems(items);
  assert.deepEqual(msgs.map((m) => m.embeds.length), [10, 10, 3]);
});

test('新着通知が止まっていれば定時レポートで注意を出す', () => {
  const now = Date.parse('2026-09-17T10:00:00Z');
  assert.equal(judgeWatch({ lastRunAt: new Date(now - 10 * 60000).toISOString() }, now).level, 'ok');
  // 朝10:00のレポートから見ると前回は前日17:00（17時間前）。これは正常
  assert.equal(judgeWatch({ lastRunAt: new Date(now - 17 * 3600000).toISOString() }, now).level, 'ok');
  assert.equal(judgeWatch({ lastRunAt: new Date(now - 21 * 3600000).toISOString() }, now).level, 'warn');
  assert.equal(judgeWatch(null, now).level, 'warn');
});

test('since 指定のときはカーソルを読まず、書き戻しもしない', async () => {
  const { runWatch } = await import('../src/handler.mjs');
  const calls = [];
  const deps = {
    getCursor: async () => { calls.push('get'); return { feedback: 'x', inquiry: 'x' }; },
    putCursor: async () => { calls.push('put'); },
    listFeedbackSince: async () => [],
    listInquiriesSince: async () => [],
  };

  await runWatch(Date.now(), { since: '2026-01-01T00:00:00Z' }, deps);
  assert.deepEqual(calls, []);

  await runWatch(Date.now(), {}, deps);
  assert.deepEqual(calls, ['get', 'put']);
});

test('新着があればカーソルは最後の1件まで進む（ご意見はSK、問い合わせは更新日時）', async () => {
  const { runWatch } = await import('../src/handler.mjs');
  let saved = null;
  const deps = {
    getCursor: async () => ({ feedback: '2026-09-01T00:00:00.000Z', inquiry: '2026-09-01T00:00:00.000Z' }),
    putCursor: async (c) => { saved = c; },
    listFeedbackSince: async () => [
      { sk: 'FEEDBACK#2026-09-17T05:00:00.000Z#u1', timestamp: '2026-09-17T05:00:00.000Z', body: 'a' },
      { sk: 'FEEDBACK#2026-09-18T05:00:00.000Z#u2', timestamp: '2026-09-18T05:00:00.000Z', body: 'b' },
    ],
    listInquiriesSince: async () => [
      { sub: 'aaaaaaaa', subject: 's', status: 'open', updatedAt: '2026-09-18T06:00:00.000Z', isNew: true, lastFrom: 'user', lastBody: 'x' },
      // 運営の返信は通知しないが、カーソルはここまで進める（次回に読み直さないため）
      { sub: 'bbbbbbbb', subject: 's', status: 'open', updatedAt: '2026-09-18T07:00:00.000Z', isNew: false, lastFrom: 'staff', lastBody: 'y' },
    ],
  };

  const out = await runWatch(Date.parse('2026-09-18T08:00:00Z'), { dryRun: true }, deps);
  assert.equal(out.feedback, 2);
  assert.equal(out.inquiry, 1); // 利用者の発言だけ
  assert.equal(saved, null);    // dryRun では書かない

  const out2 = await runWatch(Date.parse("2026-09-18T08:00:00Z"), {}, { ...deps, send: async () => {} });
  assert.equal(out2.feedback, 2);
  assert.equal(saved.feedback, '2026-09-18T05:00:00.000Z#u2');
  assert.equal(saved.inquiry, '2026-09-18T07:00:00.000Z');
});

// ── LP のログ（ゲスト専用ビルド kurofukubo.com/app/ のビーコン）──────────────────
const lpLine = (o) => line(o).replace('\tapp.kurofukubo.com\t', '\tkurofukubo.com\t');

test('LP のログからはビーコンと /app/ の selftest の行だけを残す', () => {
  const d = { date: '2026-11-15', time: '01:00:00', ip: '203.0.113.1' };
  const text = [
    '#Version: 1.0',
    lpLine({ ...d, uri: '/' }),
    lpLine({ ...d, uri: '/index.html' }),
    lpLine({ ...d, uri: '/guide-start.html' }),
    lpLine({ ...d, uri: '/app/' }),
    lpLine({ ...d, uri: '/_e/guest_start' }),
    lpLine({ ...d, uri: '/', q: 'selftest=1' }),
    lpLine({ ...d, uri: '/app/', q: 'selftest=1' }),
  ].join('\n');
  const kept = lpBeaconLines(text).split('\n').map((l) => [l.split('\t')[7], l.split('\t')[11]]);
  assert.deepEqual(kept, [['/_e/guest_start', '-'], ['/app/', 'selftest=1']]);
});

test('LP のビーコンは app 側と同じ出来事として数え、LP のページ閲覧はオープンに入れない', () => {
  const at = { date: '2026-11-15', time: '01:00:00' };
  const app = [
    line({ ...at, ip: '198.51.100.1', uri: '/' }),
    line({ ...at, ip: '198.51.100.1', uri: '/_e/guest_start' }),
  ].join('\n');
  const lp = lpBeaconLines([
    lpLine({ ...at, ip: '203.0.113.1', uri: '/' }),                       // LP のトップ。オープンではない
    lpLine({ ...at, ip: '203.0.113.1', uri: '/_e/guest_start' }),         // ゲスト専用ビルド
    lpLine({ ...at, ip: '203.0.113.1', uri: '/_e/guest_first' }),
    lpLine({ ...at, ip: '203.0.113.9', uri: '/_e/guest_start', ua: 'Googlebot' }), // ボットは除外
    lpLine({ ...at, ip: '203.0.113.7', uri: '/app/', q: 'selftest=1' }),  // 自分
    lpLine({ ...at, ip: '203.0.113.7', uri: '/_e/guest_start' }),
    lpLine({ ...at, ip: '203.0.113.1', uri: '/_e/csp-report', method: 'POST' }),
  ].join('\n'));
  const { rows, selfIps } = parseLogs([app, lp], new Set(['2026-11-15']));
  const { isBot, isSelf, opens, humanOpens } = classify(rows, selfIps);
  assert.equal(opens.length, 1);           // app 側の / だけ
  assert.equal(humanOpens[0].ip, '198.51.100.1');
  const { total, cspReports } = countEvents(rows, isBot, isSelf);
  assert.deepEqual(total, { guest_start: 2, guest_first: 1 }); // app 1 + LP 1。ボットと自分は数えない
  assert.equal(cspReports, 1);
});

// ── ログの日ごとのまとめ（collect.mjs） ──
import { gzipSync as gz, gunzipSync } from 'node:zlib';
import { readLogs, bundleKey, isClosedDay } from '../src/collect.mjs';
import { LP_LOG as LP, lpBeaconLines as pickLp } from '../src/metrics.mjs';

/** S3 の代わり。キー → gzip 済みの中身。呼ばれた命令を数える */
function fakeS3(objects, { failPut = false } = {}) {
  const calls = { list: 0, get: 0, put: 0 };
  return {
    calls, objects,
    async send(c) {
      const n = c.constructor.name;
      if (n === 'ListObjectsV2Command') {
        calls.list++;
        return { Contents: Object.keys(objects).filter((k) => k.startsWith(c.input.Prefix)).sort().map((Key) => ({ Key })), IsTruncated: false };
      }
      if (n === 'GetObjectCommand') {
        calls.get++;
        const b = objects[c.input.Key];
        if (!b) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        return { Body: { transformToByteArray: async () => b } };
      }
      if (n === 'PutObjectCommand') {
        calls.put++;
        if (failPut) throw Object.assign(new Error('denied'), { name: 'AccessDenied' });
        objects[c.input.Key] = c.input.Body;
        return {};
      }
      throw new Error(n);
    },
  };
}
const APP_DIST = 'E32HZNCIT2MXUM';
const logFile = (prefix, dist, d, h, rows) => [`${prefix}${dist}.${d}-${h}.abc.gz`, gz('#Version: 1.0\n#Fields: x\n' + rows.map(line).join('\n') + '\n')];
const NOW = Date.parse('2026-11-15T03:00:00Z');
const DAYS = ['2026-11-15', '2026-11-14', '2026-11-13', '2026-11-12'];
const sample = () => Object.fromEntries(DAYS.flatMap((d, i) => [
  logFile('app/', APP_DIST, d, '01', [{ date: d, time: '01:00:00', ip: `1.0.0.${i}`, uri: '/' }]),
  logFile('app/', APP_DIST, d, '02', [{ date: d, time: '02:00:00', ip: `2.0.0.${i}`, uri: '/' }]),
  // LP: トップの閲覧（数えない）とビーコン（数える）
  logFile(LP.prefix, LP.distributionId, d, '03', [
    { date: d, time: '03:00:00', ip: `3.0.0.${i}`, uri: '/' },
    { date: d, time: '03:00:01', ip: `3.0.0.${i}`, uri: '/_e/guest_start', method: 'POST' },
  ]),
]));
// 今の本番（7b13713）と同じ読み方: 全ファイルを読み、LP はビーコンの行だけ
const plainTexts = (objects) => Object.entries(objects).filter(([k]) => !k.includes('/bundles/'))
  .map(([k, b]) => { const t = gunzipSync(b).toString('utf8'); return k.startsWith(LP.prefix) ? pickLp(t) : t; });
const rowsOf = (texts) => parseLogs(texts, new Set(DAYS)).rows.map((r) => `${r.date} ${r.time} ${r.ip} ${r.uri}`).sort();

test('締まるのは UTC で2日前まで（今日と昨日はまだログが届く）', () => {
  assert.equal(isClosedDay('2026-11-13', NOW), true);
  assert.equal(isClosedDay('2026-11-14', NOW), false);
  assert.equal(isClosedDay('2026-11-15', NOW), false);
});

test('まとめを作っても読み直しても、集計に渡る行は全ファイルを読んだときと同じ（LP はビーコンだけ）', async () => {
  const s3 = fakeS3(sample());
  const plain = rowsOf(plainTexts(s3.objects));
  assert.equal(plain.filter((r) => r.endsWith('/_e/guest_start')).length, 4);
  assert.equal(plain.filter((r) => r.includes(' 3.0.0.') && r.endsWith(' /')).length, 0);
  assert.deepEqual(rowsOf(await readLogs(DAYS, s3, NOW)), plain);
  // 締まった2日 × 配信2つだけまとめができる。今日と昨日は作らない
  assert.equal(s3.calls.put, 4);
  for (const d of ['2026-11-13', '2026-11-12']) for (const dist of [APP_DIST, LP.distributionId]) assert.ok(s3.objects[bundleKey(dist, d)]);
  assert.ok(!s3.objects[bundleKey(APP_DIST, '2026-11-14')]);

  // 2回目: 締まった日はまとめ1つずつ（2日×2配信）＋今日と昨日の元のファイル（2日×3）。保存はしない
  s3.calls.get = 0; s3.calls.put = 0;
  assert.deepEqual(rowsOf(await readLogs(DAYS, s3, NOW)), plain);
  assert.equal(s3.calls.get, 4 + 6);
  assert.equal(s3.calls.put, 0);
});

test('まとめを保存できなくても本文は返す', async () => {
  const s3 = fakeS3(sample(), { failPut: true });
  const warn = console.warn; console.warn = () => {};
  try { assert.deepEqual(rowsOf(await readLogs(DAYS, s3, NOW)), rowsOf(plainTexts(sample()))); } finally { console.warn = warn; }
});

test('元のファイルが無い締まった日は、空のまとめを保存しない。アプリのログが1件も無ければ失敗にする', async () => {
  const s3 = fakeS3(Object.fromEntries([logFile('app/', APP_DIST, '2026-11-15', '01', [{ date: '2026-11-15', time: '01:00:00', ip: '1.1.1.1', uri: '/' }])]));
  await readLogs(['2026-11-15', '2026-11-12'], s3, NOW);
  assert.equal(s3.calls.put, 0);
  const lpOnly = fakeS3(Object.fromEntries([logFile(LP.prefix, LP.distributionId, '2026-11-12', '01', [{ date: '2026-11-12', time: '01:00:00', ip: '1.1.1.1', uri: '/_e/x' }])]));
  await assert.rejects(readLogs(['2026-11-12'], lpOnly, NOW), /1件も見つかりません/);
});
