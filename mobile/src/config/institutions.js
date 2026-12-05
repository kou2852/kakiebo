// 「一覧から選んで追加」の候補（2026-12-01）。口座・カードの追加で、名前を打たずに選べるようにする。
// ウェブ版 frontend/src/config/institutions.js と同じ中身にする（片方だけ直さない）。
//
// kana は読み（ひらがな）。「らくてん」のように、漢字に変える前の読みで探しても見つかるようにする。
// kind: bank = 銀行（預金）／ emoney = 電子マネー・スマホ決済／ invest = 証券／ point = ポイント／ card = クレジットカード
// カードの ccClose・ccDay・ccDelay は、よく使われている締め日・引落日（31 = 月末）。カードによっては選べるので、
// 選んだあとに直せる。決まった日が無いカード（会員ごとに違うもの）は入れない。
// 締めと支払いの組を 2 つから選べるカードは cycles に並べ、選ぶまで日付を入れない（違う組で記帳しないため）。
const LIST = [
  // 銀行
  { kind: 'bank', name: '三菱UFJ銀行', kana: 'みつびしゆーえふじぇいぎんこう' },
  { kind: 'bank', name: '三井住友銀行', kana: 'みついすみともぎんこう' },
  { kind: 'bank', name: 'みずほ銀行', kana: 'みずほぎんこう' },
  { kind: 'bank', name: 'りそな銀行', kana: 'りそなぎんこう' },
  { kind: 'bank', name: 'ゆうちょ銀行', kana: 'ゆうちょぎんこう' },
  { kind: 'bank', name: '楽天銀行', kana: 'らくてんぎんこう' },
  { kind: 'bank', name: '住信SBIネット銀行', kana: 'すみしんえすびーあいねっとぎんこう' },
  { kind: 'bank', name: 'PayPay銀行', kana: 'ぺいぺいぎんこう' },
  { kind: 'bank', name: 'ソニー銀行', kana: 'そにーぎんこう' },
  { kind: 'bank', name: 'auじぶん銀行', kana: 'えーゆーじぶんぎんこう' },
  { kind: 'bank', name: 'イオン銀行', kana: 'いおんぎんこう' },
  { kind: 'bank', name: 'セブン銀行', kana: 'せぶんぎんこう' },
  { kind: 'bank', name: 'GMOあおぞらネット銀行', kana: 'じーえむおーあおぞらねっとぎんこう' },
  // 電子マネー・スマホ決済
  { kind: 'emoney', name: 'PayPay', kana: 'ぺいぺい' },
  { kind: 'emoney', name: '楽天ペイ', kana: 'らくてんぺい' },
  { kind: 'emoney', name: 'd払い', kana: 'でぃーばらい' },
  { kind: 'emoney', name: 'au PAY', kana: 'えーゆーぺい' },
  { kind: 'emoney', name: 'メルペイ', kana: 'めるぺい' },
  { kind: 'emoney', name: 'Suica', kana: 'すいか' },
  { kind: 'emoney', name: 'PASMO', kana: 'ぱすも' },
  { kind: 'emoney', name: 'nanaco', kana: 'ななこ' },
  { kind: 'emoney', name: 'WAON', kana: 'わおん' },
  { kind: 'emoney', name: '楽天Edy', kana: 'らくてんえでぃ' },
  // 証券
  { kind: 'invest', name: 'SBI証券', kana: 'えすびーあいしょうけん' },
  { kind: 'invest', name: '楽天証券', kana: 'らくてんしょうけん' },
  { kind: 'invest', name: 'マネックス証券', kana: 'まねっくすしょうけん' },
  { kind: 'invest', name: '松井証券', kana: 'まついしょうけん' },
  { kind: 'invest', name: '三菱UFJ eスマート証券', kana: 'みつびしゆーえふじぇいいーすまーとしょうけん' },
  // ポイント
  { kind: 'point', name: '楽天ポイント', kana: 'らくてんぽいんと' },
  { kind: 'point', name: 'Vポイント', kana: 'ぶいぽいんと' },
  { kind: 'point', name: 'dポイント', kana: 'でぃーぽいんと' },
  { kind: 'point', name: 'Pontaポイント', kana: 'ぽんたぽいんと' },
  { kind: 'point', name: 'PayPayポイント', kana: 'ぺいぺいぽいんと' },
  { kind: 'point', name: 'WAON POINT', kana: 'わおんぽいんと' },
  { kind: 'point', name: 'nanacoポイント', kana: 'ななこぽいんと' },
  { kind: 'point', name: 'JRE POINT', kana: 'じぇいあーるいーぽいんと' },
  { kind: 'point', name: 'ANAマイル', kana: 'えーえぬえーまいる' },
  { kind: 'point', name: 'JALマイル', kana: 'じゃるまいる' },
  // クレジットカード
  // カードの締め日・支払日は 2026-12-04 に各社の公式ページ・公式FAQで確かめた（au PAY カードは 15日/10日 → 10日/4日 に直した）。
  // 楽天カードは楽天市場の利用分だけ25日締め。アメックスは券種で違うので日付を持たない
  { kind: 'card', name: '楽天カード', kana: 'らくてんかーど', ccClose: 31, ccDay: 27, ccDelay: 1 },
  { kind: 'card', name: '三井住友カード', kana: 'みついすみともかーど', cycles: [{ ccClose: 15, ccDay: 10, ccDelay: 1 }, { ccClose: 31, ccDay: 26, ccDelay: 1 }] },
  { kind: 'card', name: 'JCBカード', kana: 'じぇいしーびーかーど', ccClose: 15, ccDay: 10, ccDelay: 1 },
  { kind: 'card', name: '三菱UFJカード', kana: 'みつびしゆーえふじぇいかーど', ccClose: 15, ccDay: 10, ccDelay: 1 },
  { kind: 'card', name: 'イオンカード', kana: 'いおんかーど', ccClose: 10, ccDay: 2, ccDelay: 1 },
  { kind: 'card', name: 'dカード', kana: 'でぃーかーど', ccClose: 15, ccDay: 10, ccDelay: 1 },
  { kind: 'card', name: 'au PAY カード', kana: 'えーゆーぺいかーど', ccClose: 10, ccDay: 4, ccDelay: 1 },
  { kind: 'card', name: 'PayPayカード', kana: 'ぺいぺいかーど', ccClose: 31, ccDay: 27, ccDelay: 1 },
  { kind: 'card', name: 'セゾンカード', kana: 'せぞんかーど', ccClose: 10, ccDay: 4, ccDelay: 1 },
  { kind: 'card', name: 'エポスカード', kana: 'えぽすかーど', cycles: [{ ccClose: 27, ccDay: 27, ccDelay: 1 }, { ccClose: 4, ccDay: 4, ccDelay: 1 }] },
  { kind: 'card', name: 'ビューカード', kana: 'びゅーかーど', ccClose: 5, ccDay: 4, ccDelay: 1 },
  { kind: 'card', name: 'リクルートカード', kana: 'りくるーとかーど', ccClose: 15, ccDay: 10, ccDelay: 1 },
  { kind: 'card', name: 'オリコカード', kana: 'おりこかーど', ccClose: 31, ccDay: 27, ccDelay: 1 },
  { kind: 'card', name: 'Amazon Mastercard', kana: 'あまぞんますたーかーど', ccClose: 31, ccDay: 26, ccDelay: 1 },
  { kind: 'card', name: 'アメリカン・エキスプレス', kana: 'あめりかんえきすぷれす あめっくす' },
];

// カードは名前の昇順（読みのあいうえお順）に並べる（2026-12-04 指示）。ほかの種類は書いた順のまま
const byKana = (a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja');
export const INSTITUTIONS = [...LIST.filter((x) => x.kind !== 'card'), ...LIST.filter((x) => x.kind === 'card').sort(byKana)];

export const INSTITUTION_KINDS = [
  { kind: 'bank', label: '銀行' },
  { kind: 'emoney', label: '電子マネー・スマホ決済' },
  { kind: 'invest', label: '証券' },
  { kind: 'point', label: 'ポイント' },
];

/** 一覧の種類 → 口座の種類（wallets の kind：cash / invest / point） */
export const walletKindOf = (kind) => (kind === 'invest' ? 'invest' : kind === 'point' ? 'point' : 'cash');

/** 締めと支払いの組の見出し（例: 月末締め・翌月26日払い） */
export const cycleLabel = (c) => `${Number(c.ccClose) >= 31 ? '月末' : `${c.ccClose}日`}締め・${(c.ccDelay || 1) > 1 ? '翌々月' : '翌月'}${c.ccDay}日払い`;

/**
 * 同じ名前がもうあれば「名前 2」「名前 3」…の空いている名前にする（2026-12-02）。
 * カードは同じ会社のものを2枚以上持てるので、一覧から何度でも選べる。名前が同じだと仕訳で見分けられない。
 */
export function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`;
}

/** 名前か読みで絞り込む（全角・半角、大文字・小文字、カタカナ・ひらがなの違いを無視） */
export function searchInstitutions(list, q) {
  // カタカナはひらがなにそろえる（「ラクテン」でも「らくてん」でも当たる）
  const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s/g, '')
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const k = norm(q);
  return k ? list.filter((x) => norm(x.name).includes(k) || norm(x.kana).includes(k)) : list;
}
