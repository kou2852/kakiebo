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
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.text.TextAlign

// 4. 予算ミニ一覧: 今月の予算の残り・優先度の高い3費目（並び順はアプリ側で決める）・月末までの日数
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
    val month = (s?.ym ?: Today.ym()) % 100
    val has = s != null && s.hasBudget
    val budgets = Links.open(context, Links.BUDGETS)
    // 行は高さに合わせて減らす（文字を縮めて詰め込まない）
    val maxRows = when {
      size.height.value >= 175f -> 3
      size.height.value >= 150f -> 2
      else -> 1
    }

    Column(Kk.card()) {
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Column(GlanceModifier.defaultWeight().clickable(budgets)) {
          Text("${month}月の予算", style = Kk.style(12f, Kk.sub), maxLines = 1)
          if (has) {
            val over = s!!.budgetOver
            val label = if (over) "超過 " else "残り "
            Row(verticalAlignment = Alignment.Bottom) {
              Text(label, style = Kk.style(13f, if (over) Kk.red else Kk.text), maxLines = 1)
              Text(s.remaining, style = Kk.style(fitSize(s.remaining, inner - 80f, listOf(20f, 18f, 16f, 15f)), if (over) Kk.red else Kk.text, medium = true), maxLines = 1)
            }
          }
        }
        Spacer(GlanceModifier.width(8.dp))
        PlusButton(36)
      }
      if (!has) {
        Spacer(GlanceModifier.height(8.dp))
        Text(if (s == null) NO_DATA else "予算が未設定です", style = Kk.style(13f, medium = true), maxLines = 2)
        Spacer(GlanceModifier.defaultWeight())
        Box(
          GlanceModifier.fillMaxWidth().height(36.dp).background(Kk.greenSoft).cornerRadius(12.dp).clickable(budgets),
          contentAlignment = Alignment.Center,
        ) { Text("予算を設定", style = Kk.style(13f, Kk.green, medium = true)) }
        return@Column
      }
      Spacer(GlanceModifier.defaultWeight())
      // 名前 44dp・間 6・棒・間 6・割合 34dp
      val barW = (inner - 44f - 6f - 6f - 34f).coerceAtLeast(20f)
      s!!.rows.take(maxRows).forEachIndexed { i, r ->
        if (i > 0) Spacer(GlanceModifier.height(9.dp))
        val color = if (r.over) Kk.red else Kk.green
        Row(GlanceModifier.fillMaxWidth().clickable(budgets), verticalAlignment = Alignment.CenterVertically) {
          Text(r.name, style = Kk.style(11f), maxLines = 1, modifier = GlanceModifier.width(44.dp))
          Spacer(GlanceModifier.width(6.dp))
          Bar(barW, r.rate / 100f, color)
          Spacer(GlanceModifier.width(6.dp))
          Text("${r.rate}%", style = Kk.style(11f, if (r.over) Kk.red else Kk.text, medium = true).copy(textAlign = TextAlign.End),
            maxLines = 1, modifier = GlanceModifier.width(34.dp))
        }
      }
      Spacer(GlanceModifier.defaultWeight())
      Divider()
      Row(GlanceModifier.fillMaxWidth().padding(top = 7.dp).clickable(budgets), verticalAlignment = Alignment.CenterVertically) {
        Icon(R.drawable.kk_ic_calendar, 13, Kk.sub)
        Spacer(GlanceModifier.width(5.dp))
        // 月が変わっていたら日数は出さない（前の月の予算の残り日数ではないため）
        Text(
          if (s.ym == Today.ym()) "あと${Today.daysLeftInMonth()}日" else "アプリを開くと今月の予算になります",
          style = Kk.style(11f, Kk.sub), maxLines = 1,
        )
      }
    }
  }
}

class BudgetWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = BudgetWidget()
}
