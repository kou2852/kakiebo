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
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.unit.ColorProvider

// 2. 純資産: 小＝数字と推移（2A）／中＝資産・負債の内訳（2C）／大＝ダッシュボード（5G）
class NetWorthWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val snap = WidgetStore.load(context)
    provideContent { Content(snap) }
  }

  @Composable
  private fun Content(s: Snapshot?) {
    if (s == null || !s.hasNetWorth) {
      Empty("純資産", "—", if (s == null) NO_DATA else "記帳を始めると、純資産と推移が出ます")
      return
    }
    val size = LocalSize.current
    when (familyOf(size.width.value, size.height.value)) {
      Family.SMALL -> Small(s)
      Family.MEDIUM -> Medium(s)
      Family.LARGE -> Large(s)
    }
  }

  @Composable
  private fun DeltaPill(s: Snapshot, suffix: String = "") {
    val sign = s.deltaSign
    Pill(if (sign > 0) R.drawable.kk_ic_trend_up else if (sign < 0) R.drawable.kk_ic_trend_down else null,
      s.delta + suffix, Kk.sign(sign), Kk.signSoft(sign))
  }

  @Composable
  private fun Spark(s: Snapshot, widthDp: Float, heightDp: Float) {
    val context = LocalContext.current
    if (s.history.size < 2 || heightDp < 16f) return
    Box(GlanceModifier.fillMaxWidth().height(heightDp.toInt().dp)) {
      Image(ImageProvider(Graphics.spark(context, widthDp, heightDp, s.history, fill = true)), null,
        GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.greenWash))
      Image(ImageProvider(Graphics.spark(context, widthDp, heightDp, s.history, fill = false)), null,
        GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.green))
    }
  }

  @Composable
  private fun Small(s: Snapshot) {
    val context = LocalContext.current
    val size = LocalSize.current
    val inner = size.width.value - 28f
    Column(Kk.card().clickable(Links.open(context, Links.DASHBOARD))) {
      Text("純資産", style = Kk.style(12f, Kk.sub), maxLines = 1)
      Text(s.netWorth, style = Kk.style(fitSize(s.netWorth, inner, listOf(22f, 20f, 18f, 16f)), medium = true), maxLines = 1)
      Spacer(GlanceModifier.height(4.dp))
      DeltaPill(s, " 先月末比")
      Spacer(GlanceModifier.defaultWeight())
      Spark(s, inner, (size.height.value - 120f).coerceAtMost(40f))
    }
  }

  @Composable
  private fun Medium(s: Snapshot) {
    val context = LocalContext.current
    val size = LocalSize.current
    val inner = size.width.value - 28f
    Column(Kk.card().clickable(Links.open(context, Links.DASHBOARD))) {
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("純資産", style = Kk.style(12f, Kk.sub), maxLines = 1, modifier = GlanceModifier.defaultWeight())
        Text(s.netWorth, style = Kk.style(fitSize(s.netWorth, inner - 60f, listOf(20f, 18f, 16f)), medium = true), maxLines = 1)
      }
      Spacer(GlanceModifier.height(7.dp))
      if (s.parts.isEmpty()) {
        Spark(s, inner, size.height.value - 70f)
        return@Column
      }
      SliceBar(inner, s.parts.map { it.value }, Kk.palette, 14)
      Spacer(GlanceModifier.height(6.dp))
      // 2列に並べる
      val half = (inner - 14f) / 2f
      s.parts.chunked(2).forEachIndexed { row, pair ->
        if (row > 0) Spacer(GlanceModifier.height(5.dp))
        Row(GlanceModifier.fillMaxWidth()) {
          pair.forEachIndexed { col, p ->
            if (col > 0) Spacer(GlanceModifier.width(14.dp))
            val i = row * 2 + col
            LegendRow(Kk.palette[i % Kk.palette.size], p.label, p.text, GlanceModifier.width(half.toInt().dp),
              if (p.label == "負債") Kk.red else Kk.text)
          }
        }
      }
    }
  }

  @Composable
  private fun Large(s: Snapshot) {
    val context = LocalContext.current
    val size = LocalSize.current
    val inner = size.width.value - 28f
    Column(Kk.card()) {
      Column(GlanceModifier.fillMaxWidth().clickable(Links.open(context, Links.DASHBOARD))) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          Text("純資産", style = Kk.style(12f, Kk.sub), maxLines = 1, modifier = GlanceModifier.defaultWeight())
          DeltaPill(s)
        }
        Text(s.netWorth, style = Kk.style(fitSize(s.netWorth, inner, listOf(28f, 26f, 24f, 22f)), medium = true), maxLines = 1)
        Spacer(GlanceModifier.height(6.dp))
        Spark(s, inner, 56f)
      }
      Spacer(GlanceModifier.height(10.dp))
      Row(GlanceModifier.fillMaxWidth()) {
        val half = (inner - 10f) / 2f
        Tile("今月つかえる", if (s.hasBudget) s.remaining else "未設定", if (s.budgetOver) Kk.red else Kk.text, half, Links.BUDGETS)
        Spacer(GlanceModifier.width(10.dp))
        Tile("今月の収支", s.monthly, Kk.sign(s.monthlySign), half, Links.REPORTS)
      }
      s.rows.take(2).forEach { r ->
        Spacer(GlanceModifier.height(7.dp))
        Box(GlanceModifier.fillMaxWidth().clickable(Links.open(context, Links.BUDGETS))) { BudgetLine(r, inner, 56) }
      }
      Spacer(GlanceModifier.defaultWeight())
      Row(GlanceModifier.fillMaxWidth()) {
        val half = (inner - 8f) / 2f
        Button("記帳", R.drawable.kk_ic_plus, Kk.white, Kk.greenFill, half, Links.RECORD)
        Spacer(GlanceModifier.width(8.dp))
        Button("撮る", R.drawable.kk_ic_camera, Kk.text, Kk.neutralSoft, half, Links.SCAN)
      }
    }
  }

  @Composable
  private fun Tile(label: String, value: String, color: ColorProvider, widthDp: Float, url: String) {
    val context = LocalContext.current
    Column(GlanceModifier.width(widthDp.toInt().dp).background(Kk.neutralSoft).cornerRadius(12.dp)
      .padding(horizontal = 10.dp, vertical = 8.dp).clickable(Links.open(context, url))) {
      Text(label, style = Kk.style(11f, Kk.sub), maxLines = 1)
      Text(value, style = Kk.style(fitSize(value, widthDp - 20f, listOf(18f, 16f, 14f)), color, medium = true), maxLines = 1)
    }
  }

  @Composable
  private fun Button(label: String, icon: Int, fg: ColorProvider, bg: ColorProvider, widthDp: Float, url: String) {
    val context = LocalContext.current
    Box(GlanceModifier.width(widthDp.toInt().dp).height(36.dp).background(bg).cornerRadius(12.dp).clickable(Links.open(context, url)),
      contentAlignment = Alignment.Center) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, 16, fg)
        Spacer(GlanceModifier.width(5.dp))
        Text(label, style = Kk.style(13f, fg, medium = true))
      }
    }
  }
}

class NetWorthWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = NetWorthWidget()
}
