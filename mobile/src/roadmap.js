// 設定の「ロードマップ」の中身（2026-11-06）。画面は components/RoadmapModal.jsx。
//
// 並びは時間順。3つずつ折り返して表示する（1段目は左→右、2段目は右→左）。
// kind: 'now'  = 公開済み（塗りつぶしの円＋チェック）
//       'next' = 近く出す（枠をアクセント色にした円）
//       省略   = そのほか（グレーの枠の円）
// label は円の下の小さな見出し（年や「公開済み」）、title は大きな見出し。items は短い一言を並べる。
// 予定は変わることがある。書き換えるのはこのファイルだけ。
export const ROADMAP = [
  {
    kind: 'now', label: '公開済み', title: '1.0.5',
    items: [
      'タグの付け替え',
      '取引日・記帳日・更新日でのソート',
      'カレンダーの年月ジャンプ',
      'お知らせと使い方をカードで表示',
      'アプリの評価ボタン',
    ],
  },
  {
    kind: 'next', label: '11月', title: '今月後半',
    items: [
      'ウィジェット',
      '予算の残りをホーム画面に',
      'ロック画面から記帳・レシート撮影（iPhone）',
    ],
  },
  {
    label: '2026', title: '12月',
    items: ['カード・定期取引の自動記帳', 'クレジット画面のスクショ'],
  },
  { label: '2027', title: '1月', items: ['Coming Soon'] },
  { label: '2027', title: '2月', items: ['Coming Soon'] },
  { label: '2027', title: '3月', items: ['Coming Soon'] },
];

export const ROADMAP_PER_ROW = 3;
