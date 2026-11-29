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
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.size
import androidx.glance.text.Text

// 1. 今月の予算: 小＝残りの割合の輪と金額（1B）／中＝費目ごとの棒（4A・超えた費目を赤で上に）
class BudgetWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    val context = LocalContext.current
    val size = LocalSize.current
    val inner = size.width.value - 28f
    val stale = s != null && s.ym != Today.ym()
    if (s == null || !s.hasBudget || stale) {
      Empty("今月の予算", if (s == null || stale) "—" else "未設定",
        when {
          s == null -> NO_DATA
          stale -> "アプリを開くと今月の予算になります"
          else -> "予算を決めると、あといくら使えるかが出ます"
        })
      return
    }
    val budgets = Links.open(context, Links.BUDGETS)
    val over = s.budgetOver
    if (familyOf(size.width.value, size.height.value) == Family.SMALL) {
      val ring = (minOf(inner, size.height.value - 28f) - 30f).coerceIn(56f, 96f)
      Column(Kk.card().clickable(budgets), horizontalAlignment = Alignment.CenterHorizontally, verticalAlignment = Alignment.CenterVertically) {
        Box(GlanceModifier.size(ring.toInt().dp), contentAlignment = Alignment.Center) {
          Image(ImageProvider(Graphics.ring(context, ring, 9f, -1f)), null, GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.track))
          if (s.remainingRate > 0) {
            Image(ImageProvider(Graphics.ring(context, ring, 9f, s.remainingRate / 100f)), null, GlanceModifier.fillMaxSize(),
              colorFilter = ColorFilter.tint(if (over) Kk.red else Kk.green))
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(if (over) "超過" else "のこり", style = Kk.style(11f, Kk.sub))
            Text("${s.remainingRate}%", style = Kk.style(17f, if (over) Kk.red else Kk.text, medium = true))
          }
        }
        Spacer(GlanceModifier.height(6.dp))
        Text(s.remaining, style = Kk.style(fitSize(s.remaining, inner, listOf(18f, 16f, 14f)), if (over) Kk.red else Kk.text, medium = true), maxLines = 1)
      }
      return
    }
    Column(Kk.card().clickable(budgets)) {
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("${s.ym % 100}月の予算 ${if (over) "超過" else "のこり"} ", style = Kk.style(12f, Kk.sub), maxLines = 1)
        Text(s.remaining, style = Kk.style(12f, if (over) Kk.red else Kk.text, medium = true), maxLines = 1, modifier = GlanceModifier.defaultWeight())
        Text("あと${Today.daysLeftInMonth()}日", style = Kk.style(12f, Kk.sub), maxLines = 1)
      }
      // 行は高さに合わせて減らす（文字を縮めて詰め込まない）
      val maxRows = ((size.height.value - 28f - 20f) / 22f).toInt().coerceIn(1, 4)
      s.rows.take(maxRows).forEach { r ->
        Spacer(GlanceModifier.height(7.dp))
        BudgetLine(r, inner)
      }
    }
  }
}

class BudgetWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = BudgetWidget()
}
