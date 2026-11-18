// /api/encdata の断片化（2026-11-14）の検証。node test/encdata.check.mjs
// 本物の handler を、メモリ上の偽 DynamoDB（1アイテム 400KB の上限つき）で動かす。本番にも AWS にも触れない。
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

process.env.TABLE_NAME = 'test';
const store = new Map(); // `${PK}|${SK}` -> item
const LIMIT = 400 * 1024;
const size = (it) => Buffer.byteLength(JSON.stringify(it));
let failNextMainPut = false;

DynamoDBDocumentClient.prototype.send = async function send(cmd) {
  const name = cmd.constructor.name;
  const p = cmd.input;
  const k = (key) => `${key.PK}|${key.SK}`;
  if (name === 'GetCommand') return { Item: store.get(k(p.Key)) ? structuredClone(store.get(k(p.Key))) : undefined };
  if (name === 'PutCommand') {
    if (size(p.Item) > LIMIT) { const e = new Error('Item size has exceeded the maximum allowed size'); e.name = 'ValidationException'; throw e; }
    const old = store.get(k(p.Item));
    if (p.ConditionExpression?.includes('rev = :expected')) {
      if (failNextMainPut) { failNextMainPut = false; const e = new Error('x'); e.name = 'ConditionalCheckFailedException'; throw e; }
      if (old && old.rev !== undefined && old.rev !== p.ExpressionAttributeValues[':expected']) {
        const e = new Error('x'); e.name = 'ConditionalCheckFailedException'; throw e;
      }
    }
    store.set(k(p.Item), structuredClone(p.Item));
    return { Attributes: p.ReturnValues === 'ALL_OLD' ? old : undefined };
  }
  if (name === 'QueryCommand') {
    const pk = p.ExpressionAttributeValues[':pk'];
    const pre = p.ExpressionAttributeValues[':prefix'];
    const items = [...store.values()].filter((it) => it.PK === pk && (!pre || it.SK.startsWith(pre)))
      .sort((a, b) => (a.SK < b.SK ? -1 : 1));
    return { Items: structuredClone(items) };
  }
  if (name === 'BatchWriteCommand') {
    for (const r of Object.values(p.RequestItems)[0]) {
      if (r.PutRequest) {
        if (size(r.PutRequest.Item) > LIMIT) throw new Error('chunk too big');
        store.set(k(r.PutRequest.Item), structuredClone(r.PutRequest.Item));
      } else store.delete(k(r.DeleteRequest.Key));
    }
    return {};
  }
  if (name === 'UpdateCommand') return {};
  throw new Error(`unexpected ${name}`);
};

const { handler } = await import('../src/handlers/settings.js');

let ng = 0;
const ok = (c, n) => { if (c) console.log(`  ok   ${n}`); else { ng++; console.log(`  NG   ${n}`); } };
const call = async (method, body) => {
  const res = await handler({
    httpMethod: method, path: '/api/encdata', resource: '/api/encdata',
    body: body ? JSON.stringify(body) : null,
    requestContext: { authorizer: { claims: { sub: 'u1' } } },
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const b64 = (n, seed) => { let s = ''; const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let x = seed; while (s.length < n) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += a[x % 64]; } return s; };
const chunksOf = () => [...store.keys()].filter((k) => k.startsWith('USER#u1|ENCDATA#'));

// 0. 断片化の前提: 1件 ≒ 270 バイトで 3,000 件 ≒ 810KB → 1アイテムに入らない
const big = b64(810000, 1);
const bundle = { v: 2, salt: 'x' };

let r = await call('GET');
ok(r.status === 200 && r.body.ct === null && r.body.rev === 0, '初回は空');

r = await call('POST', { bundle, ct: 'small', rev: 0 });
ok(r.status === 201 && r.body.rev === 1, '小さい暗号文は今までどおり保存');
ok(!store.get('USER#u1|ENCDATA').ctKey && chunksOf().length === 0, '小さいうちは断片を作らない（本体の形は前と同じ）');

r = await call('POST', { bundle, ct: big, rev: 1 });
ok(r.status === 201 && r.body.rev === 2, '400KB を超える暗号文（仕訳 3,000 件相当）を保存できる');
ok(chunksOf().length === 2, `断片は2つ（本体＋2 = 3分割）: ${chunksOf().length}`);
r = await call('GET');
ok(r.body.ct === big && r.body.rev === 2, '読むと1本の暗号文に戻る');

const big2 = b64(1500000, 2);
r = await call('POST', { bundle, ct: big2, rev: 2 });
ok(r.status === 201 && (await call('GET')).body.ct === big2, '別の大きさで上書きできる');
ok(chunksOf().length === 4, `前の保存の断片は消える: ${chunksOf().length}`);

r = await call('POST', { bundle, ct: big, rev: 2 });
ok(r.status === 409 && r.body.ct === big2 && r.body.rev === 3, 'rev が古いと 409 で、いまの暗号文をつないで返す');
ok(chunksOf().length === 4, '負けた側の断片は残らない');

failNextMainPut = true;
r = await call('POST', { bundle, ct: big, rev: 3 });
ok(r.status === 409, '本体の書き込みで競合したとき');
ok(chunksOf().length === 4 && (await call('GET')).body.ct === big2, '書きかけの断片を消し、元のデータはそのまま');

r = await call('POST', { bundle, ct: 'small2', rev: 3 });
ok(r.status === 201 && (await call('GET')).body.ct === 'small2', '小さく戻せる');
ok(chunksOf().length === 0 && !store.get('USER#u1|ENCDATA').ctKey, '小さく戻すと断片はすべて消える');

r = await call('POST', { bundle, ct: big, rev: 4 });
store.delete(chunksOf()[0]);
r = await call('GET').catch((e) => ({ status: 500, err: e.message }));
ok(r.status >= 500, `断片が欠けていたら、途中までの暗号文を返さずにエラー（${r.err || r.status}）`);

console.log(ng ? `\n${ng} 件 NG` : '\nすべて ok');
process.exit(ng ? 1 : 0);
