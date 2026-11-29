package com.kurofukubo.widgets

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.provideContent
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.width
import androidx.glance.text.Text

// 3. 目的別のお金: タグごとに分けたお金（4件まで）と未配分（5A）。投資用の口座は除く（ホームの「資産の使いみち」と同じ）
class PurposeWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    if (s == null || !s.hasPurposes) {
      Empty("目的別のお金", null, if (s == null) NO_DATA else "タグでお金を目的ごとに分けると、ここに出ます")
      return
    }
    val context = LocalContext.current
    val inner = LocalSize.current.width.value - 28f
    val rows = s.purposes.map { Triple(Kk.hex(it.color), it, Kk.text) } +
      (if (s.free.value > 0) listOf(Triple(Kk.track, s.free.copy(label = "未配分"), Kk.sub)) else emptyList())
    Column(Kk.card().clickable(Links.open(context, Links.DASHBOARD))) {
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("目的別のお金", style = Kk.style(12f, Kk.sub), maxLines = 1, modifier = GlanceModifier.defaultWeight())
        Text("タグ ${s.purposeCount}件", style = Kk.style(12f, Kk.sub), maxLines = 1)
      }
      Spacer(GlanceModifier.height(7.dp))
      SliceBar(inner, rows.map { it.second.value }, rows.map { it.first })
      Spacer(GlanceModifier.height(6.dp))
      val half = (inner - 14f) / 2f
      rows.chunked(2).forEachIndexed { i, pair ->
        if (i > 0) Spacer(GlanceModifier.height(5.dp))
        Row(GlanceModifier.fillMaxWidth()) {
          pair.forEachIndexed { col, (color, sl, nameColor) ->
            if (col > 0) Spacer(GlanceModifier.width(14.dp))
            LegendRow(color, sl.label, sl.text, GlanceModifier.width(half.toInt().dp), nameColor)
          }
        }
      }
    }
  }
}

class PurposeWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = PurposeWidget()
}
