package com.kurofukubo.widgets

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceModifier
import androidx.glance.action.Action
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider

// 色はライト／ダークの組で持ち、端末の表示設定に合わせて切り替わる（ColorProvider の day/night）。
// 緑はアプリと同じ #0f7a6c。ダークの地は濃いチャコール。
object Kk {
  private fun dn(day: Long, night: Long): ColorProvider = ColorProvider(day = Color(day), night = Color(night))

  val bg = dn(0xFFFFFFFF, 0xFF1D2224)
  val text = dn(0xFF1C252A, 0xFFEDF5F2)
  val sub = dn(0xFF687479, 0xFFAAB6B2)
  val track = dn(0xFFE5EBE9, 0xFF364240)
  val green = dn(0xFF0F7A6C, 0xFF3EBFAC)          // 線・文字の緑（ダークは地に負けないよう明るく）
  val greenFill = dn(0xFF0F7A6C, 0xFF0F7A6C)      // ボタンの地の緑
  val greenSoft = dn(0xFFDFF4EF, 0xFF1B3A35)
  val greenWash = dn(0x1F0F7A6C, 0x333EBFAC)      // 推移の線の下の面
  val red = dn(0xFFD75B50, 0xFFF08479)
  val redSoft = dn(0xFFFCE8E5, 0xFF3A2624)
  val blue = dn(0xFF526DA5, 0xFF8FA8DD)
  val blueSoft = dn(0xFFE6ECFA, 0xFF252E42)
  val neutralSoft = dn(0xFFEEF1F2, 0xFF2C3335)
  val white = ColorProvider(Color.White)
  val amber = dn(0xFFB7791F, 0xFFE2A94F)
  val amberSoft = dn(0xFFFBF0DC, 0xFF3A3020)
  /** 純資産の区分・支出の内訳の色（並び順に使う） */
  val palette = listOf(green, blue, amber, red)

  /** タグの色（"#6090d8"）。読めなければ灰色 */
  fun hex(s: String): ColorProvider = runCatching { ColorProvider(Color(android.graphics.Color.parseColor(s))) }.getOrElse { sub }

  fun sign(n: Int) = if (n > 0) green else if (n < 0) red else sub
  fun signSoft(n: Int) = if (n > 0) greenSoft else if (n < 0) redSoft else neutralSoft

  fun style(size: Float, color: ColorProvider = text, medium: Boolean = false) =
    TextStyle(color = color, fontSize = size.sp, fontWeight = if (medium) FontWeight.Medium else FontWeight.Normal)

  /** ウィジェットの地。角は大きめに丸める */
  fun card(): GlanceModifier = GlanceModifier.fillMaxSize().appWidgetBackground()
    .background(bg).cornerRadius(24.dp).padding(14.dp)
}

/** アプリを開く先（Expo Router の URL）。押す場所ごとに分ける */
object Links {
  const val RECORD = "kurofukubo://journal"
  const val BUDGETS = "kurofukubo://manage/budgets"
  const val DASHBOARD = "kurofukubo:///"
  const val REPORTS = "kurofukubo://reports"
  const val SCAN = "kurofukubo://scan"
  fun record(type: String) = "kurofukubo://journal?type=$type"

  fun open(context: Context, url: String): Action = actionStartActivity(
    Intent(Intent.ACTION_VIEW, Uri.parse(url))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
  )
}

/** まだ中身が無いとき（アプリを一度も開いていない・ログアウトした） */
const val NO_DATA = "アプリを開くと表示されます"

/** 幅に収まる文字の大きさを選ぶ（数字・¥・カンマは 0.6 字、ほかは 1 字で見積もる） */
fun fitSize(text: String, widthDp: Float, sizes: List<Float>): Float {
  val em = text.sumOf { ch -> if (ch.isDigit() || ch == '¥' || ch == ',' || ch == '+' || ch == '-' || ch == '−') 0.6 else 1.0 }
  return sizes.firstOrNull { (em * it * 1.05) <= widthDp } ?: sizes.last()
}
