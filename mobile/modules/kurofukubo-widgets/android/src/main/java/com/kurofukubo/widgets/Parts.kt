package com.kurofukubo.widgets

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.action.clickable
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.unit.ColorProvider

/** 横の棒。幅は実寸から出す（Glance に割合の幅は無い） */
@Composable
fun Bar(widthDp: Float, fraction: Float, color: ColorProvider, height: Int = 6) {
  val filled = (widthDp * fraction.coerceIn(0f, 1f)).toInt()
  Box(GlanceModifier.width(widthDp.toInt().dp).height(height.dp).background(Kk.track).cornerRadius((height / 2).dp)) {
    if (filled > 0) {
      Box(GlanceModifier.width(filled.coerceAtLeast(height).dp).height(height.dp).background(color).cornerRadius((height / 2).dp)) {}
    }
  }
}

/** 白で描いた絵・アイコンに色を付けて出す */
@Composable
fun Icon(res: Int, sizeDp: Int, color: ColorProvider, modifier: GlanceModifier = GlanceModifier) {
  Image(ImageProvider(res), contentDescription = null, modifier = modifier.size(sizeDp.dp), colorFilter = ColorFilter.tint(color))
}

/** 緑の丸い「＋」。記帳の画面を開く */
@Composable
fun PlusButton(sizeDp: Int = 38) {
  val context = LocalContext.current
  Box(
    GlanceModifier.size(sizeDp.dp).background(Kk.greenFill).cornerRadius((sizeDp * 0.36).toInt().dp)
      .clickable(Links.open(context, Links.RECORD)),
    contentAlignment = Alignment.Center,
  ) { Icon(R.drawable.kk_ic_plus, 20, Kk.white) }
}

/** 輪の割合。地の輪の上に弧を重ねる */
@Composable
fun Ring(sizeDp: Float, strokeDp: Float, fraction: Float, color: ColorProvider, label: String) {
  val context = LocalContext.current
  Box(GlanceModifier.size(sizeDp.toInt().dp), contentAlignment = Alignment.Center) {
    Image(ImageProvider(Graphics.ring(context, sizeDp, strokeDp, -1f)), null,
      GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(Kk.track))
    if (fraction > 0f) {
      Image(ImageProvider(Graphics.ring(context, sizeDp, strokeDp, fraction)), null,
        GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(color))
    }
    Text(label, style = Kk.style(11f, medium = true))
  }
}

/** 小さな丸い札（増減・記帳済み） */
@Composable
fun Pill(icon: Int?, text: String, fg: ColorProvider, bg: ColorProvider) {
  Row(
    GlanceModifier.background(bg).cornerRadius(12.dp).padding(horizontal = 8.dp, vertical = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (icon != null) {
      Icon(icon, 13, fg)
      Spacer(GlanceModifier.width(4.dp))
    }
    Text(text, style = Kk.style(11f, fg, medium = true), maxLines = 1)
  }
}

/** 区切りの細い線 */
@Composable
fun Divider() {
  Box(GlanceModifier.fillMaxWidth().height(1.dp).background(Kk.track)) {}
}

/** 割合で区切った横帯（純資産の区分・タグ）。幅は実寸から出す */
@Composable
fun SliceBar(widthDp: Float, values: List<Double>, colors: List<ColorProvider>, height: Int = 12) {
  val total = values.sum().takeIf { it > 0 } ?: 1.0
  val room = widthDp - 2f * (values.size - 1).coerceAtLeast(0)
  Row(GlanceModifier.width(widthDp.toInt().dp).height(height.dp).cornerRadius((height / 2).dp)) {
    values.forEachIndexed { i, v ->
      if (i > 0) Spacer(GlanceModifier.width(2.dp))
      val w = (room * v / total).toInt().coerceAtLeast(2)
      Box(GlanceModifier.width(w.dp).height(height.dp).background(colors[i % colors.size])) {}
    }
  }
}

/** 色の点・名前・金額の1行 */
@Composable
fun LegendRow(color: ColorProvider, name: String, text: String, modifier: GlanceModifier = GlanceModifier, nameColor: ColorProvider = Kk.text) {
  Row(modifier, verticalAlignment = Alignment.CenterVertically) {
    Box(GlanceModifier.size(8.dp).background(color).cornerRadius(4.dp)) {}
    Spacer(GlanceModifier.width(6.dp))
    Text(name, style = Kk.style(12f, nameColor), maxLines = 1, modifier = GlanceModifier.defaultWeight())
    Spacer(GlanceModifier.width(4.dp))
    Text(text, style = Kk.style(13f, nameColor, medium = true), maxLines = 1)
  }
}

/** 予算の1行（名前・棒・割合）。超えたら赤、90% 以上は黄色 */
@Composable
fun BudgetLine(r: BudgetRow, widthDp: Float, nameDp: Int = 64) {
  val color = if (r.over) Kk.red else if (r.rate >= 90) Kk.amber else Kk.green
  Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Text(r.name, style = Kk.style(12f), maxLines = 1, modifier = GlanceModifier.width(nameDp.dp))
    Spacer(GlanceModifier.width(6.dp))
    Bar((widthDp - nameDp - 6f - 6f - 40f).coerceAtLeast(20f), r.rate / 100f, color)
    Spacer(GlanceModifier.width(6.dp))
    Text("${r.rate}%", style = Kk.style(12f, if (r.over) Kk.red else Kk.text, medium = true).copy(textAlign = androidx.glance.text.TextAlign.End),
      maxLines = 1, modifier = GlanceModifier.width(40.dp))
  }
}

/** 中身がまだ無いとき・月が変わったとき */
@Composable
fun Empty(kicker: String, big: String?, message: String) {
  androidx.glance.layout.Column(Kk.card()) {
    Text(kicker, style = Kk.style(12f, Kk.sub), maxLines = 1)
    if (big != null) Text(big, style = Kk.style(24f, medium = true), maxLines = 1)
    Spacer(GlanceModifier.height(4.dp))
    Text(message, style = Kk.style(11f, Kk.sub), maxLines = 2)
  }
}

/** ウィジェットの実寸から、iOS の小・中・大にあたる形を決める */
enum class Family { SMALL, MEDIUM, LARGE }

fun familyOf(widthDp: Float, heightDp: Float): Family = when {
  widthDp < 250f -> Family.SMALL
  heightDp >= 300f -> Family.LARGE
  else -> Family.MEDIUM
}
