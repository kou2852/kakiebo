package com.kurofukubo.widgets

import android.content.Context
import androidx.glance.appwidget.updateAll
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.runBlocking

// アプリ（src/store/WidgetSync.jsx）からウィジェットの中身を受け取って保存し、5種類すべてを描き直す。
// ウィジェットは帳簿（SQLite）を直接読まない。アプリが作った値だけを見る。
class KurofukuboWidgetsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw IllegalStateException("no context")

  override fun definition() = ModuleDefinition {
    Name("KurofukuboWidgets")

    AsyncFunction("setSnapshot") { json: String ->
      WidgetStore.save(context, json)
      updateAll(context)
    }

    AsyncFunction("clear") {
      WidgetStore.clear(context)
      updateAll(context)
    }
  }

  private fun updateAll(context: Context) = runBlocking {
    BudgetWidget().updateAll(context)
    NetWorthWidget().updateAll(context)
    PurposeWidget().updateAll(context)
    SpendWidget().updateAll(context)
    QuickWidget().updateAll(context)
  }
}
