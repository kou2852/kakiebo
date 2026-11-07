// 設定の「ロードマップ」を開いたときに重ねて出すカード。中身は src/roadmap.js。
// 3列の蛇行タイムライン。1段目は左→右、2段目は右→左で折り返す。線はノード（円）の中心を通る。
// 図で見せるだけで、押せるものは閉じるだけ。外側を押しても閉じる。
import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';
import { ROADMAP, ROADMAP_PER_ROW } from '../roadmap';

const NODE = 30;
const TURN = 20; // 段をつなぐ線が右へはみ出す幅

function Cell({ item }) {
  const t = useTheme();
  const now = item.kind === 'now';
  const next = item.kind === 'next';
  return (
    <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 3 }}>
      <View style={{
        width: NODE, height: NODE, borderRadius: NODE / 2, borderWidth: 2,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: now ? t.ac : t.bg1,
        borderColor: now || next ? t.ac : t.bd2,
      }}>
        {now ? <Ionicons name="checkmark" size={17} color={t.acTx} /> : null}
      </View>
      {item.label ? (
        <Text style={{ marginTop: 12, fontSize: 11, fontWeight: '700', letterSpacing: 1, color: now || next ? t.ac : t.tx3 }}>
          {item.label}
        </Text>
      ) : null}
      <Text style={{ marginTop: 2, fontSize: 17, fontWeight: '800', color: t.tx }}>{item.title}</Text>
      <View style={{ marginTop: 10, gap: 8 }}>
        {item.items.map((s) => (
          <Text key={s} style={{ fontSize: 12.5, lineHeight: 19, color: s === 'Coming Soon' ? t.tx3 : t.tx2, textAlign: 'center' }}>{s}</Text>
        ))}
      </View>
    </View>
  );
}

export default function RoadmapModal({ visible, onClose }) {
  const t = useTheme();
  const { height } = useWindowDimensions();
  const [row1H, setRow1H] = useState(0);

  const rows = [];
  for (let i = 0; i < ROADMAP.length; i += ROADMAP_PER_ROW) rows.push(ROADMAP.slice(i, i + ROADMAP_PER_ROW));
  // 1段目の「いま」の円まで（左端から最初の列の中心まで）を濃い線にする
  const doneW = `${100 / (ROADMAP_PER_ROW * 2)}%`;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} accessibilityLabel="閉じる" style={{ flex: 1, backgroundColor: 'rgba(12,18,24,0.55)', justifyContent: 'center', padding: 20 }}>
        {/* 中のタップが背景に抜けて閉じないよう、空の onPress で受ける */}
        <Pressable onPress={() => {}} style={[{ backgroundColor: t.bg1, borderRadius: 18, maxHeight: height * 0.86 }, t.shadow]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 16 }}>
            <Text style={{ flex: 1, color: t.tx, fontSize: 20, fontWeight: '800' }}>ロードマップ</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="閉じる">
              <Ionicons name="close" size={24} color={t.tx3} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 18, paddingBottom: 22 }} showsVerticalScrollIndicator={false}>
            <View style={{ marginRight: TURN }}>
              {rows.map((row, ri) => {
                // 2段目以降は右から左へ進むので、見た目の並びを逆にする
                const shown = ri % 2 ? [...row].reverse() : row;
                return (
                  <View key={ri} style={{ marginTop: ri ? 22 : 0 }} onLayout={ri === 0 ? (e) => setRow1H(e.nativeEvent.layout.height) : undefined}>
                    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: NODE / 2 - 1, height: 2, backgroundColor: t.bd2 }} />
                    {ri === 0 ? (
                      <View pointerEvents="none" style={{ position: 'absolute', left: 0, width: doneW, top: NODE / 2 - 1, height: 2, backgroundColor: t.ac }} />
                    ) : null}
                    <View style={{ flexDirection: 'row' }}>
                      {shown.map((it) => <Cell key={it.title} item={it} />)}
                    </View>
                    {/* 段のあいだをつなぐ線。行の右端から外へ回り込み、次の段の右端へ戻る */}
                    {ri < rows.length - 1 && row1H ? (
                      <View pointerEvents="none" style={{
                        position: 'absolute', right: -TURN, top: NODE / 2 - 1, width: TURN,
                        height: (ri === 0 ? row1H : 0) + 22 + 2,
                        borderWidth: 2, borderLeftWidth: 0, borderColor: t.bd2,
                        borderTopRightRadius: 16, borderBottomRightRadius: 16,
                      }} />
                    ) : null}
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
