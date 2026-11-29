package com.kurofukubo.widgets

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF

// Glance には円グラフも折れ線も無いので、アプリの中で絵にする。
// 白一色で描き、ウィジェット側で ColorFilter.tint を掛けて色を付ける。
// そうすればライト／ダークの切り替えで描き直さなくても色が変わる。
object Graphics {
  private fun px(context: Context, dp: Float) = (dp * context.resources.displayMetrics.density).toInt().coerceAtLeast(1)

  /** 輪。fraction が 0 なら地の輪、それ以外は上から時計回りの弧 */
  fun ring(context: Context, sizeDp: Float, strokeDp: Float, fraction: Float): Bitmap {
    val s = px(context, sizeDp)
    val stroke = strokeDp * context.resources.displayMetrics.density
    val bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888)
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = stroke
      strokeCap = Paint.Cap.ROUND
      color = 0xFFFFFFFF.toInt()
    }
    val r = RectF(stroke / 2, stroke / 2, s - stroke / 2, s - stroke / 2)
    val f = fraction.coerceIn(0f, 1f)
    if (f >= 0.999f || fraction < 0f) Canvas(bmp).drawOval(r, p)
    else if (f > 0f) Canvas(bmp).drawArc(r, -90f, 360f * f, false, p)
    return bmp
  }

  /** 円グラフの1区間（from〜to は 0〜1、上から時計回り）。区間ごとに別の色で重ねる */
  fun arc(context: Context, sizeDp: Float, strokeDp: Float, from: Float, to: Float): Bitmap {
    val s = px(context, sizeDp)
    val stroke = strokeDp * context.resources.displayMetrics.density
    val bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888)
    val sweep = 360f * (to - from).coerceIn(0f, 1f)
    if (sweep <= 0f) return bmp
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = stroke; color = 0xFFFFFFFF.toInt() }
    val r = RectF(stroke / 2, stroke / 2, s - stroke / 2, s - stroke / 2)
    Canvas(bmp).drawArc(r, -90f + 360f * from, sweep, false, p)
    return bmp
  }

  /** 純資産の推移。fill=true で線の下の面、false で線と最後の点 */
  fun spark(context: Context, widthDp: Float, heightDp: Float, values: List<Double>, fill: Boolean): Bitmap {
    val w = px(context, widthDp)
    val h = px(context, heightDp)
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    if (values.size < 2) return bmp
    val d = context.resources.displayMetrics.density
    val pad = 4 * d
    val lo = values.min()
    val hi = values.max()
    val span = if (hi - lo < 1e-9) 1.0 else hi - lo
    val pts = values.mapIndexed { i, v ->
      val x = pad + (w - 2 * pad) * i / (values.size - 1)
      // 変化が無いときは真ん中に横一本
      val y = if (hi - lo < 1e-9) h / 2f else (pad + (h - 2 * pad) * (1 - (v - lo) / span)).toFloat()
      x to y
    }
    val path = Path()
    pts.forEachIndexed { i, (x, y) ->
      if (i == 0) path.moveTo(x, y) else {
        // 角を丸めるため、前の点との中点を通る2次曲線でつなぐ
        val (px0, py0) = pts[i - 1]
        path.quadTo(px0, py0, (px0 + x) / 2, (py0 + y) / 2)
        if (i == pts.size - 1) path.lineTo(x, y)
      }
    }
    val c = Canvas(bmp)
    if (fill) {
      path.lineTo(pts.last().first, h.toFloat())
      path.lineTo(pts.first().first, h.toFloat())
      path.close()
      c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFFFFFFFF.toInt() })
    } else {
      c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeWidth = 2.5f * d; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        color = 0xFFFFFFFF.toInt()
      })
      val (lx, ly) = pts.last()
      c.drawCircle(lx, ly, 3.2f * d, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt() })
    }
    return bmp
  }
}
