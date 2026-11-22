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
import androidx.glance.layout.width
import androidx.glance.text.Text

// 1. 残額フォーカス: 今月つかえる額・残りの割合の輪と棒・予算を超えた費目・記帳ボタン
class BalanceWidget : GlanceAppWidget() {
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
    // 月が変わっていたら、前の月の値だと分かる見出しにする（アプリを開くまで描き直されない）
    val stale = s != null && s.ym != Today.ym()
    val has = s != null && s.hasBudget
    val kicker = when {
      s == null -> "今月つかえる"
      !has -> "予算を設定"
      stale -> "${s!!.ym % 100}月につかえた額"
      s!!.budgetOver -> "今月の予算を超過"
      else -> "今月つかえる"
    }
    val amount = if (s == null) "—" else if (has) s.remaining else "未設定"
    val amountColor = if (has && s!!.budgetOver) Kk.red else Kk.text
    val ringSize = if (inner >= 150f) 52f else 44f
    // 高さが足りないときは、警告→棒の順に省く（文字を縮めて詰め込まない）
    val showWarn = has && s!!.overText != null && size.height.value >= 150f
    val showBar = has && size.height.value >= 128f

    Column(Kk.card()) {
      Row(GlanceModifier.fillMaxWidth().clickable(Links.open(context, Links.BUDGETS)), verticalAlignment = Alignment.Top) {
        Column(GlanceModifier.defaultWeight()) {
          Text(kicker, style = Kk.style(12f, Kk.sub), maxLines = 1)
          Spacer(GlanceModifier.height(2.dp))
          val room = inner - (if (has) ringSize + 8f else 0f)
          Text(amount, style = Kk.style(fitSize(amount, room, listOf(26f, 24f, 22f, 20f, 18f)), amountColor, medium = true), maxLines = 1)
        }
        if (has) {
          Spacer(GlanceModifier.width(8.dp))
          Ring(ringSize, 6f, s!!.remainingRate / 100f, Kk.green, "${s.remainingRate}%")
        }
      }
      if (showBar) {
        Spacer(GlanceModifier.height(10.dp))
        Bar(inner, s!!.remainingRate / 100f, Kk.green)
      }
      if (showWarn) {
        Spacer(GlanceModifier.height(8.dp))
        Row(GlanceModifier.fillMaxWidth().clickable(Links.open(context, Links.BUDGETS)), verticalAlignment = Alignment.CenterVertically) {
          Icon(R.drawable.kk_ic_warning, 14, Kk.red)
          Spacer(GlanceModifier.width(5.dp))
          Text(s!!.overText!!, style = Kk.style(11f, Kk.red), maxLines = 1)
        }
      }
      if (!has) {
        Spacer(GlanceModifier.height(6.dp))
        Text(if (s == null) NO_DATA else "予算を決めると、今月つかえる額が出ます", style = Kk.style(11f, Kk.sub), maxLines = 2,
          modifier = GlanceModifier.clickable(Links.open(context, Links.BUDGETS)))
      }
      Spacer(GlanceModifier.defaultWeight())
      Box(
        GlanceModifier.fillMaxWidth().height(38.dp).background(Kk.greenFill).cornerRadius(13.dp)
          .clickable(Links.open(context, Links.RECORD)),
        contentAlignment = Alignment.Center,
      ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Icon(R.drawable.kk_ic_plus, 17, Kk.white)
          Spacer(GlanceModifier.width(5.dp))
          Text("記帳", style = Kk.style(13f, Kk.white, medium = true))
        }
      }
    }
  }
}

class BalanceWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = BalanceWidget()
}
