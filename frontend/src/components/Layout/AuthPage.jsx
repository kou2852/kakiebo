import { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { trackOnce } from '../../utils/track';
import { GuestRestoreNotice } from '../Common/GuestMove';

// 紹介サイトへの導線。検索から素のURL(app.kurofukubo.com/)に来ると、いきなりログイン画面が出て
// 「何のサービスか」を確かめる手段が無かった。どこを押されたか分けて測れるよう utm_content を変える。
const lpUrl = (where) => `https://kurofukubo.com/?utm_source=app&utm_medium=auth&utm_content=${where}`;

// この端末でアプリを使ったことがあるか。検索から素のURLに来た人には、フォームより先に
// 「何ができるか」と「登録なしで試せること」を見せる。使ったことのある人には出さない。
// ツアー完了(kk_onboarded)と登録済み(kk_ev_registered)を痕跡として見る。どちらも
// 実際に使い始めた人にしか付かない。
function isFirstVisit() {
  try {
    return !localStorage.getItem('kk_onboarded') && !localStorage.getItem('kk_ev_registered');
  } catch { return false; } // localStorage が使えない環境では出さない（従来どおりの画面）
}

// Cognito の英語エラーを日本語化（前方一致）
const ERROR_JA = [
  ['Incorrect username or password', 'メールアドレスまたはパスワードが正しくありません'],
  ['User already exists', 'このメールアドレスは既に登録されています'],
  ['An account with the given email already exists', 'このメールアドレスは既に登録されています'],
  ['Invalid verification code', '確認コードが正しくありません'],
  ['User is not confirmed', 'メールアドレスの確認が完了していません。確認コードを入力してください'],
  ['Attempt limit exceeded', '試行回数の上限に達しました。しばらくしてからお試しください'],
  ['Password attempts exceeded', '試行回数の上限に達しました。しばらくしてからお試しください'],
  ['Password did not conform with policy', 'パスワードは8文字以上で、英小文字と数字を含めてください'],
  ['Password does not conform to policy', 'パスワードは8文字以上で、英小文字と数字を含めてください'],
  ['Invalid code provided', '確認コードが無効です。再度コードを送信してください'],
  ['Network error', '通信エラーが発生しました。接続を確認してください'],
];

function jpError(msg) {
  if (!msg) return msg;
  const hit = ERROR_JA.find(([en]) => msg.startsWith(en));
  return hit ? hit[1] : msg;
}

// メール新規登録の停止フラグ。Cognito標準送信に切替済み（SES本番アクセス不要で誰にでも送れる）のため再開。
const EMAIL_SIGNUP_DISABLED = false;

export default function AuthPage() {
  const { signIn, signUp, confirmSignUp, resendCode, error, clearError, oauthEnabled, loginWithGoogle, loginWithApple, loginAsGuest, signupIntent,
    forgotPassword, confirmForgotPassword } = useAuth();
  const [mode, setMode] = useState(signupIntent ? 'signup' : 'login'); // 'login' | 'signup' | 'confirm' | 'forgot' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // 判定は初回描画時に一度だけ。ゲスト開始で localStorage が変わっても画面が入れ替わらないようにする
  const [firstVisit] = useState(isFirstVisit);

  // ログイン画面に当たった人数。guest_first / registered との差が「入口での離脱」になる。
  useEffect(() => { trackOnce('auth_view'); }, []);

  const go = (m) => { setMode(m); clearError(); setNotice(''); };

  const signupBlocked = EMAIL_SIGNUP_DISABLED && mode === 'signup';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (EMAIL_SIGNUP_DISABLED && mode === 'signup') return;
    clearError();
    setNotice('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else if (mode === 'signup') {
        await signUp(email, password);
        setMode('confirm');
      } else if (mode === 'confirm') {
        await confirmSignUp(email, code);
        await signIn(email, password);
      } else if (mode === 'forgot') {
        await forgotPassword(email);
        setMode('reset');
        setNotice('確認コードをメールに送信しました');
      } else if (mode === 'reset') {
        await confirmForgotPassword(email, code, password);
        setMode('login');
        setCode(''); setPassword('');
        setNotice('パスワードを再設定しました。ログインしてください');
      }
    } catch {
      // error は AuthContext が管理
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (e) => {
    e.preventDefault();
    if (!email) { setNotice('メールアドレスを入力してください'); return; }
    clearError(); setNotice('');
    try { await resendCode(email); setNotice('確認コードを再送しました'); }
    catch { /* error は AuthContext が管理 */ }
  };

  const showEmail = mode !== 'confirm';
  const showCode = mode === 'confirm' || mode === 'reset';
  const showPassword = mode === 'login' || mode === 'signup' || mode === 'reset';
  const submitLabel = mode === 'login' ? 'ログイン' : mode === 'signup' ? 'アカウント作成'
    : mode === 'confirm' ? '確認' : mode === 'forgot' ? '確認コードを送信' : 'パスワードを再設定';

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg0)', padding: 20,
    }}>
      <div style={{
        background: 'var(--bg2)', border: '1px solid var(--bd)', borderRadius: 16,
        padding: 32, width: '100%', maxWidth: 380, boxShadow: 'var(--csh)',
      }}>
        <GuestRestoreNotice />
        <a href={lpUrl('logo')} style={{ textDecoration: 'none', display: 'block' }}
          title="kurofukubo とは？ サービス紹介へ">
          <h1 style={{
            fontFamily: 'inherit', fontSize: 22, fontWeight: 800, letterSpacing: '-0.01em',
            color: 'var(--ac)', textAlign: 'center', marginBottom: 4,
          }}>
            kurofukubo
          </h1>
          <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--tx3)', marginBottom: 24 }}>
            純資産まで見える複式簿記の家計簿
          </p>
        </a>

        {/* 初回訪問の着地。検索から来るとフォームが最初に見えるため、
            何ができるかと「登録なしで試せる」を先に出す。 */}
        {firstVisit && mode === 'login' && (
          <div style={{ marginBottom: 22 }}>
            <ul style={{ margin: '0 0 16px', padding: 0, listStyle: 'none', fontSize: 12.5, color: 'var(--tx2)', lineHeight: 1.9 }}>
              <li>✓ 現金・預金・証券・NISA/iDeCo・ローンまで、<strong>純資産</strong>が一画面で見える</li>
              <li>✓「食費 1200 現金」の一行入力。簿記の知識がなくても記帳できる</li>
              <li>✓ 銀行・カードとの自動連携なし。家計データを外部に渡さない</li>
            </ul>
            <button type="button" className="btn btn-p" onClick={loginAsGuest}
              style={{ width: '100%', justifyContent: 'center', padding: '12px 0', fontSize: 15, gap: 8 }}>
              👤 登録なしで試す
            </button>
            <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--tx3)', margin: '6px 0 0' }}>
              メールアドレスの入力は不要。データはこの端末にのみ保存されます
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '20px 0 0', color: 'var(--tx3)', fontSize: 11 }}>
              <span style={{ flex: 1, height: 1, background: 'var(--bd)' }} />
              アカウントをお持ちの方
              <span style={{ flex: 1, height: 1, background: 'var(--bd)' }} />
            </div>
          </div>
        )}

        {signupBlocked && (
          <div style={{ background: 'var(--bg3)', border: '1px solid var(--bd)', borderRadius: 7, padding: '14px 16px', fontSize: 13, color: 'var(--tx2)', lineHeight: 1.8, textAlign: 'center' }}>
            ⚠️ メールアドレスでの新規登録は現在一時停止しています。<br />
            <span style={{ fontSize: 12, color: 'var(--tx3)' }}>下のApple または Google で登録・ログインしてください。</span>
          </div>
        )}
        {!signupBlocked && (
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {showEmail && (
            <div className="fg">
              <label className="fl">メールアドレス</label>
              <input className="fc" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
          )}
          {showCode && (
            <div className="fg">
              <label className="fl">確認コード（メール送信済み）</label>
              <input className="fc" type="text" value={code} onChange={(e) => setCode(e.target.value)}
                required placeholder="6桁のコード" />
            </div>
          )}
          {mode === 'confirm' && (
            <p style={{ fontSize: 11, color: 'var(--tx3)', lineHeight: 1.7, margin: '-2px 0 0' }}>
              確認コードのメールを送信しました。数分たっても届かない場合は<strong>迷惑メール（スパム）フォルダ</strong>もご確認ください（差出人: no-reply@verificationemail.com）。
              <a href="#" onClick={handleResend} style={{ color: 'var(--ac)', marginLeft: 4 }}>コードを再送</a>
            </p>
          )}
          {showPassword && (
            <div className="fg">
              <label className="fl">{mode === 'reset' ? '新しいパスワード' : 'パスワード'}</label>
              <input className="fc" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                required minLength={8} placeholder="8文字以上" />
            </div>
          )}

          {notice && (
            <p style={{ color: 'var(--grn)', fontSize: 12, textAlign: 'center' }}>{notice}</p>
          )}
          {error && (
            <p style={{ color: 'var(--red)', fontSize: 12, textAlign: 'center' }}>{jpError(error)}</p>
          )}

          <button className="btn btn-p" type="submit" disabled={busy}
            style={{ width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14 }}>
            {busy ? '処理中...' : submitLabel}
          </button>
        </form>
        )}

        {(mode === 'login' || mode === 'signup') && (
          <>
            {mode === 'signup' && (
              <p style={{ fontSize: 11.5, color: 'var(--tx2)', textAlign: 'center', margin: '14px 0 0', lineHeight: 1.6 }}>
                💡 <strong>Apple または Google で登録</strong>すると、確認メール不要で今すぐ使えます（最速・確実）。
              </p>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '18px 0', color: 'var(--tx3)', fontSize: 11 }}>
              <span style={{ flex: 1, height: 1, background: 'var(--bd)' }} />または<span style={{ flex: 1, height: 1, background: 'var(--bd)' }} />
            </div>
            {/*
              Apple は Google の上に、黒地で置く（iOS アプリと同じ並び）。
              ⚠ Apple の規定で、他のログイン手段より目立たなくしてはいけない。
                地色は黒・白・白＋枠線のいずれかで、ロゴと文言はセットで出す。
            */}
            {oauthEnabled && (
              <button type="button" className="btn" onClick={loginWithApple}
                style={{ width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14, gap: 8, marginBottom: 10,
                  background: '#000', color: '#fff', border: '1px solid #000' }}>
                <svg width="15" height="18" viewBox="0 0 814 1000" aria-hidden="true" fill="#fff">
                  <path d="M788.1 340.9c-5.8 4.5-108.2 62.2-108.2 190.5 0 148.4 130.3 200.9 134.2 202.2-.6 3.2-20.7 71.9-68.7 141.9-42.8 61.6-87.5 123.1-155.5 123.1s-85.5-39.5-164-39.5c-76.5 0-103.7 40.8-165.9 40.8s-105.6-57-155.5-127C46.7 790.7 0 663 0 541.8c0-194.4 126.4-297.5 250.8-297.5 66.1 0 121.2 43.4 162.7 43.4 39.5 0 101.1-46 176.3-46 28.5 0 130.9 2.6 198.3 99.2zm-234-181.5c31.1-36.9 53.1-88.1 53.1-139.3 0-7.1-.6-14.3-1.9-20.1-50.6 1.9-110.8 33.7-147.1 75.8-28.5 32.4-55.1 83.6-55.1 135.5 0 7.8 1.3 15.6 1.9 18.1 3.2.6 8.4 1.3 13.6 1.3 45.4 0 102.5-30.4 135.5-71.3z"/>
                </svg>
                Appleでログイン
              </button>
            )}
            {oauthEnabled && (
              <button type="button" className="btn btn-g" onClick={loginWithGoogle}
                style={{ width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14, gap: 8, marginBottom: 10 }}>
                <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.4 5.4 2.5 13.3l7.9 6.1C12.3 13.2 17.7 9.5 24 9.5z"/>
                  <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.5 3-2.2 5.5-4.7 7.2l7.3 5.7C43.8 38 46.5 31.8 46.5 24.5z"/>
                  <path fill="#FBBC05" d="M10.4 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.5 10.7l7.9-6.1z"/>
                  <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.3-5.7c-2 1.4-4.7 2.3-8.6 2.3-6.3 0-11.7-3.7-13.6-9.9l-7.9 6.1C6.4 42.6 14.6 48 24 48z"/>
                </svg>
                Googleでログイン
              </button>
            )}
            {/* 初回訪問では上に出しているので、ここには重ねて出さない */}
            {!(firstVisit && mode === 'login') && (
              <>
                <button type="button" className="btn btn-g" onClick={loginAsGuest}
                  style={{ width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14, gap: 8 }}>
                  👤 ゲストとして試す
                </button>
                <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--tx3)', marginTop: 6 }}>
                  ※ データはこの端末にのみ保存されます
                </p>
              </>
            )}
          </>
        )}

        <div style={{ textAlign: 'center', marginTop: 16, fontSize: 12 }}>
          {mode === 'login' ? (
            <>
              {EMAIL_SIGNUP_DISABLED ? (
                <span style={{ color: 'var(--tx3)' }}>
                  メールアドレスでの新規登録は一時停止中です。Apple または Google でご登録ください。
                </span>
              ) : (
                <span style={{ color: 'var(--tx3)' }}>
                  アカウントをお持ちでない方は
                  <a href="#" onClick={(e) => { e.preventDefault(); go('signup'); }}
                    style={{ color: 'var(--ac)', marginLeft: 4 }}>新規登録</a>
                </span>
              )}
              <div style={{ marginTop: 8 }}>
                <a href="#" onClick={(e) => { e.preventDefault(); go('forgot'); }}
                  style={{ color: 'var(--tx3)' }}>パスワードをお忘れですか？</a>
              </div>
            </>
          ) : mode === 'signup' ? (
            <span style={{ color: 'var(--tx3)' }}>
              既にアカウントをお持ちの方は
              <a href="#" onClick={(e) => { e.preventDefault(); go('login'); }}
                style={{ color: 'var(--ac)', marginLeft: 4 }}>ログイン</a>
            </span>
          ) : (
            <a href="#" onClick={(e) => { e.preventDefault(); go('login'); }}
              style={{ color: 'var(--ac)' }}>ログインに戻る</a>
          )}

          {/* ロゴのリンクは気づかれにくいので、行き先を明示した導線も置く。
              「ゲストとして試す」より弱く見せて、離脱を誘わないようにする。 */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--bd)' }}>
            <a href={lpUrl('footer')} style={{ color: 'var(--tx3)', fontSize: 11 }}>
              kurofukubo とは？ 使い方とサービス紹介
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
