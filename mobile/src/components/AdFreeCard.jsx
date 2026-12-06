// 「動画を見て、今日は広告を消す」の中身。設定の「広告」画面とホーム右下の「広告を消す」で同じものを使う（2026-10-17）。
// 動画広告を最後まで見ると、その日の終わりまで広告（バナーと全画面）を出さない。押したときだけ動画を出す。
import { useEffect, useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { Button } from './ui';
import { useToast } from '../store/ToastProvider';
import { useAdFree } from '../adFree';
import { watchRewarded } from './Rewarded';
import { ADS_ENABLED } from './Ad';
import { EVERY } from '../utils/adPacing';
import { entriesUntilAd } from './Interstitial';
import { useAuth } from '../store/AuthProvider';
import { IAP_AVAILABLE, buyRemoveAds, fetchPrices, openManageSubscriptions, restoreRemoveAds } from '../iap';

const clock = (ms) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function AdFreeCard() {
  const t = useTheme();
  const toast = useToast();
  const { active, until, purchased } = useAdFree();
  const [busy, setBusy] = useState(false);
  // 記帳のあとの全画面広告は、ゲストだけに EVERY 件ごとに出る（Interstitial.js）。あと何件かを添える
  const guest = !useAuth()?.signedIn;
  const [left, setLeft] = useState(null);
  useEffect(() => {
    if (!guest || !ADS_ENABLED) return undefined;
    let alive = true;
    entriesUntilAd().then((n) => { if (alive) setLeft(n); });
    return () => { alive = false; };
  }, [guest]);

  const watch = async () => {
    setBusy(true);
    const r = await watchRewarded();
    setBusy(false);
    if (r === 'earned') toast('今日はこれから広告を出しません');
    else if (r === 'dismissed') Alert.alert('広告は消えていません', '動画を最後まで見ると、今日の広告が消えます。');
    else Alert.alert('動画を読み込めませんでした', '通信を確かめて、少し待ってからもう一度お試しください。');
  };

  const note = { color: t.tx3, fontSize: 13.5, lineHeight: 20 };

  // 広告をずっと消す（iOS だけ）。2026-12-06：買い切り・月額・年額の3択。値段は App Store の表示をそのまま出す
  const [prices, setPrices] = useState({ life: null, monthly: null, yearly: null });
  const [buying, setBuying] = useState(false);
  useEffect(() => {
    if (!IAP_AVAILABLE || purchased === 'life') return undefined;
    let alive = true;
    fetchPrices().then((p) => { if (alive) setPrices(p); });
    return () => { alive = false; };
  }, [purchased]);
  const buy = async (plan) => {
    setBuying(true);
    const r = await buyRemoveAds(plan);
    setBuying(false);
    if (r === 'ok') toast('ありがとうございます。広告を出さなくしました');
    else if (r === 'pending') Alert.alert('承認を待っています', '承認されると、広告が出なくなります。');
    else if (r === 'error') Alert.alert('購入できませんでした', '通信と App Store へのサインインを確かめて、もう一度お試しください。');
  };
  const restore = async () => {
    setBuying(true);
    const r = await restoreRemoveAds();
    setBuying(false);
    if (r === 'restored') toast('購入を復元しました。広告を出さなくしました');
    else if (r === 'none') Alert.alert('復元できる購入がありません', 'この Apple ID では「広告を消す」を購入していないようです。');
    else Alert.alert('復元できませんでした', '通信と App Store へのサインインを確かめて、もう一度お試しください。');
  };
  const link = { color: t.ac, fontSize: 13, textDecorationLine: 'underline' };
  // Apple の審査で求められる：期間・値段・自動更新であること・利用規約とプライバシーポリシーへのリンク
  const legal = (
    <View style={{ gap: 4 }}>
      <Text style={note}>月額・年額は自動で更新されます。期間が終わる24時間前までに解約しない限り、同じ料金で更新されます。解約は App Store の「サブスクリプション」から行えます。</Text>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        <Text style={link} onPress={() => Linking.openURL('https://kurofukubo.com/terms.html')}>利用規約</Text>
        <Text style={link} onPress={() => Linking.openURL('https://kurofukubo.com/privacy.html')}>プライバシーポリシー</Text>
      </View>
    </View>
  );
  const plan = (key, title, sub, price) => (
    <Button key={key} label={buying ? '処理中…' : `${title}  ${price || '—'}${sub}`} onPress={() => buy(key)} disabled={buying || !price} variant={key === 'life' ? undefined : 'ghost'} />
  );
  const buyBox = !IAP_AVAILABLE ? null : (
    <View style={{ borderTopWidth: 1, borderTopColor: t.bd || t.bg3, paddingTop: 12, gap: 8 }}>
      <Text style={{ color: t.tx, fontSize: 16, fontWeight: '700' }}>広告をずっと消す</Text>
      <Text style={note}>購入すると、この Apple ID ではバナーも全画面の広告も出なくなります。</Text>
      {plan('life', '買い切り', '', prices.life)}
      {plan('yearly', '年額', '／年', prices.yearly)}
      {plan('monthly', '月額', '／月', prices.monthly)}
      <Button label="購入を復元" variant="ghost" onPress={restore} disabled={buying} />
      {legal}
    </View>
  );

  if (purchased === 'life') {
    return (
      <>
        <Text style={{ color: t.tx, fontSize: 16, fontWeight: '700' }}>広告を消す（買い切り）を購入済みです</Text>
        <Text style={note}>バナーも全画面の広告も出ません。ご購入ありがとうございます。</Text>
      </>
    );
  }
  if (purchased === 'sub') {
    return (
      <>
        <Text style={{ color: t.tx, fontSize: 16, fontWeight: '700' }}>広告を消す（定期購入）をご利用中です</Text>
        <Text style={note}>バナーも全画面の広告も出ません。解約やプランの変更は App Store の「サブスクリプション」で行えます。</Text>
        <Button label="サブスクリプションを管理" variant="ghost" onPress={openManageSubscriptions} />
        <View style={{ borderTopWidth: 1, borderTopColor: t.bd || t.bg3, paddingTop: 12, gap: 8 }}>
          <Text style={note}>買い切りに切り替える場合は、購入したあとに定期購入を解約してください（自動では解約されません）。</Text>
          {plan('life', '買い切り', '', prices.life)}
          {legal}
        </View>
      </>
    );
  }

  // 全画面広告の回数（広告の無い版では出さない）
  const pacing = !ADS_ENABLED ? null : (
    <View style={{ backgroundColor: t.bg3, borderRadius: 10, padding: 10, gap: 2 }}>
      <Text style={{ color: t.tx2, fontSize: 13.5, lineHeight: 20 }}>
        {guest ? `全画面の広告は、記帳 ${EVERY} 件ごとに1回出ます。` : 'ログイン中は、記帳のあとの全画面の広告は出ません。'}
      </Text>
      {guest && left != null ? (
        <Text style={{ color: t.tx, fontSize: 15, fontWeight: '700' }}>
          {active ? '今日は出ません' : left > 0 ? `次は あと ${left} 件 の記帳で出ます` : '次の記帳のあとに出ます'}
        </Text>
      ) : null}
    </View>
  );

  if (active) {
    return (
      <>
        <Text style={{ color: t.tx, fontSize: 16, fontWeight: '700' }}>広告をオフにしています</Text>
        <Text style={note}>{clock(until)} まで、バナーも全画面の広告も出ません。日付が変わると、また表示されます。</Text>
        {pacing}
        {buyBox}
      </>
    );
  }
  return (
    <>
      <Text style={{ color: t.tx2, fontSize: 15, lineHeight: 22 }}>
        動画広告を最後まで見ると、今日の終わりまで、バナーと全画面の広告を出さなくします。
      </Text>
      <Button label={busy ? '読み込み中…' : '▶  動画を見て、今日は広告を消す'} onPress={watch} disabled={busy} />
      <Text style={note}>動画は30秒ほどです。途中で閉じると広告は消えません。見るのは、ボタンを押したときだけです。</Text>
      {pacing}
      {buyBox}
    </>
  );
}

