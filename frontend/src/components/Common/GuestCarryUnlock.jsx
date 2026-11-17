import { useState } from 'react';
import Modal from './Modal';
import { useData } from '../../contexts/DataContext';
import { useToast } from './Toast';

// ゲストの暗号化帳簿を、ログイン後にパスフレーズで引き継ぐ画面。文面はここにまとめる。
// 引き継いだ帳簿はサーバーへ平文で保存される（E2E は利用者が設定で有効にするまで無効のため）。
export const GUEST_CARRY_TEXT = {
  title: 'ゲストの帳簿を引き継ぐ',
  lead: 'ゲストで使っていた帳簿を引き継ぐため、暗号化のパスフレーズを入力してください。',
  note: '引き継いだ帳簿は、暗号化されていない状態でアカウントに保存されます。暗号化は設定からあらためて有効にできます。',
  placeholder: 'パスフレーズ',
  submit: '引き継ぐ',
  later: 'あとで',
  laterNote: '「あとで」を選んでも帳簿は消えません。次にログインしたときにもう一度お聞きします。',
  errors: {
    'wrong-passphrase': 'パスフレーズが違います。もう一度入力してください。',
    'no-reply': 'つながりませんでした。少し待ってからもう一度お試しください。',
    'import-failed': '保存できませんでした。もう一度お試しください。',
  },
  done: {
    migrated: 'ゲストの帳簿を引き継ぎました。',
    'migrated-lp-kept': 'ゲストの帳簿を引き継ぎました。kurofukubo.com/app/ 側にも帳簿が残っています。',
    'import-unverified': '引き継ぎを確認できませんでした。元の帳簿はそのまま残っています。',
    'not-migrated': 'このアカウントには引き継げませんでした。元の帳簿はそのまま残っています。',
    invalid: '帳簿を読み取れませんでした。元の帳簿はそのまま残っています。',
  },
};

export default function GuestCarryUnlock() {
  const { guestCarry, carryGuest, dismissGuestCarry } = useData();
  const toast = useToast();
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!guestCarry) return null;

  const submit = async (e) => {
    e.preventDefault();
    if (!pass || busy) return;
    setBusy(true); setError('');
    let outcome;
    try { outcome = await carryGuest(pass); } catch { outcome = 'import-failed'; }
    setBusy(false);
    if (GUEST_CARRY_TEXT.errors[outcome]) { setError(GUEST_CARRY_TEXT.errors[outcome]); return; }
    setPass('');
    if (GUEST_CARRY_TEXT.done[outcome]) toast(GUEST_CARRY_TEXT.done[outcome]);
  };

  return (
    <Modal open onClose={dismissGuestCarry} title={GUEST_CARRY_TEXT.title}
      footer={<>
        <button className="btn btn-g" type="button" onClick={dismissGuestCarry} disabled={busy}>{GUEST_CARRY_TEXT.later}</button>
        <button className="btn btn-p" type="submit" form="guest-carry-form" disabled={busy || !pass}>{GUEST_CARRY_TEXT.submit}</button>
      </>}>
      <form id="guest-carry-form" onSubmit={submit}>
        <p style={{ fontSize: 13, color: 'var(--tx2)', lineHeight: 1.7, marginTop: 0 }}>{GUEST_CARRY_TEXT.lead}</p>
        <input className="fc" type="password" autoComplete="off" value={pass} placeholder={GUEST_CARRY_TEXT.placeholder}
          onChange={(e) => setPass(e.target.value)} disabled={busy} />
        {error && <p style={{ fontSize: 12, color: 'var(--red)', margin: '8px 0 0' }}>{error}</p>}
        <p style={{ fontSize: 12, color: 'var(--tx3)', lineHeight: 1.7 }}>{GUEST_CARRY_TEXT.note}</p>
        <p style={{ fontSize: 11.5, color: 'var(--tx3)', lineHeight: 1.7, marginBottom: 0 }}>{GUEST_CARRY_TEXT.laterNote}</p>
      </form>
    </Modal>
  );
}
