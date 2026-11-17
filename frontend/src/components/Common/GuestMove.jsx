import { useEffect, useState } from 'react';
import { useAuth, applyCarriedSettings } from '../../contexts/AuthContext';
import { track } from '../../utils/track';
import { MOVE_ALLOWED_KEY, readBackupMeta } from '../../utils/guestBridge';
import {
  MOVE_FROM_PARAM, hasRestorableBackup, restoreFromBackup, hasLocalGuestContent, bookSummary, localGuestValues, plainSizeText,
  runGuestMoveReplace, runGuestMoveKeepLocal, SWAP_BACKUP_PARAM,
} from '../../utils/guestMove';
import { openGuestBridge } from '../../utils/guestHandoff';

// 既存ゲストの引っ越し（app.kurofukubo.com → kurofukubo.com/app/）。文面はここにまとめる。
// {n}・{w}・{date} は差し込み（仕訳の件数・口座の件数・日付）
export const GUEST_MOVE_TEXT = {
  // app 側の全画面（既存ゲストは引っ越すまで app 側をゲストとして使えない）
  title: 'ゲスト利用の場所が変わりました',
  body: 'ゲストでのご利用は kurofukubo.com/app/ に移りました。いまの帳簿をそのまま引っ越します。',
  sizePlain: '{items} を引き継ぎます', // {items} は 0件でない項目を sizeSep でつないだもの
  sizeJournals: '仕訳 {n}件',
  sizeWallets: '口座 {w}件',
  sizeSep: '・',
  sizeEnc: '暗号化された帳簿をそのまま引き継ぎます。引っ越し先でパスフレーズを1回入力します',
  backupNote: '元の場所にも30日間、控えを残します。',
  button: '引っ越して続ける',
  account: 'アカウントを登録・ログインする方はこちら',
  // ゲスト専用ビルド側
  moving: '帳簿を引っ越しています…',
  movingNote: 'このまま閉じないでください。',
  doneTitle: '引っ越しが完了しました',
  donePlain: '仕訳 {n}件 を引き継ぎました。元の場所には30日間、控えを残しています。',
  doneEnc: '暗号化された帳簿を引き継ぎました。元の場所には30日間、控えを残しています。次の画面でパスフレーズを入力してください。',
  start: 'はじめる',
  failedTitle: '引っ越しを完了できませんでした',
  failedBody: '帳簿は元の場所に残っています。',
  retry: 'もう一度試す',
  conflictTitle: '引っ越し先に、すでに別の帳簿があります',
  conflictBody: 'どちらを使いますか。選ばなかったほうも、30日間は控えとして残します。',
  useOld: '以前の帳簿（{size}）に置き換える',
  useCurrent: 'いまの帳簿（{size}）を使い続ける',
  sizeShort: '仕訳 {n}件',
  sizeShortEnc: '暗号化された帳簿',
  // ゲスト専用ビルドの手動の入口（在否の問い合わせが通らなかった既存の利用者向け）
  existing: '以前から使っている方はこちら',
  // app 側のログイン画面の控え（30日間残る）。戻すとすぐ全画面の案内になり、引っ越しをやり直す
  backup: '以前の帳簿の控えがあります（{date}に引っ越し済み）。控えから戻して、引っ越しをやり直します。',
  restore: '控えから戻して引っ越す',
  restoreFailed: '戻せませんでした。控えはそのまま残っています',
  // ゲスト専用ビルドの設定画面（置き換える前の帳簿の控え）
  swap: '置き換える前の帳簿の控えがあります（{date}から30日間）。いまの帳簿と入れ替えられます（いまの帳簿は控えに残ります）。',
  swapButton: '控えと入れ替える',
};

const GUEST_ONLY = import.meta.env.VITE_GUEST_ONLY === '1';
// app 側のトップ（AuthContext の SIGNUP_URL と同じ既定値。クエリは付けない）
const APP_TOP = (() => { try { return `${new URL(import.meta.env.VITE_SIGNUP_URL || 'https://app.kurofukubo.com/').origin}/`; } catch { return null; } })();
// 設定されているときだけ、通常ビルドの既存ゲストに引っ越しを求める（未設定なら従来どおり。AuthContext の新しいゲストの送り先と同じ値）
const GUEST_HOME_URL = import.meta.env.VITE_GUEST_HOME_URL || '';
export const GUEST_MOVE_REQUIRED = !GUEST_ONLY && !!GUEST_HOME_URL;

const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const dateOf = (at) => { const d = new Date(at); return `${d.getMonth() + 1}月${d.getDate()}日`; };
const shortSize = (sum) => (!sum ? '' : sum.encrypted ? GUEST_MOVE_TEXT.sizeShortEnc : fill(GUEST_MOVE_TEXT.sizeShort, { n: sum.journals }));

/** 既存の画面（AuthPage）と同じ見た目の、中央のカード */
function Screen({ children }) {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg0)', padding: 20 }}>
      <div style={{ background: 'var(--bg2)', border: '1px solid var(--bd)', borderRadius: 16, padding: 28, width: '100%', maxWidth: 420, boxShadow: 'var(--csh)', color: 'var(--tx)' }}>
        {children}
      </div>
    </div>
  );
}
const H = ({ children }) => <h1 style={{ fontSize: 18, margin: '0 0 12px' }}>{children}</h1>;
const P = ({ children, sub }) => <p style={{ fontSize: sub ? 12 : 13.5, color: sub ? 'var(--tx3)' : 'var(--tx2)', lineHeight: 1.8, margin: '0 0 12px' }}>{children}</p>;
// 幅いっぱいのボタン。文字は中央（AuthPage の幅いっぱいのボタンと同じ見え方）
const wideStyle = { width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14 };
const Wide = (props) => <button type="button" className="btn btn-p" style={{ ...wideStyle, marginTop: 8 }} {...props} />;

/** ゲスト専用ビルドで、app 側を使っていた人が自分で戻るためのリンク。帳簿には触らない。通常ビルドには出さない */
export function GuestExistingLink() {
  if (!GUEST_ONLY || !APP_TOP) return null;
  return (
    <a href={APP_TOP} onClick={() => track('guest_existing_click')}
      style={{ fontSize: 11.5, color: 'var(--tx2)', textDecoration: 'underline' }}>
      {GUEST_MOVE_TEXT.existing}
    </a>
  );
}

/**
 * 通常ビルドの既存ゲスト向けの全画面（GUEST_MOVE_REQUIRED のときだけ App.jsx が出す）。閉じる・あとで、は無い。
 * 押したことが、kurofukubo.com/app/ がここの受け渡しページ（guest-export.html）から帳簿を読む許可の印になる（10分）。
 * 帳簿が空（既定の科目だけ）の人は引き継ぐものが無いので、印と空の帳簿を片付けて、そのまま送る。
 */
export function GuestMoveScreen() {
  const { exitGuest } = useAuth();
  const [summary] = useState(() => bookSummary(localGuestValues(localStorage)));
  const empty = !hasLocalGuestContent(localStorage);
  useEffect(() => {
    if (!empty) return;
    localStorage.removeItem('kk4_guest');
    localStorage.removeItem('kk_guest');
    window.location.replace(GUEST_HOME_URL);
  }, [empty]);
  if (empty) return null;
  const move = () => {
    let to;
    try { to = new URL(GUEST_HOME_URL); } catch { return; }
    to.searchParams.set('from', MOVE_FROM_PARAM);
    localStorage.setItem(MOVE_ALLOWED_KEY, String(Date.now()));
    track('guest_move_start');
    window.location.assign(to.href);
  };
  return (
    <Screen>
      <H>{GUEST_MOVE_TEXT.title}</H>
      <P>{GUEST_MOVE_TEXT.body}</P>
      {summary && (summary.encrypted || plainSizeText(summary, GUEST_MOVE_TEXT)) && <P>{summary.encrypted ? GUEST_MOVE_TEXT.sizeEnc : plainSizeText(summary, GUEST_MOVE_TEXT)}</P>}
      <P sub>{GUEST_MOVE_TEXT.backupNote}</P>
      <Wide onClick={move}>{GUEST_MOVE_TEXT.button}</Wide>
      <p style={{ textAlign: 'center', margin: '16px 0 0' }}>
        <a href="#" onClick={(e) => { e.preventDefault(); exitGuest(); }} style={{ fontSize: 12, color: 'var(--tx2)', textDecoration: 'underline' }}>
          {GUEST_MOVE_TEXT.account}
        </a>
      </p>
    </Screen>
  );
}

/**
 * ゲスト専用ビルドの引っ越しの画面（AuthContext の guestMove があるとき App.jsx が出す）。
 * moving → done（はじめる）／ failed（もう一度試す＝app 側の全画面へ）／ conflict（どちらを使うか選ぶ）
 */
export function GuestMoveFlow() {
  const { guestMove, setGuestMove, finishGuestMove } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!guestMove) return null;
  const retry = () => { window.location.assign(APP_TOP); };

  if (guestMove.phase === 'moving') {
    return <Screen><H>{GUEST_MOVE_TEXT.moving}</H><P sub>{GUEST_MOVE_TEXT.movingNote}</P></Screen>;
  }
  if (guestMove.phase === 'done') {
    const s = guestMove.summary;
    return (
      <Screen>
        <H>{GUEST_MOVE_TEXT.doneTitle}</H>
        <P>{s?.encrypted ? GUEST_MOVE_TEXT.doneEnc : fill(GUEST_MOVE_TEXT.donePlain, { n: s?.journals ?? 0 })}</P>
        <Wide onClick={finishGuestMove}>{GUEST_MOVE_TEXT.start}</Wide>
      </Screen>
    );
  }
  if (guestMove.phase === 'conflict') {
    // 選んだあとの処理は guestMove.js（どちらの帳簿も、選ばなかったほうは控えに残る）
    const choose = async (replace) => {
      setBusy(true);
      const bridge = openGuestBridge(`${APP_TOP}guest-export.html`);
      let r;
      try {
        r = replace
          ? await runGuestMoveReplace({ storage: localStorage, ask: bridge.ask, now: Date.now(), values: guestMove.values, fp: guestMove.fp })
          : await runGuestMoveKeepLocal({ ask: bridge.ask, fp: guestMove.fp });
      } catch { r = { outcome: 'error' }; }
      bridge.close();
      setBusy(false);
      const ok = ['moved', 'kept', 'clear-no-reply', 'clear-refused'].includes(r.outcome);
      // 置き換えたなら以前の設定を入れ、使い続けるならこちらの設定を残して足りないものだけ足す（完了の条件には含めない）
      if (ok) applyCarriedSettings(guestMove.settings, replace ? 'move' : 'keep');
      if (r.outcome === 'moved' || r.outcome === 'kept') track('guest_move_done');
      else if (ok) track('guest_move_received');
      setGuestMove(ok ? { phase: 'done', summary: bookSummary(localGuestValues(localStorage)) } : { phase: 'failed' });
    };
    return (
      <Screen>
        <H>{GUEST_MOVE_TEXT.conflictTitle}</H>
        <P>{GUEST_MOVE_TEXT.conflictBody}</P>
        <Wide disabled={busy} onClick={() => choose(true)}>{fill(GUEST_MOVE_TEXT.useOld, { size: shortSize(guestMove.incoming) })}</Wide>
        <button type="button" className="btn btn-g" style={{ ...wideStyle, marginTop: 10 }} disabled={busy} onClick={() => choose(false)}>
          {fill(GUEST_MOVE_TEXT.useCurrent, { size: shortSize(guestMove.current) })}
        </button>
      </Screen>
    );
  }
  return (
    <Screen>
      <H>{GUEST_MOVE_TEXT.failedTitle}</H>
      <P>{GUEST_MOVE_TEXT.failedBody}</P>
      <Wide onClick={retry}>{GUEST_MOVE_TEXT.retry}</Wide>
    </Screen>
  );
}

/**
 * 通常ビルドのログイン画面に出す。引っ越しの控えがあり、有効なゲスト帳簿が無いときだけ。
 * 押すと控えを元のキーへ戻し（書く → 確かめる → 控えを消す）、ゲストとして再開する（再読み込みで全画面の案内になる）
 */
export function GuestRestoreNotice() {
  const [meta] = useState(() => { try { return GUEST_ONLY ? null : hasRestorableBackup(localStorage); } catch { return null; } });
  const [failed, setFailed] = useState(false);
  if (!meta) return null;
  const restore = () => {
    if (restoreFromBackup(localStorage) !== 'restored') { setFailed(true); return; }
    track('guest_backup_restore');
    window.location.reload();
  };
  return (
    <div style={{ marginBottom: 16, padding: '10px 12px', border: '1px solid var(--ac)', borderRadius: 8, fontSize: 12.5, color: 'var(--tx)' }}>
      <p style={{ margin: '0 0 8px' }}>{fill(GUEST_MOVE_TEXT.backup, { date: dateOf(meta.at) })}</p>
      <button type="button" className="btn btn-p btn-s" onClick={restore}>{GUEST_MOVE_TEXT.restore}</button>
      {failed && <p style={{ margin: '8px 0 0', color: 'var(--red)' }}>{GUEST_MOVE_TEXT.restoreFailed}</p>}
    </div>
  );
}

/**
 * ゲスト専用ビルドの設定画面に出す。「以前の帳簿に置き換える」を選んだ人の、置き換える前の帳簿の控え（30日間）。
 * 入れ替えは起動時に行う（帳簿を読み込む前に。表示中の帳簿が書き戻して入れ替えを壊さないように）
 */
export function GuestSwapNotice() {
  const [meta] = useState(() => { try { return GUEST_ONLY ? readBackupMeta(localStorage) : null; } catch { return null; } });
  if (!meta) return null;
  return (
    <div style={{ margin: '0 0 16px', padding: '10px 12px', border: '1px solid var(--bd)', borderRadius: 8, fontSize: 12.5, color: 'var(--tx)' }}>
      <p style={{ margin: '0 0 8px' }}>{fill(GUEST_MOVE_TEXT.swap, { date: dateOf(meta.at) })}</p>
      <button type="button" className="btn btn-g btn-s" onClick={() => window.location.assign(`${import.meta.env.BASE_URL}?${SWAP_BACKUP_PARAM}=1`)}>
        {GUEST_MOVE_TEXT.swapButton}
      </button>
    </div>
  );
}
