// クレジットカードの本体。Web 版 components/Credit/CreditPage.jsx の移植。
// レポートの「カード」タブと、単独ルート /credit の両方から使う。
//
// カード払いは「使った日」と「口座から出る日」が最大2か月ずれる。その間、負債として
// 帳簿に残り続けるので、締めサイクルごとに利用額・引落予定日・引落済みかを1画面で追えないと
// 未払残高が実態と合っているか判断できない。レポート内の一覧では足りず、専用画面が要る。
import { useMemo, useRef, useState } from 'react';
import { Alert, Animated, Dimensions, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { captureRef } from 'react-native-view-shot';
import * as MediaLibrary from 'expo-media-library';
import { useData } from '../store/DataProvider';
import { useTheme, PIE_COLORS } from '../theme';
import { Button, Card, Empty, sep } from '../components/ui';
import { useTourTarget } from '../store/TourProvider';
import PeriodBar, { usePeriod } from '../components/PeriodBar';
import Breakdown from '../components/Breakdown';
import PageDots from '../components/PageDots';
import { fa, uid } from '../utils/format';
import { accountBalance, calcBalances } from '../utils/bookkeeping';
import { creditCardCycles, creditUsageByCategory, isCreditCard, todayYmd } from '../utils/creditCard';
import { pendingCC, postCCSettlements } from '../utils/autoGen';

const STATUS = {
  open: { label: '利用中', key: 'tx2' },
  unsettled: { label: '未引落', key: 'red' },
  settled: { label: '引落済', key: 'grn' },
  none: { label: '利用なし', key: 'tx3' },
};

export default function CreditBody() {
  const t = useTheme();
  const router = useRouter();
  const { accounts, journals, save, loading } = useData();

  // 既定は「今年」。カードは締めと引落が月をまたぐので、今月だけ見ても全体が掴めない。
  const period = usePeriod('year');
  const [open, setOpen] = useState({}); // サイクルの明細を開いているか
  // 横スライドの位置。ページの点の形と色をこれに合わせて動かす（PageDots）
  const [scrollX] = useState(() => new Animated.Value(0));
  // Screen の左右パディング(13)を引いた幅を1ページとし、ページ間に余白を挟む。
  // 余白が無いと隣のカードと地続きに見え、どこまでが同じカードか分からない。
  const GAP = 14;
  const pageW = Dimensions.get('window').width - 26;

  const cards = useMemo(() => accounts.filter(isCreditCard), [accounts]);
  // ツアーは1枚目のカード本体（締め・引落の条件と未払残高）を指す。画面全体だと画面より高くなり指せない
  const cardRef = useTourTarget('credit-card');
  const settleRef = useTourTarget('credit-settle');
  const balances = useMemo(() => calcBalances(journals, accounts), [journals, accounts]);
  const pending = useMemo(() => pendingCC(accounts, journals), [accounts, journals]);
  const today = todayYmd();
  const name = (id) => accounts.find((a) => a.id === id)?.name || '(不明)';

  const settle = (items, cardName) => {
    const total = items.reduce((s, x) => s + x.cycle.usage, 0);
    Alert.alert(
      `${items.length} 件を引き落としとして記帳しますか？`,
      `${cardName}\n合計 ${fa(total)}\nカードの残高が減り、引落口座から同額が出ます。`,
      [
        { text: 'キャンセル', style: 'cancel' },
        { text: '記帳', onPress: () => postCCSettlements(items, (d) => save('journals', { id: uid(), ...d })) },
      ]
    );
  };

  // カードのページを画像にして写真に保存する（2026-12-04・1.0.8）。明細の確認や家族への共有に使う
  const shotRefs = useRef({});
  const [saving, setSaving] = useState(false);
  const saveImage = async (cardId) => {
    if (saving) return;
    setSaving(true);
    try {
      // 書き込みだけの許可を求める（写真を読む必要はない）
      const perm = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
      if (!perm.granted) {
        Alert.alert('写真に保存できません', '設定アプリで、くろふくぼに写真への追加を許可してください。');
        return;
      }
      const uri = await captureRef(shotRefs.current[cardId], { format: 'png', quality: 1 });
      await MediaLibrary.saveToLibraryAsync(uri);
      Alert.alert('写真に保存しました');
    } catch (e) {
      Alert.alert('保存できませんでした', String(e?.message || e));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Empty text="読み込み中…" />;

  if (!cards.length) {
    return (
      // カードが無いときも、ツアーの指す先（credit-card）にする。無いと「カードを押す」の段が進まず、画面が止まる（実機）
      <View ref={cardRef} collapsable={false}>
      <Card title="クレジットカードが未設定です">
          <Text style={{ color: t.tx2, fontSize: 15, lineHeight: 22 }}>
            口座・カードの画面でカードを押し、「締め日・引落日・引落口座」を入れると、利用と引き落としのサイクルが
            ここにまとまります。
          </Text>
        <Button label="口座・カードへ" onPress={() => router.push('/manage/wallets')} />
      </Card>
      </View>
    );
  }

  return (
    <>
      <PeriodBar period={period} />

      {/* 点は、カードの追加のページ（一番右）も1枚に数える */}
      <PageDots count={cards.length + 1} x={scrollX} step={pageW + GAP} style={{ paddingBottom: 2 }} />

      <Animated.ScrollView
        horizontal pagingEnabled showsHorizontalScrollIndicator={false}
        // 1枚ずつ止める。カードごとに情報がまとまっているので、途中で切れると読めない。
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: false })}
        scrollEventThrottle={16}
        style={{ marginHorizontal: -13 }}
        contentContainerStyle={{ paddingHorizontal: 13 }}
        snapToInterval={pageW + GAP}
        decelerationRate="fast"
      >
      {cards.map((c, ci) => {
        const all = creditCardCycles(c, journals, accounts);
        // 期間の絞り込みは「引落日」で行う。利用日で切ると、締め済みで引落待ちの分が
        // 期間外に消えてしまい、次にいくら出ていくのか分からなくなる。
        const cycles = all.filter((cy) => cy.settleDate >= period.start && cy.settleDate <= period.end);
        const outstanding = Math.max(0, accountBalance(c.id, accounts, balances));
        const upcoming = all
          .filter((cy) => cy.status === 'unsettled' && cy.settleDate >= today)
          .sort((a, b) => a.settleDate.localeCompare(b.settleDate))[0];
        const current = all.find((cy) => cy.status === 'open');

        const rangeStart = cycles.length ? cycles[cycles.length - 1].periodStart : period.start;
        const rangeEnd = cycles.length ? cycles[0].periodEnd : period.end;
        const cats = creditUsageByCategory(c, journals, accounts, rangeStart, rangeEnd)
          .map((x, i) => ({ label: x.name, value: x.value, color: (t.pie || PIE_COLORS)[i % (t.pie || PIE_COLORS).length] }));

        const cardPending = pending.filter((x) => x.card.id === c.id);
        const due = cardPending.filter((x) => x.due);
        const maxUsage = Math.max(...cycles.map((cy) => cy.usage), 1);

        return (
          <View key={c.id} style={{ width: pageW, gap: 9, marginRight: GAP }}>
            {/* ここから下を画像にする。背景色を付けないと透明な画像になる */}
            <View ref={(el) => { shotRefs.current[c.id] = el; }} collapsable={false} style={{ gap: 9, backgroundColor: t.bg0 }}>
            {/* カード本体。締め・引落の条件と未払残高を1枚に収める */}
            <View ref={ci === 0 ? cardRef : undefined} collapsable={false} style={{ borderRadius: 16, padding: 15, backgroundColor: '#26314e' }}>
              <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }} numberOfLines={1}>{c.name}</Text>
              <Text style={{ color: 'rgba(255,255,255,.65)', fontSize: 13, marginTop: 3 }}>
                {Number(c.ccClose) >= 31 ? '月末' : `${c.ccClose}日`}締 → {(c.ccDelay || 1) > 1 ? '翌々月' : '翌月'}{Number(c.ccDay) >= 31 ? '月末' : `${c.ccDay}日`}引落
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 18 }}>
                <View>
                  <Text style={{ color: 'rgba(255,255,255,.6)', fontSize: 13 }}>未払残高</Text>
                  <Text style={{ color: '#fff', fontSize: 24, fontWeight: '800' }}>{fa(outstanding)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ color: 'rgba(255,255,255,.6)', fontSize: 13 }}>引落口座</Text>
                  <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>{name(c.ccFrom)}</Text>
                </View>
              </View>
            </View>

            <Card>
              <View style={{ flexDirection: 'row' }}>
                <Stat label="今サイクル利用" value={fa(current?.usage || 0)} />
                <Stat label="未払残高" value={fa(outstanding)} />
                <Stat
                  label={`次回引落${upcoming ? `（${upcoming.settleDate.slice(5).replace('-', '/')}）` : ''}`}
                  value={upcoming ? fa(upcoming.usage) : '—'}
                  color={upcoming ? t.red : t.tx}
                />
              </View>
            </Card>

            {cardPending.length ? (
              <View ref={ci === 0 ? settleRef : undefined} collapsable={false}>
              <Button
                label={due.length
                  ? `引落日が来た ${due.length} 件を記帳`
                  : `引落前の ${cardPending.length} 件を先に記帳`}
                onPress={() => settle(due.length ? due : cardPending, c.name)}
              />
              </View>
            ) : null}
            {cardPending.length > due.length && due.length ? (
              <Button label={`引落前も含めて ${cardPending.length} 件を記帳`} variant="ghost"
                onPress={() => settle(cardPending, c.name)} />
            ) : null}

            <Card title="サイクル別 利用額（締め月）">
              {cycles.length === 0 ? (
                <Empty text="この期間に引き落とされるサイクルはありません" />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 92 }}>
                  {[...cycles].reverse().map((cy) => (
                    <View key={cy.periodEnd} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                      <Text style={{ color: t.tx3, fontSize: 13 }} numberOfLines={1}>
                        {cy.usage >= 10000 ? `${Math.round(cy.usage / 1000)}k` : cy.usage}
                      </Text>
                      <View style={{
                        width: '72%',
                        height: Math.max((cy.usage / maxUsage) * 56, 2),
                        borderRadius: 3,
                        backgroundColor: cy.status === 'unsettled' ? t.red : cy.status === 'open' ? t.tx3 : t.ac,
                      }} />
                      <Text style={{ color: t.tx3, fontSize: 13 }}>{Number(cy.periodEnd.slice(5, 7))}月</Text>
                    </View>
                  ))}
                </View>
              )}
            </Card>

            {cats.length ? (
              <Card title={`科目別 利用内訳（${cycles.length}サイクル）`}>
                <Breakdown items={cats} />
              </Card>
            ) : null}

            <Card title="サイクル一覧" style={{ paddingBottom: 0 }}>
              {cycles.length === 0 ? (
                <Empty text="対象のサイクルがありません" />
              ) : <View style={{ marginHorizontal: -13 }}>{cycles.map((cy) => {
                const st = STATUS[cy.status];
                const isOpen = open[`${c.id}:${cy.periodEnd}`];
                return (
                  <View key={cy.periodEnd}>
                    <TouchableOpacity
                      onPress={() => setOpen((o) => ({ ...o, [`${c.id}:${cy.periodEnd}`]: !isOpen }))}
                      style={[{ paddingVertical: 10, paddingHorizontal: 13, gap: 3 }, sep(t)]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ color: t.tx2, fontSize: 13.5 }}>{cy.periodStart} 〜 {cy.periodEnd}</Text>
                        <Text style={{ color: t.tx, fontSize: 15, fontWeight: '700' }}>{fa(cy.usage)}</Text>
                      </View>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ color: t[st.key], fontSize: 13 }}>
                          {st.label}
                          {cy.items.length ? <Text style={{ color: t.tx3 }}>{`  ${cy.items.length}件 ${isOpen ? '▲' : '▼'}`}</Text> : null}
                        </Text>
                        <Text style={{ color: t.tx3, fontSize: 13 }}>引落 {cy.settleDate}</Text>
                      </View>
                    </TouchableOpacity>

                    {isOpen ? cy.items.map((it, i) => (
                      <View key={i} style={[{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, paddingHorizontal: 13, backgroundColor: t.bg0 }, sep(t)]}>
                        <Text style={{ color: t.tx3, fontSize: 13, width: 56 }}>{it.date.slice(5)}</Text>
                        <Text style={{ color: t.tx2, fontSize: 13.5, flex: 1 }} numberOfLines={1}>{it.desc || '(摘要なし)'}</Text>
                        <Text style={{ color: t.tx, fontSize: 13.5 }}>{fa(it.amount)}</Text>
                      </View>
                    )) : null}
                  </View>
                );
              })}</View>}
            </Card>
            </View>
            <Button label={saving ? '保存中…' : 'この画面を写真に保存'} variant="ghost" onPress={() => saveImage(c.id)} />
          </View>
        );
      })}
      {/* 一番右。紺色のカードに＋ボタンを置き、押すと口座・カードの画面でカードの追加の入力が開く */}
      <View style={{ width: pageW, marginRight: GAP }}>
        <TouchableOpacity onPress={() => router.push('/manage/wallets?newCard=1')} accessibilityRole="button" accessibilityLabel="カードを追加"
          activeOpacity={0.85}
          style={{ borderRadius: 16, padding: 15, backgroundColor: '#26314e', minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: 'rgba(255,255,255,.75)', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontSize: 32, lineHeight: 36, fontWeight: '300' }}>＋</Text>
          </View>
          <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>カードの追加</Text>
          <Text style={{ color: 'rgba(255,255,255,.65)', fontSize: 12.5, textAlign: 'center' }}>締め日・引落日・引落口座を設定できます</Text>
        </TouchableOpacity>
      </View>
      </Animated.ScrollView>
    </>
  );
}

function Stat({ label, value, color }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, gap: 3 }}>
      <Text style={{ color: t.tx3, fontSize: 13 }} numberOfLines={1}>{label}</Text>
      <Text style={{ color: color || t.tx, fontSize: 17, fontWeight: '800' }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}
