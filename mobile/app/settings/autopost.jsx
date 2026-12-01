// 自動記帳の設定（2026-12-01）。オンにすると、期日が来た分をアプリを開いたときに記帳する（AutoPostSync.jsx）。
import { Switch, Text, View } from 'react-native';
import { useTheme } from '../../src/theme';
import { Card, Screen, sep } from '../../src/components/ui';
import { setAutoPost, useAutoPost } from '../../src/store/autoPost';

export default function AutoPostSettings() {
  const t = useTheme();
  const p = useAutoPost();

  const row = (key, label, note, last) => (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }, last ? null : sep(t)]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.tx, fontSize: 16 }}>{label}</Text>
        <Text style={{ color: t.tx3, fontSize: 12.5, lineHeight: 18 }}>{note}</Text>
      </View>
      <Switch value={!!p[key]} onValueChange={(v) => setAutoPost({ [key]: v })}
        trackColor={{ true: t.ac }} accessibilityLabel={label} />
    </View>
  );

  return (
    <Screen>
      <Text style={{ color: t.tx2, fontSize: 14, lineHeight: 21 }}>
        オンにすると、アプリを開いたときに期日が来た分を自動で記帳します。オフのときは、これまでどおりホームの「未記帳の自動取引」から記帳します。
      </Text>
      <Card>
        {row('cards', 'カードの引き落とし', '引き落とし日が来たら、締めた分の利用額を引落口座から払った形で記帳します')}
        {row('recurring', '定期取引', '予定日が来たら、登録した内容で記帳します', true)}
      </Card>
      <Text style={{ color: t.tx3, fontSize: 13, lineHeight: 19 }}>
        この設定は端末ごとです。サーバーと同期できたあとに記帳するので、ほかの端末で記帳済みの回をもう一度作ることはありません。電波がないときは、つながってから記帳します。
      </Text>
    </Screen>
  );
}
