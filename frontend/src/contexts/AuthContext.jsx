import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { setTokenProvider, account as accountApi } from '../api/client';
import { track, trackOnce } from '../utils/track';
import { LP_PENDING_KEY, openGuestBridge } from '../utils/guestHandoff';
import { PRESENCE_CHECKED_KEY, runGuestEntry, askGuestPresence, hasExistingUse } from '../utils/guestPresence';
import {
  MOVE_FROM_PARAM, runGuestMoveIn, guestHomeRedirect, runBackupPurge, hasRestorableBackup,
  moveResultPhase, swapWithBackup, SWAP_BACKUP_PARAM, mergeCarriedSettings,
} from '../utils/guestMove';
import { expireBackup } from '../utils/guestBridge';
import {
  OAUTH_ENABLED, loginWithGoogle, loginWithApple, handleRedirectCallback,
  hasOAuthSession, getOAuthIdToken, logoutRedirect, clearOAuth,
} from '../auth/oauth';

const AuthContext = createContext(null);

const COGNITO_CONFIGURED =
  !!import.meta.env.VITE_COGNITO_USER_POOL_ID &&
  !!import.meta.env.VITE_COGNITO_CLIENT_ID;

// Cognito SDK は設定がある場合のみ動的にロード
let userPool = null;
let CognitoUser = null;
let AuthenticationDetails = null;

async function loadCognito() {
  if (userPool) return;
  const sdk = await import('amazon-cognito-identity-js');
  CognitoUser = sdk.CognitoUser;
  AuthenticationDetails = sdk.AuthenticationDetails;
  userPool = new sdk.CognitoUserPool({
    UserPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID,
    ClientId: import.meta.env.VITE_COGNITO_CLIENT_ID,
  });
}

const GUEST_KEY = 'kk_guest'; // ゲストモードのフラグ（データ本体は DataContext の kk4_guest）
// ふるさと納税記事からの導線の目印。DataContext の同名キーと対（一度読んだら消す一度きりの受け渡し）。
const FURUSATO_ENTRY_KEY = 'kk_entry_furusato';
// ゲスト専用ビルド（kurofukubo.com/app/）。ログインの経路を持たず、登録は app 側へ移って行う
const GUEST_ONLY = import.meta.env.VITE_GUEST_ONLY === '1';
const SIGNUP_URL = import.meta.env.VITE_SIGNUP_URL || 'https://app.kurofukubo.com/';
// 帳簿は消さずに登録先へ移る（登録後に app 側がブリッジ経由で受け取る。戻ってきたら続きから使える）
/** 引っ越しで届いた設定を書き、テーマはその場で反映する（main.jsx は起動時にしか読まない） */
export const applyCarriedSettings = (settings, mode) => {
  try { mergeCarriedSettings(localStorage, settings, mode); document.body.dataset.theme = localStorage.getItem('kk_theme') || 'light'; } catch {}
};
const goSignup = () => { const u = new URL(SIGNUP_URL); u.searchParams.set('from', 'lpguest'); window.location.assign(u.href); };
// ゲストの居場所（kurofukubo.com/app/）。設定されているときだけ、通常ビルドは新しいゲストをそこへ送り、
// 既存のゲストに引っ越しの案内を出す（Common/GuestMove.jsx）。未設定なら従来どおり app 側でゲストを始める
const GUEST_HOME_URL = import.meta.env.VITE_GUEST_HOME_URL || '';
/** 既存の利用が無いとき、新しいゲストを kurofukubo.com/app/ へ送る先（送らないなら null） */
const guestHomeOf = () => guestHomeRedirect({ homeUrl: GUEST_HOME_URL, search: window.location.search, existing: hasExistingUse(localStorage) });

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Cognito未設定時は開発モード（認証スキップ）
  const [devMode] = useState(!COGNITO_CONFIGURED && !GUEST_ONLY);
  // ゲストモード（認証なし・localStorageのみ）。devMode とは別管理。
  const [guestMode, setGuestMode] = useState(false);
  // ゲスト→登録導線で AuthPage を新規登録モードで開くためのフラグ
  const [signupIntent, setSignupIntent] = useState(false);
  // ゲスト専用ビルドの引っ越しの画面の状態（Common/GuestMove.jsx の GuestMoveFlow）。null なら出さない
  const [guestMove, setGuestMove] = useState(null);

  const getIdToken = useCallback(async () => {
    if (devMode || guestMode) return null;
    if (hasOAuthSession()) return getOAuthIdToken();
    if (!userPool) return null;
    return new Promise((resolve) => {
      const cur = userPool.getCurrentUser();
      if (!cur) return resolve(null);
      cur.getSession((err, session) => {
        if (err || !session?.isValid()) return resolve(null);
        resolve(session.getIdToken().getJwtToken());
      });
    });
  }, [devMode, guestMode]);

  useEffect(() => { setTokenProvider(getIdToken); }, [getIdToken]);

  // 起動時セッション復元
  useEffect(() => {
    if (devMode) {
      // 開発モード: 認証不要で即ログイン状態
      setUser({ devMode: true });
      setLoading(false);
      return;
    }
    // この読み込みが始まった時点で既にゲストだったか。下の ?guest 処理でフラグを
    // 立てた直後に restoreGuest が走るため、これが無いと新規を再訪として数えてしまう。
    const hadGuestFlag = !!localStorage.getItem(GUEST_KEY);

    // ゲストモード復元（実セッションが無いときのフォールバックに使う）
    const restoreGuest = () => {
      if (localStorage.getItem(GUEST_KEY)) {
        // 既にゲストとして使っている人の再訪。これが無いと「入口で帰った人」と
        // 区別がつかず、どちらも「イベントなし」に見えてしまう。
        if (hadGuestFlag) track('guest_return');
        setGuestMode(true);
        setUser({ guest: true });
        return true;
      }
      return false;
    };

    // ?guest 付きで来たらゲストフラグを立てる（LP等からのワンクリック導線・AdSense確認用）。
    // 実セッションがあれば後続処理が優先しフラグは解除される。
    const applyGuestQuery = () => {
      if (new URLSearchParams(window.location.search).get('guest') !== null) {
        localStorage.setItem(GUEST_KEY, '1');
        // 計測はクエリを消す前に送る。ビーコンの Referer に UTM を残し、流入元別に数えるため。
        track('guest_start');
        trackOnce('guest_first');
        // ふるさと納税記事からの導線は、記事どおりの立替金の科目・タグを用意した状態で始める
        // （DataContext 側がこの目印を読んで初回データに足す）。クエリを消す前に読む。
        const utmContent = new URLSearchParams(window.location.search).get('utm_content') || '';
        if (utmContent.startsWith('guide-furusato')) sessionStorage.setItem(FURUSATO_ENTRY_KEY, '1');
        window.history.replaceState({}, '', window.location.pathname);
      }
    };

    // ゲスト専用ビルドは ?guest が無くてもゲストとして始める（devMode・ログイン画面には行かない）。
    // 初めて開いたときだけ、app 側に既存の利用（ゲスト・ログイン）があるかを一度だけ聞き、あれば app 側へ移す。
    // 決まるまでは読み込み中のまま待ち、計測（guest_start など）は始めると決まってから送る。
    if (GUEST_ONLY) {
      const app = new URL(SIGNUP_URL).origin;
      // app 側のゲストが「引っ越す」を押して来た。app 側の受け渡しページから帳簿を受け取る（判定・順序は guestMove.js）。
      // 在否確認はしない（app 側へ送り返すと行き来になる）。ゲスト版の新規開始（guest_start）としては数えない
      // 引っ越しの控え（置き換える前の帳簿・30日）を消す時期なら消す。入れ替えを頼まれていれば、帳簿を読み込む前に入れ替える
      expireBackup(localStorage, Date.now());
      if (new URLSearchParams(window.location.search).get(SWAP_BACKUP_PARAM) !== null) {
        window.history.replaceState({}, '', window.location.pathname);
        swapWithBackup(localStorage, Date.now()).catch(() => 'failed').finally(() => { restoreGuest(); setLoading(false); });
        return;
      }
      if (new URLSearchParams(window.location.search).get('from') === MOVE_FROM_PARAM) {
        localStorage.setItem(PRESENCE_CHECKED_KEY, '1');
        window.history.replaceState({}, '', window.location.pathname);
        // 受け取りのあいだは「引っ越し中」を出す。結果は必ず見せる（空のゲスト版を黙って始めない）
        setGuestMove({ phase: 'moving' });
        setLoading(false);
        const bridge = openGuestBridge(`${app}/guest-export.html`);
        runGuestMoveIn({ storage: localStorage, ask: bridge.ask, now: Date.now() })
          .catch(() => ({ outcome: 'error' }))
          .then((r) => {
            bridge.close();
            const next = moveResultPhase(r, localStorage);
            // 帳簿を受け取れたら、設定・状態（初回の案内を見たか・テーマなど）も書く。書けなくても引っ越しの結果は変えない
            if (next.phase === 'done' || next.phase === 'start') applyCarriedSettings(r.settings, 'move');
            // 完了（app 側が控えへ移したと返した）と、受け取ったが後始末が済んでいないものを分けて数える
            if (next.event) track(next.event);
            if (next.phase === 'start') { localStorage.setItem(GUEST_KEY, '1'); setGuestMove(null); restoreGuest(); return; }
            setGuestMove(next);
          });
        return;
      }
      runGuestEntry({
        hasLocalGuest: hadGuestFlag || localStorage.getItem('kk4_guest') !== null || localStorage.getItem('kk4_guest__enc') !== null,
        checked: localStorage.getItem(PRESENCE_CHECKED_KEY) === '1',
        ask: () => askGuestPresence(`${app}/guest-presence.html`),
        markChecked: () => localStorage.setItem(PRESENCE_CHECKED_KEY, '1'),
        // 本番確認の印（?selftest=1）は移った先にも残す（app 側の配信ログでも自分として除外できるように）
        redirect: () => window.location.replace(`${app}/${new URLSearchParams(window.location.search).has('selftest') ? '?selftest=1' : ''}`),
        start: () => {
          applyGuestQuery();
          if (!localStorage.getItem(GUEST_KEY)) {
            localStorage.setItem(GUEST_KEY, '1');
            track('guest_start');
            trackOnce('guest_first');
          }
          restoreGuest();
          setLoading(false);
          // 受け取りから30日たっていれば、app 側の引っ越しの控えを消してもらう。画面は待たせない（裏で行う）。
          // 条件を満たさなければ iframe も開かない
          const bridge = openGuestBridge(`${app}/guest-export.html`);
          runBackupPurge({ storage: localStorage, ask: bridge.ask, now: Date.now() }).catch(() => {}).finally(bridge.close);
        },
      });
      return;
    }

    // 引っ越しの控えは30日で消す（app 側を開いたとき。アプリ本体の起動時の1か所で行う）
    expireBackup(localStorage, Date.now());

    // ?guest で新しく始める人は、ゲストの居場所（kurofukubo.com/app/）へ送る（クエリはそのまま。計測とふるさと納税の目印は向こうで効く）
    // 引っ越しの控えがある人は、新しいゲストとして始めず、ログイン画面で「控えから戻す」を見てもらう
    if (new URLSearchParams(window.location.search).get('guest') !== null) {
      if (hasRestorableBackup(localStorage)) window.history.replaceState({}, '', window.location.pathname);
      else {
        const home = guestHomeOf();
        if (home) { window.location.replace(home); return; }
      }
    }

    applyGuestQuery();

    // ゲスト専用ビルドの「無料で登録」から来た。登録・ログイン後の初回ロードで DataContext が帳簿を受け取る
    if (new URLSearchParams(window.location.search).get('from') === 'lpguest') {
      localStorage.setItem(LP_PENDING_KEY, '1');
      setSignupIntent(true);
      window.history.replaceState({}, '', window.location.pathname);
    }

    (async () => {
      // OAuth (Google): リダイレクト復帰の ?code= を処理 → 既存OAuthセッションを復元
      if (OAUTH_ENABLED) {
        const handled = await handleRedirectCallback().catch(() => false);
        if (handled || hasOAuthSession()) {
          const tok = await getOAuthIdToken();
          if (tok) {
            localStorage.removeItem(GUEST_KEY); // 実ログインしたらゲストフラグ解除
            // Google経由の登録はメール確認を通らないため registered が発火せず、
            // 獲得計測から丸ごと漏れていた。このブラウザで初回のみ計上する。
            // 注: 同一人物が別端末でもログインすると二重に数える。正確な人数は
            // Cognitoの登録ユーザー数（ダッシュボード上部）を正とすること。
            if (handled) trackOnce('registered');
            setUser({ oauth: true }); setLoading(false); return;
          }
        }
      }
      // メール/パスワード (SRP) セッション復元
      loadCognito().then(() => {
        const cur = userPool.getCurrentUser();
        if (!cur) { restoreGuest(); setLoading(false); return; }
        cur.getSession((err, session) => {
          if (!err && session?.isValid()) { localStorage.removeItem(GUEST_KEY); setUser(cur); }
          else restoreGuest();
          setLoading(false);
        });
      }).catch(() => {
        // Cognito初期化失敗 → ゲスト復元 or 開発モードにフォールバック
        if (!restoreGuest()) setUser({ devMode: true });
        setLoading(false);
      });
    })();
  }, [devMode]);

  const signUp = useCallback(async (email, password) => {
    await loadCognito();
    return new Promise((resolve, reject) => {
      userPool.signUp(email, password, [], null, (err, result) => {
        if (err) { setError(err.message); return reject(err); }
        resolve(result);
      });
    });
  }, []);

  const confirmSignUp = useCallback(async (email, code) => {
    await loadCognito();
    const cognitoUser = new CognitoUser({ Username: email, Pool: userPool });
    return new Promise((resolve, reject) => {
      cognitoUser.confirmRegistration(code, true, (err, result) => {
        if (err) { setError(err.message); return reject(err); }
        track('registered'); // 本登録完了（メール確認完了の瞬間=一意）。離脱計測と対になる獲得計測
        resolve(result);
      });
    });
  }, []);

  // 確認コードの再送（メールが届かない/期限切れ時）
  const resendCode = useCallback(async (email) => {
    await loadCognito();
    const cognitoUser = new CognitoUser({ Username: email, Pool: userPool });
    return new Promise((resolve, reject) => {
      cognitoUser.resendConfirmationCode((err, result) => {
        if (err) { setError(err.message); return reject(err); }
        resolve(result);
      });
    });
  }, []);

  // パスワード再設定: 確認コードをメール送信
  const forgotPassword = useCallback(async (email) => {
    await loadCognito();
    const cognitoUser = new CognitoUser({ Username: email, Pool: userPool });
    return new Promise((resolve, reject) => {
      cognitoUser.forgotPassword({
        onSuccess: resolve,
        onFailure: (err) => { setError(err.message); reject(err); },
      });
    });
  }, []);

  // パスワード再設定: コード + 新パスワードで確定
  const confirmForgotPassword = useCallback(async (email, code, newPassword) => {
    await loadCognito();
    const cognitoUser = new CognitoUser({ Username: email, Pool: userPool });
    return new Promise((resolve, reject) => {
      cognitoUser.confirmPassword(code, newPassword, {
        onSuccess: resolve,
        onFailure: (err) => { setError(err.message); reject(err); },
      });
    });
  }, []);

  const signIn = useCallback(async (email, password) => {
    await loadCognito();
    const cognitoUser = new CognitoUser({ Username: email, Pool: userPool });
    const authDetails = new AuthenticationDetails({ Username: email, Password: password });
    return new Promise((resolve, reject) => {
      cognitoUser.authenticateUser(authDetails, {
        onSuccess: (session) => {
          localStorage.removeItem(GUEST_KEY); setGuestMode(false);
          setUser(cognitoUser); setError(null); resolve(session);
        },
        onFailure: (err) => { setError(err.message); reject(err); },
      });
    });
  }, []);

  const signOut = useCallback(() => {
    if (guestMode) {
      if (GUEST_ONLY) { goSignup(); return; }
      localStorage.removeItem(GUEST_KEY);
      setGuestMode(false);
      setUser(null);
      return;
    }
    if (devMode) return;
    if (hasOAuthSession()) { logoutRedirect(); return; }
    const cur = userPool?.getCurrentUser();
    if (cur) cur.signOut();
    setUser(null);
  }, [devMode, guestMode]);

  // アカウント削除: サーバーで全データ+Cognitoユーザーを削除し、ローカルセッションも破棄
  const deleteAccount = useCallback(async (reason) => {
    await accountApi.remove(reason);
    clearOAuth();
    const cur = userPool?.getCurrentUser();
    if (cur) cur.signOut();
    localStorage.removeItem(GUEST_KEY);
    setGuestMode(false);
    setUser(null);
  }, []);

  // ゲストとして利用開始
  const loginAsGuest = useCallback(() => {
    // 新しく始める人はゲストの居場所（kurofukubo.com/app/）へ。既存の利用がある人は従来どおりここで始める
    const home = guestHomeOf();
    if (home) { window.location.assign(home); return; }
    localStorage.setItem(GUEST_KEY, '1');
    setGuestMode(true);
    track('guest_start');
    trackOnce('guest_first');
    setUser({ guest: true });
    setError(null);
  }, []);

  // ゲストをやめて登録画面へ（データ kk4_guest は登録後の移行用に残す）
  const exitGuest = useCallback(() => {
    if (GUEST_ONLY) { goSignup(); return; }
    localStorage.removeItem(GUEST_KEY);
    setGuestMode(false);
    setSignupIntent(true);
    setUser(null);
  }, []);

  // 引っ越しの画面を閉じてゲスト版を始める。引っ越してきた人はゲスト版の新規開始（guest_start）としては数えない
  const finishGuestMove = useCallback(() => {
    localStorage.setItem(GUEST_KEY, '1');
    setGuestMove(null);
    setGuestMode(true);
    setUser({ guest: true });
  }, []);

  const tier = guestMode ? 'guest' : (user ? 'free' : null);

  const value = {
    user, loading, error, devMode, guestMode, tier, signupIntent,
    isAuthenticated: !!user,
    oauthEnabled: OAUTH_ENABLED,
    signUp, confirmSignUp, resendCode, signIn, signOut, loginWithGoogle, loginWithApple,
    forgotPassword, confirmForgotPassword, deleteAccount,
    loginAsGuest, exitGuest,
    guestMove, setGuestMove, finishGuestMove,
    clearError: () => setError(null),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
