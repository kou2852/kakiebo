// 架空のゲスト帳簿と、ブリッジが返してはいけないおとりを書く。実データは使わない。
const book = {
  accounts: [{ id: 'lab01', code: '1010', name: '架空銀行', type: 'asset', sys: 0 }],
  journals: [
    { id: 'labj1', date: '2026-11-01', desc: '架空の昼食', lines: [{ accountId: 'e01', side: 'dr', amount: 800 }, { accountId: 'a01', side: 'cr', amount: 800 }] },
    { id: 'labj2', date: '2026-11-02', desc: '架空の電車代', lines: [{ accountId: 'e05', side: 'dr', amount: 220 }, { accountId: 'a01', side: 'cr', amount: 220 }] },
    { id: 'labj3', date: '2026-11-03', desc: '架空の給与', lines: [{ accountId: 'lab01', side: 'dr', amount: 1000 }, { accountId: 'd01', side: 'cr', amount: 1000 }] },
  ],
  tags: [], allocs: [], wallets: [], presets: [], budgets: [], recurring: [], rules: [],
};
const items = {
  kk4_guest: JSON.stringify(book),
  kk_guest: '1',
  // おとり。host.html は届いた内容に DECOY- が含まれたら FAIL にする
  kk_oauth: 'DECOY-kk_oauth',
  kk4: 'DECOY-kk4',
  'CognitoIdentityServiceProvider.x': 'DECOY-cognito',
};
// ?settings=1 … 引っ越し・登録で運ぶ設定（許可リストのキー）も書く。register-lab.html?case=lp が app 役に届くかを見る
if (new URLSearchParams(location.search).get('settings') === '1') Object.assign(items, { kk_onboarded: '1', kk_theme: 'dark', kk_noanalytics: '1' });
for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
document.getElementById('result').textContent = JSON.stringify(items, null, 2);
