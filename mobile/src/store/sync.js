// 未送信の操作をサーバーへ反映する。
//
// 基本方針は「スナップショットを上書きしない」こと。オフライン中に溜めた操作を
// サーバーの最新状態へ載せ直す（db/intents.js の意図の再適用）。丸ごと上書きすると、
// 他端末が同じ間に記帳した仕訳を黙って消す。
//
// アカウントには2形態あり、経路が根本的に違う:
//   暗号化あり … データセット全体が1ブロブ(/api/encdata)。rev で楽観的排他。
//   暗号化なし … コレクションごとに別エンドポイント。仕訳と科目は1件ずつ、他は全置換。
import * as api from '../api/client';
import * as coll from '../api/collections';
import { open, seal } from '../crypto';
import { applyIntents } from '../db/intents';
import { journalToSend, unbalanced } from './journalSend';

const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

const COLLECTIONS =['accounts', 'journals', 'tags', 'allocs', 'wallets', 'presets', 'budgets', 'recurring', 'rules'];
export const normalize = (raw) => Object.fromEntries(COLLECTIONS.map((c) => [c, raw?.[c] || []]));

// サーバー側が「全置換 + 版番号」で受けるコレクション
const VERSIONED = {
  budgets: coll.budgets, recurring: coll.recurring, presets: coll.presets,
  rules: coll.rules, allocs: coll.allocs,
};
// 版番号なしの全置換
const PLAIN = { tags: coll.tags, wallets: coll.wallets };

/** 暗号化アカウント: 復号 → 意図を再適用 → 封緘して送る。409 は取り直して1回だけ再試行。 */
async function pushEncrypted(dek, intents) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ed = await api.encdata.get();
    const server = normalize(ed?.ct ? open(dek, ed.ct) : {});
    const merged = applyIntents(server, intents);
    try {
      const saved = await api.encdata.save({ bundle: ed.bundle, ct: seal(dek, merged), rev: ed.rev || 0 });
      return { dataset: merged, rev: saved.rev, notes: [] };
    } catch (e) {
      if (e.status !== 409) throw e; // 409＝他端末が先に保存した。取り直してやり直す。
    }
  }
  throw new Error('他の端末と競合が続いています。時間をおいて再試行してください');
}

/** 平文アカウント: 仕訳・科目は1件ずつ、その他はコレクション単位で全置換。 */
async function pushPlain(intents, local, ctx) {
  const snapshot = await api.data.exportAll();
  const server = normalize(snapshot);
  const revs = snapshot.revs || {};
  const notes = [];

  // サーバーは作成時に自前で id を採番する。オフラインで作った仕訳の id は通らないので、
  // 対応表を持ち、後続の更新・削除を採番後の id へ読み替える。
  // ⚠ 対応表は端末に永続化したものから始める。毎回まっさらにすると、
  //   既にサーバーへ作ったものを「無い」と判断して作り直し、帳簿が重複する。
  const idMap = new Map(ctx?.idMap || []);
  const rid = (id) => idMap.get(id) || id;
  const learn = async (localId, serverId) => {
    idMap.set(localId, serverId);
    // 途中で落ちても次回に効くよう、その場で書く。
    await ctx?.rememberId?.(localId, serverId);
  };

  /**
   * 科目IDを参照している側にも採番結果を反映する。
   *
   * ⚠ 以前は rid を intent.item.id にしか使っておらず、仕訳の lines[].accountId や
   *   口座の accountId は端末で作った古いIDのまま送っていた。サーバーは科目を作るとき
   *   uuid を振り直す（backend/src/handlers/accounts.js）ので、参照先の無い仕訳が
   *   出来上がる。貸借が合わなくなり、残高も出ない。画面上はエラーにならないので
   *   気づけない。
   *
   * 科目を作る意図は口座・仕訳より先に積まれる前提（画面側がその順で save する）。
   */
  const remap = (item) => {
    let out = item;
    if (Array.isArray(item.lines)) {
      out = { ...out, lines: item.lines.map((l) => (l.accountId ? { ...l, accountId: rid(l.accountId) } : l)) };
    }
    for (const k of ['accountId', 'drAccountId', 'crAccountId']) {
      if (out[k]) out = { ...out, [k]: rid(out[k]) };
    }
    return out;
  };

  // ⚠ 仕訳は、意図に積んだ時点の中身ではなく、端末にいまある最新の中身を送る（2026-12-09）。
  //   以前は意図の中身をそのまま送っていたため、借方と貸方の合わない仕訳が1件積まれると
  //   サーバーに断られ続け、後ろの操作も全部止まった。利用者がその仕訳を直しても消しても、
  //   古い意図が先に送られるので抜け出せなかった。
  const localJournals = new Map((local?.journals || []).map((j) => [j.id, j]));

  const perItem = {
    journals: { ep: coll.journals, ids: new Set(server.journals.map((j) => j.id)) },
    accounts: { ep: coll.accounts, ids: new Set(server.accounts.map((a) => a.id)) },
  };
  const bulk = new Set();

  for (const intent of intents) {
    const target = perItem[intent.c];
    if (target) {
      const { ep, ids } = target;
      if (intent.t === 'upsert') {
        let item = intent.item;
        if (intent.c === 'journals') {
          item = journalToSend(item, localJournals);
          if (!item) continue; // 端末で消した仕訳。後ろの remove の意図で片付く
          const bad = unbalanced(item);
          if (bad) throw new Error(bad);
        }
        const { id, ...body } = remap(item);
        const sid = rid(id);
        if (ids.has(sid)) await ep.update(sid, body);
        else {
          // ⚠ 端末のIDを添えて作る（2026-12-11）。返事を受け取れずに送り直しても、サーバーは同じIDの2件目を作らない。
          //   添えるのは UUID の形のときだけ（古い形のIDはサーバーが受け取らず、今までどおり振り直す）。
          let created;
          try {
            created = await ep.create(isUuid(id) ? { id, ...body } : body);
          } catch (e) {
            // 410＝そのIDはサーバーで消された（別の端末やウェブで削除済み）。作り直さずに読み飛ばす
            if (e.status === 410) continue;
            throw e;
          }
          await learn(id, created.id); ids.add(created.id);
        }
      } else if (intent.t === 'remove') {
        const sid = rid(intent.id);
        if (ids.has(sid)) { await ep.remove(sid); ids.delete(sid); }
      }
    } else {
      bulk.add(intent.c);
    }
  }

  // 全置換のコレクションは、意図を1件ずつ送らず最終状態をまとめて送る（Web 版と同じ扱い）。
  for (const c of bulk) {
    // 全置換のコレクションも科目IDを参照する（口座・予算・タグ配分・自動仕訳ルール・
    // プリセット・定期取引）。採番し直された分を反映してから送る。
    const items = (local[c] || []).map(remap);
    if (PLAIN[c]) { await PLAIN[c].save(items); continue; }
    const ep = VERSIONED[c];
    if (!ep) continue;
    try {
      await ep.save(items, revs[c] ?? 0);
    } catch (e) {
      if (e.status !== 409) throw e;
      const fresh = await ep.list(); // 他端末が先に保存していた。版番号を取り直して1回だけ再試行。
      await ep.save(items, fresh.rev);
    }
  }

  // サーバーが採番した id を手元へ反映するため、権威的な状態を取り直す。
  return { dataset: normalize(await api.data.exportAll()), rev: 0, notes };
}

/** アカウントの形態を判定して同期する。 */
export async function syncNow({ dek, local, pending, idMap, rememberId }) {
  const ed = await api.encdata.get().catch(() => null);
  const encrypted = !!(ed && ed.bundle);
  if (encrypted && !dek) throw new Error('暗号化が有効です。先に解錠してください');

  const result = encrypted
    ? await pushEncrypted(dek, pending.map((p) => p.intent))
    : await pushPlain(pending.map((p) => p.intent), local, { idMap, rememberId });

  // 同期中に積まれた操作を巻き込まないよう、処理した最後の seq までを消す。
  return { ...result, upTo: pending.length ? pending[pending.length - 1].seq : 0 };
}
