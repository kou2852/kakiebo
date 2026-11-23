// ホーム画面のウィジェット4種類。一覧に別々に並び、同時に置ける。
// 1. 残額フォーカス 2. 純資産サマリー 3. 記帳ショートカット 4. 予算ミニ一覧（デザインは 2026-11-05 の資料・Android と同じ）
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let snap: Snapshot?
}

/** 中身はアプリが置いた JSON。日付が変わったら描き直す（今日の件数・月末までの日数のため） */
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: Date(), snap: nil) }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry(date: Date(), snap: Snapshot.load()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    let next = Calendar.current.startOfDay(for: Date().addingTimeInterval(86400))
    completion(Timeline(entries: [Entry(date: Date(), snap: Snapshot.load())], policy: .after(next)))
  }
}

private func card<V: View>(_ v: V, url: URL) -> some View {
  v.containerBackground(Kk.bg, for: .widget)
    // iOS 17 は場所ごとのボタンが開く先を持てないので、全体の押し先をここで決める
    .widgetURL(url)
}

// MARK: - 1. 残額フォーカス

struct BalanceView: View {
  let snap: Snapshot?

  var body: some View {
    let b = snap?.budget
    let has = b?.has == true
    let stale = snap != nil && snap!.ym != Today.ym
    let over = b?.over == true
    let kickerText = snap == nil ? "今月つかえる" : !has ? "予算を設定" : stale ? "\(snap!.ym % 100)月につかえた額" : over ? "今月の予算を超過" : "今月つかえる"
    let amount = snap == nil ? "—" : has ? (b?.remaining ?? "") : "未設定"
    let rate = Double(b?.remainingRate ?? 0) / 100

    GeometryReader { g in
      VStack(alignment: .leading, spacing: 0) {
        Tap(url: Links.budgets) {
          HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
              kicker(kickerText)
              Text(amount)
                .font(.system(size: fitSize(amount, width: g.size.width - (has ? 56 : 0), sizes: [26, 24, 22, 20, 18]), weight: .medium))
                .monospacedDigit()
                .foregroundStyle(has && over ? Kk.red : Kk.text).lineLimit(1)
            }
            Spacer(minLength: 0)
            if has { Ring(fraction: rate, label: "\(b?.remainingRate ?? 0)%", size: 46) }
          }
        }
        if has {
          Bar(fraction: rate, color: Kk.green).padding(.top, 10)
          if let warn = b?.overText, !warn.isEmpty, g.size.height >= 140 {
            Tap(url: Links.budgets) {
              HStack(spacing: 5) {
                Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 11))
                Text(warn).font(.system(size: 11)).lineLimit(1)
              }
              .foregroundStyle(Kk.red)
            }
            .padding(.top, 8)
          }
        } else {
          Text(snap == nil ? noDataText : "予算を決めると、今月つかえる額が出ます")
            .font(.system(size: 11)).foregroundStyle(Kk.sub).lineLimit(2).padding(.top, 6)
        }
        Spacer(minLength: 6)
        Tap(url: Links.record) {
          HStack(spacing: 5) {
            Image(systemName: "plus").font(.system(size: 14, weight: .semibold))
            Text("記帳").font(.system(size: 13, weight: .medium))
          }
          .foregroundStyle(.white)
          .frame(maxWidth: .infinity, minHeight: 36)
          .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Kk.greenFill))
        }
      }
    }
  }
}

struct BalanceWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkBalance", provider: Provider()) { e in
      card(BalanceView(snap: e.snap), url: e.snap?.budget.has == true ? Links.budgets : Links.record)
    }
    .configurationDisplayName("残額フォーカス")
    .description("今月つかえる額と、予算を超えた費目")
    .supportedFamilies([.systemSmall])
  }
}

// MARK: - 2. 純資産サマリー

struct NetWorthView: View {
  let snap: Snapshot?

  var body: some View {
    let n = snap?.netWorth
    let has = n?.has == true
    GeometryReader { g in
      VStack(alignment: .leading, spacing: 0) {
        Tap(url: Links.dashboard) {
          VStack(alignment: .leading, spacing: 3) {
            HStack {
              kicker("純資産")
              Spacer(minLength: 4)
              if has, let n {
                Pill(icon: n.deltaSign > 0 ? "chart.line.uptrend.xyaxis" : n.deltaSign < 0 ? "chart.line.downtrend.xyaxis" : nil,
                     text: n.delta, fg: Kk.signColor(n.deltaSign), bg: Kk.signSoft(n.deltaSign))
              }
            }
            let value = has ? n!.value : "—"
            Text(value).font(.system(size: fitSize(value, width: g.size.width, sizes: [26, 24, 22, 20, 18]), weight: .medium))
              .monospacedDigit().foregroundStyle(Kk.text).lineLimit(1)
            if has, let n, n.history.count >= 2, g.size.height >= 140 {
              Spark(values: n.history).frame(height: g.size.height >= 170 ? 46 : 32).padding(.top, 5)
            }
          }
        }
        if !has {
          Tap(url: Links.record) {
            Text(snap == nil ? noDataText : "記帳を始めると、純資産と推移が出ます")
              .font(.system(size: 11)).foregroundStyle(Kk.sub).lineLimit(2)
          }
          .padding(.top, 6)
        }
        Spacer(minLength: 4)
        Rectangle().fill(Kk.track).frame(height: 1)
        HStack(alignment: .center, spacing: 8) {
          Tap(url: Links.reports) {
            VStack(alignment: .leading, spacing: 1) {
              Text("今月収支").font(.system(size: 11)).foregroundStyle(Kk.sub)
              let monthly = n?.monthly ?? "—"
              Text(monthly).font(.system(size: fitSize(monthly, width: g.size.width - 46, sizes: [16, 15, 14, 13]), weight: .medium))
                .monospacedDigit().foregroundStyle(Kk.signColor(n?.monthlySign ?? 0)).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          PlusButton()
        }
        .padding(.top, 8)
      }
    }
  }
}

/** 純資産の推移の小さな線。軸・ラベルは出さない */
struct Spark: View {
  let values: [Double]

  var body: some View {
    GeometryReader { g in
      let lo = values.min()!, hi = values.max()!
      let span = hi - lo < 1e-9 ? 1 : hi - lo
      let pad: CGFloat = 4
      let pts = values.enumerated().map { i, v in
        CGPoint(x: pad + (g.size.width - 2 * pad) * CGFloat(i) / CGFloat(values.count - 1),
                y: hi - lo < 1e-9 ? g.size.height / 2 : pad + (g.size.height - 2 * pad) * CGFloat(1 - (v - lo) / span))
      }
      let line = Path { p in
        p.move(to: pts[0])
        for i in 1..<pts.count {
          let a = pts[i - 1], b = pts[i]
          p.addQuadCurve(to: CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2), control: a)
          if i == pts.count - 1 { p.addLine(to: b) }
        }
      }
      ZStack {
        Path { p in
          p.addPath(line)
          p.addLine(to: CGPoint(x: pts.last!.x, y: g.size.height))
          p.addLine(to: CGPoint(x: pts[0].x, y: g.size.height))
          p.closeSubpath()
        }
        .fill(Kk.greenWash)
        line.stroke(Kk.green, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
        Circle().fill(Kk.green).frame(width: 6.4, height: 6.4).position(pts.last!)
      }
    }
  }
}

struct NetWorthWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkNetWorth", provider: Provider()) { e in
      card(NetWorthView(snap: e.snap), url: Links.dashboard)
    }
    .configurationDisplayName("純資産サマリー")
    .description("純資産と前月からの増減、今月の収支")
    .supportedFamilies([.systemSmall])
  }
}

// MARK: - 3. 記帳ショートカット

struct QuickView: View {
  let snap: Snapshot?

  var body: some View {
    // 日付が変わっていたら、前日の件数は今日の件数ではない
    let fresh = snap != nil && snap!.day == Today.day
    let count = fresh ? snap!.quick.todayCount : 0
    let last = fresh && count > 0 && !snap!.quick.lastTime.isEmpty ? snap!.quick.lastTime : nil
    VStack(alignment: .leading, spacing: 0) {
      Tap(url: Links.record) {
        HStack(alignment: .top) {
          VStack(alignment: .leading, spacing: 0) {
            kicker("今日の記帳")
            HStack(alignment: .lastTextBaseline, spacing: 1) {
              Text("\(count)").font(.system(size: 28, weight: .medium)).monospacedDigit()
              Text("件").font(.system(size: 15, weight: .medium))
            }
            .foregroundStyle(Kk.text)
          }
          Spacer(minLength: 4)
          if count > 0 { Pill(icon: "checkmark", text: "記帳済み", fg: Kk.green, bg: Kk.greenSoft) }
        }
      }
      Spacer(minLength: 4)
      HStack(spacing: 6) {
        tile("支出", "arrow.down", Kk.red, Kk.redSoft, "out")
        tile("収入", "arrow.up", Kk.green, Kk.greenSoft, "in")
        tile("振替", "arrow.left.arrow.right", Kk.blue, Kk.blueSoft, "transfer")
      }
      Spacer(minLength: 4)
      Text(last.map { "最後の記帳 \($0)" } ?? (snap == nil ? noDataText : "今日はまだ記帳がありません"))
        .font(.system(size: 11)).foregroundStyle(Kk.sub).lineLimit(1).frame(maxWidth: .infinity)
    }
  }

  // 3つは独立したボタン。押した場所の入力種別で記帳の画面を開く（iOS 18 以降。17 は全体で記帳の画面）
  private func tile(_ label: String, _ icon: String, _ fg: Color, _ bg: Color, _ type: String) -> some View {
    Tap(url: Links.record(type)) {
      VStack(spacing: 5) {
        Image(systemName: icon).font(.system(size: 17, weight: .semibold)).foregroundStyle(fg)
          .frame(width: 42, height: 42)
          .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(bg))
        Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Kk.text)
      }
      .frame(maxWidth: .infinity)
    }
    .accessibilityLabel("\(label)を記帳")
  }
}

struct QuickWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkQuick", provider: Provider()) { e in
      card(QuickView(snap: e.snap), url: Links.record)
    }
    .configurationDisplayName("記帳ショートカット")
    .description("支出・収入・振替をすぐ記帳")
    .supportedFamilies([.systemSmall])
  }
}

// MARK: - 4. 予算ミニ一覧

struct BudgetView: View {
  let snap: Snapshot?

  var body: some View {
    let b = snap?.budget
    let has = b?.has == true
    let month = (snap?.ym ?? Today.ym) % 100
    GeometryReader { g in
      VStack(alignment: .leading, spacing: 0) {
        HStack(alignment: .top, spacing: 8) {
          Tap(url: Links.budgets) {
            VStack(alignment: .leading, spacing: 1) {
              kicker("\(month)月の予算")
              if has, let b {
                let over = b.over == true
                let rem = b.remaining ?? ""
                HStack(alignment: .lastTextBaseline, spacing: 3) {
                  Text(over ? "超過" : "残り").font(.system(size: 13))
                  Text(rem).font(.system(size: fitSize(rem, width: g.size.width - 80, sizes: [20, 18, 16, 15]), weight: .medium)).monospacedDigit()
                }
                .foregroundStyle(over ? Kk.red : Kk.text).lineLimit(1)
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          PlusButton(size: 36)
        }
        if !has {
          Text(snap == nil ? noDataText : "予算が未設定です").font(.system(size: 13, weight: .medium)).foregroundStyle(Kk.text)
            .lineLimit(2).padding(.top, 8)
          Spacer(minLength: 4)
          Tap(url: Links.budgets) {
            Text("予算を設定").font(.system(size: 13, weight: .medium)).foregroundStyle(Kk.green)
              .frame(maxWidth: .infinity, minHeight: 34)
              .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Kk.greenSoft))
          }
        } else if let b {
          Spacer(minLength: 4)
          let maxRows = g.size.height >= 150 ? 3 : 2
          VStack(spacing: 9) {
            ForEach(Array((b.rows ?? []).prefix(maxRows)), id: \.self) { r in
              Tap(url: Links.budgets) {
                HStack(spacing: 6) {
                  Text(r.name).font(.system(size: 11)).foregroundStyle(Kk.text).lineLimit(1).frame(width: 44, alignment: .leading)
                  Bar(fraction: Double(r.rate) / 100, color: r.over ? Kk.red : Kk.green)
                  Text("\(r.rate)%").font(.system(size: 11, weight: .medium)).monospacedDigit()
                    .foregroundStyle(r.over ? Kk.red : Kk.text).frame(width: 34, alignment: .trailing)
                }
              }
            }
          }
          Spacer(minLength: 4)
          Rectangle().fill(Kk.track).frame(height: 1)
          HStack(spacing: 5) {
            Image(systemName: "calendar").font(.system(size: 11))
            // 月が変わっていたら日数は出さない（前の月の予算の残り日数ではないため）
            Text(snap!.ym == Today.ym ? "あと\(Today.daysLeftInMonth)日" : "アプリを開くと今月の予算になります")
              .font(.system(size: 11)).lineLimit(1)
          }
          .foregroundStyle(Kk.sub).padding(.top, 7)
        }
      }
    }
  }
}

struct BudgetWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkBudget", provider: Provider()) { e in
      card(BudgetView(snap: e.snap), url: Links.budgets)
    }
    .configurationDisplayName("予算ミニ一覧")
    .description("今月の予算の残りと、消化の進んだ3費目")
    .supportedFamilies([.systemSmall])
  }
}

// MARK: - 5・6. ロック画面の丸（記帳・レシート）
// ロック画面の丸は押し先を1つしか持てないので、記帳とレシートを別のウィジェットにする（2026-11-04 決定）。
// データは一切出さない。

struct LockProvider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: Date(), snap: nil) }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(placeholder(in: context)) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    completion(Timeline(entries: [placeholder(in: context)], policy: .never))
  }
}

struct LockCircle: View {
  let icon: String
  let label: String

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      Image(systemName: icon).font(.system(size: 22, weight: .semibold))
    }
    .accessibilityLabel(label)
    .containerBackground(.clear, for: .widget)
  }
}

struct LockRecordWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkLockRecord", provider: LockProvider()) { _ in
      LockCircle(icon: "square.and.pencil", label: "記帳する").widgetURL(Links.record)
    }
    .configurationDisplayName("記帳する")
    .description("ロック画面から記帳の画面を開きます")
    .supportedFamilies([.accessoryCircular])
  }
}

struct LockScanWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkLockScan", provider: LockProvider()) { _ in
      LockCircle(icon: "camera", label: "レシートを撮る").widgetURL(Links.scan)
    }
    .configurationDisplayName("レシートを撮る")
    .description("ロック画面からレシートの撮影を開きます")
    .supportedFamilies([.accessoryCircular])
  }
}

@main
struct KurofukuboWidgets: WidgetBundle {
  var body: some Widget {
    BalanceWidget()
    NetWorthWidget()
    QuickWidget()
    BudgetWidget()
    LockRecordWidget()
    LockScanWidget()
  }
}
