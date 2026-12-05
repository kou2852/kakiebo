import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import AccountPicker from '../../src/components/AccountPicker';
import { useData } from '../../src/store/DataProvider';
import { useTheme } from '../../src/theme';
import { Button, Card, ChipRow, Empty, Field, Input, Screen, sep } from '../../src/components/ui';
import ReorderList, { ReorderToggle } from '../../src/components/ReorderList';
import { setListOrder } from '../../src/store/listOrder';
import { today, uid } from '../../src/utils/format';
import { EQUITY_ID, nextCode, nextInvestmentCode, nextPointCode } from '../../src/utils/accountCode';
import { upsert } from '../../src/db/intents';
import { isHidden, selectable } from '../../src/utils/hiddenAccounts';
import { isCreditCard, lastClosingDate } from '../../src/utils/creditCard';
import { useToast } from '../../src/store/ToastProvider';
import { adjustJournal, canHaveOpening, hasOpening, openingJournal, redatedCardOpening } from '../../src/utils/openingBalance';
import { renamedJournals } from '../../src/utils/renameDesc';
import { accountBalance, calcBalances, isInvestmentAsset, isPointAsset } from '../../src/utils/bookkeeping';
import { INSTITUTIONS, INSTITUTION_KINDS, cycleLabel, searchInstitutions, uniqueName, walletKindOf } from '../../src/config/institutions';
import { faBal } from '../../src/utils/format';
import LaterOpening from '../../src/components/LaterOpening';
import { useTour, useTourTarget } from '../../src/store/TourProvider';

// 口座を足すとき、科目を新しく作る印（科目の id とは重ならない）
const NEW_ACCOUNT = '__new';

// 口座の種類。投資は 1200 番台・ポイントは 1400 番台の科目にする（ホームで分けて出すため）
const KIND_OPTS = [
  // 3つが1行に収まる長さにする（選んだボタンが画面の外に隠れないように）
  { value: 'cash', label: '預金・電子マネー' },
  { value: 'invest', label: '投資・NISA' },
  { value: 'point', label: 'ポイント' },
];
const codeFor = (kind, accounts) => (kind === 'invest' ? nextInvestmentCode(accounts)
  : kind === 'point' ? nextPointCode(accounts) : nextCode(accounts, 'asset'));
const kindOfAccount = (a) => (isPointAsset(a) ? 'point' : isInvestmentAsset(a || {}) ? 'invest' : 'cash');

export default function Wallets() {
  const t = useTheme();
  const walletListRef = useTourTarget('wallet-list');
  const cardListRef = useTourTarget('card-list');
  const walletSaveRef = useTourTarget('wallet-save');
  const cardSaveRef = useTourTarget('card-save');
  const tour = useTour();
  const toast = useToast();
  const { wallets, accounts, journals, del, commitAll } = useData();
  const [sorting, setSorting] = useState(false);
  const [editing, setEditing] = useState(null);
  // カード画面の「カードの追加」から来たときは、カードの追加の入力を最初から開く（?newCard=1）
  const params = useLocalSearchParams();
  useEffect(() => {
    if (params.newCard) setEditing({ pick: 'card' });
  }, [params.newCard]);

  // カードは口座（支払い手段）ではない。負債の科目に紐づく口座はカードとして分けて出す。
  // 締め・引落の設定を持つカードで、口座にしていないものもカードとして出す。
  const accOf = (id) => accounts.find((a) => a.id === id);
  const isCardWallet = (w) => accOf(w.accountId)?.type === 'liability';
  const bankWallets = wallets.filter((w) => !isCardWallet(w));
  const cardWallets = wallets.filter(isCardWallet);
  const looseCards = accounts.filter((a) => isCreditCard(a) && !isHidden(a) && !wallets.some((w) => w.accountId === a.id));
  const nameOf = (id) => accOf(id)?.name || '(口座なし)';
  const cardLine = (c) => (c && isCreditCard(c)
    ? `${Number(c.ccClose) >= 31 ? '月末' : `${c.ccClose}日`}締 → ${(c.ccDelay || 1) > 1 ? '翌々月' : '翌月'}${Number(c.ccDay) >= 31 ? '月末' : `${c.ccDay}日`}に${nameOf(c.ccFrom)}から引落`
    : '締め・引落の設定なし');

  // 口座は「資産または負債の科目」に紐づく支払い手段の別名。
  const opts = selectable(accounts, [editing?.accountId])
    .filter((a) => a.type === 'asset' || a.type === 'liability')
    .map((a) => ({ value: a.id, label: a.name }));

  // 口座を足すときは、既定でその口座専用の資産の科目も一緒に作る（2026-10-18 指示。「カードを追加」と同じ作り）。
  // 以前は既存の科目を選んで紐づけるだけで、2つ目の銀行も「普通預金」に紐づき、2つの残高が1つにまとまっていた。
  // 既存の科目に紐づけたいときは、科目の欄で選び直せる。
  const isNew = editing?.accountId === NEW_ACCOUNT;
  const walletOpts = editing && !editing.id ? [{ value: NEW_ACCOUNT, label: '新しく作る' }, ...opts] : opts;

  // 紐づけた科目に開始残高がまだ無ければ、ここでも残高を入れられる（勘定科目の画面と同じ欄）。新しく作る科目も入れられる
  const linked = isNew ? { type: 'asset' } : accOf(editing?.accountId);
  const laterOpening = isNew || (!!linked && canHaveOpening(linked) && !hasOpening(linked.id, journals));
  // 残高を入れ済みの資産の口座は、いつでも「いまの残高」で直せる（2026-10-18 決定）。差額を今日の日付で記帳して合わせる
  const canAdjust = !!editing?.id && !editing?.card && linked?.type === 'asset' && !laterOpening;
  const bookNow = canAdjust
    ? accountBalance(linked.id, accounts, calcBalances(journals.filter((j) => j.date <= today()), accounts))
    : 0;

  const commit = () => {
    const name = editing.name.trim();
    if (!name || !editing.accountId) return;
    // 元の口座の項目を引き継ぐ。ウェブで設定したデフォルトタグ（名前・色）を保存で消さないため。
    // ⚠ 口座と仕訳を save で続けて積まない（commit は書き込みの完了を待たない）。commitAll でまとめる。
    // 新しく作るときは、口座と同じ名前の資産の科目を作って紐づける
    // 投資を選んだ口座は、投資の資産科目（コード 1200 番台）にする。ホームの「投資資産」に数えられる（2026-10-19）
    const code = codeFor(editing.kind, accounts);
    // 既存の資産の口座は、種類を変えると科目のコードを付け替える（預金 ⇄ 投資）。仕訳は科目の id で持つので、残高は変わらない
    const kindNow = kindOfAccount(linked);
    const retyped = !isNew && linked?.type === 'asset' && editing.kind && editing.kind !== kindNow;
    const account = isNew ? { id: uid(), name, code, type: 'asset', hidden: 0 }
      : retyped ? { ...linked, code: codeFor(editing.kind, accounts) } : linked;
    const intents = [
      ...(isNew || retyped ? [upsert('accounts', account)] : []),
      upsert('wallets', { ...wallets.find((w) => w.id === editing.id), id: editing.id || uid(), name, accountId: isNew ? account.id : editing.accountId }),
    ];
    if (laterOpening) {
      const j = openingJournal({ account, input: editing.opening, journals, accounts: isNew ? [...accounts, account] : accounts, todayStr: today(), newId: uid });
      if (j) intents.push(upsert('journals', j));
    }
    if (canAdjust) {
      const j = adjustJournal({ account, input: editing.actual, journals, accounts, todayStr: today(), newId: uid });
      if (j) intents.push(upsert('journals', j));
    }
    commitAll(intents);
    setEditing(null);
    toast('保存しました');
    tour?.saved('wallet');
  };

  // 引落口座をその場で作る（2026-12-04）。カードの入力の中で銀行を選ぶと、その名前の資産の科目と口座を作り、引落口座にする。
  // 別の画面へ行って口座を作ってから戻る手間をなくす。返り値は [引落口座の科目 id, 書き込み]
  const bankFor = (e) => {
    const bank = (e.newBank || '').trim();
    if (!bank) return [e.ccFrom, []];
    const acc = { id: uid(), name: uniqueName(bank, new Set(accounts.map((a) => a.name))), code: nextCode(accounts, 'asset'), type: 'asset', hidden: 0 };
    return [acc.id, [upsert('accounts', acc), upsert('wallets', { id: uid(), name: acc.name, accountId: acc.id })]];
  };

  // カードの新規作成。負債の科目＋口座＋（任意で）引落設定と次回の引落額を一度に作る。
  // 勘定科目の画面で「負債」を選んで作るのと同じ結果。
  const commitCard = () => {
    const name = editing.name.trim();
    if (!name) return;
    const id = uid();
    const [from, bankIntents] = bankFor(editing);
    const cc = editing.ccClose && editing.ccDay && from
      ? { ccClose: Number(editing.ccClose), ccDay: Number(editing.ccDay), ccDelay: Number(editing.ccDelay) || 1, ccFrom: from }
      : {};
    const intents = [
      ...bankIntents,
      upsert('accounts', { id, name, code: nextCode(accounts, 'liability'), type: 'liability', hidden: 0, ...cc }),
      upsert('wallets', { id: uid(), name, accountId: id }),
    ];
    // 次回の引落額。直前の締め日に置くと、次回の引落サイクルに乗る。
    const bal = Math.round(parseFloat(String(editing.opening || '').replace(/[¥,，]/g, '')) || 0);
    if (bal > 0 && accounts.some((a) => a.id === EQUITY_ID)) {
      intents.push(upsert('journals', {
        id: uid(), date: cc.ccClose ? lastClosingDate(cc.ccClose) : today(), desc: `開始残高（${name}）`,
        lines: [
          { accountId: EQUITY_ID, side: 'dr', amount: bal, taxRate: 0 },
          { accountId: id, side: 'cr', amount: bal, taxRate: 0 },
        ],
      }));
    }
    commitAll(intents);
    setEditing(null);
    toast('保存しました');
    tour?.saved('card');
  };

  // カードを編集（8-6）。口座の名前と、紐づく負債の科目の締め日・引落日・引落口座を一緒に直す。
  // 以前はカードを押しても締め日の欄が無く、オンボーディングで作ったカードに締め日を入れる場所が分からなかった。
  const openCard = (w) => {
    const a = accOf(w.accountId) || {};
    setEditing({ ...w, card: true, ccClose: a.ccClose || '', ccDay: a.ccDay || '', ccDelay: a.ccDelay || 1, ccFrom: a.ccFrom || '' });
  };

  const commitCardEdit = () => {
    const name = editing.name.trim();
    if (!name || !linked) return;
    const [from, bankIntents] = bankFor(editing);
    const cc = editing.ccClose && editing.ccDay && from
      ? { ccClose: Number(editing.ccClose), ccDay: Number(editing.ccDay), ccDelay: Number(editing.ccDelay) || 1, ccFrom: from }
      : {};
    // カード設定は作り直す（外した設定を残さない。accounts.jsx と同じ）。ほかの項目は引き継ぐ
    // eslint-disable-next-line no-unused-vars
    const { ccClose, ccDay, ccDelay, ccFrom, ...prev } = linked;
    // カードの名前は科目の名前にも入れる（2026-11-29）。仕訳の借方・貸方は科目の名前で出るため、
    // 口座の名前だけ変えると仕訳が古い名前のまま残っていた。カードの科目はそのカード専用なので、ほかに響かない。
    const account = { ...prev, name, ...cc };
    // 自動で作った摘要（開始残高（○○）・クレカ返済: ○○ など）も新しい名前に。下の締め日の付け替えも直した摘要で行う
    const renamed = renamedJournals(journals, linked.id, linked.name, name);
    const byId = new Map(renamed.map((j) => [j.id, j]));
    const js = renamed.length ? journals.map((j) => byId.get(j.id) || j) : journals;
    const intents = [
      ...bankIntents,
      upsert('wallets', { ...wallets.find((w) => w.id === editing.id), id: editing.id || uid(), name, accountId: linked.id }),
      upsert('accounts', account),
      ...renamed.map((j) => upsert('journals', j)),
    ];
    // 締め日を初めて入れたら、オンボーディングで今日の日付に入れたカードの額を直前の締め日へ移す（次回の引落に乗せる）
    const moved = !linked.ccClose && cc.ccClose ? redatedCardOpening(account, js) : null;
    if (moved) intents.push(upsert('journals', moved));
    if (laterOpening) {
      const j = openingJournal({ account, input: editing.opening, journals, accounts, todayStr: today(), newId: uid });
      if (j) intents.push(upsert('journals', j));
    }
    commitAll(intents);
    setEditing(null);
    toast('保存しました');
    tour?.saved('card');
  };

  // 引き落としの設定の欄（カードの追加と編集で同じもの）
  const ccFields = (set) => (
    <Card title="引き落としの設定（任意）">
      <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
        3つとも入れると、レポートの「カード」に締めから引き落としまでのサイクルが出ます。
      </Text>
      <Field label="締め日（1〜31）">
        <Input value={String(editing.ccClose || '')} keyboardType="number-pad" onChangeText={set('ccClose')} placeholder="例: 15" />
      </Field>
      <Field label="引落日（1〜31）">
        <Input value={String(editing.ccDay || '')} keyboardType="number-pad" onChangeText={set('ccDay')} placeholder="例: 10" />
      </Field>
      <Field label="引き落とし月">
        <ChipRow options={[{ value: 1, label: '締めの翌月' }, { value: 2, label: '翌々月' }]}
          value={Number(editing.ccDelay) || 1} onChange={set('ccDelay')} />
      </Field>
      {/* 押すと一覧が開き、その中から選ぶ（2026-12-03）。横並びのボタンだと右端が画面の外に隠れていた */}
      {editing.newBank != null ? (
        // 引落口座を新しく作る。銀行の一覧から選ぶか、名前を入れる。保存すると口座ができる
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ color: t.tx2, fontSize: 15, flex: 1 }}>引落口座を新しく作る</Text>
            <TouchableOpacity onPress={() => setEditing((e) => ({ ...e, newBank: null }))} style={{ padding: 4 }}>
              <Text style={{ color: t.ac, fontSize: 14, fontWeight: '600' }}>やめる</Text>
            </TouchableOpacity>
          </View>
          <Input value={editing.newBank} onChangeText={set('newBank')} placeholder="口座の名前（下から選べます）" />
          <View>
            {INSTITUTIONS.filter((x) => x.kind === 'bank').map((x, i, arr) => {
              const on = editing.newBank === x.name;
              return (
                <TouchableOpacity key={x.name} onPress={() => set('newBank')(x.name)}
                  accessibilityRole="radio" accessibilityState={{ selected: on }}
                  style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }, i < arr.length - 1 ? sep(t) : null]}>
                  <Text style={{ color: on ? t.ac : t.tx, fontSize: 15, fontWeight: on ? '700' : '400', flex: 1 }}>{x.name}</Text>
                  {on ? <Text style={{ color: t.ac, fontSize: 15, fontWeight: '800' }}>✓</Text> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : (
        <>
          <AccountPicker label="引落口座" placeholder="選んでください" value={editing.ccFrom} onChange={set('ccFrom')}
            accounts={selectable(accounts, [editing.ccFrom]).filter((a) => a.type === 'asset')}
            wallets={wallets.filter((w) => accOf(w.accountId)?.type === 'asset')} />
          {/* 引落口座がまだ無い人のために、ここで作れるようにする（2026-12-04） */}
          <TouchableOpacity onPress={() => setEditing((e) => ({ ...e, newBank: '', ccFrom: '' }))} style={{ paddingVertical: 8 }}>
            <Text style={{ color: t.ac, fontSize: 14, fontWeight: '600' }}>＋ 引落口座を新しく作る</Text>
          </TouchableOpacity>
        </>
      )}
    </Card>
  );

  const remove = (w) => Alert.alert('削除しますか？', w.name, [
    { text: 'キャンセル', style: 'cancel' },
    { text: '削除', style: 'destructive', onPress: () => del('wallets', w.id) },
  ]);

  // 一覧から選んで追加（2026-12-01）。選ぶと名前・種類（カードは締め日・引落日も）を入れた入力を開く。
  // 一覧に無いものは一番下のボタンから、これまでどおり名前を打って足す。
  if (editing?.pick) {
    const isCard = editing.pick === 'card';
    const q = editing.q || '';
    const taken = new Set([...wallets.map((w) => w.name), ...accounts.map((a) => a.name)]);
    const pick = (x) => {
      if (isCard) {
        setEditing({ newCard: true, name: uniqueName(x.name, taken), opening: '', ccClose: x.ccClose || '', ccDay: x.ccDay || '', ccDelay: x.ccDelay || 1, preset: !!x.ccClose, cycles: x.cycles });
      } else {
        setEditing({ name: x.name, accountId: NEW_ACCOUNT, kind: walletKindOf(x.kind) });
      }
    };
    const manual = () => (isCard
      ? setEditing({ newCard: true, name: '', opening: '', ccDelay: 1 })
      : setEditing({ name: '', accountId: NEW_ACCOUNT }));
    const groups = isCard ? [{ kind: 'card', label: 'クレジットカード' }] : INSTITUTION_KINDS;
    const hits = searchInstitutions(INSTITUTIONS, q);
    const shown = groups.map((g) => ({ ...g, items: hits.filter((x) => x.kind === g.kind) })).filter((g) => g.items.length);
    return (
      <Screen>
        <Input value={q} onChangeText={(v) => setEditing((e) => ({ ...e, q: v }))}
          placeholder={isCard ? 'カードの名前で探す' : '銀行・電子マネー・ポイントの名前で探す'} />
        {shown.length === 0 && !isCard ? <Empty text="一覧に見つかりません" /> : null}
        {/* カードは一覧の一番下（リクルートの下）に「その他」を置き、押すと名前を打って足す（2026-12-05 指示） */}
        {(isCard && !shown.length ? [{ kind: 'card', label: 'クレジットカード', items: [] }] : shown).map((g) => (
          <Card key={g.kind} title={g.label}>
            {g.items.map((x) => {
              // カードは2枚目も選べる（名前に番号を付けて足す）。口座・ポイントは同じものを2つ作らない
              const added = taken.has(x.name);
              const locked = added && !isCard;
              return (
                <TouchableOpacity key={x.name} onPress={() => pick(x)} disabled={locked}
                  accessibilityRole="button" accessibilityLabel={x.name}
                  style={[{ paddingVertical: 11, flexDirection: 'row', alignItems: 'center' }, sep(t)]}>
                  <Text style={{ color: locked ? t.tx3 : t.tx, fontSize: 16, flex: 1 }}>{x.name}</Text>
                  {/* カードは何枚でも足せるので「追加済み」は出さない（2026-12-05 指示） */}
                  {locked ? <Text style={{ color: t.tx3, fontSize: 13 }}>追加済み</Text> : null}
                </TouchableOpacity>
              );
            })}
            {isCard ? (
              <TouchableOpacity onPress={manual} accessibilityRole="button" accessibilityLabel="その他"
                style={{ paddingVertical: 11, flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ color: t.tx, fontSize: 16, flex: 1 }}>その他</Text>
                <Text style={{ color: t.tx3, fontSize: 13 }}>名前を入れて追加</Text>
              </TouchableOpacity>
            ) : null}
          </Card>
        ))}
        {!isCard ? <Button label="一覧に無い口座を追加" variant="ghost" onPress={manual} /> : null}
        <Button label="キャンセル" variant="ghost" onPress={() => setEditing(null)} />
      </Screen>
    );
  }

  if (editing?.newCard) {
    const set = (k) => (v) => setEditing((e) => ({ ...e, [k]: v }));
    return (
      <Screen>
        <Card title="カードを追加">
          <Field label="名称">
            <Input value={editing.name} onChangeText={set('name')} placeholder="例: 〇〇カード" />
          </Field>
          <Field label="次回の引落額（任意）">
            <Input value={String(editing.opening || '')} keyboardType="number-pad" onChangeText={set('opening')} placeholder="例: 50000" />
          </Field>
        </Card>
        {editing.preset ? (
          <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
            締め日・引落日は、このカードでよく使われている日を入れています。カードの明細と違うときは直してください。
          </Text>
        ) : null}
        {editing.cycles ? (
          <Card title="締めと支払い">
            <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
              このカードは、締めと支払いの組を 2 つから選べます。カードの明細や会員サイトで確かめて、使っているほうを選んでください。
            </Text>
            {editing.cycles.map((c, i) => {
              const on = Number(editing.ccClose) === c.ccClose && Number(editing.ccDay) === c.ccDay;
              return (
                <TouchableOpacity key={i} onPress={() => setEditing((e) => ({ ...e, ...c }))}
                  accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={cycleLabel(c)}
                  style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 }, i < editing.cycles.length - 1 ? sep(t) : null]}>
                  <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? t.ac : t.tx3, alignItems: 'center', justifyContent: 'center' }}>
                    {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.ac }} /> : null}
                  </View>
                  <Text style={{ color: t.tx, fontSize: 16, flex: 1 }}>{cycleLabel(c)}</Text>
                </TouchableOpacity>
              );
            })}
          </Card>
        ) : null}
        {ccFields(set)}
        <View ref={cardSaveRef} collapsable={false}>
          <Button label="保存" onPress={commitCard} disabled={!editing.name.trim()} />
        </View>
        <Button label="キャンセル" variant="ghost" onPress={() => setEditing(null)} />
      </Screen>
    );
  }

  if (editing?.card) {
    const set = (k) => (v) => setEditing((e) => ({ ...e, [k]: v }));
    return (
      <Screen>
        <Card title="カードを編集">
          <Field label="名称">
            <Input value={editing.name} onChangeText={set('name')} placeholder="例: 〇〇カード" />
          </Field>
        </Card>
        {ccFields(set)}
        {laterOpening ? <LaterOpening type="liability" value={editing.opening} onChange={set('opening')} /> : null}
        <View ref={cardSaveRef} collapsable={false}>
          <Button label="保存" onPress={commitCardEdit} disabled={!editing.name.trim()} />
        </View>
        <Button label="キャンセル" variant="ghost" onPress={() => setEditing(null)} />
      </Screen>
    );
  }

  if (editing) {
    return (
      <Screen>
        <Card title={editing.id ? '口座を編集' : '口座を追加'}>
          <Field label="名称">
            <Input value={editing.name} onChangeText={(v) => setEditing((e) => ({ ...e, name: v }))} placeholder="例: 〇〇銀行・PayPay" />
          </Field>
          <Field label="紐づける科目">
            <ChipRow options={walletOpts} value={editing.accountId} onChange={(v) => setEditing((e) => ({ ...e, accountId: v }))} />
          </Field>
          {!isNew && editing.id && linked?.type === 'asset' ? (
            <Field label="種類">
              <ChipRow options={KIND_OPTS}
                value={editing.kind || kindOfAccount(linked)} onChange={(v) => setEditing((e) => ({ ...e, kind: v }))} />
            </Field>
          ) : null}
          {isNew ? (
            <>
              <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
                口座と同じ名前の科目（資産）を作ります。銀行ごとに残高を分けて見られます。
              </Text>
              <Field label="種類">
                <ChipRow options={KIND_OPTS}
                  value={editing.kind || 'cash'} onChange={(v) => setEditing((e) => ({ ...e, kind: v }))} />
              </Field>
              {editing.kind === 'invest' ? (
                <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
                  投資を選ぶと、ホームの「投資資産」に出ます。時価は「実査・評価替え」で合わせると、元本との差が損益として出ます。
                </Text>
              ) : null}
              {editing.kind === 'point' ? (
                <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
                  ポイントを選ぶと、ホームの「ポイント」に出ます。純資産にも含めます。残高は 1 ポイント 1 円で入れます。
                </Text>
              ) : null}
            </>
          ) : null}
        </Card>
        {laterOpening ? (
          <LaterOpening type={linked.type} value={editing.opening}
            onChange={(v) => setEditing((e) => ({ ...e, opening: v }))} />
        ) : null}
        {canAdjust ? (
          <Card title="いまの残高（直すときだけ）">
            <Text style={{ color: t.tx2, fontSize: 14, lineHeight: 21 }}>帳簿の残高: {faBal(bookNow)}</Text>
            <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
              実際の額と違うときに入れます。差額を今日の日付で記帳して合わせます。空欄なら何もしません。
              {'\n'}※仕訳帳の「開始残高（{linked.name}）」を開いて金額を直しても変えられます。
            </Text>
            <Field label="金額">
              <Input value={String(editing.actual ?? '')} keyboardType="number-pad" placeholder={String(bookNow)}
                onChangeText={(v) => setEditing((e) => ({ ...e, actual: v }))} />
            </Field>
          </Card>
        ) : null}
        <View ref={walletSaveRef} collapsable={false}>
          <Button label="保存" onPress={commit} disabled={!editing.name.trim() || !editing.accountId} />
        </View>
        <Button label="キャンセル" variant="ghost" onPress={() => setEditing(null)} />
      </Screen>
    );
  }

  // 通常の行と、並び替え中の行で、同じ中身を使う
  const cardBody = (w) => (
    <>
            <Text style={{ color: t.tx, fontSize: 16 }}>{w.name}</Text>
            <Text style={{ color: t.tx3, fontSize: 13 }}>{cardLine(accOf(w.accountId))}</Text>
    </>
  );

  // 通常の行と、並び替え中の行で、同じ中身を使う
  const bankBody = (w) => (
    <>
            <Text style={{ color: t.tx, fontSize: 16 }}>{w.name}</Text>
            <Text style={{ color: t.tx3, fontSize: 13 }}>{accOf(w.accountId)?.name || '(科目なし)'}</Text>
    </>
  );

  return (
    <Screen>
      <ReorderToggle active={sorting} onPress={() => setSorting((v) => !v)} count={wallets.length} />
      {/* ツアー①は「口座を追加」と口座の一覧を一緒に指す（どちらを押しても進む） */}
      <View ref={walletListRef} collapsable={false} style={{ gap: 11 }}>
      <Button label="口座を追加" onPress={() => setEditing({ pick: 'wallet' })} />
      <Card>
        {bankWallets.length === 0 ? <Empty text="口座がありません" /> : sorting ? (
          <ReorderList items={bankWallets} onChange={(ids) => setListOrder('wallets', ids)}
            renderRow={(w) => <View style={{ paddingVertical: 11 }}>{bankBody(w)}</View>} />
        ) : bankWallets.map((w) => (
          <TouchableOpacity key={w.id} onPress={() => setEditing({ ...w })} onLongPress={() => remove(w)}
            style={[{ paddingVertical: 11 }, sep(t)]}>
            {bankBody(w)}
          </TouchableOpacity>
        ))}
      </Card>
      </View>
      <Text style={{ color: t.tx3, fontSize: 13, textAlign: 'center' }}>{sorting ? '≡ をドラッグして並び替えます。終わったら「完了」を押します' : 'タップで編集・長押しで削除'}</Text>

      {/* ツアー②は「カードを追加」を指す（一覧まで含めると、カードが多いと画面より高くなり指せない）。
          一覧のカードを押しても「カードを追加」を押しても進む */}
      {/* ツアー②は「カードを追加」とカードの一覧を一緒に指す（どちらを押しても進む。周りを暗くするので、一覧も明るく残す）。
          カードが多いと画面より高くなるが、上端が見えていれば指せる（TourProvider） */}
      <View ref={cardListRef} collapsable={false} style={{ gap: 11 }}>
      <Button label="カードを追加" onPress={() => setEditing({ pick: 'card' })} />
      <Card title="カード">
        {cardWallets.length + looseCards.length === 0 ? <Empty text="カードがありません" /> : null}
        {sorting ? (
          <ReorderList items={cardWallets} onChange={(ids) => setListOrder('wallets', ids)}
            renderRow={(w) => <View style={{ paddingVertical: 11 }}>{cardBody(w)}</View>} />
        ) : cardWallets.map((w) => (
          <TouchableOpacity key={w.id} onPress={() => openCard(w)} onLongPress={() => remove(w)}
            style={[{ paddingVertical: 11 }, sep(t)]}>
            {cardBody(w)}
          </TouchableOpacity>
        ))}
        {looseCards.map((c) => (
          // 口座にしていないカードも、押すと編集を開く（保存すると口座・カードに並ぶ）。以前はクレジットの画面へ移っていた
          <TouchableOpacity key={c.id} onPress={() => openCard({ name: c.name, accountId: c.id })} style={[{ paddingVertical: 11 }, sep(t)]}>
            <Text style={{ color: t.tx, fontSize: 16 }}>{c.name}</Text>
            <Text style={{ color: t.tx3, fontSize: 13 }}>{cardLine(c)}</Text>
          </TouchableOpacity>
        ))}
      </Card>
      </View>
    </Screen>
  );
}
