import { useRef, useState } from 'react';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import { useData } from '../../src/store/DataProvider';
import { useTheme } from '../../src/theme';
import { Button, Card, ChipRow, Empty, Field, Input, Screen, sep } from '../../src/components/ui';
import ReorderList, { ReorderToggle } from '../../src/components/ReorderList';
import { setListOrder } from '../../src/store/listOrder';
import AccountPicker from '../../src/components/AccountPicker';
import { isMultiPreset } from '../../src/components/SplitForm';
import { fa, uid } from '../../src/utils/format';
import { useTour, useTourTarget } from '../../src/store/TourProvider';
import { selectable } from '../../src/utils/hiddenAccounts';
import { carryLine, sameTagRows, splitsToRows, storePresetTags, tagRowsProblem } from '../../src/utils/journalTags';
import TagSplitPicker from '../../src/components/TagSplitPicker';
import { useToast } from '../../src/store/ToastProvider';

// 入力画面で1タップで呼び出す科目の組み合わせ。金額と日付は都度入力なので持たない。
//
// 「明細を分ける」にすると、借方・貸方を何行でも持てる（給与を「口座Aへ手取り」「口座Bへ積立分」と分けて入れる、など）。
// このときの金額は空でもよい（毎月変わる給与など）。空の行は記帳画面で入れてもらう。
// 保存時に貸借の合計は確かめない（2026-10-11 指示）。プリセットは毎回記帳画面で確かめてから保存するので、
// 貸借の一致は記帳画面（SplitForm）が保証する。
//
// 1対1の入力欄は記帳画面（JournalForm）に合わせる（2026-11-11）: 支出・収入・振替、科目は AccountPicker（口座・カードが先頭）。
// 種別は保存した type ではなく科目の組み合わせから決める（記帳画面がプリセットを開くときと同じ）。
// type は支出か収入しか持たない（ウェブ版・ホーム画面のショートカットが読む）ので、振替は支出として保存する。
const TYPES = [
  { value: 'out', label: '支出', dr: ['expense'], cr: ['asset', 'liability'] },
  { value: 'in', label: '収入', dr: ['asset'], cr: ['income', 'equity'] }, // 純資産: よそからの入金（元入金など）を収入にせず入れる
  { value: 'mv', label: '振替', dr: ['asset', 'liability'], cr: ['asset', 'liability'] },
];

export default function Presets() {
  const listRef = useTourTarget('preset-list');
  const saveRef = useTourTarget('preset-save');
  const tour = useTour();
  const t = useTheme();
  const toast = useToast();
  const { presets, accounts, tags, wallets, save, del } = useData();
  const [sorting, setSorting] = useState(false);
  const [editing, setEditing] = useState(null);

  const name = (id) => accounts.find((a) => a.id === id)?.name || '?';
  const spec = editing ? TYPES.find((x) => x.value === editing.type) : null;
  // 科目の候補と、種別を変えて範囲外になったときの戻し先（記帳画面と同じ: 登録した口座・カードの先頭、無ければ候補の先頭）
  const drOpts = spec ? selectable(accounts, [editing.drId]).filter((a) => spec.dr.includes(a.type)) : [];
  const crOpts = spec ? selectable(accounts, [editing.crId]).filter((a) => spec.cr.includes(a.type)) : [];
  const firstWallet = (list) => (wallets || []).map((w) => w.accountId).find((id) => list.some((o) => o.id === id));
  const dr = drOpts.some((o) => o.id === editing?.drId) ? editing.drId : (firstWallet(drOpts) || drOpts[0]?.id || '');
  const cr = crOpts.some((o) => o.id === editing?.crId) ? editing.crId : (firstWallet(crOpts) || crOpts[0]?.id || '');
  const typeOf = (accountId) => accounts.find((a) => a.id === accountId)?.type;
  const typeFrom = (drId, crId, saved) => TYPES.find((x) => x.dr.includes(typeOf(drId)) && x.cr.includes(typeOf(crId)))?.value
    || (saved === 'in' ? 'in' : 'out');

  const lineKey = useRef(0);
  const toLine = (l) => ({
    key: ++lineKey.current, side: l.side, accountId: l.accountId || '',
    amount: Number(l.amount) > 0 ? String(l.amount) : '',
    // タグ欄の行（複数タグ・一部だけも持てる）。明示して渡されたらそれを使い、無ければ行のタグを読む
    tagRows: l.tagRows || splitsToRows(l),
    // 元の行（保存時に、入力欄に無い項目を引き継ぐ）。明示して渡されたらそれを使い、無ければ行そのもの
    orig: 'orig' in l ? l.orig : l,
  });

  const startNew = () => setEditing({
    name: '', desc: '', type: 'out', amount: '', multi: false, lines: [], tagRows: [],
    drId: '', crId: '', // 空なら候補の先頭（口座・カードが先）を使う
  });

  // ⚠ 明細が複数あるプリセット（ウェブで作ったものを含む）は、必ず明細の形で開く。
  //   以前は借方・貸方の先頭1行ずつで作り直していたため、保存すると残りの明細が消えていた。
  // タグは借方・貸方のどちらに付いていても同じ意味（記帳画面は借方を先に読む）。
  // 両側に別々のタグが付いているものは1対1の形では直せないので、そのまま引き継ぐ（tagLocked）
  const startEdit = (p) => {
    const dRows = splitsToRows(p.lines.find((l) => l.side === 'dr'));
    const cRows = splitsToRows(p.lines.find((l) => l.side === 'cr'));
    const drId = p.lines.find((l) => l.side === 'dr')?.accountId || '';
    const crId = p.lines.find((l) => l.side === 'cr')?.accountId || '';
    setEditing({
      id: p.id, name: p.name, desc: p.desc || '', type: typeFrom(drId, crId, p.type),
      amount: String(p.lines.find((l) => l.side === 'dr')?.amount || ''),
      drId, crId,
      tagRows: dRows.length ? dRows : cRows, tagLocked: !sameTagRows(dRows, cRows),
      multi: isMultiPreset(p),
      lines: isMultiPreset(p)
        ? [...p.lines.filter((l) => l.side === 'dr'), ...p.lines.filter((l) => l.side === 'cr')].map(toLine)
        : [],
    });
  };

  // 1対1の入力から明細の形へ。いま選んでいる科目・金額・タグを、借方1行・貸方1行として引き継ぐ
  const toMulti = () => setEditing((e) => {
    const prev = presets.find((x) => x.id === e.id);
    const orig = (side) => prev?.lines?.find((l) => l.side === side);
    // 両側に別々のタグが付いていたものは、それぞれの行のタグのまま開く
    const tagRows = e.tagLocked ? undefined : e.tagRows;
    return {
      ...e, multi: true,
      lines: [
        toLine({ ...orig('dr'), side: 'dr', accountId: dr, amount: e.amount, tagRows, orig: orig('dr') }),
        toLine({ ...orig('cr'), side: 'cr', accountId: cr, amount: e.amount, tagRows, orig: orig('cr') }),
      ],
    };
  });
  const setLine = (key, patch) => setEditing((e) => ({ ...e, lines: e.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const addLine = (side) => setEditing((e) => ({ ...e, lines: [...e.lines, toLine({ side })] }));
  const removeLine = (key) => setEditing((e) => ({ ...e, lines: e.lines.filter((l) => l.key !== key) }));
  const num = (v) => Number(String(v || '').replace(/[^0-9]/g, '')) || 0;
  // 明細の形で保存できるのは、借方と貸方にそれぞれ科目の入った行が1つ以上あるとき（金額は空でもよい）
  const multiOk = (e) => e.lines.some((l) => l.side === 'dr' && l.accountId) && e.lines.some((l) => l.side === 'cr' && l.accountId);
  // タグを2つ以上付けたのに金額が空のタグがあると保存できない（記帳画面と同じ）
  const tagProblem = (e) => (e.multi
    ? e.lines.some((l) => tagRowsProblem(l.tagRows))
    : !e.tagLocked && !!tagRowsProblem(e.tagRows));

  const commit = () => {
    const n = editing.name.trim();
    if (tagProblem(editing)) return;
    if (editing.multi) {
      if (!n || !multiOk(editing)) return;
      const prev = presets.find((p) => p.id === editing.id);
      save('presets', {
        ...prev,
        id: editing.id || uid(),
        walletId: prev?.walletId || '',
        type: editing.type === 'in' ? 'in' : 'out', name: n, desc: editing.desc.trim(),
        lines: editing.lines.filter((l) => l.accountId).map((l) => {
          // 元の行の項目（税率など）を引き継ぎ、タグはタグ欄の内容で置き換える
          const out = carryLine(l.orig?.accountId ? l.orig : undefined, { accountId: l.accountId, side: l.side, amount: num(l.amount) });
          if (out.taxRate === undefined) out.taxRate = 0;
          storePresetTags(out, l.tagRows);
          delete out.orig; delete out.key; delete out.tagRows;
          return out;
        }),
      });
      setEditing(null);
      toast('保存しました');
      return;
    }
    if (!n || !dr || !cr || dr === cr) return;
    // 金額まで決めておくと、ホーム画面から開いた時点で入力が終わっている状態になる。
    const fixed = Number(String(editing.amount || '').replace(/[^0-9]/g, '')) || 0;
    // ⚠ 元のプリセットの項目を引き継ぐ。以前は行を作り直していたため、ウェブで付けたタグ
    //   （複数タグの配分 splits）が保存のたびに消えていた。
    const prev = presets.find((p) => p.id === editing.id);
    const prevLine = (side) => prev?.lines?.find((l) => l.side === side);
    save('presets', {
      ...prev,
      id: editing.id || uid(),
      // walletId は Web 版の項目。モバイルからは設定しないので既存値を壊さないよう空で持つ。
      walletId: presets.find((p) => p.id === editing.id)?.walletId || '',
      type: editing.type === 'in' ? 'in' : 'out', name: n, desc: editing.desc.trim(),
      // タグは借方・貸方の両方に同じものを載せる（定期取引と同じ）。両側に別々のタグが付いていたものはそのまま
      lines: ['dr', 'cr'].map((side) => {
        const out = carryLine(prevLine(side), { accountId: side === 'dr' ? dr : cr, side, amount: fixed });
        return editing.tagLocked ? out : storePresetTags(out, editing.tagRows);
      }),
    });
    setEditing(null);
    toast('保存しました');
  };

  const remove = (p) => Alert.alert('削除しますか？', p.name, [
    { text: 'キャンセル', style: 'cancel' },
    { text: '削除', style: 'destructive', onPress: () => del('presets', p.id) },
  ]);

  // 金額を決めていないプリセットに2つ以上のタグを付けたとき、タグの金額は割合として使う（記帳画面で金額に合わせて分ける）
  // 1つだけのときは割合にならないので、金額を入れても全額に付く（記帳画面の presetTagState と同じ）
  const ratioNote = (rows, amount) => {
    const list = rows || [];
    if (num(amount)) return null;
    const text = list.length >= 2 ? '金額を決めていないので、タグの金額は割合として使います（例: 70 と 30 なら、記帳した金額を 7:3 に分けます）。'
      : list.length === 1 && String(list[0].amount ?? '') !== '' ? '金額を決めていないので、タグは記帳した金額の全額に付きます。' : '';
    return text ? <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>{text}</Text> : null;
  };

  // 明細の形の、借方か貸方の一覧。JSX ではなく関数として呼ぶ（コンポーネント化すると入力欄のフォーカスが飛ぶ）
  const linesBlock = (side, label) => {
    const rows = editing.lines.filter((l) => l.side === side);
    return (
      <Card title={label}>
        {rows.map((l) => (
          <View key={l.key} style={{ gap: 6, paddingBottom: 8, borderBottomWidth: rows.length > 1 ? 1 : 0, borderBottomColor: t.bd }}>
            <AccountPicker label="科目" accounts={selectable(accounts, [l.accountId])} value={l.accountId}
              onChange={(v) => setLine(l.key, { accountId: v })} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Input value={String(l.amount)} onChangeText={(v) => setLine(l.key, { amount: v })}
                keyboardType="number-pad" placeholder="0"
                style={{ flex: 1, textAlign: 'right', fontSize: 18, fontWeight: '700' }} />
              {rows.length > 1 ? (
                <TouchableOpacity onPress={() => removeLine(l.key)} style={{ padding: 7 }}>
                  <Text style={{ color: t.red, fontSize: 17 }}>×</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {tags.length ? (
              <>
                <TagSplitPicker tags={tags} rows={l.tagRows} amount={num(l.amount)} onChange={(v) => setLine(l.key, { tagRows: v })} />
                {ratioNote(l.tagRows, l.amount)}
              </>
            ) : null}
          </View>
        ))}
        <Button label={`${label}に行を追加`} variant="ghost" onPress={() => addLine(side)} />
      </Card>
    );
  };

  if (editing) {
    return (
      <Screen>
        <Card title={editing.id ? 'プリセットを編集' : 'プリセットを追加'}>
          <Field label="名称">
            <Input value={editing.name} onChangeText={(v) => setEditing((e) => ({ ...e, name: v }))} placeholder="例: 食費（カード払い）" />
          </Field>
        </Card>
        {/* ここから下は記帳画面（JournalForm・SplitForm）と同じ並び・見た目 */}
        <Card>
          {editing.multi ? null : (
            <>
              <ChipRow options={TYPES.map(({ value, label }) => ({ value, label }))} value={editing.type}
                onChange={(v) => setEditing((e) => ({ ...e, type: v }))} />
              <Field label="金額（空なら毎回入力）">
                <Input value={String(editing.amount || '')} keyboardType="number-pad"
                  onChangeText={(v) => setEditing((e) => ({ ...e, amount: v }))} placeholder="0"
                  style={{ fontSize: 28, fontWeight: '800', textAlign: 'right' }} />
              </Field>
            </>
          )}
          <Field label="摘要（任意）">
            <Input value={editing.desc} onChangeText={(v) => setEditing((e) => ({ ...e, desc: v }))} placeholder="コンビニ など" />
          </Field>
        </Card>
        {editing.multi ? (
          <>
            {linesBlock('dr', '借方（増える側・費用）')}
            {linesBlock('cr', '貸方（減る側・収益）')}
            <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
              金額は空のままでも保存できます。記帳するときに入れて、借方と貸方の合計がそろってから保存します。
            </Text>
          </>
        ) : (
          <>
            <Card title="科目" style={{ paddingVertical: 4 }}>
              <AccountPicker
                label={editing.type === 'in' ? '入金先' : editing.type === 'out' ? '費目' : '振替先（入る側）'}
                accounts={drOpts} value={dr} onChange={(v) => setEditing((e) => ({ ...e, drId: v }))} wallets={wallets}
              />
              <View style={{ height: 1, backgroundColor: t.bd }} />
              <AccountPicker
                label={editing.type === 'in' ? '収入元' : editing.type === 'out' ? '支払方法' : '振替元（出る側）'}
                accounts={crOpts} value={cr} onChange={(v) => setEditing((e) => ({ ...e, crId: v }))} wallets={wallets}
              />
            </Card>
            {editing.tagLocked ? (
              <Card title="タグ">
                <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 20 }}>
                  このプリセットは、借方と貸方に別のタグが付いています。「明細を分ける」で直せます。ここで保存してもタグは消えません。
                </Text>
              </Card>
            ) : tags.length ? (
              <Card title="タグ">
                <TagSplitPicker tags={tags} rows={editing.tagRows} amount={num(editing.amount)}
                  onChange={(v) => setEditing((e) => ({ ...e, tagRows: v }))} />
                {ratioNote(editing.tagRows, editing.amount)}
              </Card>
            ) : null}
            <Button label="明細を分ける（複数の口座・科目へ）" variant="ghost" onPress={toMulti} />
          </>
        )}
        <View ref={saveRef} collapsable={false}>
          <Button label="保存" onPress={() => { commit(); tour?.saved('preset'); }} disabled={!editing.name.trim() || (editing.multi ? !multiOk(editing) : (!dr || !cr || dr === cr)) || tagProblem(editing)} />
        </View>
        <Button label="キャンセル" variant="ghost" onPress={() => setEditing(null)} />
      </Screen>
    );
  }

  // 通常の行と、並び替え中の行で、同じ中身を使う
  const rowBody = (p) => (
    <>
            <Text style={{ color: t.tx, fontSize: 16 }}>
              {p.name}
              {p.lines.find((l) => l.side === 'dr')?.amount
                ? <Text style={{ color: t.tx2, fontWeight: '400' }}>{`  ${fa(p.lines.find((l) => l.side === 'dr').amount)}`}</Text>
                : null}
            </Text>
            <Text style={{ color: t.tx3, fontSize: 13 }}>
              {name(p.lines.find((l) => l.side === 'dr')?.accountId)}
              {'  ←  '}
              {name(p.lines.find((l) => l.side === 'cr')?.accountId)}
              {isMultiPreset(p) ? `（明細${p.lines.length}行）` : ''}
            </Text>
    </>
  );

  return (
    <Screen>
      <View ref={listRef} collapsable={false}>
        <Button label="プリセットを追加" onPress={startNew} />
      </View>
      <ReorderToggle active={sorting} onPress={() => setSorting((v) => !v)} count={presets.length} />
      <Card>
        {presets.length === 0 ? <Empty text="プリセットがありません" /> : sorting ? (
          <ReorderList items={presets} onChange={(ids) => setListOrder('presets', ids)}
            renderRow={(p) => <View style={{ paddingVertical: 11 }}>{rowBody(p)}</View>} />
        ) : presets.map((p) => (
          <TouchableOpacity key={p.id} onPress={() => startEdit(p)} onLongPress={() => remove(p)}
            style={[{ paddingVertical: 11 }, sep(t)]}>
            {rowBody(p)}
          </TouchableOpacity>
        ))}
      </Card>
      <Text style={{ color: t.tx3, fontSize: 13, textAlign: 'center' }}>{sorting ? '≡ をドラッグして並び替えます。終わったら「完了」を押します' : 'タップで編集・長押しで削除'}</Text>
    </Screen>
  );
}
