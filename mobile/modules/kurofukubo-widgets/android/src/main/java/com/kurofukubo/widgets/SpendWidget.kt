package com.kurofukubo.widgets

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.provideContent
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.height
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.Text

// 4. 支出の内訳: 今月の支出の輪グラフと上位3費目（5E）
class SpendWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    val stale = s != null && s.ym != Today.ym()
    if (s == null || !s.hasSpend || stale) {
      Empty("今月の支出", null, when {
        s == null -> NO_DATA
        stale -> "アプリを開くと今月の支出になります"
        else -> "今月の支出はまだありません"
      })
      return
    }
    val context = LocalContext.current
    val size = LocalSize.current
    val donut = (size.height.value - 28f).coerceIn(72f, 110f)
    val colors = listOf(Kk.red, Kk.amber, Kk.blue)
    val rest = (s.spendTotalValue - s.spendTop.sumOf { it.value }).coerceAtLeast(0.0)
    val total = (s.spendTop.sumOf { it.value } + rest).takeIf { it > 0 } ?: 1.0
    Row(Kk.card().clickable(Links.open(context, Links.REPORTS)), verticalAlignment = Alignment.CenterVertically) {
      Box(GlanceModifier.size(donut.toInt().dp), contentAlignment = Alignment.Center) {
        Image(ImageProvider(Graphics.ring(context, donut, 14f, -1f)), null, GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.track))
        var from = 0f
        s.spendTop.forEachIndexed { i, x ->
          val to = from + (x.value / total).toFloat()
          Image(ImageProvider(Graphics.arc(context, donut, 14f, from, to)), null, GlanceModifier.fillMaxSize(),
            colorFilter = ColorFilter.tint(colors[i % colors.size]))
          from = to
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
          Text("支出", style = Kk.style(10f, Kk.sub))
          Text(s.spendTotal, style = Kk.style(fitSize(s.spendTotal, donut - 34f, listOf(13f, 12f, 11f, 10f)), medium = true), maxLines = 1)
        }
      }
      Spacer(GlanceModifier.width(16.dp))
      Column(GlanceModifier.defaultWeight()) {
        Text("${s.ym % 100}月の支出 上位", style = Kk.style(12f, Kk.sub), maxLines = 1)
        s.spendTop.forEachIndexed { i, x ->
          Spacer(GlanceModifier.height(7.dp))
          LegendRow(colors[i % colors.size], x.label, x.text)
        }
      }
    }
  }
}

class SpendWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = SpendWidget()
}
