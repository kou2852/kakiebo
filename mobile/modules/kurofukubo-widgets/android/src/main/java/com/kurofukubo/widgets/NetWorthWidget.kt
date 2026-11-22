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
import androidx.glance.layout.width
import androidx.glance.text.Text

// 2. 純資産サマリー: 純資産・前月末からの増減・直近6ヶ月の推移・今月の収支・記帳ボタン
class NetWorthWidget : GlanceAppWidget() {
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
    val has = s != null && s.hasNetWorth
    val signColor = { sign: Int -> if (sign > 0) Kk.green else if (sign < 0) Kk.red else Kk.sub }
    val signSoft = { sign: Int -> if (sign > 0) Kk.greenSoft else if (sign < 0) Kk.redSoft else Kk.neutralSoft }
    val dashboard = Links.open(context, Links.DASHBOARD)
    // 推移の絵は高さに余裕があるときだけ（足りなければ省いて、数字を切らない）
    val sparkH = when {
      size.height.value >= 190f -> 52f
      size.height.value >= 150f -> 36f
      else -> 0f
    }

    Column(Kk.card()) {
      Row(GlanceModifier.fillMaxWidth().clickable(dashboard), verticalAlignment = Alignment.CenterVertically) {
        Text("純資産", style = Kk.style(12f, Kk.sub), modifier = GlanceModifier.defaultWeight(), maxLines = 1)
        if (has) {
          val sign = s!!.deltaSign
          Pill(
            if (sign > 0) R.drawable.kk_ic_trend_up else if (sign < 0) R.drawable.kk_ic_trend_down else null,
            s.delta, signColor(sign), signSoft(sign),
          )
        }
      }
      Spacer(GlanceModifier.height(3.dp))
      val value = if (has) s!!.netWorth else "—"
      Text(value, style = Kk.style(fitSize(value, inner, listOf(26f, 24f, 22f, 20f, 18f)), medium = true), maxLines = 1,
        modifier = GlanceModifier.clickable(dashboard))
      if (!has) {
        Spacer(GlanceModifier.height(6.dp))
        Text(if (s == null) NO_DATA else "記帳を始めると、純資産と推移が出ます", style = Kk.style(11f, Kk.sub), maxLines = 2,
          modifier = GlanceModifier.clickable(Links.open(context, Links.RECORD)))
      } else if (sparkH > 0f && s!!.history.size >= 2) {
        Spacer(GlanceModifier.height(8.dp))
        Box(GlanceModifier.fillMaxWidth().height(sparkH.toInt().dp).clickable(dashboard)) {
          Image(ImageProvider(Graphics.spark(context, inner, sparkH, s.history, fill = true)), null,
            GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.greenWash))
          Image(ImageProvider(Graphics.spark(context, inner, sparkH, s.history, fill = false)), null,
            GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.green))
        }
      }
      Spacer(GlanceModifier.defaultWeight())
      Divider()
      Spacer(GlanceModifier.height(8.dp))
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(GlanceModifier.defaultWeight().clickable(Links.open(context, Links.REPORTS))) {
          Text("今月収支", style = Kk.style(11f, Kk.sub), maxLines = 1)
          val monthly = if (s != null) s.monthly else "—"
          Text(monthly, style = Kk.style(fitSize(monthly, inner - 46f, listOf(16f, 15f, 14f, 13f)), signColor(s?.monthlySign ?: 0), medium = true), maxLines = 1)
        }
        Spacer(GlanceModifier.width(8.dp))
        PlusButton()
      }
    }
  }
}

class NetWorthWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = NetWorthWidget()
}
