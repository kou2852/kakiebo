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
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.unit.ColorProvider

// 3. 記帳ショートカット: 今日の記帳の件数・支出／収入／振替の3つのボタン（それぞれ別の入力種別で開く）・最後の記帳の時刻
class QuickWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    val context = LocalContext.current
    val size = LocalSize.current
    // 日付が変わっていたら、前日の件数は今日の件数ではない
    val fresh = s != null && s.day == Today.day()
    val count = if (fresh) s!!.todayCount else 0
    val last = if (fresh && count > 0) s!!.lastTime else null
    val tile = if (size.height.value >= 170f) 46 else 40

    Column(Kk.card()) {
      Row(GlanceModifier.fillMaxWidth().clickable(Links.open(context, Links.RECORD)), verticalAlignment = Alignment.Top) {
        Column(GlanceModifier.defaultWeight()) {
          Text("今日の記帳", style = Kk.style(12f, Kk.sub), maxLines = 1)
          Row(verticalAlignment = Alignment.Bottom) {
            Text("$count", style = Kk.style(28f, medium = true), maxLines = 1)
            Text("件", style = Kk.style(15f, medium = true), maxLines = 1)
          }
        }
        if (count > 0) Pill(R.drawable.kk_ic_check, "記帳済み", Kk.green, Kk.greenSoft)
      }
      Spacer(GlanceModifier.defaultWeight())
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Tile("支出", R.drawable.kk_ic_arrow_down, Kk.red, Kk.redSoft, "out", tile)
        Tile("収入", R.drawable.kk_ic_arrow_up, Kk.green, Kk.greenSoft, "in", tile)
        Tile("振替", R.drawable.kk_ic_swap, Kk.blue, Kk.blueSoft, "transfer", tile)
      }
      Spacer(GlanceModifier.defaultWeight())
      Text(
        if (last != null) "最後の記帳 $last" else if (s == null) NO_DATA else "今日はまだ記帳がありません",
        style = Kk.style(11f, Kk.sub).copy(textAlign = TextAlign.Center),
        modifier = GlanceModifier.fillMaxWidth(), maxLines = 1,
      )
    }
  }

  // 3つは独立したボタン。押した場所の入力種別で記帳の画面を開く
  @Composable
  private fun androidx.glance.layout.RowScope.Tile(label: String, icon: Int, fg: ColorProvider, bg: ColorProvider, type: String, tile: Int) {
    val context = LocalContext.current
    Column(
      GlanceModifier.defaultWeight().clickable(Links.open(context, Links.record(type))),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Box(GlanceModifier.size(tile.dp).background(bg).cornerRadius(15.dp), contentAlignment = Alignment.Center) {
        Icon(icon, 20, fg)
      }
      Spacer(GlanceModifier.height(5.dp))
      Text(label, style = Kk.style(12f, medium = true), maxLines = 1)
    }
  }
}

class QuickWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = QuickWidget()
}
