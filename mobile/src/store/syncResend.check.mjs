// 同期の送り直しで仕訳が2件にならないことの検証（2026-12-11）。node src/store/syncResend.check.mjs
//
// 本物の sync.js（syncNow）を、本物のサーバーの handler（backend/src/handlers）につないで動かす。
// サーバーの保存先はメモリ上の偽 DynamoDB。本番にも AWS にも触れない。
// 通信を差し替えるため、sync.js が読む ../api/client・../api/collections・../crypto だけを、この下の偽物に置き換える。
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const backend = path.resolve(here, '../../../backend');

// ── 読み込みの差し替え（拡張子なしの import に .js を補う） ──
register('data:text/javascript,' + encodeURIComponent(`
const STUB = { '../api/client': 'globalThis.__api', '../api/collections': 'globalThis.__coll', '../crypto': '{ open: () => { throw new Error("no") }, seal: () => { throw new Error("no") } }' };
export async function resolve(spec, ctx, next) {
  if (STUB[spec] && ctx.parentURL?.includes('/store/sync.js')) return { url: 'stub:' + spec, shortCircuit: true };
  if (spec.startsWith('.') && !/\\.[mc]?js$/.test(spec) && ctx.parentURL?.includes('/mobile/src/')) return next(spec + '.js', ctx);
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith('stub:')) {
    const expr = STUB[url.slice(5)];
    const names = url.endsWith('crypto') ? ['open', 'seal'] : url.endsWith('collections') ? ['journals', 'accounts', 'tags', 'wallets', 'budgets', 'recurring', 'presets', 'rules', 'allocs'] : ['encdata', 'data'];
    return { format: 'module', shortCircuit: true, source: 'const m = ' + expr + ';' + names.map((n) => 'export const ' + n + ' = m.' + n + ';').join('') };
  }
  return next(url, ctx);
}
`), import.meta.url);

// ── 偽 DynamoDB ──
const { DynamoDBDocumentClient } = await import(pathToFileURL(path.join(backend, 'node_modules/@aws-sdk/lib-dynamodb/dist-cjs/index.js')).href);
process.env.TABLE_NAME = 'test';
const store = new Map();
const key = (x) => `${x.PK}|${x.SK}`;
DynamoDBDocumentClient.prototype.send = async function send(cmd) {
  const n = cmd.constructor.name; const p = cmd.input;
  if (n === 'GetCommand') return { Item: store.has(key(p.Key)) ? structuredClone(store.get(key(p.Key))) : undefined };
  if (n === 'PutCommand') {
    if (p.ConditionExpression === 'attribute_not_exists(SK)' && store.has(key(p.Item))) { const e = new Error('x'); e.name = 'ConditionalCheckFailedException'; throw e; }
    store.set(key(p.Item), structuredClone(p.Item)); return {};
  }
  if (n === 'DeleteCommand') { store.delete(key(p.Key)); return {}; }
  if (n === 'QueryCommand') {
    const pre = p.ExpressionAttributeValues[':prefix'];
    return { Items: [...store.values()].filter((it) => it.PK === p.ExpressionAttributeValues[':pk'] && it.SK.startsWith(pre)).map((x) => structuredClone(x)) };
  }
  throw new Error(`未対応: ${n}`);
};
const imp = (f) => import(pathToFileURL(path.join(backend, f)).href);
const { handler: hJournals } = await imp('src/handlers/journals.js');
const { handler: hAccounts } = await imp('src/handlers/accounts.js');

// ── 偽の通信。サーバーの handler をそのまま呼ぶ。dropNext で「サーバーでは成功したが返事が届かない」を起こす ──
let dropNext = 0;
const http = async (h, method, body, id) => {
  const r = await h({ httpMethod: method, body: body ? JSON.stringify(body) : null, pathParameters: id ? { id } : null, requestContext: { authorizer: { claims: { sub: 'u1' } } }, headers: {} });
  const data = r.body ? JSON.parse(r.body) : null;
  if (r.statusCode >= 400) { const e = new Error(data?.error); e.status = r.statusCode; throw e; }
  if (dropNext > 0) { dropNext--; const e = new Error('Network request failed'); throw e; }
  return data;
};
const strip = ({ PK, SK, GSI1SK, ...rest }) => rest;
const list = (pre) => [...store.values()].filter((x) => x.SK.startsWith(pre)).map(strip);
const empty = { items: [], rev: 0 };
globalThis.__api = {
  encdata: { get: async () => ({}) },
  data: { exportAll: async () => ({ accounts: list('ACCOUNT#'), journals: list('JOURNAL#'), revs: {} }) },
};
const ep = (h) => ({ create: (d) => http(h, 'POST', d), update: (id, d) => http(h, 'PUT', d, id), remove: (id) => http(h, 'DELETE', null, id) });
const bulk = { save: async () => empty, list: async () => empty };
globalThis.__coll = { journals: ep(hJournals), accounts: ep(hAccounts), tags: bulk, wallets: bulk, budgets: bulk, recurring: bulk, presets: bulk, rules: bulk, allocs: bulk };

const { syncNow } = await import('./sync.js');
const { uid } = await import('../utils/format.js');

let ng = 0;
const check = (name, ok) => { console.log((ok ? '  ok   ' : '  NG   ') + name); if (!ok) ng++; };
const journal = (id) => ({ id, date: '2026-12-10', desc: 'コンビニ', lines: [{ accountId: 'e01', side: 'dr', amount: 500 }, { accountId: 'a01', side: 'cr', amount: 500 }] });
const ds = (journals) => ({ accounts: [], journals, tags: [], allocs: [], wallets: [], presets: [], budgets: [], recurring: [], rules: [] });
const serverJournals = () => list('JOURNAL#').length;
const idMap = new Map();
const rememberId = async (a, b) => idMap.set(a, b);
// DataProvider.runSync と同じく、失敗したら未送信は残ったまま次に回る
const sync = async (local, pending) => { try { await syncNow({ local, pending, idMap, rememberId }); return 'ok'; } catch (e) { return e.message; } };

console.log('端末のID');
{
  const a = uid(); const b = uid();
  check('UUID v4 の形', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a));
  const many = new Set(Array.from({ length: 5000 }, uid));
  check('同じミリ秒に5,000件作ってもぶつからない', many.size === 5000 && a !== b);
}

console.log('記帳 → 返事が届かない → 次の同期で送り直す（今回の問い合わせ）');
{
  store.clear(); idMap.clear();
  const j = journal(uid());
  const pending = [{ seq: 1, intent: { t: 'upsert', c: 'journals', item: j } }];
  dropNext = 1;
  const r1 = await sync(ds([j]), pending);
  check('1回目は通信の失敗になる（サーバーには作られている）', r1 === 'Network request failed' && serverJournals() === 1);
  const r2 = await sync(ds([j]), pending);
  check('2回目の同期は成功する', r2 === 'ok');
  check('サーバーの仕訳は1件のまま', serverJournals() === 1);
  check('サーバーの仕訳のIDは端末のIDと同じ', list('JOURNAL#')[0].id === j.id);
}

console.log('記帳 → 返事が届かない → 端末で消す → 同期（B1: 消した仕訳が残り続ける）');
{
  store.clear(); idMap.clear();
  const j = journal(uid());
  dropNext = 1;
  await sync(ds([j]), [{ seq: 1, intent: { t: 'upsert', c: 'journals', item: j } }]);
  const r = await sync(ds([]), [
    { seq: 1, intent: { t: 'upsert', c: 'journals', item: j } },
    { seq: 2, intent: { t: 'remove', c: 'journals', id: j.id } },
  ]);
  check('同期は成功する', r === 'ok');
  check('サーバーからも消える', serverJournals() === 0);
}

console.log('記帳 → 返事が届かない → ウェブで消す → 送り直す（B2: 生き返り）');
{
  store.clear(); idMap.clear();
  const j = journal(uid());
  const pending = [{ seq: 1, intent: { t: 'upsert', c: 'journals', item: j } }];
  dropNext = 1;
  await sync(ds([j]), pending);
  await http(hJournals, 'DELETE', null, j.id); // ウェブでの削除
  const r = await sync(ds([j]), pending);
  check('同期は止まらずに成功する', r === 'ok');
  check('消した仕訳は生き返らない', serverJournals() === 0);
}

console.log('記帳 → 返事が届かない → 端末で直す → 同期（A3: 直した分が消える）');
{
  store.clear(); idMap.clear();
  const j = journal(uid());
  dropNext = 1;
  await sync(ds([j]), [{ seq: 1, intent: { t: 'upsert', c: 'journals', item: j } }]);
  const fixed = { ...j, desc: '直した' };
  const r = await sync(ds([fixed]), [
    { seq: 1, intent: { t: 'upsert', c: 'journals', item: j } },
    { seq: 2, intent: { t: 'upsert', c: 'journals', item: fixed } },
  ]);
  check('同期は成功する', r === 'ok');
  check('仕訳は1件で、直した摘要になっている', serverJournals() === 1 && list('JOURNAL#')[0].desc === '直した');
}

console.log('古い形のID（更新前に積まれた未送信）は、今までどおりサーバーが振り直す');
{
  store.clear(); idMap.clear();
  const j = journal('mj3k2x1abcd');
  const r = await sync(ds([j]), [{ seq: 1, intent: { t: 'upsert', c: 'journals', item: j } }]);
  check('作られて、対応表に覚える', r === 'ok' && serverJournals() === 1 && idMap.get('mj3k2x1abcd') === list('JOURNAL#')[0].id);
}

console.log(ng ? `\nNG ${ng} 件` : '\nすべて ok');
process.exit(ng ? 1 : 0);
