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
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.RowScope
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.unit.ColorProvider

// 5. 記帳: 小＝支出・収入・振替・撮るの4つのボタン（3A）／中＝ボタンと今月の記帳カレンダー（3A＋5F）
// ボタンはそれぞれ別の行き先（入力の種類・レシートの撮影）で開く
class QuickWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    val size = LocalSize.current
    // 日付が変わっていたら、前日の件数は今日の件数ではない
    val count = if (s != null && s.day == Today.day()) s.todayCount else 0
    val inner = size.width.value - 28f
    if (familyOf(size.width.value, size.height.value) == Family.SMALL) {
      Column(Kk.card()) { Buttons(count, "今日の記帳") }
      return
    }
    Row(Kk.card()) {
      Column(GlanceModifier.width(132.dp).fillMaxHeight()) { Buttons(count, "今日") }
      Spacer(GlanceModifier.width(14.dp))
      Box(GlanceModifier.width(1.dp).fillMaxHeight().background(Kk.track)) {}
      Spacer(GlanceModifier.width(14.dp))
      Calendar(s, inner - 132f - 29f)
    }
  }

  @Composable
  private fun androidx.glance.layout.ColumnScope.Buttons(count: Int, label: String) {
    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Text(label, style = Kk.style(12f, Kk.sub), maxLines = 1, modifier = GlanceModifier.defaultWeight())
      Text("${count}件", style = Kk.style(13f, medium = true), maxLines = 1)
    }
    Spacer(GlanceModifier.height(6.dp))
    Row(GlanceModifier.fillMaxWidth().defaultWeight()) {
      Tile("支出", R.drawable.kk_ic_arrow_down, Kk.red, Kk.redSoft, Links.record("out"))
      Spacer(GlanceModifier.width(6.dp))
      Tile("収入", R.drawable.kk_ic_arrow_up, Kk.green, Kk.greenSoft, Links.record("in"))
    }
    Spacer(GlanceModifier.height(6.dp))
    Row(GlanceModifier.fillMaxWidth().height(34.dp)) {
      Tile("振替", R.drawable.kk_ic_swap, Kk.blue, Kk.blueSoft, Links.record("transfer"), row = true)
      Spacer(GlanceModifier.width(6.dp))
      Tile("撮る", R.drawable.kk_ic_camera, Kk.amber, Kk.amberSoft, Links.SCAN, row = true)
    }
  }

  @Composable
  private fun RowScope.Tile(label: String, icon: Int, fg: ColorProvider, bg: ColorProvider, url: String, row: Boolean = false) {
    val context = LocalContext.current
    Box(GlanceModifier.defaultWeight().fillMaxHeight().background(bg).cornerRadius(12.dp).clickable(Links.open(context, url)),
      contentAlignment = Alignment.Center) {
      if (row) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Icon(icon, 14, fg)
          Spacer(GlanceModifier.width(4.dp))
          Text(label, style = Kk.style(11f, fg, medium = true), maxLines = 1)
        }
      } else {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
          Icon(icon, 18, fg)
          Text(label, style = Kk.style(11f, fg, medium = true), maxLines = 1)
        }
      }
    }
  }

  /** 今月、記帳した日を緑に。今日は濃く、先の日は薄く */
  @Composable
  private fun RowScope.Calendar(s: Snapshot?, widthDp: Float) {
    val context = LocalContext.current
    val same = s != null && s.ym == Today.ym()
    val done = if (same) s!!.days.toSet() else emptySet()
    val streak = if (same) s!!.streak else 0
    val today = Today.dayOfMonth()
    val cells = List(Today.firstWeekday()) { 0 } + (1..Today.daysInMonth()).toList()
    val cell = ((widthDp - 3f * 6) / 7f).coerceAtLeast(6f)
    Column(GlanceModifier.defaultWeight().clickable(Links.open(context, Links.RECORD))) {
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("${Today.ym() % 100}月", style = Kk.style(12f, Kk.sub), maxLines = 1, modifier = GlanceModifier.defaultWeight())
        if (streak > 0) Pill(null, "連続 ${streak}日", Kk.green, Kk.greenSoft)
      }
      cells.chunked(7).forEach { week ->
        Spacer(GlanceModifier.height(3.dp))
        Row {
          week.forEachIndexed { i, d ->
            if (i > 0) Spacer(GlanceModifier.width(3.dp))
            val color = when {
              d == 0 -> ColorProvider(androidx.compose.ui.graphics.Color.Transparent)
              d == today -> if (d in done) Kk.green else Kk.sub
              d in done -> Kk.green
              d > today -> Kk.neutralSoft
              else -> Kk.track
            }
            Box(GlanceModifier.width(cell.toInt().dp).height(10.dp).background(color).cornerRadius(3.dp)) {}
          }
        }
      }
    }
  }
}

class QuickWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = QuickWidget()
}
