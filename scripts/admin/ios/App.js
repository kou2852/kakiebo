// 管理ダッシュボードの iOS アプリ。画面は scripts/admin/ui を1枚にまとめたもの（ui-bundle.js）を WebView に出すだけ。
// 数字は Lambda から取り、ログインは Cognito（画面側の transport.js が行う）。ここが受け持つのは更新トークンの保存だけ。
import { useRef, useState } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import * as SecureStore from 'expo-secure-store';
import html from './ui-bundle';

// Origin を固定する（API の CORS はこの Origin だけを許可している）
const BASE = 'https://admin.kurofukubo.invalid/';
const KEY_OK = /^[A-Za-z0-9._-]+$/; // SecureStore のキーに使える文字

// 画面の読み込み前に差し込む。保存の依頼を postMessage で外に出し、返事を待つ
const BRIDGE = `(function(){
  var n = 0, wait = {};
  function call(op, k, v){ return new Promise(function(res){ var id = ++n; wait[id] = res;
    window.ReactNativeWebView.postMessage(JSON.stringify({ id: id, op: op, k: k, v: v })); }); }
  window.__kkReply = function(id, v){ var r = wait[id]; delete wait[id]; if(r) r(v); };
  window.kkStore = { get: function(k){ return call('get', k); }, set: function(k, v){ return call('set', k, v); }, del: function(k){ return call('del', k); } };
})(); true;`;

export default function App() {
  const ref = useRef(null);
  // 画面の読み直し（ログアウト）は WebView を作り直して行う。そのまま読み直すと架空のアドレスを取りに行ってしまう
  const [gen, setGen] = useState(0);
  async function onMessage(e) {
    let m;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (!KEY_OK.test(String(m.k))) return;
    let v = null;
    try {
      if (m.op === 'get') v = await SecureStore.getItemAsync(m.k);
      else if (m.op === 'set') await SecureStore.setItemAsync(m.k, String(m.v), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
      else if (m.op === 'del') await SecureStore.deleteItemAsync(m.k);
    } catch { v = null; }
    ref.current?.injectJavaScript(`window.__kkReply(${Number(m.id)}, ${JSON.stringify(v)}); true;`);
  }
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={{ flex: 1, backgroundColor: '#ffffff' }} edges={['top']}>
        <WebView
          key={gen}
          ref={ref}
          source={{ html, baseUrl: BASE }}
          // ライブラリは Origin（末尾の / なし）で照合し、外れると自分で外部ブラウザを開く。だから / を付けない
          originWhitelist={[BASE.slice(0, -1)]}
          injectedJavaScriptBeforeContentLoaded={BRIDGE}
          onMessage={onMessage}
          // 画面の外へは移動しない。https のリンクだけ Safari で開く
          onShouldStartLoadWithRequest={(req) => {
            if (req.navigationType === 'reload') { setGen((g) => g + 1); return false; }
            // 起動時の読み込みは末尾の / が無い形で来ることがあるので、Origin で比べる
            if (req.url === 'about:blank' || req.url === BASE.slice(0, -1) || req.url.startsWith(BASE)) return true;
            // Safari で開くのは利用者がリンクを押したときだけ（読み込みや再読み込みを外へ出さない）
            if (req.navigationType === 'click' && req.url.startsWith('https://')) Linking.openURL(req.url);
            return false;
          }}
          javaScriptCanOpenWindowsAutomatically={false}
          allowsBackForwardNavigationGestures={false}
          incognito={false}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
