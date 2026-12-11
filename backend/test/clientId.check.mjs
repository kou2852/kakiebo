// 仕訳・科目の作成を、送り直しても2件目を作らないことの検証（2026-12-11）。node test/clientId.check.mjs
// 本物の handler を、メモリ上の偽 DynamoDB で動かす。本番にも AWS にも触れない。
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

process.env.TABLE_NAME = 'test';
const store = new Map(); // `${PK}|${SK}` -> item
const k = (key) => `${key.PK}|${key.SK}`;
const condFail = () => { const e = new Error('x'); e.name = 'ConditionalCheckFailedException'; return e; };

DynamoDBDocumentClient.prototype.send = async function send(cmd) {
  const name = cmd.constructor.name;
  const p = cmd.input;
  if (name === 'GetCommand') return { Item: store.has(k(p.Key)) ? structuredClone(store.get(k(p.Key))) : undefined };
  if (name === 'PutCommand') {
    if (p.ConditionExpression === 'attribute_not_exists(SK)' && store.has(k(p.Item))) throw condFail();
    store.set(k(p.Item), structuredClone(p.Item));
    return {};
  }
  if (name === 'DeleteCommand') { store.delete(k(p.Key)); return {}; }
  if (name === 'QueryCommand') {
    const pk = p.ExpressionAttributeValues[':pk'];
    const pre = p.ExpressionAttributeValues[':prefix'];
    return { Items: [...store.values()].filter((it) => it.PK === pk && (!pre || it.SK.startsWith(pre))).map((x) => structuredClone(x)) };
  }
  throw new Error(`未対応: ${name}`);
};

const { handler: journals } = await import('../src/handlers/journals.js');
const { handler: accounts } = await import('../src/handlers/accounts.js');

const USER = 'u1';
const ev = (httpMethod, body, id, user = USER) => ({
  httpMethod,
  body: body ? JSON.stringify(body) : null,
  pathParameters: id ? { id } : null,
  requestContext: { authorizer: { claims: { sub: user } } },
  headers: {},
});
const call = async (h, ...a) => { const r = await h(ev(...a)); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }; };
const count = (pre, user = USER) => [...store.values()].filter((x) => x.PK === `USER#${user}` && x.SK.startsWith(pre)).length;

let ng = 0;
const check = (name, ok) => { console.log((ok ? '  ok   ' : '  NG   ') + name); if (!ok) ng++; };

const U = () => crypto.randomUUID();
const J = (over = {}) => ({ date: '2026-12-10', desc: 'コンビニ', lines: [{ accountId: 'e01', side: 'dr', amount: 500 }, { accountId: 'a01', side: 'cr', amount: 500 }], ...over });

// 認証の形が handler の想定と合っているか（合っていないと全部 401 になり、以下の検証が空振りする）
{
  const r = await call(journals, 'POST', J());
  if (r.status === 401) { console.log('  NG   認証の偽装が handler と合っていない'); process.exit(1); }
  store.clear();
}

console.log('仕訳: 返事が届かず同じものを送り直す（今回の問い合わせ）');
{
  const id = U();
  const a = await call(journals, 'POST', J({ id }));
  const b = await call(journals, 'POST', J({ id }));
  check('1回目は 201 で、端末のIDがそのまま使われる', a.status === 201 && a.body.id === id);
  check('2回目は 200 で同じ仕訳を返す', b.status === 200 && b.body.id === id);
  check('サーバーの仕訳は1件だけ', count('JOURNAL#') === 1);
  check('記帳日（createdAt）は最初のまま', b.body.createdAt === a.body.createdAt);
}

console.log('仕訳: 送り直すまでに端末で直した中身は、上書きされる（A3）');
{
  store.clear();
  const id = U();
  await call(journals, 'POST', J({ id }));
  const b = await call(journals, 'POST', J({ id, desc: '直した', lines: [{ accountId: 'e01', side: 'dr', amount: 800 }, { accountId: 'a01', side: 'cr', amount: 800 }] }));
  check('直した摘要と金額が残る', b.body.desc === '直した' && b.body.lines[0].amount === 800);
  check('仕訳は1件だけ', count('JOURNAL#') === 1);
}

console.log('仕訳: 同じ送信が2つ同時に届く（A2）');
{
  store.clear();
  const id = U();
  const rs = await Promise.all([call(journals, 'POST', J({ id })), call(journals, 'POST', J({ id }))]);
  check('両方とも成功扱い', rs.every((r) => r.status === 200 || r.status === 201));
  check('仕訳は1件だけ', count('JOURNAL#') === 1);
}

console.log('仕訳: 消したあとに、遅れて作成が届く（B1・B2）');
{
  store.clear();
  const id = U();
  await call(journals, 'POST', J({ id }));
  const d = await call(journals, 'DELETE', null, id);
  const again = await call(journals, 'POST', J({ id }));
  check('削除は 204', d.status === 204);
  check('同じIDの作成は 410 で断る', again.status === 410);
  check('仕訳は生き返らない', count('JOURNAL#') === 0);
  check('削除済みの印は仕訳の一覧に混ざらない', (await call(journals, 'GET')).body.length === 0);
}

console.log('仕訳: IDが無い・古い形（古い版のアプリ）は今までどおり');
{
  store.clear();
  const a = await call(journals, 'POST', J());
  const b = await call(journals, 'POST', J());
  check('IDが無ければ、毎回サーバーが振る（従来の挙動）', a.status === 201 && b.status === 201 && a.body.id !== b.body.id);
  const old = 'mj3k2x1abcd';
  const c = await call(journals, 'POST', J({ id: old }));
  const d = await call(journals, 'POST', J({ id: old }));
  check('古い形のIDは使わず、サーバーが振る（A1: ぶつかって消えるのを防ぐ）', c.body.id !== old && d.body.id !== old && c.body.id !== d.body.id);
  check('IDの形をごまかしたキーは使わない', (await call(journals, 'POST', J({ id: '../ACCOUNT#x' }))).body.id !== '../ACCOUNT#x');
}

console.log('仕訳: 他の利用者と同じIDでも混ざらない');
{
  store.clear();
  const id = U();
  await call(journals, 'POST', J({ id }));
  const other = await call(journals, 'POST', J({ id }), null, 'u2');
  check('別の利用者では新しく作られる', other.status === 201 && count('JOURNAL#', 'u2') === 1 && count('JOURNAL#') === 1);
}

console.log('仕訳: 借方と貸方が合わない送り直しは、今までどおり断る');
{
  store.clear();
  const id = U();
  await call(journals, 'POST', J({ id }));
  const bad = await call(journals, 'POST', J({ id, lines: [{ accountId: 'e01', side: 'dr', amount: 1 }, { accountId: 'a01', side: 'cr', amount: 2 }] }));
  check('400 で断り、元の仕訳は残る', bad.status === 400 && count('JOURNAL#') === 1);
}

console.log('科目: 送り直し・削除後・システム科目');
{
  store.clear();
  const id = U();
  const a = await call(accounts, 'POST', { id, name: '楽天カード', type: 'liability' });
  const b = await call(accounts, 'POST', { id, name: '楽天カード', type: 'liability' });
  check('科目も1件だけ', a.status === 201 && b.status === 200 && count('ACCOUNT#') === 1 && b.body.id === id);
  const sysId = U();
  await call(accounts, 'POST', { id: sysId, name: '現金', type: 'asset', sys: 1 });
  const s2 = await call(accounts, 'POST', { id: sysId, name: '現金', type: 'asset', sys: 0 });
  check('送り直しでシステム科目の印が消えない', s2.body.sys === 1);
  await call(accounts, 'DELETE', null, id);
  const again = await call(accounts, 'POST', { id, name: '楽天カード', type: 'liability' });
  check('消した科目は同じIDで作り直さない（410）', again.status === 410 && count('ACCOUNT#') === 1);
}

console.log(ng ? `\nNG ${ng} 件` : '\nすべて ok');
process.exit(ng ? 1 : 0);
