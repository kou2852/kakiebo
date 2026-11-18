import { v4 as uuid } from 'uuid';
import { CognitoIdentityProviderClient, AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { getItem, putItem, putItemWithRev, getRev, bumpRev, isRevConflict, touchLastSeen, queryByPrefix, queryAll, batchPut, batchDelete } from '../lib/db.js';
import { getUserId, parseBody, ok, created, noContent, badRequest, unauthorized, conflict, serverError, tooLong } from '../middleware/apiHelper.js';
import { DELETE_REASON_TABLE, INQUIRY_TABLE, opsDelete, opsPut, opsQuery } from '../lib/opsTables.js';
import { mergeThreads } from './inquiries.js';
import { splitCt, chunkItems, chunkSks, joinCt, PREFIX as ENC_PREFIX } from '../lib/encChunks.js';

const cognito = new CognitoIdentityProviderClient({});

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return noContent();
  const userId = getUserId(event);
  if (!userId) return unauthorized();

  const method = event.httpMethod;
  const path = event.resource;

  // ── Tags ──
  if (path === '/api/tags' && method === 'GET') {
    return ok((await queryByPrefix(userId, 'TAG#')).map(strip));
  }
  if (path === '/api/tags' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    // { items: [...] } は全置換（送られてこなかったものは削除する）。他のコレクションと同じ形式。
    // 素の配列・単体は rev 導入前のクライアント互換で追記のみ（＝削除が伝わらない）。
    const fullReplace = Array.isArray(body?.items);
    const tags = fullReplace ? body.items : (Array.isArray(body) ? body : [body]);
    for (const t of tags) {
      if (tooLong(t.name, 100)) return badRequest('タグ名は100文字以内です');
      if (tooLong(t.note, 300)) return badRequest('備考は300文字以内です');
    }
    const items = tags.map((t) => ({
      SK: `TAG#${t.id || uuid()}`,
      id: t.id || uuid(),
      name: t.name,
      color: t.color || '#6090d8',
      note: t.note || '',
    }));
    if (fullReplace) {
      await replaceCollection(userId, await queryByPrefix(userId, 'TAG#'), items);
    } else {
      await batchPut(userId, items); // 旧クライアント（配列送信）は従来どおり追記のみ
    }
    return created(items.map(strip));
  }

  // ── Wallets ──
  if (path === '/api/wallets' && method === 'GET') {
    return ok((await queryByPrefix(userId, 'WALLET#')).map(strip));
  }
  if (path === '/api/wallets' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const fullReplace = Array.isArray(body?.items);
    const wallets = fullReplace ? body.items : (Array.isArray(body) ? body : [body]);
    for (const w of wallets) {
      if (tooLong(w.name, 100)) return badRequest('口座名は100文字以内です');
      if (tooLong(w.defaultTagName, 50)) return badRequest('デフォルトタグ名は50文字以内です');
      if (tooLong(w.note, 300)) return badRequest('備考は300文字以内です');
    }
    const items = wallets.map((w) => ({
      SK: `WALLET#${w.id || uuid()}`,
      id: w.id || uuid(),
      name: w.name,
      accountId: w.accountId,
      defaultTagName: w.defaultTagName || '',
      defaultTagColor: w.defaultTagColor || '#888',
      note: w.note || '',
    }));
    if (fullReplace) {
      await replaceCollection(userId, await queryByPrefix(userId, 'WALLET#'), items);
    } else {
      await batchPut(userId, items); // 旧クライアント（配列送信）は従来どおり追記のみ
    }
    return created(items.map(strip));
  }

  // ── Allocs（タグ配分: 口座残高のうち何をいくら取り分けるか） ──
  // 保存先が無く /api/import 経由でしか永続化されていなかったため、端末を変えると消えていた。
  // id を持たず accountId + tagId で一意なので、他の全置換コレクションと同じ扱いにする。
  if (path === '/api/allocs' && method === 'GET') {
    const items = (await queryByPrefix(userId, 'ALLOC#')).map(strip);
    return ok({ items, rev: await getRev(userId, 'ALLOC') });
  }
  if (path === '/api/allocs' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const { list, rev } = parseCollection(body);
    // マイナスの配分は他のタグからの借り（タグ付け替え）。0 だけを捨てる
    const items = list
      .filter((a) => a.accountId && a.tagId && Number.isFinite(a.amount) && a.amount !== 0)
      .map((a) => ({
        SK: `ALLOC#${a.accountId}#${a.tagId}`,
        accountId: a.accountId,
        tagId: a.tagId,
        amount: a.amount,
      }));
    const nextRev = await guardedReplace(userId, 'ALLOC', 'ALLOC#', items, rev);
    if (nextRev === 'NO_REV') return badRequest('rev は必須です');
    if (nextRev === false) return conflict({ rev: await getRev(userId, 'ALLOC') });
    return created({ items: items.map(strip), rev: nextRev });
  }

  // ── Budgets ──
  if (path === '/api/budgets' && method === 'GET') {
    const items = (await queryByPrefix(userId, 'BUDGET#')).map(strip);
    return ok({ items, rev: await getRev(userId, 'BUDGET') });
  }
  if (path === '/api/budgets' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const { list, rev } = parseCollection(body);
    const items = list.filter((b) => b.amount > 0).map((b) => ({
      SK: `BUDGET#${b.accountId}`,
      accountId: b.accountId,
      amount: b.amount,
    }));
    const nextRev = await guardedReplace(userId, 'BUDGET', 'BUDGET#', items, rev);
    if (nextRev === 'NO_REV') return badRequest('rev は必須です');
    if (nextRev === false) return conflict({ rev: await getRev(userId, 'BUDGET') });
    return created({ items: items.map(strip), rev: nextRev });
  }

  // ── Recurring（定期取引: 全置換保存。削除・編集・nextDate更新を反映） ──
  if (path === '/api/recurring' && method === 'GET') {
    const items = (await queryByPrefix(userId, 'RECURRING#')).map(strip);
    return ok({ items, rev: await getRev(userId, 'RECURRING') });
  }
  if (path === '/api/recurring' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const { list, rev } = parseCollection(body);
    for (const r of list) {
      if (tooLong(r.name, 100)) return badRequest('名前は100文字以内です');
      if (tooLong(r.desc, 200)) return badRequest('摘要は200文字以内です');
    }
    const items = list.map((r) => ({
      SK: `RECURRING#${r.id || uuid()}`,
      id: r.id || uuid(),
      name: r.name,
      frequency: r.frequency,
      day: r.day,
      nextDate: r.nextDate,
      desc: r.desc || '',
      lines: r.lines || [],
    }));
    const nextRev = await guardedReplace(userId, 'RECURRING', 'RECURRING#', items, rev);
    if (nextRev === 'NO_REV') return badRequest('rev は必須です');
    if (nextRev === false) return conflict({ rev: await getRev(userId, 'RECURRING') });
    return created({ items: items.map(strip), rev: nextRev });
  }

  // ── Presets（プリセット: 全置換保存。削除・編集を反映） ──
  if (path === '/api/presets' && method === 'GET') {
    const items = (await queryByPrefix(userId, 'PRESET#')).map(strip);
    return ok({ items, rev: await getRev(userId, 'PRESET') });
  }
  if (path === '/api/presets' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const { list, rev } = parseCollection(body);
    for (const p of list) {
      if (tooLong(p.name, 100)) return badRequest('名前は100文字以内です');
      if (tooLong(p.desc, 200)) return badRequest('摘要は200文字以内です');
    }
    const items = list.map((p) => ({
      SK: `PRESET#${p.id || uuid()}`,
      id: p.id || uuid(),
      walletId: p.walletId || '',
      type: p.type || 'out',
      name: p.name,
      desc: p.desc || '',
      lines: p.lines || [],
    }));
    const nextRev = await guardedReplace(userId, 'PRESET', 'PRESET#', items, rev);
    if (nextRev === 'NO_REV') return badRequest('rev は必須です');
    if (nextRev === false) return conflict({ rev: await getRev(userId, 'PRESET') });
    return created({ items: items.map(strip), rev: nextRev });
  }

  // ── Rules（自動仕訳ルール: 全置換保存。削除・編集を反映） ──
  if (path === '/api/rules' && method === 'GET') {
    const items = (await queryByPrefix(userId, 'RULE#')).map(strip);
    return ok({ items, rev: await getRev(userId, 'RULE') });
  }
  if (path === '/api/rules' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    const { list, rev } = parseCollection(body);
    for (const r of list) {
      if (tooLong(r.keyword, 100)) return badRequest('キーワードは100文字以内です');
    }
    const items = list.map((r) => ({
      SK: `RULE#${r.id || uuid()}`,
      id: r.id || uuid(),
      keyword: r.keyword,
      drAccountId: r.drAccountId || '',
      crAccountId: r.crAccountId || '',
      tagId: r.tagId || '',
    }));
    const nextRev = await guardedReplace(userId, 'RULE', 'RULE#', items, rev);
    if (nextRev === 'NO_REV') return badRequest('rev は必須です');
    if (nextRev === false) return conflict({ rev: await getRev(userId, 'RULE') });
    return created({ items: items.map(strip), rev: nextRev });
  }

  // ── E2E暗号化データ（方式A: データセット全体を1ブロブで保管。鍵バンドルは平文鍵を含まない） ──
  if (path === '/api/encdata' && method === 'GET') {
    // E2E利用者はここでデータを読み込み /api/export を通らないため、計測はこちらにも要る
    await markSeen(userId);
    const item = await getItem(userId, 'ENCDATA');
    return ok(item
      ? { bundle: item.bundle || null, ct: await readCt(userId, item), rev: item.rev || 0 }
      : { bundle: null, ct: null, rev: 0 });
  }
  if (path === '/api/encdata' && method === 'POST') {
    const body = parseBody(event);
    if (!body) return badRequest('Invalid JSON');
    // rev は必須。ブロブ全置換なので、rev 無しを通すと他端末の暗号文を無条件で消せてしまう。
    if (body.rev === undefined) return badRequest('rev は必須です');
    if (body.ct != null && typeof body.ct !== 'string') return badRequest('ct が不正です');
    // 400KB を超える暗号文は断片に分けて置く（lib/encChunks.js）。断片を先に書き、本体の条件つき書き込みで確定する
    const parts = splitCt(body.ct || null);
    const ctKey = parts.length > 1 ? uuid() : null;
    const payload = { bundle: body.bundle || null, ct: parts[0], ...(ctKey ? { ctKey, ctParts: parts.length } : {}) };
    const mine = ctKey ? chunkItems(ctKey, parts) : [];
    if (mine.length) await batchPut(userId, mine);
    let rev = null;
    {
      try {
        const res = await putItemWithRev(userId, 'ENCDATA', payload, body.rev, { returnOld: true });
        rev = res.rev;
        // 置き換えた前の本体が指していた断片を片付ける。失敗しても、どこからも指されない断片が残るだけ
        const stale = chunkSks(res.old);
        if (stale.length) await batchDelete(userId, stale).catch((e) => console.error('ENCDATA_CHUNK_CLEANUP', e?.name));
      } catch (e) {
        if (mine.length) await batchDelete(userId, mine.map((c) => c.SK)).catch(() => {});
        if (!isRevConflict(e)) throw e;
        // 他端末が先に保存していた。本体の書き込みは起きていない（自分の断片は上で消した）。
        // E2Eなのでサーバーは中身を統合できず、突き合わせはクライアントで行う。
        const cur = await getItem(userId, 'ENCDATA');
        return conflict({ bundle: cur?.bundle || null, ct: await readCt(userId, cur), rev: cur?.rev || 0 });
      }
    }
    // 有効化時: サーバー上の平文データ(per-type items)を削除し、暗号文だけ残す（PROFILE/ENCDATA/REV#は保持）。
    // 中身のある暗号文が保存できたときだけ消す。空のまま消すと平文だけが失われる。
    if (body.clearPlaintext && payload.ct) {
      const all = await queryAll(userId);
      const toDel = all.map((x) => x.SK)
        .filter((sk) => sk !== 'PROFILE' && sk !== 'ENCDATA' && !sk.startsWith(ENC_PREFIX) && !sk.startsWith('REV#'));
      if (toDel.length) await batchDelete(userId, toDel);
    }
    return created({ ok: true, rev });
  }

  // ── Export (全データ一括取得) ──
  if (path === '/api/export' && method === 'GET') {
    // 通常利用者はアプリ起動時にここを通る（暗号化利用者は /api/encdata 側で記録）
    await markSeen(userId);
    const [accounts, journals, tags, wallets, budgets, presets, recurring, rules, allocs,
      revBudget, revPreset, revRecurring, revRule, revAlloc] = await Promise.all([
      queryByPrefix(userId, 'ACCOUNT#'),
      queryByPrefix(userId, 'JOURNAL#'),
      queryByPrefix(userId, 'TAG#'),
      queryByPrefix(userId, 'WALLET#'),
      queryByPrefix(userId, 'BUDGET#'),
      queryByPrefix(userId, 'PRESET#'),
      queryByPrefix(userId, 'RECURRING#'),
      queryByPrefix(userId, 'RULE#'),
      queryByPrefix(userId, 'ALLOC#'),
      getRev(userId, 'BUDGET'),
      getRev(userId, 'PRESET'),
      getRev(userId, 'RECURRING'),
      getRev(userId, 'RULE'),
      getRev(userId, 'ALLOC'),
    ]);
    return ok({
      accounts: accounts.map(strip),
      journals: journals.map(strip),
      tags: tags.map(strip),
      wallets: wallets.map(strip),
      budgets: budgets.map(strip),
      presets: presets.map(strip),
      recurring: recurring.map(strip),
      rules: rules.map(strip),
      allocs: allocs.map(strip),
      // 楽観的排他用の版番号。初期ロードで受け取るためここに載せる。
      // ユーザーがダウンロードするバックアップJSONには含めない（クライアント側で除去する）。
      revs: { budgets: revBudget, presets: revPreset, recurring: revRecurring, rules: revRule, allocs: revAlloc },
      exportedAt: new Date().toISOString(),
    });
  }

  // ── Import (全データ一括復元) ──
  if (path === '/api/import' && method === 'POST') {
    const body = parseBody(event);
    if (!body || !body.accounts) return badRequest('Invalid import data');

    const items = [];
    // クライアント由来のキー(SK/PK/GSI1SK)は破棄し、サーバー側で権威的に付与する
    const clean = (r) => { const { SK, PK, GSI1SK, ...rest } = r; return rest; };
    const map = (arr, prefix, idField = 'id') =>
      (arr || []).forEach((r) => { if (r?.[idField]) items.push({ ...clean(r), SK: `${prefix}${r[idField]}` }); });

    map(body.accounts, 'ACCOUNT#');
    map(body.tags, 'TAG#');
    map(body.wallets, 'WALLET#');
    map(body.presets, 'PRESET#');
    map(body.recurring, 'RECURRING#');
    map(body.rules, 'RULE#');
    (body.journals || []).forEach((j) => {
      if (j?.id) items.push({ ...clean(j), SK: `JOURNAL#${j.id}`, GSI1SK: j.date });
    });
    (body.budgets || []).forEach((b) => {
      if (b?.accountId) items.push({ ...clean(b), SK: `BUDGET#${b.accountId}` });
    });
    (body.allocs || []).forEach((a) => {
      if (a?.accountId && a?.tagId) items.push({ ...clean(a), SK: `ALLOC#${a.accountId}#${a.tagId}` });
    });

    // 過大なペイロードによる DoS / コスト増を防ぐ上限
    const MAX_IMPORT_ITEMS = 10000;
    if (items.length > MAX_IMPORT_ITEMS) {
      return badRequest(`インポート件数が上限(${MAX_IMPORT_ITEMS}件)を超えています`);
    }

    await batchPut(userId, items);
    return created({ imported: items.length });
  }

  // ── アカウント削除（全データ削除 + Cognitoユーザー削除）──
  if (path === '/api/account' && method === 'DELETE') {
    // 任意の退会理由。家計データではない自由記述のみ。外部送信はしない。
    // 退会理由のテーブルに残す（誰の退会かは持たない）。ログの行は、管理画面が新しいテーブルへ移り終えるまで残す。
    // データ削除前に記録する（削除後はユーザーに紐づく情報が残らないため）。
    const body = parseBody(event);
    if (body?.reason && typeof body.reason === 'string' && body.reason.trim()) {
      const reason = body.reason.trim().slice(0, 500);
      console.log('ACCOUNT_DELETE_REASON', JSON.stringify({ reason }));
      const at = new Date().toISOString();
      await opsPut(DELETE_REASON_TABLE, { PK: 'REASON', SK: `REASON#${at}#${uuid()}`, reason, at });
    }

    // 問い合わせは退会しても残す（2026-10-12 指示）。ただし本人の印（sub）は外し、PK=DELETED に移す。
    // 移行前の問い合わせは家計データのテーブルにあり、このあと家計データと一緒に消えるので、先に写しておく。
    // 写せなかったら退会を止める（消えたあとでは取り戻せない）。
    const pk = `USER#${userId}`;
    const [fresh, legacy] = await Promise.all([opsQuery(INQUIRY_TABLE, pk, 'INQUIRY#'), queryByPrefix(userId, 'INQUIRY#')]);
    const strip2 = ({ PK, SK, ...rest }) => rest;
    const threads = mergeThreads(fresh.map(strip2), legacy.map(strip2));
    const deletedAt = new Date().toISOString();
    for (const t of threads) {
      await opsPut(INQUIRY_TABLE, { ...t, PK: 'DELETED', SK: `INQUIRY#${t.id}`, deletedAt });
    }
    for (const t of fresh) await opsDelete(INQUIRY_TABLE, pk, t.SK);

    // 1. このユーザーの DynamoDB 全アイテムを削除
    const all = await queryAll(userId);
    if (all.length) await batchDelete(userId, all.map((i) => i.SK));

    // 1-2. 本当に消えたかを確認する。ここを飛ばすと、削除が一部失敗したまま
    // Cognito だけ消えて「本人はログインできないのに家計データは残る」状態になる。
    // 残っている場合は Cognito を消さずにエラーを返し、本人が再実行できるようにする。
    const remaining = await queryAll(userId);
    if (remaining.length) {
      console.error('ACCOUNT_DELETE_INCOMPLETE', JSON.stringify({ remaining: remaining.length }));
      return serverError('データの削除が完了しませんでした。お手数ですが、時間をおいて再度お試しください。');
    }

    // 2. Cognito ユーザー本体を削除（SRP/Google 両対応で AdminDeleteUser を使用）
    const username = event.requestContext?.authorizer?.claims?.['cognito:username'];
    if (username && process.env.USER_POOL_ID) {
      await cognito.send(new AdminDeleteUserCommand({
        UserPoolId: process.env.USER_POOL_ID,
        Username: username,
      }));
    }
    return noContent();
  }

  return badRequest('Unsupported operation');
}

/** ENCDATA の ct を組み立てる。断片に分けていれば、その保存の断片を読んでつなぐ */
async function readCt(userId, main) {
  if (!main) return null;
  if (!(Number(main.ctParts) > 1)) return main.ct || null;
  const chunks = await queryByPrefix(userId, `${ENC_PREFIX}${main.ctKey}#`);
  return joinCt(main, chunks);
}

function strip(item) {
  const { PK, SK, GSI1SK, updatedAt, ...rest } = item;
  return rest;
}

/**
 * コレクションの入れ替え。先に put し、送られてこなかった分だけ後から delete する。
 * 逆順（全削除→全挿入）にすると、その間で失敗したときに何も残らない
 * （BatchWrite にトランザクションは無く、確定した削除は巻き戻らない）。
 * この順序なら、途中で落ちても古いアイテムが残るだけで済む。
 * 変更のないアイテムを消して入れ直す無駄も無くなる。
 */
async function replaceCollection(userId, existing, items) {
  if (items.length) await batchPut(userId, items);
  const keep = new Set(items.map((i) => i.SK));
  const toDel = existing.map((e) => e.SK).filter((sk) => !keep.has(sk));
  if (toDel.length) await batchDelete(userId, toDel);
}

/**
 * 最終利用日の記録。アプリを開いたときに通る読み取り経路から呼ぶ。
 * 同じ日の2回目以降は条件式で弾かれるので、書き込みは1ユーザー1日1回。
 * 計測が失敗しても本来の処理は続ける（数字のために機能を止めない）。
 */
async function markSeen(userId) {
  try {
    await touchLastSeen(userId, new Date().toISOString().slice(0, 10));
  } catch (e) {
    if (!isRevConflict(e)) console.warn('lastSeen 更新に失敗:', e?.message);
  }
}

/**
 * body から一覧と rev を取り出す。
 * 配列を直接送ってくるのは rev 導入前のクライアント（rev は undefined になる）。
 */
function parseCollection(body) {
  if (Array.isArray(body)) return { list: body, rev: undefined };
  if (Array.isArray(body?.items)) return { list: body.items, rev: body.rev };
  return { list: [body], rev: undefined };
}

/**
 * 版番号を確認してからコレクションを入れ替える。
 * rev は必須。未指定は 'NO_REV' を返し、呼び出し元が 400 を返す。
 * 全置換なので、rev 無しを通すと他端末の更新を無条件で消せてしまう。
 * 他端末が先に更新していたら false を返す（呼び出し元が 409 を返す）。
 * rev はデータ書き込みより先に進める。逆順にすると2端末が同時に通過できてしまう。
 */
async function guardedReplace(userId, name, prefix, items, rev) {
  if (rev === undefined) return 'NO_REV';
  let nextRev;
  try { nextRev = await bumpRev(userId, name, rev); }
  catch (e) { if (isRevConflict(e)) return false; throw e; }
  const existing = await queryByPrefix(userId, prefix);
  await replaceCollection(userId, existing, items);
  return nextRev;
}
