package com.kurofukubo.widgets

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

// ウィジェットに出す中身。アプリ（src/utils/widgetSnapshot.js）が既存の計算で作った値をそのまま持つ。
// ここでは計算しない。金額の文字もアプリの書式（fa / fas）で作ったものを出す。
// 例外は日付だけ。ウィジェットはアプリを開くまで描き直されないので、
// 日や月が変わっていたら「今日の件数」を 0 にし、月の残り日数は今日から数え直す。

data class BudgetRow(val id: String, val name: String, val rate: Int, val over: Boolean)

/** 帯と一覧の1件（純資産の区分・タグ・費目）。帯の長さは value の比 */
data class Slice(val label: String, val color: String, val value: Double, val text: String)

data class Snapshot(
  val day: String,            // 作った日 YYYY-MM-DD
  val ym: Int,                // 作った月 YYYYMM
  val hasBudget: Boolean,
  val remaining: String,      // 「¥19,000」（超過なら超過額）
  val budgetOver: Boolean,
  val remainingRate: Int,     // 予算の残りの割合 0〜100
  val overText: String?,      // 「通信費・食費が予算超過」
  val rows: List<BudgetRow>,
  val hasNetWorth: Boolean,
  val netWorth: String,
  val delta: String,
  val deltaSign: Int,
  val history: List<Double>,
  val monthly: String,
  val monthlySign: Int,
  val todayCount: Int,
  val lastTime: String?,
  val parts: List<Slice>,          // 純資産の区分（現金・預金／投資／その他の資産／負債）
  val days: List<Int>,             // 今月、記帳した日
  val streak: Int,                 // 続けて記帳した日数
  val hasPurposes: Boolean,
  val purposeCount: Int,
  val purposes: List<Slice>,       // タグごとの額（4件まで）
  val free: Slice,                 // 未配分
  val hasSpend: Boolean,
  val spendTotal: String,
  val spendTotalValue: Double,
  val spendTop: List<Slice>,       // 今月の支出の上位3費目
)

object WidgetStore {
  private const val PREFS = "kurofukubo_widgets"
  private const val KEY = "snapshot"

  fun save(context: Context, json: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
  }

  /** ログアウトしたら消す。前の人の家計がホーム画面に残らないように */
  fun clear(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
  }

  fun load(context: Context): Snapshot? {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
    return runCatching { parse(JSONObject(raw)) }.getOrNull()
  }

  private fun parse(o: JSONObject): Snapshot {
    val b = o.optJSONObject("budget") ?: JSONObject()
    val n = o.optJSONObject("netWorth") ?: JSONObject()
    val q = o.optJSONObject("quick") ?: JSONObject()
    val rows = (b.optJSONArray("rows") ?: JSONArray()).let { a ->
      (0 until a.length()).map { i ->
        val r = a.getJSONObject(i)
        BudgetRow(r.optString("id"), r.optString("name"), r.optInt("rate"), r.optBoolean("over"))
      }
    }
    // null や数値でない値は 0 にする（1件の型違いで全部が読めなくならないように）
    val hist = (n.optJSONArray("history") ?: JSONArray()).let { a -> (0 until a.length()).map { a.optDouble(it, 0.0).takeIf { v -> v.isFinite() } ?: 0.0 } }
    val p = o.optJSONObject("purposes") ?: JSONObject()
    val sp = o.optJSONObject("spend") ?: JSONObject()
    fun slices(a: JSONArray?, label: String) = (a ?: JSONArray()).let { arr ->
      (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map { slice(it, label) }
    }
    val days = (q.optJSONArray("days") ?: JSONArray()).let { a -> (0 until a.length()).map { a.optInt(it) } }
    return Snapshot(
      day = o.optString("day"),
      ym = o.optInt("ym"),
      hasBudget = b.optBoolean("has"),
      remaining = b.optString("remaining"),
      budgetOver = b.optBoolean("over"),
      remainingRate = b.optInt("remainingRate"),
      overText = b.optString("overText").ifEmpty { null },
      rows = rows,
      hasNetWorth = n.optBoolean("has"),
      netWorth = n.optString("value"),
      delta = n.optString("delta"),
      deltaSign = n.optInt("deltaSign"),
      history = hist,
      monthly = n.optString("monthly"),
      monthlySign = n.optInt("monthlySign"),
      todayCount = q.optInt("todayCount"),
      lastTime = q.optString("lastTime").ifEmpty { null },
      parts = slices(n.optJSONArray("parts"), "label"),
      days = days,
      streak = q.optInt("streak"),
      hasPurposes = p.optBoolean("has"),
      purposeCount = p.optInt("count"),
      purposes = slices(p.optJSONArray("items"), "name"),
      free = slice(p.optJSONObject("free") ?: JSONObject(), "name"),
      hasSpend = sp.optBoolean("has"),
      spendTotal = sp.optString("total"),
      spendTotalValue = sp.optDouble("totalValue", 0.0).takeIf { it.isFinite() } ?: 0.0,
      spendTop = slices(sp.optJSONArray("top"), "name"),
    )
  }

  private fun slice(o: JSONObject, label: String): Slice {
    val v = o.optDouble("value", 0.0)
    return Slice(o.optString(label), o.optString("color"), if (v.isFinite()) v.coerceAtLeast(0.0) else 0.0, o.optString("text"))
  }
}

/** 今日の日付まわり（ウィジェットが描かれた時点） */
object Today {
  private fun cal() = Calendar.getInstance()
  fun day(): String {
    val c = cal()
    return "%04d-%02d-%02d".format(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
  }
  fun ym(): Int = cal().let { it.get(Calendar.YEAR) * 100 + it.get(Calendar.MONTH) + 1 }
  /** 月末までの残り日数（今日は数えない。11/5 なら 30-5=25） */
  fun daysLeftInMonth(): Int = cal().let { it.getActualMaximum(Calendar.DAY_OF_MONTH) - it.get(Calendar.DAY_OF_MONTH) }
  fun dayOfMonth(): Int = cal().get(Calendar.DAY_OF_MONTH)
  fun daysInMonth(): Int = cal().getActualMaximum(Calendar.DAY_OF_MONTH)
  /** 今月1日の曜日（日曜=0） */
  fun firstWeekday(): Int = cal().let { it.set(Calendar.DAY_OF_MONTH, 1); it.get(Calendar.DAY_OF_WEEK) - 1 }
}
