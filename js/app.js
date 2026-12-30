/* ==========================================================================
   FlowLedger · 流光记账 — Main SPA Controller & Bento View Renderer
   Views: Dashboard · Transactions · Calendar · Analytics · Accounts · Gallery · Sync
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;
  const DB = FlowLedger.db;
  const Sync = FlowLedger.sync;
  const Charts = FlowLedger.charts;

  const VIEW_META = {
    dashboard: { title: "总览看板", subtitle: "资产净值、预算进度与近期收支一目了然" },
    transactions: { title: "账单明细", subtitle: "按条件筛选、搜索标签与管理历史账单" },
    calendar: { title: "收支日历", subtitle: "查看每日消费情况，点击日期可快速补记" },
    analytics: { title: "统计洞察", subtitle: "收支分类占比、月度趋势与消费排行" },
    accounts: { title: "资产账户", subtitle: "管理银行卡、钱包、信用卡与实时余额" },
    gallery: { title: "凭证画廊", subtitle: "集中查看所有小票、发票与消费截图" },
    sync: { title: "备份与同步", subtitle: "在手机与电脑之间安全备份、迁移和合并账单" }
  };

  const state = {
    view: "dashboard",
    month: U.getMonthKey(U.getTodayStr()),
    selectedCalendarDate: U.getTodayStr(),
    privacyMasked: false,
    theme: localStorage.getItem("flowledger_theme") || "light",
    trendRange: "30d", // '30d' | 'year'
    analyticsScope: "month", // 'month' | 'year'
    analyticsType: "expense", // 'expense' | 'income'
    analyticsDrillCatId: null,
    filters: {
      query: "",
      type: "all",
      categoryId: "all",
      accountId: "all",
      scope: "month", // 'month' | 'all'
      onlyWithPhotos: false
    },
    galleryFilterMonth: "all",
    snapshot: null,
    modalTxAttachments: [], // array of attachment records inside open Tx Modal
    editingTxId: null,
    batchOcrItems: [], // array of { checked, att, draft }
    lightbox: {
      attId: null,
      txId: null,
      zoom: 1,
      panX: 0,
      panY: 0,
      rotate: 0
    },
    pendingMerge: null // { pkg, plan, choices }
  };

  // =========================================================================
  // Theme & Toast Helpers
  // =========================================================================
  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem("flowledger_theme", state.theme);
    if (FlowLedger.mobile) FlowLedger.mobile.syncNativeTheme(state.theme);
    const btn = document.getElementById("btnThemeToggle");
    if (btn) {
      btn.innerHTML = state.theme === "dark" ? U.icon("sun", 18) : U.icon("moon", 18);
      btn.title = state.theme === "dark" ? "切换至浅色模式" : "切换至深色模式";
    }
  }

  function showToast(message, opts = {}) {
    const wrap = document.getElementById("toastContainer");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `
      <span style="color:${opts.type === "error" ? "var(--expense-color)" : "var(--brand-500)"}">
        ${U.icon(opts.type === "error" ? "close" : "check", 17)}
      </span>
      <span>${U.escapeHtml(message)}</span>
      ${opts.actionLabel ? `<button class="btn btn-soft btn-sm toast-act">${U.escapeHtml(opts.actionLabel)}</button>` : ""}
    `;
    if (opts.actionLabel && typeof opts.onAction === "function") {
      el.querySelector(".toast-act").addEventListener("click", () => {
        opts.onAction();
        el.remove();
      });
    }
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(8px)";
      el.style.transition = "all 200ms ease";
      setTimeout(() => el.remove(), 220);
    }, opts.duration || 4200);
  }

  function fmtMoney(val, extra = {}) {
    return U.formatCurrency(val, { masked: state.privacyMasked, ...extra });
  }

  // =========================================================================
  // Data Loading & Budget Resolution
  // =========================================================================
  async function refreshAndRender() {
    state.snapshot = await DB.loadSnapshot();
    renderShellMeta();
    renderCurrentView();
  }

  function getActiveBudget(monthKey) {
    const bm = state.snapshot.budgetMap;
    return bm[monthKey] || bm.default || { totalBudget: 0, categoryBudgets: {} };
  }

  function getMonthStats(monthKey) {
    let income = 0;
    let expense = 0;
    let count = 0;
    const byCat = {};
    for (const t of state.snapshot.transactions) {
      if (t.date.slice(0, 7) !== monthKey) continue;
      count++;
      if (t.type === "income") {
        income = U.roundCents(income + t.amount);
      } else if (t.type === "expense") {
        expense = U.roundCents(expense + t.amount);
        byCat[t.categoryId] = U.roundCents((byCat[t.categoryId] || 0) + t.amount);
      }
    }
    return { income, expense, net: U.roundCents(income - expense), count, byCat };
  }

  // =========================================================================
  // Shell Header & Sidebar Sync Status
  // =========================================================================
  function renderShellMeta() {
    const meta = VIEW_META[state.view] || VIEW_META.dashboard;
    document.getElementById("pageTitle").textContent = meta.title;
    document.getElementById("pageSubtitle").textContent = meta.subtitle;
    document.getElementById("currentMonthLabel").textContent = U.formatMonthLabel(state.month);

    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === state.view);
    });
    if (FlowLedger.mobile) FlowLedger.mobile.updateMobileNavState(state.view);

    const badgeTx = document.getElementById("navBadgeTx");
    if (badgeTx && state.snapshot) badgeTx.textContent = state.snapshot.transactions.length;
    const badgeGal = document.getElementById("navBadgeGallery");
    if (badgeGal && state.snapshot) badgeGal.textContent = state.snapshot.attachments.length;

    renderSidebarSyncCard(Sync.getSyncState());
  }

  function renderSidebarSyncCard(st) {
    const topLbl = document.getElementById("portableSaveLabel");
    const topBtn = document.getElementById("btnPortableSave");
    if (topLbl && topBtn) {
      if (st.status === "connected") {
        topLbl.textContent = `已同步至 ${st.folderName}`;
        topBtn.className = "btn btn-soft";
      } else if (st.status === "needs_permission") {
        topLbl.textContent = "点击恢复保存";
        topBtn.className = "btn btn-soft";
      } else if (st.status === "syncing") {
        topLbl.textContent = "写入中...";
      } else {
        topLbl.textContent = "存入文件夹";
        topBtn.className = "btn btn-glass";
      }
    }

    const box = document.getElementById("sidebarSyncBox");
    if (!box) return;
    let dotClass = "";
    let actionHtml = "";
    if (st.status === "syncing") {
      dotClass = "syncing";
    } else if (st.status === "needs_permission" || st.status === "error") {
      dotClass = "warning";
      actionHtml = `<button class="btn btn-soft btn-sm" id="btnQuickReconnectSync" style="width:100%">恢复文件夹自动同步</button>`;
    } else if (st.status === "local") {
      actionHtml = `<button class="btn btn-glass btn-sm" id="btnSidebarGoSync" style="width:100%">${U.icon("sync", 14)} 数据备份与同步</button>`;
    }

    const timeTip = st.lastSyncAt
      ? `上次同步：${new Date(st.lastSyncAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`
      : "已安全保存在本机";

    box.innerHTML = `
      <div class="sync-pill-header">
        <span class="status-dot ${dotClass}"></span>
        <span>${st.status === "connected" ? "文件夹自动同步中" : st.status === "needs_permission" ? "同步文件夹待确认" : "本地安全存储"}</span>
      </div>
      <div class="sync-pill-desc">${U.escapeHtml(st.message)}<br/><span style="opacity:0.75">${U.escapeHtml(timeTip)}</span></div>
      ${actionHtml}
    `;

    const reconBtn = document.getElementById("btnQuickReconnectSync");
    if (reconBtn) {
      reconBtn.addEventListener("click", async () => {
        try {
          await Sync.syncWithFolder({ requestPermission: true });
          await refreshAndRender();
          showToast("已恢复文件夹同步，最新数据已保存！");
        } catch (err) {
          showToast(err.message || "同步失败", { type: "error" });
        }
      });
    }
    const goSyncBtn = document.getElementById("btnSidebarGoSync");
    if (goSyncBtn) {
      goSyncBtn.addEventListener("click", () => switchView("sync"));
    }
  }

  function switchView(viewName) {
    state.view = viewName;
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebarBackdrop").classList.remove("open");
    renderShellMeta();
    renderCurrentView();
  }

  function renderCurrentView() {
    const container = document.getElementById("viewContainer");
    if (!container || !state.snapshot) return;

    if (state.view === "dashboard") renderDashboardView(container);
    else if (state.view === "transactions") renderTransactionsView(container);
    else if (state.view === "calendar") renderCalendarView(container);
    else if (state.view === "analytics") renderAnalyticsView(container);
    else if (state.view === "accounts") renderAccountsView(container);
    else if (state.view === "gallery") renderGalleryView(container);
    else if (state.view === "sync") renderSyncView(container);
  }

  // =========================================================================
  // Reusable Transaction Row Component (2-tier responsive structure: zero cramping on narrow phones)
  // =========================================================================
  function renderTxRowHtml(t) {
    const snap = state.snapshot;
    const cat = snap.catMap[t.categoryId] || { name: "未分类", icon: "tag", color: "#64748b" };
    const acc = snap.accMap[t.accountId];
    const toAcc = t.toAccountId ? snap.accMap[t.toAccountId] : null;
    const accLabel =
      t.type === "transfer"
        ? `${acc ? acc.name : "原账户"} → ${toAcc ? toAcc.name : "目标账户"}`
        : acc
        ? acc.name
        : "默认账户";

    const titleText = t.title || cat.name;
    const tagsHtml = (t.tags || [])
      .map((tg) => `<span class="tx-tag">#${U.escapeHtml(tg)}</span>`)
      .join("");

    const thumbsHtml = (t.attachmentIds || [])
      .map((aid) => {
        const att = snap.attMap[aid];
        if (!att) return "";
        return `<img class="tx-mini-thumb" src="${att.thumbDataUrl || att.dataUrl}" alt="凭证" title="点击查看高清凭证" data-lightbox-att="${U.escapeHtml(att.id)}" data-lightbox-tx="${U.escapeHtml(t.id)}" />`;
      })
      .join("");

    const amountSign = t.type === "expense" ? "-" : t.type === "income" ? "+" : "";
    const amountStr = state.privacyMasked ? "¥ ••••" : `${amountSign}${U.formatCurrency(t.amount)}`;

    const metaParts = [];
    if (titleText !== cat.name) metaParts.push(U.escapeHtml(cat.name));
    metaParts.push(U.escapeHtml(accLabel));
    if (t.time) metaParts.push(U.escapeHtml(t.time));
    if (t.note) metaParts.push(U.escapeHtml(t.note));

    return `
      <div class="tx-row" data-tx-id="${U.escapeHtml(t.id)}">
        <div class="cat-avatar" style="background:${cat.color}1c;color:${cat.color}">
          ${U.icon(cat.icon, 20)}
        </div>
        <div class="tx-body">
          <div class="tx-top-bar">
            <div class="tx-title-line">
              <span class="tx-title">${U.escapeHtml(titleText)}</span>
              ${tagsHtml}
            </div>
            <span class="tx-amount num ${t.type}">${amountStr}</span>
          </div>
          <div class="tx-bottom-bar">
            <div class="tx-meta-line">${metaParts.join(" · ")}</div>
            <div class="tx-end-tools">
              ${thumbsHtml ? `<div class="tx-thumbs">${thumbsHtml}</div>` : ""}
              <div class="tx-actions">
                <button class="tx-action-btn" data-act="edit-tx" data-id="${U.escapeHtml(t.id)}" title="编辑">${U.icon("edit", 13)}</button>
                <button class="tx-action-btn" data-act="dup-tx" data-id="${U.escapeHtml(t.id)}" title="再记一笔同款">${U.icon("copy", 13)}</button>
                <button class="tx-action-btn del" data-act="del-tx" data-id="${U.escapeHtml(t.id)}" title="删除">${U.icon("trash", 13)}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // View 1: Bento Dashboard
  // =========================================================================
  function renderDashboardView(container) {
    const snap = state.snapshot;
    const curStats = getMonthStats(state.month);
    const prevStats = getMonthStats(U.shiftMonth(state.month, -1));
    const budget = getActiveBudget(state.month);

    let momHtml = `<span class="trend-pill transfer">上月无对比数据</span>`;
    if (prevStats.expense > 0) {
      const diffPct = (((curStats.expense - prevStats.expense) / prevStats.expense) * 100).toFixed(1);
      const isLower = curStats.expense <= prevStats.expense;
      momHtml = `<span class="trend-pill ${isLower ? "up-good" : "up-bad"}">${isLower ? "↓" : "↑"} 环比上月 ${Math.abs(diffPct)}%</span>`;
    }

    const savingsRate = curStats.income > 0 ? Math.max(0, Math.round(((curStats.income - curStats.expense) / curStats.income) * 100)) : 0;

    // Daily budget allowance hint
    const today = U.getTodayStr();
    const [y, m] = state.month.split("-").map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const remainDays = state.month === today.slice(0, 7) ? Math.max(1, daysInMonth - Number(today.slice(8, 10)) + 1) : daysInMonth;
    const remainBudget = Math.max(0, (budget.totalBudget || 0) - curStats.expense);
    const dailyAllowance = `日均可用 ${fmtMoney(remainBudget / remainDays)}`;

    const demoBannerHtml = snap.isDemoMode
      ? `
      <div class="demo-banner">
        <div class="demo-banner-text">
          <span style="color:var(--brand-500)">${U.icon("sparkles", 20)}</span>
          <span><strong>示例数据预览中：</strong>当前展示的是示例账单和小票，方便您快速了解各项功能。准备开始记账时可随时一键清空。</span>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-danger-soft btn-sm" id="btnClearDemoData">${U.icon("trash", 14)} 清空示例数据，开始记账</button>
        </div>
      </div>`
      : "";

    const recentTxs = snap.transactions.slice(0, 6);
    const catBudgetEntries = Object.entries(budget.categoryBudgets || {})
      .filter(([, limit]) => limit > 0)
      .slice(0, 4);

    container.innerHTML = `
      ${demoBannerHtml}
      <div class="bento-grid">
        <!-- Hero Net Worth Card -->
        <div class="bento-card hero-card col-4 interactive">
          <div class="metric-label">
            <span>净资产总览 (Net Worth)</span>
            <button class="icon-btn" id="btnPrivacyToggle" style="width:30px;height:30px;background:rgba(255,255,255,0.14);border-color:rgba(255,255,255,0.2);color:#fff" title="隐藏/显示金额">
              ${U.icon(state.privacyMasked ? "eyeOff" : "eye", 15)}
            </button>
          </div>
          <div class="metric-value num">${fmtMoney(snap.netWorth)}</div>
          <div class="metric-footer" style="justify-content:space-between;margin-top:18px">
            <div>
              <div style="font-size:11px;opacity:0.75">总资产</div>
              <strong class="num" style="font-size:14px">${fmtMoney(snap.totalAssets)}</strong>
            </div>
            <div>
              <div style="font-size:11px;opacity:0.75">信用/总负债</div>
              <strong class="num" style="font-size:14px;color:#fda4af">${fmtMoney(snap.totalLiabilities)}</strong>
            </div>
            <button class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff" data-goto="accounts">账户管家 →</button>
          </div>
        </div>

        <!-- Month Cashflow Card -->
        <div class="bento-card col-4 interactive">
          <div class="metric-label" style="flex-wrap:wrap;gap:6px">
            <span>${U.formatMonthLabel(state.month)}收支概览</span>
            ${momHtml}
          </div>
          <div class="cashflow-two-col">
            <div style="min-width:0">
              <div style="font-size:12px;color:var(--text-muted)">本月支出</div>
              <div class="num cashflow-big-num" style="color:var(--expense-color)">${fmtMoney(curStats.expense)}</div>
            </div>
            <div style="min-width:0">
              <div style="font-size:12px;color:var(--text-muted)">本月收入</div>
              <div class="num cashflow-big-num" style="color:var(--income-color)">${fmtMoney(curStats.income)}</div>
            </div>
          </div>
          <div class="metric-footer" style="justify-content:space-between;padding-top:10px;border-top:1px solid var(--border-subtle)">
            <span>本月结余 <strong class="num" style="color:var(--text-primary);white-space:nowrap">${fmtMoney(curStats.net, { signed: true })}</strong></span>
            <span class="trend-pill income">储蓄率 ${savingsRate}%</span>
          </div>
        </div>

        <!-- Budget Health Ring Card -->
        <div class="bento-card col-4 interactive">
          <div class="card-header" style="margin-bottom:8px">
            <span class="card-title" style="font-size:13.5px">${U.formatMonthLabel(state.month)}预算进度</span>
            <button class="btn btn-soft btn-sm" id="btnOpenBudgetModal">设置预算</button>
          </div>
          ${Charts.renderBudgetGauge(curStats.expense, budget.totalBudget, {
            masked: state.privacyMasked,
            dailyHint: dailyAllowance
          })}
        </div>

        <!-- 30-Day Smooth Trend Chart -->
        <div class="bento-card col-8">
          <div class="card-header">
            <div>
              <div class="card-title">近期收支趋势</div>
              <div class="card-subtitle">滑动或悬停曲线可查看单日收支明细</div>
            </div>
            <div class="segmented">
              <button class="${state.trendRange === "30d" ? "active" : ""}" data-trend-range="30d">近 30 天</button>
              <button class="${state.trendRange === "month" ? "active" : ""}" data-trend-range="month">当月逐日</button>
            </div>
          </div>
          <div id="dashTrendChart"></div>
        </div>

        <!-- Expense Structure Donut -->
        <div class="bento-card col-4">
          <div class="card-header">
            <div>
              <div class="card-title">本月支出构成</div>
              <div class="card-subtitle">点击色块可查看该类账单</div>
            </div>
            <button class="btn btn-glass btn-sm" data-goto="analytics">详细统计</button>
          </div>
          <div id="dashDonutChart"></div>
        </div>

        <!-- Recent Transactions Stream -->
        <div class="bento-card col-7">
          <div class="card-header">
            <div>
              <div class="card-title">最新账单流水</div>
              <div class="card-subtitle">共 ${snap.transactions.length} 笔历史记录 · ${snap.attachments.length} 张票据存档</div>
            </div>
            <div style="display:flex;gap:8px">
              <button class="btn btn-glass btn-sm" data-goto="gallery">${U.icon("image", 14)} 凭证画廊</button>
              <button class="btn btn-soft btn-sm" data-goto="transactions">全部明细 →</button>
            </div>
          </div>
          <div class="tx-list">
            ${
              recentTxs.length
                ? recentTxs.map(renderTxRowHtml).join("")
                : `<div class="empty-state"><span>还没有账单记录，点击右上角「记一笔」开启美好账本吧！</span></div>`
            }
          </div>
        </div>

        <!-- Right Column: Category Budgets & Top Accounts -->
        <div class="bento-card col-5">
          <div class="card-header">
            <div class="card-title">分类预算监控 & 核心账户</div>
            <button class="btn btn-glass btn-sm" data-goto="calendar">${U.icon("calendar", 14)} 日历视图</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:18px">
            ${
              catBudgetEntries.length
                ? catBudgetEntries
                    .map(([catId, limit]) => {
                      const cat = snap.catMap[catId] || { name: catId, color: "#6366f1", icon: "tag" };
                      const used = curStats.byCat[catId] || 0;
                      const pct = Math.min(100, Math.round((used / limit) * 100));
                      const barColor = used > limit ? "var(--expense-color)" : pct >= 80 ? "var(--warning-color)" : cat.color;
                      return `
                        <div>
                          <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px">
                            <span style="font-weight:700;display:inline-flex;align-items:center;gap:6px">
                              <span style="color:${cat.color}">${U.icon(cat.icon, 14)}</span>${U.escapeHtml(cat.name)}
                            </span>
                            <span class="num" style="color:${used > limit ? "var(--expense-color)" : "var(--text-muted)"}">
                              ${fmtMoney(used)} / ${fmtMoney(limit)}
                            </span>
                          </div>
                          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${barColor}"></div></div>
                        </div>
                      `;
                    })
                    .join("")
                : `<div style="font-size:12.5px;color:var(--text-muted)">点击上方「设置预算」可配置各分类限额预警</div>`
            }
          </div>

          <div style="border-top:1px solid var(--border-subtle);padding-top:14px">
            <div style="font-size:12.5px;font-weight:700;color:var(--text-muted);margin-bottom:10px">账户实时余额速览</div>
            <div class="dash-acc-grid">
              ${snap.accounts
                .slice(0, 4)
                .map(
                  (a) => `
                <div class="dash-acc-item">
                  <div style="width:32px;height:32px;border-radius:9px;background:${a.color}1f;color:${a.color};display:flex;align-items:center;justify-content:center;flex-shrink:0">
                    ${U.icon(a.icon, 16)}
                  </div>
                  <div class="dash-acc-info">
                    <div class="dash-acc-name">${U.escapeHtml(a.name)}</div>
                    <div class="num dash-acc-bal" style="color:${a.currentBalance < 0 ? "var(--expense-color)" : "var(--text-primary)"}">${fmtMoney(a.currentBalance)}</div>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          </div>
        </div>
      </div>
    `;

    // Mount Trend Chart
    let datesList = [];
    if (state.trendRange === "30d") {
      datesList = U.getLastNDays(U.getTodayStr(), 30);
    } else {
      const [yy, mm] = state.month.split("-").map(Number);
      const cnt = new Date(yy, mm, 0).getDate();
      for (let d = 1; d <= cnt; d++) datesList.push(`${state.month}-${String(d).padStart(2, "0")}`);
    }

    const dailyMap = {};
    for (const dt of datesList) dailyMap[dt] = { income: 0, expense: 0 };
    for (const t of snap.transactions) {
      if (!dailyMap[t.date]) continue;
      if (t.type === "income") dailyMap[t.date].income = U.roundCents(dailyMap[t.date].income + t.amount);
      else if (t.type === "expense") dailyMap[t.date].expense = U.roundCents(dailyMap[t.date].expense + t.amount);
    }

    const trendSeries = datesList.map((dt) => ({
      label: dt.slice(5),
      fullLabel: U.formatDateFriendly(dt),
      income: dailyMap[dt].income,
      expense: dailyMap[dt].expense
    }));
    Charts.renderTrendChart(document.getElementById("dashTrendChart"), trendSeries, { height: 235 });

    // Mount Donut Chart
    const donutItems = Object.entries(curStats.byCat)
      .map(([cid, val]) => {
        const c = snap.catMap[cid] || { id: cid, name: "其他", color: "#64748b" };
        return { id: cid, name: c.name, value: val, color: c.color };
      })
      .sort((a, b) => b.value - a.value);

    Charts.renderDonutChart(document.getElementById("dashDonutChart"), donutItems, {
      centerTitle: "本月总支出",
      masked: state.privacyMasked,
      onSelect: (catId) => {
        state.filters.categoryId = catId;
        state.filters.scope = "month";
        switchView("transactions");
      }
    });

    // Bind Dashboard Local Events
    const privBtn = document.getElementById("btnPrivacyToggle");
    if (privBtn) {
      privBtn.addEventListener("click", () => {
        state.privacyMasked = !state.privacyMasked;
        renderCurrentView();
      });
    }
    const clearDemoBtn = document.getElementById("btnClearDemoData");
    if (clearDemoBtn) {
      clearDemoBtn.addEventListener("click", async () => {
        if (!confirm("确定清空所有示例账单与图片，并将账户余额归零开始记账吗？")) return;
        await DB.clearDemoAndReset();
        await refreshAndRender();
        showToast("已清空示例数据，可以开始记账啦！");
      });
    }
    const budBtn = document.getElementById("btnOpenBudgetModal");
    if (budBtn) budBtn.addEventListener("click", openBudgetModal);

    container.querySelectorAll("[data-trend-range]").forEach((b) => {
      b.addEventListener("click", () => {
        state.trendRange = b.dataset.trendRange;
        renderCurrentView();
      });
    });
  }

  // =========================================================================
  // View 2: Transactions Explorer
  // =========================================================================
  function getFilteredTransactions() {
    const f = state.filters;
    const q = f.query.trim().toLowerCase();
    return state.snapshot.transactions.filter((t) => {
      if (f.scope === "month" && t.date.slice(0, 7) !== state.month) return false;
      if (f.type !== "all" && t.type !== f.type) return false;
      if (f.categoryId !== "all" && t.categoryId !== f.categoryId) return false;
      if (f.accountId !== "all" && t.accountId !== f.accountId && t.toAccountId !== f.accountId) return false;
      if (f.onlyWithPhotos && (!t.attachmentIds || t.attachmentIds.length === 0)) return false;
      if (q) {
        const cat = state.snapshot.catMap[t.categoryId];
        const hay = [
          t.title,
          t.note,
          cat ? cat.name : "",
          String(t.amount),
          ...(t.tags || [])
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderTransactionsListResults(list) {
    let sumExp = 0;
    let sumInc = 0;
    for (const t of list) {
      if (t.type === "expense") sumExp = U.roundCents(sumExp + t.amount);
      else if (t.type === "income") sumInc = U.roundCents(sumInc + t.amount);
    }

    const groups = [];
    const groupMap = new Map();
    for (const t of list) {
      if (!groupMap.has(t.date)) {
        const g = { date: t.date, items: [], exp: 0, inc: 0 };
        groupMap.set(t.date, g);
        groups.push(g);
      }
      const g = groupMap.get(t.date);
      g.items.push(t);
      if (t.type === "expense") g.exp = U.roundCents(g.exp + t.amount);
      if (t.type === "income") g.inc = U.roundCents(g.inc + t.amount);
    }

    return `
      <div class="tx-summary-strip">
        <div class="tx-summary-count">共 <strong>${list.length}</strong> 笔账单</div>
        <div class="tx-summary-metrics">
          <div class="tx-sum-cell">
            <span>支出合计</span>
            <strong class="num" style="color:var(--expense-color)">${fmtMoney(sumExp)}</strong>
          </div>
          <div class="tx-sum-cell">
            <span>收入合计</span>
            <strong class="num" style="color:var(--income-color)">${fmtMoney(sumInc)}</strong>
          </div>
          <div class="tx-sum-cell">
            <span>净流入</span>
            <strong class="num">${fmtMoney(sumInc - sumExp, { signed: true })}</strong>
          </div>
        </div>
      </div>
      ${
        groups.length
          ? groups
              .map(
                (g) => `
              <div class="tx-day-group">
                <div class="tx-day-header">
                  <span>${U.formatDateFriendly(g.date)}</span>
                  <span class="num" style="white-space:nowrap">
                    ${g.inc > 0 ? `收 <strong style="color:var(--income-color)">+${fmtMoney(g.inc)}</strong> · ` : ""}
                    支 <strong style="color:var(--expense-color)">-${fmtMoney(g.exp)}</strong>
                  </span>
                </div>
                <div class="tx-list">${g.items.map(renderTxRowHtml).join("")}</div>
              </div>
            `
              )
              .join("")
          : `<div class="empty-state">
              <span>${U.icon("search", 28)}</span>
              <div>没有匹配的账单记录</div>
            </div>`
      }
    `;
  }

  function renderTransactionsView(container) {
    const snap = state.snapshot;
    const f = state.filters;
    const list = getFilteredTransactions();
    const activeFilterCount =
      (f.scope !== "month" ? 1 : 0) +
      (f.type !== "all" ? 1 : 0) +
      (f.categoryId !== "all" ? 1 : 0) +
      (f.accountId !== "all" ? 1 : 0) +
      (f.onlyWithPhotos ? 1 : 0);
    const drawerOpen = Boolean(state.mobileFilterOpen || activeFilterCount > 0);

    container.innerHTML = `
      <div class="bento-card">
        <div class="tx-search-toprow">
          <div class="tx-search-input-wrap">
            ${U.icon("search", 15)}
            <input type="text" class="form-input" id="txFilterQuery" placeholder="搜索标题 / 备注 / #标签 / 金额..." value="${U.escapeHtml(f.query)}" />
          </div>
          <button type="button" class="btn ${activeFilterCount > 0 ? "btn-soft" : "btn-glass"} mobile-filter-toggle" id="btnMobileToggleFilters">
            筛选${activeFilterCount > 0 ? ` (${activeFilterCount})` : ""} ▾
          </button>
        </div>

        <div class="filter-bar tx-filter-drawer ${drawerOpen ? "open" : ""}" id="txFilterDrawer">
          <select class="form-select" id="txFilterScope">
            <option value="month" ${f.scope === "month" ? "selected" : ""}>当前月 (${U.formatMonthLabel(state.month)})</option>
            <option value="all" ${f.scope === "all" ? "selected" : ""}>全部历史时间</option>
          </select>
          <select class="form-select" id="txFilterType">
            <option value="all" ${f.type === "all" ? "selected" : ""}>全部类型</option>
            <option value="expense" ${f.type === "expense" ? "selected" : ""}>仅看支出</option>
            <option value="income" ${f.type === "income" ? "selected" : ""}>仅看收入</option>
            <option value="transfer" ${f.type === "transfer" ? "selected" : ""}>仅看转账</option>
          </select>
          <select class="form-select" id="txFilterCat">
            <option value="all">全部分类</option>
            ${snap.categories
              .map((c) => `<option value="${U.escapeHtml(c.id)}" ${f.categoryId === c.id ? "selected" : ""}>${U.escapeHtml(c.name)}</option>`)
              .join("")}
          </select>
          <select class="form-select" id="txFilterAcc">
            <option value="all">全部账户</option>
            ${snap.accounts
              .map((a) => `<option value="${U.escapeHtml(a.id)}" ${f.accountId === a.id ? "selected" : ""}>${U.escapeHtml(a.name)}</option>`)
              .join("")}
          </select>
          <div class="tx-filter-btns">
            <button class="btn ${f.onlyWithPhotos ? "btn-soft" : "btn-glass"} btn-sm" id="btnTogglePhotoOnly">
              ${U.icon("image", 14)} 仅看含图
            </button>
            <button class="btn btn-glass btn-sm" id="btnResetFilters">重置</button>
            <button class="btn btn-glass btn-sm" id="btnExportFilteredCSV">${U.icon("download", 14)} 导出 CSV</button>
          </div>
        </div>

        <div id="txListResultsBox">
          ${renderTransactionsListResults(list)}
        </div>
      </div>
    `;

    const toggleFilterBtn = document.getElementById("btnMobileToggleFilters");
    if (toggleFilterBtn) {
      toggleFilterBtn.addEventListener("click", () => {
        state.mobileFilterOpen = !document.getElementById("txFilterDrawer").classList.contains("open");
        document.getElementById("txFilterDrawer").classList.toggle("open", state.mobileFilterOpen);
      });
    }

    const queryEl = document.getElementById("txFilterQuery");
    let composing = false;
    const updateResultsOnly = U.debounce(() => {
      state.filters.query = queryEl.value;
      const box = document.getElementById("txListResultsBox");
      if (box) box.innerHTML = renderTransactionsListResults(getFilteredTransactions());
    }, 90);
    queryEl.addEventListener("compositionstart", () => { composing = true; });
    queryEl.addEventListener("compositionend", () => { composing = false; updateResultsOnly(); });
    queryEl.addEventListener("input", () => { if (!composing) updateResultsOnly(); });

    document.getElementById("txFilterScope").addEventListener("change", (e) => {
      state.filters.scope = e.target.value;
      renderTransactionsView(container);
    });
    document.getElementById("txFilterType").addEventListener("change", (e) => {
      state.filters.type = e.target.value;
      renderTransactionsView(container);
    });
    document.getElementById("txFilterCat").addEventListener("change", (e) => {
      state.filters.categoryId = e.target.value;
      renderTransactionsView(container);
    });
    document.getElementById("txFilterAcc").addEventListener("change", (e) => {
      state.filters.accountId = e.target.value;
      renderTransactionsView(container);
    });
    document.getElementById("btnTogglePhotoOnly").addEventListener("click", () => {
      state.filters.onlyWithPhotos = !state.filters.onlyWithPhotos;
      renderTransactionsView(container);
    });
    document.getElementById("btnResetFilters").addEventListener("click", () => {
      state.filters = { query: "", type: "all", categoryId: "all", accountId: "all", scope: "month", onlyWithPhotos: false };
      document.getElementById("globalSearchInput").value = "";
      renderTransactionsView(container);
    });
    document.getElementById("btnExportFilteredCSV").addEventListener("click", () => {
      const curList = getFilteredTransactions();
      const res = Sync.exportCSV(curList, snap);
      showToast(`已导出 ${res.count} 笔账单至 ${res.filename}`);
    });
  }

  // =========================================================================
  // View 3: Calendar Heatmap View
  // =========================================================================
  function renderCalendarView(container) {
    const snap = state.snapshot;
    if (state.selectedCalendarDate.slice(0, 7) !== state.month) {
      state.selectedCalendarDate = `${state.month}-01`;
    }

    const cells = U.getMonthCalendarCells(state.month);
    const dayMap = {};
    let activeDays = 0;
    let maxDayExp = 0;

    for (const t of snap.transactions) {
      if (!dayMap[t.date]) dayMap[t.date] = { exp: 0, inc: 0, photos: 0, items: [] };
      dayMap[t.date].items.push(t);
      if (t.type === "expense") dayMap[t.date].exp = U.roundCents(dayMap[t.date].exp + t.amount);
      if (t.type === "income") dayMap[t.date].inc = U.roundCents(dayMap[t.date].inc + t.amount);
      if (t.attachmentIds && t.attachmentIds.length) dayMap[t.date].photos += t.attachmentIds.length;
    }

    for (const [dt, info] of Object.entries(dayMap)) {
      if (dt.slice(0, 7) === state.month) {
        activeDays++;
        if (info.exp > maxDayExp) maxDayExp = info.exp;
      }
    }

    const selectedInfo = dayMap[state.selectedCalendarDate] || { exp: 0, inc: 0, items: [] };
    const mStats = getMonthStats(state.month);

    function fmtCalCellAmt(v) {
      if (state.privacyMasked) return "••";
      if (v >= 10000) return (v / 10000).toFixed(1) + "w";
      if (v >= 100) return String(Math.round(v));
      return Number.isInteger(v) ? String(v) : v.toFixed(1);
    }

    container.innerHTML = `
      <div class="bento-grid">
        <div class="bento-card col-8 cal-main-card">
          <div class="card-header" style="flex-wrap:wrap;gap:8px">
            <div>
              <div class="card-title">${U.formatMonthLabel(state.month)}收支热力日历</div>
              <div class="card-subtitle">记账 ${activeDays} 天 · 颜色越深支出越高 · 📷 含凭证</div>
            </div>
            <div style="display:flex;gap:12px;font-size:12.5px;flex-wrap:wrap">
              <span style="white-space:nowrap">月收 <strong class="num" style="color:var(--income-color)">${fmtMoney(mStats.income)}</strong></span>
              <span style="white-space:nowrap">月支 <strong class="num" style="color:var(--expense-color)">${fmtMoney(mStats.expense)}</strong></span>
            </div>
          </div>

          <div class="calendar-weekdays">
            <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span>
          </div>
          <div class="calendar-grid">
            ${cells
              .map((c) => {
                const info = dayMap[c.date] || { exp: 0, inc: 0, photos: 0 };
                let heatClass = "";
                if (c.inMonth && info.exp > 0 && maxDayExp > 0) {
                  const ratio = info.exp / maxDayExp;
                  heatClass = ratio > 0.7 ? "cal-heat-4" : ratio > 0.4 ? "cal-heat-3" : ratio > 0.15 ? "cal-heat-2" : "cal-heat-1";
                }
                const cls = [
                  "cal-cell",
                  !c.inMonth ? "other-month" : "",
                  c.isToday ? "today" : "",
                  c.date === state.selectedCalendarDate ? "selected" : "",
                  heatClass
                ]
                  .filter(Boolean)
                  .join(" ");

                return `
                  <div class="${cls}" data-cal-date="${c.date}">
                    <div class="cal-day-top">
                      <span class="cal-day-num">${c.day}</span>
                      ${info.photos > 0 ? `<span class="cal-photo-dot" title="${info.photos} 张凭证">📷</span>` : ""}
                    </div>
                    <div class="cal-amounts num">
                      ${info.inc > 0 ? `<span style="color:var(--income-color)">+${fmtCalCellAmt(info.inc)}</span>` : ""}
                      ${info.exp > 0 ? `<span style="color:var(--expense-color)">-${fmtCalCellAmt(info.exp)}</span>` : ""}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>

        <div class="bento-card col-4">
          <div class="card-header">
            <div>
              <div class="card-title">${U.formatDateFriendly(state.selectedCalendarDate)}</div>
              <div class="card-subtitle">支出 ${fmtMoney(selectedInfo.exp)} · 收入 ${fmtMoney(selectedInfo.inc)}</div>
            </div>
            <button class="btn btn-primary btn-sm" id="btnAddOnSelectedDate">${U.icon("plus", 14)} 补记该日</button>
          </div>
          <div class="tx-list">
            ${
              selectedInfo.items.length
                ? selectedInfo.items.map(renderTxRowHtml).join("")
                : `<div class="empty-state" style="padding:36px 12px">
                    <span>该日暂无账单流水</span>
                    <button class="btn btn-soft btn-sm" id="btnEmptyAddDate">+ 在 ${state.selectedCalendarDate} 记一笔</button>
                  </div>`
            }
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-cal-date]").forEach((cell) => {
      cell.addEventListener("click", () => {
        state.selectedCalendarDate = cell.dataset.calDate;
        if (state.selectedCalendarDate.slice(0, 7) !== state.month) {
          state.month = state.selectedCalendarDate.slice(0, 7);
          renderShellMeta();
        }
        renderCalendarView(container);
      });
    });

    const addFn = () => openTxModal({ date: state.selectedCalendarDate });
    document.getElementById("btnAddOnSelectedDate").addEventListener("click", addFn);
    const emptyBtn = document.getElementById("btnEmptyAddDate");
    if (emptyBtn) emptyBtn.addEventListener("click", addFn);
  }

  // =========================================================================
  // View 4: Multi-Dimensional Analytics
  // =========================================================================
  function renderAnalyticsView(container) {
    const snap = state.snapshot;
    const yearPrefix = state.month.slice(0, 4);
    const scopePrefix = state.analyticsScope === "year" ? yearPrefix : state.month;

    const scopedTxs = snap.transactions.filter((t) => t.date.startsWith(scopePrefix));
    const targetTxs = scopedTxs.filter((t) => t.type === state.analyticsType);
    const totalAmt = targetTxs.reduce((s, t) => U.roundCents(s + t.amount), 0);

    const catAgg = {};
    const tagAgg = {};
    for (const t of targetTxs) {
      if (!catAgg[t.categoryId]) catAgg[t.categoryId] = { amount: 0, count: 0 };
      catAgg[t.categoryId].amount = U.roundCents(catAgg[t.categoryId].amount + t.amount);
      catAgg[t.categoryId].count++;

      for (const tg of t.tags || []) {
        tagAgg[tg] = U.roundCents((tagAgg[tg] || 0) + t.amount);
      }
    }

    const rankedCats = Object.entries(catAgg)
      .map(([cid, info]) => {
        const c = snap.catMap[cid] || { id: cid, name: "其他", icon: "tag", color: "#64748b" };
        return {
          id: cid,
          name: c.name,
          icon: c.icon,
          color: c.color,
          value: info.amount,
          count: info.count,
          pct: totalAmt > 0 ? ((info.amount / totalAmt) * 100).toFixed(1) : "0.0"
        };
      })
      .sort((a, b) => b.value - a.value);

    const topSingleTxs = [...targetTxs].sort((a, b) => b.amount - a.amount).slice(0, 6);
    const topTags = Object.entries(tagAgg).sort((a, b) => b[1] - a[1]).slice(0, 10);

    const drillTxs = state.analyticsDrillCatId
      ? targetTxs.filter((t) => t.categoryId === state.analyticsDrillCatId)
      : [];
    const drillCat = state.analyticsDrillCatId ? snap.catMap[state.analyticsDrillCatId] : null;

    container.innerHTML = `
      <div class="ana-toolbar">
        <div class="segmented">
          <button class="${state.analyticsScope === "month" ? "active" : ""}" data-ana-scope="month">${U.formatMonthLabel(state.month)}月度</button>
          <button class="${state.analyticsScope === "year" ? "active" : ""}" data-ana-scope="year">${yearPrefix}全年汇总</button>
        </div>
        <div class="segmented type-tabs">
          <button class="${state.analyticsType === "expense" ? "active" : ""}" data-type="expense" data-ana-type="expense">支出 ${fmtMoney(
      scopedTxs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0),
      { compact: true }
    )}</button>
          <button class="${state.analyticsType === "income" ? "active" : ""}" data-type="income" data-ana-type="income">收入 ${fmtMoney(
      scopedTxs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0),
      { compact: true }
    )}</button>
        </div>
      </div>

      <div class="bento-grid">
        <div class="bento-card col-5">
          <div class="card-header">
            <div class="card-title">分类占比环形图</div>
            <span class="card-subtitle">共 ${targetTxs.length} 笔</span>
          </div>
          <div id="anaDonutBox" style="padding:12px 0"></div>
        </div>

        <div class="bento-card col-7">
          <div class="card-header">
            <div class="card-title">分类金额排行榜</div>
            <span class="card-subtitle">点击任意分类可在下方展开对应账单</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;max-height:280px;overflow-y:auto;padding-right:4px">
            ${
              rankedCats.length
                ? rankedCats
                    .map(
                      (c) => `
                  <div class="ana-cat-row" data-drill-cat="${U.escapeHtml(c.id)}" style="cursor:pointer;padding:8px 10px;border-radius:12px;background:${
                        state.analyticsDrillCatId === c.id ? "var(--brand-soft)" : "var(--bg-subtle)"
                      }">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
                      <div style="display:flex;align-items:center;gap:8px;font-weight:700">
                        <span style="color:${c.color}">${U.icon(c.icon, 16)}</span>
                        <span>${U.escapeHtml(c.name)}</span>
                        <span style="font-size:11.5px;color:var(--text-muted);font-weight:500">${c.count} 笔 · ${c.pct}%</span>
                      </div>
                      <strong class="num">${fmtMoney(c.value)}</strong>
                    </div>
                    <div class="progress-track"><div class="progress-fill" style="width:${c.pct}%;background:${c.color}"></div></div>
                  </div>
                `
                    )
                    .join("")
                : `<div class="empty-state"><span>当前周期暂无数据</span></div>`
            }
          </div>
        </div>

        ${
          drillCat
            ? `
          <div class="bento-card col-12" style="border-color:var(--brand-500)">
            <div class="card-header">
              <div class="card-title">「${U.escapeHtml(drillCat.name)}」账单明细 (${drillTxs.length} 笔)</div>
              <button class="btn btn-glass btn-sm" id="btnCloseDrill">收起明细</button>
            </div>
            <div class="tx-list">${drillTxs.map(renderTxRowHtml).join("")}</div>
          </div>`
            : ""
        }

        <div class="bento-card col-12">
          <div class="card-header">
            <div>
              <div class="card-title">近 6 个月收支对比柱状图</div>
              <div class="card-subtitle">绿色为月度总收入 · 珊瑚红为月度总支出 · 悬停查看单月净结余</div>
            </div>
          </div>
          <div id="anaMonthlyBarBox"></div>
        </div>

        <div class="bento-card col-7">
          <div class="card-header">
            <div class="card-title">单笔大额排行 Top 6</div>
          </div>
          <div class="tx-list">
            ${topSingleTxs.length ? topSingleTxs.map(renderTxRowHtml).join("") : `<div class="empty-state"><span>暂无记录</span></div>`}
          </div>
        </div>

        <div class="bento-card col-5">
          <div class="card-header">
            <div class="card-title">#标签 消费汇总</div>
            <span class="card-subtitle">点击标签查看对应账单</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:10px">
            ${
              topTags.length
                ? topTags
                    .map(
                      ([tg, amt]) => `
                  <button class="btn btn-glass" data-jump-tag="${U.escapeHtml(tg)}" style="border-radius:999px">
                    <span style="color:var(--brand-500);font-weight:700">#${U.escapeHtml(tg)}</span>
                    <strong class="num">${fmtMoney(amt)}</strong>
                  </button>
                `
                    )
                    .join("")
                : `<div class="empty-state"><span>记账时添加 #标签 可在此自动聚合消费主题</span></div>`
            }
          </div>
        </div>
      </div>
    `;

    Charts.renderDonutChart(document.getElementById("anaDonutBox"), rankedCats, {
      size: 228,
      centerTitle: state.analyticsType === "expense" ? "总支出" : "总收入",
      masked: state.privacyMasked,
      onSelect: (cid) => {
        state.analyticsDrillCatId = state.analyticsDrillCatId === cid ? null : cid;
        renderAnalyticsView(container);
      }
    });

    // Build 6-month series ending at state.month
    const monthsSeries = [];
    for (let i = -5; i <= 0; i++) {
      const mk = U.shiftMonth(state.month, i);
      const st = getMonthStats(mk);
      monthsSeries.push({
        monthKey: mk,
        label: Number(mk.slice(5)) + "月",
        fullLabel: U.formatMonthLabel(mk),
        income: st.income,
        expense: st.expense
      });
    }
    Charts.renderMonthlyBarChart(document.getElementById("anaMonthlyBarBox"), monthsSeries, { height: 240 });

    container.querySelectorAll("[data-ana-scope]").forEach((b) => {
      b.addEventListener("click", () => {
        state.analyticsScope = b.dataset.anaScope;
        renderAnalyticsView(container);
      });
    });
    container.querySelectorAll("[data-ana-type]").forEach((b) => {
      b.addEventListener("click", () => {
        state.analyticsType = b.dataset.anaType;
        state.analyticsDrillCatId = null;
        renderAnalyticsView(container);
      });
    });
    container.querySelectorAll("[data-drill-cat]").forEach((row) => {
      row.addEventListener("click", () => {
        const cid = row.dataset.drillCat;
        state.analyticsDrillCatId = state.analyticsDrillCatId === cid ? null : cid;
        renderAnalyticsView(container);
      });
    });
    const closeDrill = document.getElementById("btnCloseDrill");
    if (closeDrill) {
      closeDrill.addEventListener("click", () => {
        state.analyticsDrillCatId = null;
        renderAnalyticsView(container);
      });
    }
    container.querySelectorAll("[data-jump-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.query = btn.dataset.jumpTag;
        state.filters.scope = "all";
        switchView("transactions");
      });
    });
  }

  // =========================================================================
  // View 5: Accounts & Net Worth Manager
  // =========================================================================
  function renderAccountsView(container) {
    const snap = state.snapshot;
    const typeLabels = {
      debit: "银行储蓄卡",
      ewallet: "电子钱包",
      credit: "信用卡 / 负债",
      investment: "投资理财",
      cash: "现金账户"
    };

    container.innerHTML = `
      <div class="bento-card hero-card acc-hero-banner">
        <div>
          <div style="font-size:13px;opacity:0.8">家庭 / 个人净资产 (计入净值账户汇总)</div>
          <div class="num acc-hero-val">${fmtMoney(snap.netWorth)}</div>
          <div style="display:flex;gap:18px;margin-top:10px;font-size:13px;opacity:0.9;flex-wrap:wrap">
            <span style="white-space:nowrap">总资产：<strong class="num">${fmtMoney(snap.totalAssets)}</strong></span>
            <span style="white-space:nowrap">总负债：<strong class="num" style="color:#fda4af">${fmtMoney(snap.totalLiabilities)}</strong></span>
          </div>
        </div>
        <div class="acc-hero-actions">
          <button class="btn" style="background:rgba(255,255,255,0.18);color:#fff" id="btnAccQuickTransfer">${U.icon("transfer", 15)} 账户互转</button>
          <button class="btn" style="background:rgba(255,255,255,0.18);color:#fff" id="btnOpenCatManager">${U.icon("tag", 15)} 自定义分类</button>
          <button class="btn acc-new-btn" style="background:#fff;color:#312e81;font-weight:700" id="btnNewAccount">${U.icon("plus", 15)} 新增资产账户</button>
        </div>
      </div>

      <div class="bento-grid">
        ${snap.accounts
          .map((a) => {
            const isCredit = a.type === "credit";
            const usedDebt = a.currentBalance < 0 ? Math.abs(a.currentBalance) : 0;
            const limitPct = isCredit && a.creditLimit > 0 ? Math.min(100, Math.round((usedDebt / a.creditLimit) * 100)) : 0;

            return `
              <div class="account-card col-4">
                <div style="display:flex;align-items:center;justify-content:space-between">
                  <div style="display:flex;align-items:center;gap:12px">
                    <div class="cat-avatar" style="background:${a.color}1f;color:${a.color}">
                      ${U.icon(a.icon, 20)}
                    </div>
                    <div>
                      <div style="font-weight:800;font-size:15px">${U.escapeHtml(a.name)}</div>
                      <div style="font-size:12px;color:var(--text-muted)">
                        ${typeLabels[a.type] || "资金账户"} ${a.includeInNetWorth ? "" : "· 不计入净值"}
                      </div>
                    </div>
                  </div>
                  <button class="tx-action-btn" data-edit-acc="${U.escapeHtml(a.id)}" title="编辑账户">${U.icon("edit", 14)}</button>
                </div>

                <div>
                  <div style="font-size:12px;color:var(--text-muted)">${isCredit ? "当前账单结欠 / 余额" : "当前实时余额"}</div>
                  <div class="num" style="font-size:24px;font-weight:800;margin-top:2px;color:${
                    a.currentBalance < 0 ? "var(--expense-color)" : "var(--text-primary)"
                  }">${fmtMoney(a.currentBalance)}</div>
                </div>

                ${
                  isCredit && a.creditLimit > 0
                    ? `
                  <div>
                    <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-muted);margin-bottom:4px">
                      <span>已用额度 ${limitPct}%</span>
                      <span class="num">总额度 ${fmtMoney(a.creditLimit)}</span>
                    </div>
                    <div class="progress-track"><div class="progress-fill" style="width:${limitPct}%;background:${a.color}"></div></div>
                  </div>`
                    : `<div style="font-size:12px;color:var(--text-muted);min-height:18px">${U.escapeHtml(a.note || "期初余额 " + fmtMoney(a.initialBalance))}</div>`
                }

                <div style="display:flex;gap:8px;margin-top:auto;padding-top:8px;border-top:1px solid var(--border-subtle)">
                  <button class="btn btn-glass btn-sm" style="flex:1" data-view-acc-tx="${U.escapeHtml(a.id)}">查看账单</button>
                  <button class="btn btn-soft btn-sm" style="flex:1" data-calibrate-acc="${U.escapeHtml(a.id)}">调整余额</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    document.getElementById("btnNewAccount").addEventListener("click", () => openAccountModal(null));
    document.getElementById("btnAccQuickTransfer").addEventListener("click", () => openTxModal({ type: "transfer" }));
    document.getElementById("btnOpenCatManager").addEventListener("click", openCategoryModal);

    container.querySelectorAll("[data-edit-acc]").forEach((b) => {
      b.addEventListener("click", () => openAccountModal(b.dataset.editAcc));
    });
    container.querySelectorAll("[data-view-acc-tx]").forEach((b) => {
      b.addEventListener("click", () => {
        state.filters.accountId = b.dataset.viewAccTx;
        state.filters.scope = "all";
        switchView("transactions");
      });
    });
    container.querySelectorAll("[data-calibrate-acc]").forEach((b) => {
      b.addEventListener("click", () => handleCalibrateAccount(b.dataset.calibrateAcc));
    });
  }

  async function handleCalibrateAccount(accId) {
    const acc = state.snapshot.accMap[accId];
    if (!acc) return;
    const raw = prompt(`修改「${acc.name}」的当前实际余额（目前记录为 ${acc.currentBalance.toFixed(2)} 元，信用卡欠款请填负数如 -1500）：`, acc.currentBalance.toFixed(2));
    if (raw === null) return;
    const target = U.roundCents(Number(raw));
    if (!Number.isFinite(target)) {
      showToast("请输入正确的金额数字", { type: "error" });
      return;
    }
    const diff = U.roundCents(target - acc.currentBalance);
    if (Math.abs(diff) < 0.01) {
      showToast("输入金额与当前余额一致，无需修改");
      return;
    }
    await DB.saveTransaction({
      type: diff > 0 ? "income" : "expense",
      amount: Math.abs(diff),
      categoryId: diff > 0 ? "cat_other_inc" : "cat_other_exp",
      accountId: acc.id,
      date: U.getTodayStr(),
      time: U.getNowTimeStr(),
      title: `余额调整 (${acc.name})`,
      tags: ["余额调整"],
      note: `由 ¥${acc.currentBalance.toFixed(2)} 调整为 ¥${target.toFixed(2)}`
    });
    await refreshAndRender();
    showToast(`已将「${acc.name}」的余额更新为 ${U.formatCurrency(target)}`);
  }

  // =========================================================================
  // View 6: Receipt & Photo Vault Gallery
  // =========================================================================
  function renderGalleryView(container) {
    const snap = state.snapshot;
    // Link attachments with their transactions
    const items = [];
    const linkedIds = new Set();

    for (const t of snap.transactions) {
      for (const aid of t.attachmentIds || []) {
        const att = snap.attMap[aid];
        if (!att) continue;
        linkedIds.add(aid);
        if (state.galleryFilterMonth !== "all" && t.date.slice(0, 7) !== state.galleryFilterMonth) continue;
        items.push({ att, tx: t });
      }
    }

    const monthsSet = new Set(
      snap.transactions.filter((t) => t.attachmentIds && t.attachmentIds.length).map((t) => t.date.slice(0, 7))
    );
    const monthsList = Array.from(monthsSet).sort().reverse();

    container.innerHTML = `
      <div class="bento-card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px">
        <div>
          <div class="card-title">${U.icon("image", 18)} 小票与消费图片相册</div>
          <div class="card-subtitle" style="margin-top:4px">
            共保存 <strong>${snap.attachments.length}</strong> 张图片 · 占用空间 <strong>${U.formatBytes(snap.totalImageBytes)}</strong>
          </div>
        </div>
        <div class="gallery-toolbar-actions">
          <select class="form-select" id="galleryMonthSelect">
            <option value="all">全部月份 (${items.length})</option>
            ${monthsList
              .map((m) => `<option value="${m}" ${state.galleryFilterMonth === m ? "selected" : ""}>${U.formatMonthLabel(m)}</option>`)
              .join("")}
          </select>
          <button class="btn btn-primary btn-sm" id="btnGalleryAddPhotoTx">${U.icon("plus", 14)} 传图记账</button>
        </div>
      </div>

      ${
        items.length
          ? `<div class="gallery-grid">
              ${items
                .map(({ att, tx }) => {
                  const cat = snap.catMap[tx.categoryId] || { name: "账单", color: "#6366f1" };
                  return `
                    <div class="gallery-card">
                      <div class="gallery-img-wrap" data-lightbox-att="${U.escapeHtml(att.id)}" data-lightbox-tx="${U.escapeHtml(tx.id)}">
                        <img src="${att.thumbDataUrl || att.dataUrl}" alt="${U.escapeHtml(tx.title)}" loading="lazy" />
                      </div>
                      <div class="gallery-card-body">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                          <span class="tx-tag" style="background:${cat.color}1c;color:${cat.color}">${U.escapeHtml(cat.name)}</span>
                          <strong class="num" style="color:${tx.type === "income" ? "var(--income-color)" : "var(--expense-color)"}">
                            ${fmtMoney(tx.amount)}
                          </strong>
                        </div>
                        <div style="font-weight:700;font-size:13.5px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                          ${U.escapeHtml(tx.title || cat.name)}
                        </div>
                        <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--text-muted);margin-top:2px">
                          <span>${tx.date}</span>
                          <span>${U.formatBytes(att.size)}</span>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>`
          : `<div class="bento-card empty-state">
              <span>${U.icon("image", 34)}</span>
              <div style="font-weight:700;font-size:15px">暂无票据或照片存档</div>
              <div>记账时支持点击上传、拖拽图片，或直接按 Ctrl+V 粘贴微信/支付宝截图！</div>
            </div>`
      }
    `;

    document.getElementById("galleryMonthSelect").addEventListener("change", (e) => {
      state.galleryFilterMonth = e.target.value;
      renderGalleryView(container);
    });
    document.getElementById("btnGalleryAddPhotoTx").addEventListener("click", () => openTxModal());
  }

  // =========================================================================
  // View 7: Multi-PC Migration & Sync Center
  // =========================================================================
  function renderSyncView(container) {
    const snap = state.snapshot;
    const st = Sync.getSyncState();
    const fsaSupported = Sync.isFolderSyncSupported();
    const isAndroidApp = FlowLedger.mobile && FlowLedger.mobile.isNativeAndroid();

    const nativePhoneCardHtml = isAndroidApp
      ? `
        <div class="bento-card col-6">
          <div class="card-header">
            <div>
              <div class="card-title">${U.icon("shield", 18)} 手机本地双重保存保护（已开启）</div>
              <div class="card-subtitle">所有账单与图片均直接保存在您的手机本地，完全离线运行，不上传任何服务器</div>
            </div>
          </div>
          <div style="padding:14px 16px;border-radius:14px;background:var(--income-soft);color:var(--income-color);font-weight:600;font-size:13px;line-height:1.6">
            ✓ 本地双重备份已生效：您记录的每一笔账单和小票图片都会同时在手机 App 内部自动保存两份，即使清理缓存也不会丢失数据。
          </div>
          <div style="margin-top:12px;font-size:12px;color:var(--text-muted);line-height:1.5">
            如需与电脑端 <strong>DreamSS记账</strong> 同步：点击下方「导出并分享同步包」发给微信文件传输助手，拖进电脑网页即可自动合并；电脑导出的备份文件也可在此点击导入手机。
          </div>
        </div>`
      : `
        <!-- Mode 1: Local Sync Folder Real-Time Mount -->
        <div class="bento-card col-6">
          <div class="card-header">
            <div>
              <div class="card-title">${U.icon("folder", 18)} 方案一：绑定本地文件夹自动保存（电脑推荐）</div>
              <div class="card-subtitle">绑定当前文件夹、网盘同步目录或 U 盘，记账时自动把数据保存到文件夹里</div>
            </div>
          </div>

          <div style="padding:14px 16px;border-radius:14px;background:var(--bg-subtle);border:1px solid var(--border-subtle);margin-bottom:16px">
            <div style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:13.5px">
              <span class="status-dot ${st.status === "needs_permission" || st.status === "error" ? "warning" : ""}"></span>
              <span>当前状态：${
                st.status === "connected"
                  ? `已自动保存至「${U.escapeHtml(st.folderName)}」`
                  : st.status === "needs_permission"
                  ? `已关联文件夹「${U.escapeHtml(st.folderName)}」（点击下方按钮恢复同步）`
                  : "尚未绑定本地保存文件夹"
              }</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:6px;line-height:1.5">
              绑定当前文件夹后，账单和图片都会实时存进文件夹内，直接把整个文件夹打包发到另一台电脑即可接着用。
            </div>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" id="btnBindSyncFolder" ${!fsaSupported ? "disabled style='opacity:0.5'" : ""}>
              ${U.icon("folder", 15)} ${st.folderName ? "更换保存文件夹" : "选择并绑定文件夹"}
            </button>
            ${
              st.folderName
                ? `<button class="btn btn-soft" id="btnManualFolderSync">${U.icon("sync", 15)} 立即同步</button>
                   <button class="btn btn-glass" id="btnUnbindFolder">取消绑定</button>`
                : ""
            }
          </div>
        </div>`;

    container.innerHTML = `
      <div class="bento-grid">
        ${nativePhoneCardHtml}

        <!-- Mode 2: Full Package Export & Conflict-Aware Merge -->
        <div class="bento-card col-6">
          <div class="card-header">
            <div>
              <div class="card-title">${U.icon("sync", 18)} 手机 ↔ 电脑备份包 (.flvault) 互传合并</div>
              <div class="card-subtitle">一个备份文件内含全部账单、账户、预算与所有图片，跨设备导入自动合并新增记录</div>
            </div>
          </div>

          <div class="upload-zone" id="vaultPackageDropZone" style="padding:20px;margin-bottom:14px">
            <div style="color:var(--brand-500);margin-bottom:6px">${U.icon("upload", 26)}</div>
            <div style="font-weight:700;font-size:13.5px">点击选择其他设备导出的 .flvault 备份包导入合并</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">自动合并新账单与图片；如果同一笔账单在两边都改过，会提示您选择保留哪一个</div>
            <input type="file" id="vaultFileInput" accept="*/*" style="display:none" />
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" id="btnExportVaultPkg" style="flex:1">
              ${U.icon("download", 15)} ${isAndroidApp ? "导出并分享备份包 (发微信 / 传电脑)" : "一键导出完整备份包 (.flvault)"}
            </button>
          </div>
        </div>

        <!-- Mode 3: Excel / CSV & Vault Health -->
        <div class="bento-card col-7">
          <div class="card-header">
            <div>
              <div class="card-title">Excel / CSV 表格导入与导出</div>
              <div class="card-subtitle">导出的表格可直接用 Excel 打开；也支持导入微信或支付宝导出的 CSV 账单</div>
            </div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn btn-glass" id="btnExportAllCSV">${U.icon("download", 15)} 导出全部账单 (CSV)</button>
            <button class="btn btn-soft" id="btnTriggerCSVImport">${U.icon("upload", 15)} 导入 CSV 账单表格</button>
            <input type="file" id="csvFileInput" accept=".csv,text/csv" style="display:none" />
          </div>
        </div>

        <!-- Local Vault Diagnostics -->
        <div class="bento-card col-5">
          <div class="card-header">
            <div class="card-title">当前账本数据统计</div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:12.5px">
            <div style="padding:10px;border-radius:10px;background:var(--bg-subtle)">
              <div style="color:var(--text-muted)">账单总笔数</div>
              <strong class="num" style="font-size:17px">${snap.transactions.length} 笔</strong>
            </div>
            <div style="padding:10px;border-radius:10px;background:var(--bg-subtle)">
              <div style="color:var(--text-muted)">已存小票图片</div>
              <strong class="num" style="font-size:17px">${snap.attachments.length} 张 (${U.formatBytes(snap.totalImageBytes)})</strong>
            </div>
          </div>
          <div style="margin-top:12px;font-size:12px;color:var(--text-muted);line-height:1.5">
            <strong>换新手机或新电脑怎么迁移？</strong><br/>
            在旧设备点击上方「导出完整备份包 (.flvault)」，发到新设备点击导入，全部账单、账户余额和图片即可原样恢复。
          </div>
        </div>
      </div>
    `;

    const bindFolderBtn = document.getElementById("btnBindSyncFolder");
    if (bindFolderBtn) {
      bindFolderBtn.addEventListener("click", async () => {
        try {
          const res = await Sync.bindSyncFolder();
          await refreshAndRender();
          const pulled = res && res.pulledStats ? res.pulledStats.addedTx : 0;
          showToast(pulled > 0 ? `绑定成功，已从文件夹合并 ${pulled} 笔账单！` : "文件夹绑定成功，后续记账将自动保存！");
        } catch (err) {
          if (err && err.name === "AbortError") return;
          showToast(err.message || "绑定文件夹失败", { type: "error" });
        }
      });
    }

    const manualBtn = document.getElementById("btnManualFolderSync");
    if (manualBtn) {
      manualBtn.addEventListener("click", async () => {
        try {
          const res = await Sync.syncWithFolder({ requestPermission: true });
          await refreshAndRender();
          if (!res.skipped) showToast("文件夹同步完成！");
        } catch (err) {
          showToast(err.message || "同步失败", { type: "error" });
        }
      });
    }

    const unbindBtn = document.getElementById("btnUnbindFolder");
    if (unbindBtn) {
      unbindBtn.addEventListener("click", async () => {
        await Sync.unbindSyncFolder();
        await refreshAndRender();
        showToast("已取消文件夹绑定");
      });
    }

    document.getElementById("btnExportVaultPkg").addEventListener("click", async () => {
      const info = await Sync.exportVaultFile();
      renderShellMeta();
      showToast(info.nativeShared ? "正在调起系统分享面板..." : `已导出备份包 (${U.formatBytes(info.size)}，含 ${info.attCount} 张图片)`);
    });

    const vaultInput = document.getElementById("vaultFileInput");
    const dropZone = document.getElementById("vaultPackageDropZone");
    dropZone.addEventListener("click", () => vaultInput.click());
    vaultInput.addEventListener("change", (e) => {
      if (e.target.files[0]) handleIncomingVaultFile(e.target.files[0]);
      e.target.value = "";
    });

    document.getElementById("btnExportAllCSV").addEventListener("click", () => {
      const res = Sync.exportCSV(snap.transactions, snap);
      showToast(`已导出全量 ${res.count} 笔账单 CSV 报表`);
    });

    const csvInput = document.getElementById("csvFileInput");
    document.getElementById("btnTriggerCSVImport").addEventListener("click", () => csvInput.click());
    csvInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const res = await Sync.importCSVText(text);
        await refreshAndRender();
        showToast(`成功从 CSV 导入 ${res.importedCount} 笔账单！`);
      } catch (err) {
        showToast(err.message || "CSV 导入失败", { type: "error" });
      }
    });
  }

  // =========================================================================
  // Package Import & Conflict-Aware Incremental Merge Modal
  // =========================================================================
  async function handleIncomingVaultFile(file) {
    try {
      const text = await file.text();
      const pkg = JSON.parse(text);
      const plan = await Sync.analyzeMerge(pkg, { detectConflicts: true });
      const choices = {};
      for (const c of plan.txConflicts) choices[c.id] = c.recommended;
      state.pendingMerge = { pkg, plan, choices, fileName: file.name };
      openMergeModal();
    } catch (err) {
      showToast("解析同步包失败：" + (err.message || "文件格式错误"), { type: "error" });
    }
  }

  function openMergeModal() {
    const pm = state.pendingMerge;
    if (!pm) return;
    const { plan, choices, fileName } = pm;
    const modal = document.getElementById("mergeModal");
    const body = document.getElementById("mergeModalBody");

    const conflictsHtml = plan.txConflicts.length
      ? `
        <div style="margin-top:14px">
          <div style="font-weight:800;font-size:13.5px;color:var(--warning-color);margin-bottom:8px">
            ⚡ 发现 ${plan.txConflicts.length} 笔账单在两台设备上都被修改过，请选择要保留的内容：
          </div>
          ${plan.txConflicts
            .map((c) => {
              const lDel = c.local.deletedAt ? " [已删除]" : "";
              const rDel = c.remote.deletedAt ? " [已删除]" : "";
              return `
                <div class="conflict-card" data-conflict-id="${U.escapeHtml(c.id)}">
                  <div style="font-size:12px;font-weight:700;color:var(--text-muted)">账单日期：${U.escapeHtml(c.local.date || c.remote.date)}</div>
                  <div class="conflict-sides">
                    <div class="conflict-option ${choices[c.id] === "local" ? "chosen" : ""}" data-pick-side="local" data-cid="${U.escapeHtml(c.id)}">
                      <div style="font-weight:700;font-size:12.5px">保留当前设备内容 ${choices[c.id] === "local" ? "✓" : ""}</div>
                      <div>${U.escapeHtml(c.local.title || "无标题")}${lDel} · <strong class="num">${U.formatCurrency(c.local.amount)}</strong></div>
                      <div style="font-size:11px;color:var(--text-muted)">修改于 ${(c.local.updatedAt || "").slice(0, 19).replace("T", " ")}</div>
                    </div>
                    <div class="conflict-option ${choices[c.id] === "remote" ? "chosen" : ""}" data-pick-side="remote" data-cid="${U.escapeHtml(c.id)}">
                      <div style="font-weight:700;font-size:12.5px">使用备份包中的内容 ${choices[c.id] === "remote" ? "✓" : ""}</div>
                      <div>${U.escapeHtml(c.remote.title || "无标题")}${rDel} · <strong class="num">${U.formatCurrency(c.remote.amount)}</strong></div>
                      <div style="font-size:11px;color:var(--text-muted)">修改于 ${(c.remote.updatedAt || "").slice(0, 19).replace("T", " ")}</div>
                    </div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      `
      : `<div style="padding:12px;border-radius:12px;background:var(--income-soft);color:var(--income-color);font-weight:600;font-size:13px;margin-top:12px">
          ✓ 没有发现冲突记录，可以直接放心合并！
        </div>`;

    body.innerHTML = `
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:14px;word-break:break-all">
        备份文件：<strong>${U.escapeHtml(fileName)}</strong> · 导出时间：${U.escapeHtml((plan.exportedAt || "").slice(0, 19).replace("T", " "))}
      </div>
      <div class="merge-stats-grid">
        <div style="padding:12px;border-radius:12px;background:var(--bg-subtle)">
          <div style="font-size:20px;font-weight:800;color:var(--income-color)" class="num">+${plan.txToAdd.length}</div>
          <div style="font-size:12px;color:var(--text-muted)">新增账单</div>
        </div>
        <div style="padding:12px;border-radius:12px;background:var(--bg-subtle)">
          <div style="font-size:20px;font-weight:800;color:var(--brand-500)" class="num">+${plan.attToAdd.length}</div>
          <div style="font-size:12px;color:var(--text-muted)">新增图片</div>
        </div>
        <div style="padding:12px;border-radius:12px;background:var(--bg-subtle)">
          <div style="font-size:20px;font-weight:800;color:var(--warning-color)" class="num">${plan.txConflicts.length}</div>
          <div style="font-size:12px;color:var(--text-muted)">修改冲突</div>
        </div>
        <div style="padding:12px;border-radius:12px;background:var(--bg-subtle)">
          <div style="font-size:20px;font-weight:800;color:var(--text-muted)" class="num">${plan.txUnchanged}</div>
          <div style="font-size:12px;color:var(--text-muted)">已有跳过</div>
        </div>
      </div>
      ${conflictsHtml}
      <div class="merge-footer-actions">
        <button class="btn btn-danger-soft" id="btnMergeOverwrite">完全覆盖本机数据</button>
        <div style="display:flex;gap:10px;flex:1;justify-content:flex-end">
          <button class="btn btn-glass" data-close-modal="mergeModal">取消</button>
          <button class="btn btn-primary" id="btnConfirmIncrementalMerge">${U.icon("check", 15)} 确认合并数据</button>
        </div>
      </div>
    `;

    body.querySelectorAll("[data-pick-side]").forEach((opt) => {
      opt.addEventListener("click", () => {
        choices[opt.dataset.cid] = opt.dataset.pickSide;
        openMergeModal();
      });
    });

    document.getElementById("btnConfirmIncrementalMerge").addEventListener("click", async () => {
      const stats = await Sync.applyMergePlan(plan, choices);
      modal.classList.remove("open");
      state.pendingMerge = null;
      await refreshAndRender();
      showToast(`合并成功：新增 ${stats.addedTx} 笔账单、更新 ${stats.updatedTx} 笔、新增 ${stats.addedAtt} 张图片！`);
    });

    document.getElementById("btnMergeOverwrite").addEventListener("click", async () => {
      if (!confirm("确定要用这个备份包完全替换本机现有的所有账单和图片吗？未导出的本机修改将会被覆盖。")) return;
      await Sync.overwriteVaultWithPackage(pm.pkg);
      modal.classList.remove("open");
      state.pendingMerge = null;
      await refreshAndRender();
      showToast("已按备份包恢复全部数据！");
    });

    modal.classList.add("open");
  }

  // =========================================================================
  // Quick Entry & Edit Transaction Modal (Calculator + Multi-Photo Paste/Drop)
  // =========================================================================
  function openTxModal(prefill = {}) {
    const snap = state.snapshot;
    const modal = document.getElementById("txModal");
    let editing = null;
    if (prefill.editId) {
      editing = snap.transactions.find((t) => t.id === prefill.editId) || null;
    }

    state.editingTxId = editing ? editing.id : null;
    const txType = editing ? editing.type : prefill.type || "expense";
    const defaultCats = snap.categories.filter((c) => c.type === (txType === "income" ? "income" : "expense"));
    const selectedCatId = editing
      ? editing.categoryId
      : prefill.categoryId || (defaultCats[0] ? defaultCats[0].id : "cat_food");

    state.modalTxAttachments = editing
      ? (editing.attachmentIds || []).map((id) => snap.attMap[id]).filter(Boolean)
      : prefill.attachments
      ? [...prefill.attachments]
      : [];

    document.getElementById("txModalTitle").textContent = editing ? "编辑账单记录" : "记一笔账单";
    document.getElementById("txExprInput").value = editing ? String(editing.amount) : prefill.amount ? String(prefill.amount) : "";
    document.getElementById("txCalcHint").textContent = "支持直接输入算式，如 35.5 + 16 - 4";
    document.getElementById("txDateInput").value = editing ? editing.date : prefill.date || U.getTodayStr();
    document.getElementById("txTimeInput").value = editing ? editing.time || U.getNowTimeStr() : U.getNowTimeStr();
    document.getElementById("txTitleInput").value = editing ? editing.title || "" : prefill.title || "";
    document.getElementById("txTagsInput").value = editing ? (editing.tags || []).join(" ") : prefill.tags ? prefill.tags.join(" ") : "";
    document.getElementById("txNoteInput").value = editing ? editing.note || "" : prefill.note || "";

    // Populate account dropdowns
    const accOpts = snap.accounts
      .map((a) => `<option value="${U.escapeHtml(a.id)}">${U.escapeHtml(a.name)} (${U.formatCurrency(a.currentBalance)})</option>`)
      .join("");
    const accSel = document.getElementById("txAccountSelect");
    const toAccSel = document.getElementById("txToAccountSelect");
    accSel.innerHTML = accOpts;
    toAccSel.innerHTML = accOpts;

    if (editing && editing.accountId) accSel.value = editing.accountId;
    else if (prefill.accountId) accSel.value = prefill.accountId;

    if (editing && editing.toAccountId) toAccSel.value = editing.toAccountId;
    else if (snap.accounts[1]) toAccSel.value = snap.accounts[1].id;

    setTxModalType(txType, selectedCatId);
    renderModalAttachmentPreviews();

    const ocrBanner = document.getElementById("txOcrBanner");
    if (ocrBanner) {
      if (prefill.ocrBannerText) {
        ocrBanner.style.display = "block";
        ocrBanner.className = "ocr-autofill-banner" + (prefill.isDuplicate ? " dup-warn" : "");
        ocrBanner.textContent = prefill.ocrBannerText;
      } else {
        ocrBanner.style.display = "none";
        ocrBanner.textContent = "";
      }
    }

    modal.classList.add("open");
    if (!FlowLedger.mobile || !FlowLedger.mobile.isMobileViewport()) {
      setTimeout(() => document.getElementById("txExprInput").focus(), 60);
    }
  }

  function setTxModalType(type, preferredCatId) {
    const modal = document.getElementById("txModal");
    modal.dataset.txType = type;

    modal.querySelectorAll(".type-tabs button").forEach((b) => {
      b.classList.toggle("active", b.dataset.type === type);
    });

    const catWrap = document.getElementById("txCategorySection");
    const toAccField = document.getElementById("txToAccountField");
    const fromAccLabel = document.getElementById("txFromAccountLabel");

    if (type === "transfer") {
      catWrap.style.display = "none";
      toAccField.style.display = "flex";
      fromAccLabel.textContent = "转出账户";
    } else {
      catWrap.style.display = "block";
      toAccField.style.display = "none";
      fromAccLabel.textContent = type === "income" ? "收款账户" : "支付账户";

      const cats = state.snapshot.categories.filter((c) => c.type === type);
      const activeId = cats.some((c) => c.id === preferredCatId) ? preferredCatId : cats[0] ? cats[0].id : "";
      modal.dataset.selectedCat = activeId;

      const grid = document.getElementById("txCategoryGrid");
      grid.innerHTML =
        cats
          .map(
            (c) => `
          <button type="button" class="cat-pick-item ${c.id === activeId ? "selected" : ""}" data-pick-cat="${U.escapeHtml(c.id)}">
            <span class="cat-pick-icon" style="background:${c.color}1f;color:${c.color}">${U.icon(c.icon, 18)}</span>
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%">${U.escapeHtml(c.name)}</span>
          </button>
        `
          )
          .join("") +
        `<button type="button" class="cat-pick-item" id="btnInlineAddCat">
          <span class="cat-pick-icon" style="background:var(--bg-card);color:var(--text-muted)">${U.icon("plus", 18)}</span>
          <span>新增分类</span>
        </button>`;

      grid.querySelectorAll("[data-pick-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          modal.dataset.selectedCat = btn.dataset.pickCat;
          grid.querySelectorAll("[data-pick-cat]").forEach((el) => el.classList.toggle("selected", el === btn));
        });
      });

      const addCatBtn = document.getElementById("btnInlineAddCat");
      if (addCatBtn) addCatBtn.addEventListener("click", openCategoryModal);
    }
  }

  function renderModalAttachmentPreviews() {
    const box = document.getElementById("txUploadPreviewList");
    if (!box) return;
    box.innerHTML = state.modalTxAttachments
      .map(
        (att, idx) => `
        <div class="upload-preview-item" title="${U.escapeHtml(att.fileName)} (${U.formatBytes(att.size)})">
          <img src="${att.thumbDataUrl || att.dataUrl}" alt="preview" data-preview-idx="${idx}" style="cursor:zoom-in" />
          <button type="button" class="upload-remove-btn" data-remove-att="${idx}">×</button>
        </div>
      `
      )
      .join("");

    box.querySelectorAll("[data-remove-att]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.modalTxAttachments.splice(Number(btn.dataset.removeAtt), 1);
        renderModalAttachmentPreviews();
      });
    });
    box.querySelectorAll("[data-preview-idx]").forEach((img) => {
      img.addEventListener("click", () => {
        const att = state.modalTxAttachments[Number(img.dataset.previewIdx)];
        if (att) openLightbox(att.id, null, att);
      });
    });
  }

  async function attachImageFilesToModal(fileList, opts = {}) {
    const keepHD = document.getElementById("txKeepHDCheck").checked;
    let added = 0;
    let firstNewAtt = null;
    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith("image/")) continue;
      try {
        const rec = await DB.processAndSaveImage(file, { keepHD });
        if (!firstNewAtt) firstNewAtt = rec;
        if (!state.modalTxAttachments.some((a) => a.id === rec.id)) {
          state.modalTxAttachments.push(rec);
          added++;
        }
      } catch (err) {
        showToast(err.message || "图片处理失败", { type: "error" });
      }
    }
    if (added > 0) {
      renderModalAttachmentPreviews();
    }

    // Auto-run offline OCR inside txModal if user requested it OR if amount is currently empty on Android!
    const exprVal = document.getElementById("txExprInput").value.trim();
    const shouldAutoOcr =
      firstNewAtt &&
      (opts.forceOcr || (!exprVal && FlowLedger.mobile && FlowLedger.mobile.isOfflineOcrSupported()));

    if (shouldAutoOcr) {
      await fillOpenTxModalFromAttachment(firstNewAtt);
    } else if (added > 0) {
      showToast(`已添加 ${added} 张图片`);
    }
  }

  async function fillOpenTxModalFromAttachment(att) {
    if (!FlowLedger.mobile || !FlowLedger.mobile.isOfflineOcrSupported()) {
      showToast("截图自动识别功能需在 DreamSS记账 手机 App 内使用", { type: "error" });
      return;
    }
    const banner = document.getElementById("txOcrBanner");
    if (banner) {
      banner.style.display = "block";
      banner.className = "ocr-autofill-banner";
      banner.textContent = "⚡ 正在本地离线识别截图文字...";
    }
    try {
      const ocrRes = await FlowLedger.mobile.runOfflineOcr(att.dataUrl);
      const draft = FlowLedger.ocr.parsePaymentScreenshot(ocrRes, state.snapshot);

      setTxModalType(draft.type, draft.categoryId);
      if (draft.amount > 0) {
        const exprInp = document.getElementById("txExprInput");
        exprInp.value = String(draft.amount);
        exprInp.dispatchEvent(new Event("input"));
      }
      if (draft.accountId) document.getElementById("txAccountSelect").value = draft.accountId;
      if (draft.date) document.getElementById("txDateInput").value = draft.date;
      if (draft.time) document.getElementById("txTimeInput").value = draft.time;
      if (draft.title) document.getElementById("txTitleInput").value = draft.title;
      if (draft.note) document.getElementById("txNoteInput").value = draft.note;
      if (draft.tags && draft.tags.length) {
        document.getElementById("txTagsInput").value = draft.tags.join(" ");
      }

      if (banner) {
        if (draft.isDuplicate) {
          banner.className = "ocr-autofill-banner dup-warn";
          banner.textContent = `⚠️ 识图完成，但检测到疑似重复账单：${draft.duplicateReason}，请核对避免重记！`;
        } else if (draft.amount > 0) {
          banner.className = "ocr-autofill-banner";
          banner.textContent = `✨ 已离线识别「${draft.title}」¥${draft.amount.toFixed(2)}，核对无误点击保存即可！`;
        } else {
          banner.className = "ocr-autofill-banner dup-warn";
          banner.textContent = "已提取部分文字，未能确定主金额，请手动补充金额。";
        }
      }
    } catch (err) {
      if (banner) {
        banner.className = "ocr-autofill-banner dup-warn";
        banner.textContent = "识图提示：" + (err.message || "识别失败");
      }
    }
  }

  // =========================================================================
  // Single & Multi-Screenshot Smart OCR Entry + Android System Share Receiver
  // =========================================================================
  async function handleSmartOcrFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type && f.type.startsWith("image/"));
    if (!files.length) return;

    if (!FlowLedger.mobile || !FlowLedger.mobile.isOfflineOcrSupported()) {
      showToast("自动识图功能内置于手机 App 中，电脑端已为您将截图添加为账单图片");
      openTxModal();
      await attachImageFilesToModal(files);
      return;
    }

    const savedAtts = [];
    for (const f of files) {
      const att = await DB.processAndSaveImage(f, { keepHD: false });
      savedAtts.push(att);
    }
    await runOcrWorkflowOnAttachments(savedAtts);
  }

  async function processSharedDataUrls(sharedItems) {
    if (!sharedItems || !sharedItems.length) return;
    if (!state.snapshot) state.snapshot = await DB.loadSnapshot();
    const savedAtts = [];
    for (const it of sharedItems) {
      const att = await DB.saveDataUrlAttachment(it.dataUrl, it.fileName || "分享支付截图.jpg");
      savedAtts.push(att);
    }
    await runOcrWorkflowOnAttachments(savedAtts);
  }

  async function runOcrWorkflowOnAttachments(atts) {
    if (!atts.length) return;
    // Refresh snapshot so duplicate check & historical merchant learning are 100% up-to-date
    state.snapshot = await DB.loadSnapshot();

    // Case 1: Single Payment Screenshot -> Directly pop open pre-filled Quick Entry Modal!
    if (atts.length === 1) {
      const att = atts[0];
      showToast("⚡ 正在本地离线识别支付截图...", { duration: 1600 });
      try {
        const ocrRes = await FlowLedger.mobile.runOfflineOcr(att.dataUrl);
        const draft = FlowLedger.ocr.parsePaymentScreenshot(ocrRes, state.snapshot);
        const bannerMsg = draft.isDuplicate
          ? `⚠️ 疑似重复入账（${draft.duplicateReason}），请仔细核对！`
          : draft.amount > 0
          ? `✨ 已从截图自动提取：${draft.title} · ¥${draft.amount.toFixed(2)}`
          : "已提取截图部分字段，请确认金额后保存";

        openTxModal({
          type: draft.type,
          amount: draft.amount > 0 ? draft.amount : "",
          categoryId: draft.categoryId,
          accountId: draft.accountId,
          date: draft.date,
          time: draft.time,
          title: draft.title,
          note: draft.note,
          tags: draft.tags,
          attachments: [att],
          ocrBannerText: bannerMsg,
          isDuplicate: draft.isDuplicate
        });
      } catch (err) {
        openTxModal({ attachments: [att] });
        showToast(err.message || "未能自动识别文字，请手动填写", { type: "error" });
      }
      return;
    }

    // Case 2: 2+ Screenshots -> Open Batch Recognition Review Workbench!
    const modal = document.getElementById("batchOcrModal");
    const progWrap = document.getElementById("batchOcrProgressWrap");
    const progText = document.getElementById("batchOcrProgressText");
    const progPct = document.getElementById("batchOcrProgressPct");
    const progBar = document.getElementById("batchOcrProgressBar");

    state.batchOcrItems = [];
    renderBatchOcrList();
    progWrap.style.display = "block";
    modal.classList.add("open");

    for (let i = 0; i < atts.length; i++) {
      const att = atts[i];
      const pct = Math.round(((i + 1) / atts.length) * 100);
      progText.textContent = `正在离线识别第 ${i + 1} / ${atts.length} 张支付截图...`;
      progPct.textContent = pct + "%";
      progBar.style.width = pct + "%";

      let draft;
      try {
        const ocrRes = await FlowLedger.mobile.runOfflineOcr(att.dataUrl);
        draft = FlowLedger.ocr.parsePaymentScreenshot(ocrRes, state.snapshot);
      } catch (_) {
        draft = {
          type: "expense",
          amount: 0,
          categoryId: "cat_food",
          accountId: state.snapshot.accounts[0] ? state.snapshot.accounts[0].id : "",
          date: U.getTodayStr(),
          time: U.getNowTimeStr(),
          title: "待补充金额截图",
          note: "",
          tags: ["批量识图"],
          platform: "generic",
          isDuplicate: false,
          duplicateReason: ""
        };
      }

      state.batchOcrItems.push({
        checked: !draft.isDuplicate && draft.amount > 0,
        att,
        draft
      });
      renderBatchOcrList();
    }

    progText.textContent = `✓ 已完成全部 ${atts.length} 张截图离线识别，请核对后一键入账`;
    setTimeout(() => {
      progWrap.style.display = "none";
    }, 1200);
  }

  function updateBatchOcrSummary() {
    const selected = state.batchOcrItems.filter((it) => it.checked && Number(it.draft.amount) > 0);
    let expSum = 0;
    let incSum = 0;
    for (const it of selected) {
      if (it.draft.type === "income") incSum = U.roundCents(incSum + Number(it.draft.amount));
      else expSum = U.roundCents(expSum + Number(it.draft.amount));
    }
    const summaryEl = document.getElementById("batchOcrSummaryText");
    if (summaryEl) {
      summaryEl.innerHTML = `已勾选 <strong>${selected.length}</strong> / ${state.batchOcrItems.length} 笔 · 支 <span class="num" style="color:var(--expense-color)">${U.formatCurrency(expSum)}</span>${
        incSum > 0 ? ` · 收 <span class="num" style="color:var(--income-color)">${U.formatCurrency(incSum)}</span>` : ""
      }`;
    }
    const btn = document.getElementById("btnConfirmBatchOcr");
    if (btn) btn.textContent = `✓ 一键入账 (${selected.length}笔)`;
  }

  function renderBatchOcrList() {
    const listEl = document.getElementById("batchOcrList");
    if (!listEl) return;
    const snap = state.snapshot;

    if (!state.batchOcrItems.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding:28px 10px"><span>正在准备截图队列...</span></div>`;
      updateBatchOcrSummary();
      return;
    }

    const accOptionsHtml = (selectedAccId) =>
      snap.accounts
        .map((a) => `<option value="${U.escapeHtml(a.id)}" ${a.id === selectedAccId ? "selected" : ""}>${U.escapeHtml(a.name)}</option>`)
        .join("");

    const catOptionsHtml = (type, selectedCatId) =>
      snap.categories
        .filter((c) => c.type === type)
        .map((c) => `<option value="${U.escapeHtml(c.id)}" ${c.id === selectedCatId ? "selected" : ""}>${U.escapeHtml(c.name)}</option>`)
        .join("");

    listEl.innerHTML = state.batchOcrItems
      .map((item, idx) => {
        const d = item.draft;
        const platLabel = d.platform === "wechat" ? "微信" : d.platform === "alipay" ? "支付宝" : "识图";
        const platColor = d.platform === "wechat" ? "var(--income-color)" : d.platform === "alipay" ? "var(--transfer-color)" : "var(--brand-500)";

        return `
          <div class="batch-ocr-card ${!item.checked ? "unchecked" : ""} ${d.isDuplicate ? "dup" : ""}" data-bidx="${idx}">
            <div class="batch-ocr-head">
              <input type="checkbox" data-b-field="checked" data-bidx="${idx}" ${item.checked ? "checked" : ""} style="width:18px;height:18px;cursor:pointer" />
              <img class="batch-ocr-thumb" src="${item.att.thumbDataUrl || item.att.dataUrl}" alt="凭证" data-b-zoom="${idx}" />
              <span class="tx-tag" style="background:var(--bg-card);color:${platColor};border:1px solid var(--border-subtle)">${platLabel}</span>
              <button type="button" class="btn btn-sm ${d.type === "income" ? "btn-soft" : "btn-danger-soft"}" data-b-toggle-type="${idx}" style="padding:4px 9px">
                ${d.type === "income" ? "收入 +" : "支出 −"}
              </button>
              <div style="margin-left:auto;display:flex;align-items:center;gap:4px">
                <span style="font-weight:800;color:var(--text-muted)">¥</span>
                <input type="number" step="0.01" min="0" class="form-input num" data-b-field="amount" data-bidx="${idx}"
                  value="${d.amount > 0 ? d.amount : ""}" placeholder="金额"
                  style="width:98px;padding:6px 8px;font-weight:800;text-align:right" />
              </div>
            </div>
            ${
              d.isDuplicate
                ? `<div style="font-size:11.5px;color:var(--warning-color);font-weight:700">⚠️ 疑似重复（已自动取消勾选）：${U.escapeHtml(d.duplicateReason)}</div>`
                : ""
            }
            <div class="batch-ocr-grid">
              <input type="text" class="form-input" data-b-field="title" data-bidx="${idx}" value="${U.escapeHtml(d.title)}" placeholder="商户 / 摘要" />
              <select class="form-select" data-b-field="categoryId" data-bidx="${idx}">${catOptionsHtml(d.type, d.categoryId)}</select>
              <select class="form-select" data-b-field="accountId" data-bidx="${idx}">${accOptionsHtml(d.accountId)}</select>
              <input type="date" class="form-input" data-b-field="date" data-bidx="${idx}" value="${U.escapeHtml(d.date)}" />
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-b-zoom]").forEach((img) => {
      img.addEventListener("click", () => {
        const it = state.batchOcrItems[Number(img.dataset.bZoom)];
        if (it) openLightbox(it.att.id, null, it.att);
      });
    });

    listEl.querySelectorAll("[data-b-toggle-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.bToggleType);
        const it = state.batchOcrItems[idx];
        if (!it) return;
        it.draft.type = it.draft.type === "income" ? "expense" : "income";
        const firstCat = snap.categories.find((c) => c.type === it.draft.type);
        if (firstCat) it.draft.categoryId = firstCat.id;
        renderBatchOcrList();
      });
    });

    listEl.querySelectorAll("[data-b-field]").forEach((el) => {
      const handler = () => {
        const idx = Number(el.dataset.bidx);
        const field = el.dataset.bField;
        const it = state.batchOcrItems[idx];
        if (!it) return;
        if (field === "checked") {
          it.checked = el.checked;
          el.closest(".batch-ocr-card").classList.toggle("unchecked", !it.checked);
        } else if (field === "amount") {
          it.draft.amount = U.roundCents(Math.abs(Number(el.value) || 0));
          if (it.draft.amount > 0 && !it.draft.isDuplicate && !it.checked) {
            it.checked = true;
            const cb = el.closest(".batch-ocr-card").querySelector('[data-b-field="checked"]');
            if (cb) cb.checked = true;
            el.closest(".batch-ocr-card").classList.remove("unchecked");
          }
        } else {
          it.draft[field] = el.value;
        }
        updateBatchOcrSummary();
      };
      el.addEventListener(el.type === "text" || el.type === "number" ? "input" : "change", handler);
    });

    updateBatchOcrSummary();
  }

  async function confirmBatchOcrSave() {
    const validItems = state.batchOcrItems.filter((it) => it.checked && Number(it.draft.amount) > 0);
    if (!validItems.length) {
      showToast("请至少勾选一笔金额大于 0 的账单", { type: "error" });
      return;
    }
    for (const it of validItems) {
      const d = it.draft;
      await DB.saveTransaction({
        type: d.type,
        amount: d.amount,
        categoryId: d.categoryId,
        accountId: d.accountId,
        date: d.date || U.getTodayStr(),
        time: d.time || U.getNowTimeStr(),
        title: d.title,
        note: d.note || "",
        tags: d.tags || ["批量识图"],
        attachmentIds: [it.att.id]
      });
    }
    document.getElementById("batchOcrModal").classList.remove("open");
    state.batchOcrItems = [];
    await refreshAndRender();
    showToast(`🎉 成功批量入账 ${validItems.length} 笔截图账单！`);
  }

  async function submitTxForm(e) {
    e.preventDefault();
    const modal = document.getElementById("txModal");
    const type = modal.dataset.txType || "expense";
    const expr = document.getElementById("txExprInput").value;
    const calc = U.evalMathExpr(expr);

    if (!calc.valid || calc.value <= 0) {
      showToast("请输入大于 0 的有效金额或算式", { type: "error" });
      document.getElementById("txExprInput").focus();
      return;
    }

    const accountId = document.getElementById("txAccountSelect").value;
    const toAccountId = document.getElementById("txToAccountSelect").value;
    if (type === "transfer" && accountId === toAccountId) {
      showToast("转出账户与转入账户不能相同", { type: "error" });
      return;
    }

    const rawTags = document.getElementById("txTagsInput").value;
    const tags = rawTags
      .split(/[\s,，;#]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    await DB.saveTransaction({
      id: state.editingTxId,
      type,
      amount: calc.value,
      categoryId: type === "transfer" ? "cat_transfer" : modal.dataset.selectedCat,
      accountId,
      toAccountId: type === "transfer" ? toAccountId : null,
      date: document.getElementById("txDateInput").value || U.getTodayStr(),
      time: document.getElementById("txTimeInput").value || U.getNowTimeStr(),
      title: document.getElementById("txTitleInput").value,
      note: document.getElementById("txNoteInput").value,
      tags,
      attachmentIds: state.modalTxAttachments.map((a) => a.id)
    });

    modal.classList.remove("open");
    await refreshAndRender();
    showToast(state.editingTxId ? "账单修改已保存" : `记账成功：${U.formatCurrency(calc.value)}`);
  }

  // =========================================================================
  // Budget, Account & Category Modals
  // =========================================================================
  function openBudgetModal() {
    const snap = state.snapshot;
    const curBudget = getActiveBudget(state.month);
    const modal = document.getElementById("budgetModal");
    const expCats = snap.categories.filter((c) => c.type === "expense");

    document.getElementById("budgetTotalInput").value = curBudget.totalBudget || "";
    const listBox = document.getElementById("budgetCatList");
    listBox.innerHTML = expCats
      .map(
        (c) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:10px;background:var(--bg-subtle)">
          <span style="display:flex;align-items:center;gap:8px;font-weight:600">
            <span style="color:${c.color}">${U.icon(c.icon, 16)}</span>${U.escapeHtml(c.name)}
          </span>
          <input type="number" step="10" min="0" class="form-input" data-bud-cat="${U.escapeHtml(c.id)}"
            placeholder="不限" value="${curBudget.categoryBudgets && curBudget.categoryBudgets[c.id] ? curBudget.categoryBudgets[c.id] : ""}"
            style="width:130px;padding:6px 10px;text-align:right" />
        </div>
      `
      )
      .join("");

    modal.classList.add("open");
  }

  function openAccountModal(accId) {
    const modal = document.getElementById("accountModal");
    const acc = accId ? state.snapshot.accMap[accId] : null;
    modal.dataset.editAccId = acc ? acc.id : "";
    document.getElementById("accModalHeading").textContent = acc ? "编辑资金账户" : "新增资金账户";
    document.getElementById("accNameInput").value = acc ? acc.name : "";
    document.getElementById("accTypeSelect").value = acc ? acc.type : "debit";
    document.getElementById("accInitBalInput").value = acc ? acc.initialBalance : 0;
    document.getElementById("accCreditLimitInput").value = acc ? acc.creditLimit || 0 : 0;
    document.getElementById("accColorInput").value = acc ? acc.color : "#6366f1";
    document.getElementById("accNetWorthCheck").checked = acc ? acc.includeInNetWorth !== false : true;
    document.getElementById("accNoteInput").value = acc ? acc.note || "" : "";
    const delBtn = document.getElementById("btnDeleteAccount");
    delBtn.style.display = acc ? "inline-flex" : "none";
    modal.classList.add("open");
  }

  function openCategoryModal() {
    document.getElementById("catNameInput").value = "";
    document.getElementById("categoryModal").classList.add("open");
  }

  // =========================================================================
  // Native-App Gesture Lightbox (Single-Tap Close, Double-Tap Focal Zoom,
  // Two-Finger Pinch Zoom, 1-Finger / Mouse Pan, Pull-Down Dismiss & Rotate)
  // =========================================================================
  let lbHintTimer = null;

  function clampLightboxPan() {
    const lbState = state.lightbox;
    if (lbState.zoom <= 1.01) {
      lbState.zoom = 1;
      lbState.panX = 0;
      lbState.panY = 0;
      return;
    }
    const stage = document.getElementById("lightboxStage");
    const img = document.getElementById("lightboxImg");
    const baseW = (img && img.offsetWidth) || 320;
    const baseH = (img && img.offsetHeight) || 420;
    const stageW = (stage && stage.clientWidth) || 360;
    const stageH = (stage && stage.clientHeight) || 640;
    const rotSwap = lbState.rotate % 180 !== 0;
    const effW = (rotSwap ? baseH : baseW) * lbState.zoom;
    const effH = (rotSwap ? baseW : baseH) * lbState.zoom;
    const maxX = Math.max(40, (effW - stageW * 0.55) / 2);
    const maxY = Math.max(40, (effH - stageH * 0.55) / 2);
    lbState.panX = Math.max(-maxX, Math.min(maxX, lbState.panX));
    lbState.panY = Math.max(-maxY, Math.min(maxY, lbState.panY));
  }

  function applyLightboxTransform(instant = false) {
    const stage = document.getElementById("lightboxStage");
    const img = document.getElementById("lightboxImg");
    const lb = document.getElementById("lightbox");
    if (!img || !stage) return;

    stage.classList.toggle("no-anim", Boolean(instant));
    stage.classList.toggle("is-zoomed", state.lightbox.zoom > 1.02);
    if (lb) lb.style.backgroundColor = "";

    const { panX, panY, zoom, rotate } = state.lightbox;
    img.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoom}) rotate(${rotate}deg)`;
  }

  function closeLightbox() {
    const lb = document.getElementById("lightbox");
    if (lb) {
      lb.style.backgroundColor = "";
      lb.classList.remove("open");
    }
  }

  function toggleDoubleTapZoom(clientX, clientY) {
    const stage = document.getElementById("lightboxStage");
    const lbState = state.lightbox;
    if (lbState.zoom > 1.08) {
      lbState.zoom = 1;
      lbState.panX = 0;
      lbState.panY = 0;
    } else {
      const targetZoom = 2.4;
      if (stage && Number.isFinite(clientX) && Number.isFinite(clientY)) {
        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        lbState.panX = -(clientX - cx) * (targetZoom - 1) * 0.75;
        lbState.panY = -(clientY - cy) * (targetZoom - 1) * 0.75;
      } else {
        lbState.panX = 0;
        lbState.panY = 0;
      }
      lbState.zoom = targetZoom;
      clampLightboxPan();
    }
    applyLightboxTransform(false);
  }

  function openLightbox(attId, txId, inlineAtt = null) {
    const att = inlineAtt || (state.snapshot && state.snapshot.attMap[attId]);
    if (!att) return;
    state.lightbox = { attId: att.id, txId, zoom: 1, panX: 0, panY: 0, rotate: 0, att };
    const lb = document.getElementById("lightbox");
    const img = document.getElementById("lightboxImg");
    img.src = att.dataUrl;
    applyLightboxTransform(true);

    const tx = txId && state.snapshot ? state.snapshot.transactions.find((t) => t.id === txId) : null;
    document.getElementById("lightboxCaption").textContent = tx
      ? `${tx.date} · ${tx.title || "账单凭证"} (${U.formatCurrency(tx.amount)}) · ${U.formatBytes(att.size)}`
      : `${att.fileName} · ${U.formatBytes(att.size)}`;

    const jumpBtn = document.getElementById("btnLightboxEditTx");
    jumpBtn.style.display = tx ? "inline-flex" : "none";
    lb.classList.add("open");

    const hintEl = document.getElementById("lightboxGestureHint");
    if (hintEl) {
      hintEl.classList.add("visible");
      clearTimeout(lbHintTimer);
      lbHintTimer = setTimeout(() => hintEl.classList.remove("visible"), 2200);
    }
  }

  function bindLightboxGestures() {
    const stage = document.getElementById("lightboxStage");
    const lb = document.getElementById("lightbox");
    if (!stage || !lb) return;

    // Toolbar Buttons
    document.getElementById("btnLightboxZoomIn").addEventListener("click", () => {
      state.lightbox.zoom = Math.min(4, U.roundCents(state.lightbox.zoom + 0.35));
      clampLightboxPan();
      applyLightboxTransform(false);
    });
    document.getElementById("btnLightboxZoomOut").addEventListener("click", () => {
      state.lightbox.zoom = Math.max(1, U.roundCents(state.lightbox.zoom - 0.35));
      clampLightboxPan();
      applyLightboxTransform(false);
    });
    document.getElementById("btnLightboxRotate").addEventListener("click", () => {
      state.lightbox.rotate = (state.lightbox.rotate + 90) % 360;
      clampLightboxPan();
      applyLightboxTransform(false);
    });
    document.getElementById("btnLightboxDownload").addEventListener("click", () => {
      const att = state.lightbox.att;
      if (!att) return;
      const a = document.createElement("a");
      a.href = att.dataUrl;
      a.download = att.fileName || "凭证原图.webp";
      a.click();
    });
    document.getElementById("btnLightboxEditTx").addEventListener("click", () => {
      const txId = state.lightbox.txId;
      closeLightbox();
      if (txId) openTxModal({ editId: txId });
    });
    document.getElementById("btnLightboxClose").addEventListener("click", closeLightbox);

    // Desktop Mouse Wheel Focal Zoom
    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const oldZ = state.lightbox.zoom;
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        const newZ = Math.max(1, Math.min(4.5, U.roundCents(oldZ * factor)));
        if (newZ <= 1.02) {
          state.lightbox.zoom = 1;
          state.lightbox.panX = 0;
          state.lightbox.panY = 0;
        } else {
          const rect = stage.getBoundingClientRect();
          const dx = e.clientX - (rect.left + rect.width / 2);
          const dy = e.clientY - (rect.top + rect.height / 2);
          const ratio = newZ / oldZ;
          state.lightbox.panX = dx - (dx - state.lightbox.panX) * ratio;
          state.lightbox.panY = dy - (dy - state.lightbox.panY) * ratio;
          state.lightbox.zoom = newZ;
          clampLightboxPan();
        }
        applyLightboxTransform(true);
      },
      { passive: false }
    );

    // Unified Touch Gestures: Single-Tap Close, Double-Tap Zoom, 2-Finger Pinch, 1-Finger Pan & Pull-Down Close
    let touchMode = "none"; // 'tap_or_pan' | 'pinch' | 'pull_dismiss'
    let startX = 0;
    let startY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let movedMax = 0;
    let touchStartTime = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pinchMidX = 0;
    let pinchMidY = 0;
    let singleTapTimer = null;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let lastTouchActionAt = 0;

    function touchDist(t1, t2) {
      return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    stage.addEventListener(
      "touchstart",
      (e) => {
        lastTouchActionAt = Date.now();
        if (e.touches.length === 2) {
          clearTimeout(singleTapTimer);
          touchMode = "pinch";
          pinchStartDist = Math.max(10, touchDist(e.touches[0], e.touches[1]));
          pinchStartZoom = state.lightbox.zoom;
          const rect = stage.getBoundingClientRect();
          pinchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - (rect.left + rect.width / 2);
          pinchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - (rect.top + rect.height / 2);
          startPanX = state.lightbox.panX;
          startPanY = state.lightbox.panY;
        } else if (e.touches.length === 1) {
          touchMode = "tap_or_pan";
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          startPanX = state.lightbox.panX;
          startPanY = state.lightbox.panY;
          movedMax = 0;
          touchStartTime = Date.now();
        }
      },
      { passive: true }
    );

    stage.addEventListener(
      "touchmove",
      (e) => {
        lastTouchActionAt = Date.now();
        if (touchMode === "pinch" && e.touches.length >= 2) {
          e.preventDefault();
          const curDist = Math.max(10, touchDist(e.touches[0], e.touches[1]));
          const newZ = Math.max(0.75, Math.min(4.5, pinchStartZoom * (curDist / pinchStartDist)));
          const ratio = newZ / Math.max(0.5, pinchStartZoom);
          state.lightbox.zoom = newZ;
          state.lightbox.panX = pinchMidX - (pinchMidX - startPanX) * ratio;
          state.lightbox.panY = pinchMidY - (pinchMidY - startPanY) * ratio;
          applyLightboxTransform(true);
        } else if ((touchMode === "tap_or_pan" || touchMode === "pull_dismiss") && e.touches.length === 1) {
          const dx = e.touches[0].clientX - startX;
          const dy = e.touches[0].clientY - startY;
          movedMax = Math.max(movedMax, Math.hypot(dx, dy));

          if (state.lightbox.zoom > 1.02) {
            e.preventDefault();
            state.lightbox.panX = startPanX + dx;
            state.lightbox.panY = startPanY + dy;
            clampLightboxPan();
            applyLightboxTransform(true);
          } else if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.2) {
            // WeChat/iOS style vertical pull-down to dismiss!
            e.preventDefault();
            touchMode = "pull_dismiss";
            const progress = Math.min(1, dy / 260);
            const shrink = Math.max(0.68, 1 - progress * 0.28);
            const img = document.getElementById("lightboxImg");
            stage.classList.add("no-anim");
            img.style.transform = `translate3d(${dx * 0.4}px, ${dy}px, 0) scale(${shrink}) rotate(${state.lightbox.rotate}deg)`;
            lb.style.backgroundColor = `rgba(3, 7, 18, ${(0.94 * (1 - progress * 0.65)).toFixed(2)})`;
          }
        }
      },
      { passive: false }
    );

    stage.addEventListener("touchend", (e) => {
      lastTouchActionAt = Date.now();

      if (touchMode === "pinch") {
        if (e.touches.length === 0) {
          touchMode = "none";
          if (state.lightbox.zoom < 1.04) {
            state.lightbox.zoom = 1;
            state.lightbox.panX = 0;
            state.lightbox.panY = 0;
          } else {
            clampLightboxPan();
          }
          applyLightboxTransform(false);
        } else if (e.touches.length === 1) {
          touchMode = "tap_or_pan";
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          startPanX = state.lightbox.panX;
          startPanY = state.lightbox.panY;
          movedMax = 999; // prevent accidental tap after pinch release
        }
        return;
      }

      if (touchMode === "pull_dismiss" && e.touches.length === 0) {
        touchMode = "none";
        const endTouch = e.changedTouches[0];
        const dy = endTouch ? endTouch.clientY - startY : 0;
        if (dy > 105) {
          closeLightbox();
        } else {
          applyLightboxTransform(false);
        }
        return;
      }

      if (touchMode === "tap_or_pan" && e.touches.length === 0) {
        touchMode = "none";
        const elapsed = Date.now() - touchStartTime;
        const ct = e.changedTouches[0];
        if (movedMax < 12 && elapsed < 320 && ct) {
          const now = Date.now();
          if (now - lastTapTime < 280 && Math.hypot(ct.clientX - lastTapX, ct.clientY - lastTapY) < 42) {
            clearTimeout(singleTapTimer);
            lastTapTime = 0;
            toggleDoubleTapZoom(ct.clientX, ct.clientY);
          } else {
            lastTapTime = now;
            lastTapX = ct.clientX;
            lastTapY = ct.clientY;
            const tapX = ct.clientX;
            const tapY = ct.clientY;
            clearTimeout(singleTapTimer);
            singleTapTimer = setTimeout(() => {
              // Single tap anywhere in stage closes lightbox cleanly!
              if (tapX >= 0 && tapY >= 0) closeLightbox();
            }, 250);
          }
        }
      }
    });

    // Desktop Mouse Drag Pan (when zoomed) + Single Click Close / Double Click Zoom
    let mouseDown = false;
    let mStartX = 0;
    let mStartY = 0;
    let mPanX = 0;
    let mPanY = 0;
    let mMoved = 0;
    let mouseClickTimer = null;

    stage.addEventListener("mousedown", (e) => {
      if (Date.now() - lastTouchActionAt < 500 || e.button !== 0) return;
      mouseDown = true;
      mStartX = e.clientX;
      mStartY = e.clientY;
      mPanX = state.lightbox.panX;
      mPanY = state.lightbox.panY;
      mMoved = 0;
      if (state.lightbox.zoom > 1.02) stage.classList.add("is-dragging");
    });

    global.addEventListener("mousemove", (e) => {
      if (!mouseDown) return;
      const dx = e.clientX - mStartX;
      const dy = e.clientY - mStartY;
      mMoved = Math.max(mMoved, Math.hypot(dx, dy));
      if (state.lightbox.zoom > 1.02 && mMoved > 3) {
        state.lightbox.panX = mPanX + dx;
        state.lightbox.panY = mPanY + dy;
        clampLightboxPan();
        applyLightboxTransform(true);
      }
    });

    global.addEventListener("mouseup", (e) => {
      if (!mouseDown) return;
      mouseDown = false;
      stage.classList.remove("is-dragging");
      if (Date.now() - lastTouchActionAt < 500) return;
      if (mMoved < 6 && stage.contains(e.target)) {
        const cx = e.clientX;
        const cy = e.clientY;
        if (mouseClickTimer) {
          clearTimeout(mouseClickTimer);
          mouseClickTimer = null;
          toggleDoubleTapZoom(cx, cy);
        } else {
          mouseClickTimer = setTimeout(() => {
            mouseClickTimer = null;
            closeLightbox();
          }, 230);
        }
      }
    });
  }

  // =========================================================================
  // Global Event Delegation & Lifecycle Init
  // =========================================================================
  function bindGlobalEvents() {
    // Sidebar navigation
    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Mobile sidebar drawer
    document.getElementById("btnMobileMenu").addEventListener("click", () => {
      document.getElementById("sidebar").classList.add("open");
      document.getElementById("sidebarBackdrop").classList.add("open");
    });
    document.getElementById("sidebarBackdrop").addEventListener("click", () => {
      document.getElementById("sidebar").classList.remove("open");
      document.getElementById("sidebarBackdrop").classList.remove("open");
    });

    // Month Switcher
    document.getElementById("btnPrevMonth").addEventListener("click", () => {
      state.month = U.shiftMonth(state.month, -1);
      renderShellMeta();
      renderCurrentView();
    });
    document.getElementById("btnNextMonth").addEventListener("click", () => {
      state.month = U.shiftMonth(state.month, 1);
      renderShellMeta();
      renderCurrentView();
    });
    document.getElementById("currentMonthLabel").addEventListener("click", () => {
      state.month = U.getMonthKey(U.getTodayStr());
      renderShellMeta();
      renderCurrentView();
    });

    // Topbar Search (IME-friendly debounced)
    const topSearch = document.getElementById("globalSearchInput");
    let topComposing = false;
    const triggerTopSearch = U.debounce(() => {
      state.filters.query = topSearch.value;
      state.filters.scope = "all";
      if (state.view !== "transactions") {
        switchView("transactions");
      } else {
        const qInp = document.getElementById("txFilterQuery");
        if (qInp) qInp.value = topSearch.value;
        const box = document.getElementById("txListResultsBox");
        if (box) box.innerHTML = renderTransactionsListResults(getFilteredTransactions());
      }
    }, 100);
    topSearch.addEventListener("compositionstart", () => { topComposing = true; });
    topSearch.addEventListener("compositionend", () => { topComposing = false; triggerTopSearch(); });
    topSearch.addEventListener("input", () => { if (!topComposing) triggerTopSearch(); });

    document.getElementById("btnThemeToggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
      renderCurrentView(); // Repaint canvas charts with new theme variables
    });

    document.getElementById("btnPortableSave").addEventListener("click", async () => {
      const st = Sync.getSyncState();
      try {
        if (st.status === "connected" || st.status === "needs_permission") {
          await Sync.syncWithFolder({ requestPermission: true });
          await refreshAndRender();
          showToast("✓ 所有账单和图片已保存到文件夹，现在可以直接把文件夹打包带走了！");
        } else {
          if (!Sync.isFolderSyncSupported()) {
            switchView("sync");
            showToast("当前浏览器不支持直接写入文件夹，请点击「导出完整备份包 (.flvault)」保存数据");
            return;
          }
          alert("请在接下来的窗口中，选中当前的记账文件夹并点击允许。\n\n绑定一次后，您的账单和图片都会自动存进该文件夹的 data 目录中，方便直接打包整个文件夹迁移到其他电脑！");
          await Sync.bindSyncFolder();
          await refreshAndRender();
          showToast("✓ 文件夹绑定成功！后续记账会自动保存到文件夹内。");
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        showToast(err.message || "保存到文件夹失败", { type: "error" });
      }
    });
    document.getElementById("btnNewTx").addEventListener("click", () => openTxModal());

    // Topbar & Modal Smart Offline OCR Screenshot Buttons
    const topOcrBtn = document.getElementById("btnTopSmartOcr");
    const globalOcrInp = document.getElementById("globalSmartOcrInput");
    if (topOcrBtn && globalOcrInp) {
      topOcrBtn.addEventListener("click", () => globalOcrInp.click());
      globalOcrInp.addEventListener("change", (e) => {
        if (e.target.files && e.target.files.length) handleSmartOcrFiles(e.target.files);
        e.target.value = "";
      });
    }

    const modalOcrBtn = document.getElementById("btnModalSmartOcr");
    const modalOcrInp = document.getElementById("txModalOcrInput");
    if (modalOcrBtn && modalOcrInp) {
      modalOcrBtn.addEventListener("click", () => modalOcrInp.click());
      modalOcrInp.addEventListener("change", (e) => {
        if (e.target.files && e.target.files.length) attachImageFilesToModal(e.target.files, { forceOcr: true });
        e.target.value = "";
      });
    }

    const confirmBatchBtn = document.getElementById("btnConfirmBatchOcr");
    if (confirmBatchBtn) confirmBatchBtn.addEventListener("click", confirmBatchOcrSave);

    // Delegated clicks inside viewContainer (Tx edit/duplicate/delete, Lightbox, Goto view)
    document.getElementById("viewContainer").addEventListener("click", async (e) => {
      const gotoBtn = e.target.closest("[data-goto]");
      if (gotoBtn) {
        switchView(gotoBtn.dataset.goto);
        return;
      }

      const thumb = e.target.closest("[data-lightbox-att]");
      if (thumb) {
        openLightbox(thumb.dataset.lightboxAtt, thumb.dataset.lightboxTx);
        return;
      }

      const actBtn = e.target.closest("[data-act]");
      if (!actBtn) return;
      const id = actBtn.dataset.id;
      const act = actBtn.dataset.act;

      if (act === "edit-tx") {
        openTxModal({ editId: id });
      } else if (act === "dup-tx") {
        const src = state.snapshot.transactions.find((t) => t.id === id);
        if (src) {
          openTxModal({
            type: src.type,
            amount: src.amount,
            categoryId: src.categoryId,
            accountId: src.accountId,
            title: src.title,
            tags: src.tags,
            note: src.note,
            attachments: (src.attachmentIds || []).map((aid) => state.snapshot.attMap[aid]).filter(Boolean)
          });
        }
      } else if (act === "del-tx") {
        await DB.softDeleteTransaction(id);
        await refreshAndRender();
        showToast("已删除该笔账单", {
          actionLabel: "撤销",
          onAction: async () => {
            await DB.restoreTransaction(id);
            await refreshAndRender();
            showToast("账单已恢复");
          }
        });
      }
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.closeModal).classList.remove("open");
      });
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.remove("open");
      });
    });

    // Transaction Modal Internals
    document.querySelectorAll("#txModal .type-tabs button").forEach((btn) => {
      btn.addEventListener("click", () => setTxModalType(btn.dataset.type));
    });

    const exprInput = document.getElementById("txExprInput");
    const calcHint = document.getElementById("txCalcHint");
    exprInput.addEventListener("input", () => {
      const res = U.evalMathExpr(exprInput.value);
      if (!exprInput.value.trim()) {
        calcHint.textContent = "支持直接输入算式，如 35.5 + 16 - 4";
      } else if (res.valid) {
        calcHint.textContent = res.hasOperator ? `算式实时结果 = ${U.formatCurrency(res.value)}` : `金额：${U.formatCurrency(res.value)}`;
      } else {
        calcHint.textContent = "算式尚未输入完整...";
      }
    });

    document.querySelectorAll("[data-calc-op]").forEach((btn) => {
      btn.addEventListener("click", () => {
        exprInput.value += btn.dataset.calcOp;
        exprInput.dispatchEvent(new Event("input"));
        exprInput.focus();
      });
    });

    document.querySelectorAll("[data-quick-tag]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const inp = document.getElementById("txTagsInput");
        const tag = chip.dataset.quickTag;
        if (!inp.value.includes(tag)) {
          inp.value = (inp.value.trim() + " " + tag).trim();
        }
      });
    });

    const txFileInput = document.getElementById("txPhotoInput");
    const txCamInput = document.getElementById("txCameraInput");
    const txDropZone = document.getElementById("txUploadDropZone");
    txDropZone.addEventListener("click", () => txFileInput.click());
    txFileInput.addEventListener("change", (e) => {
      if (e.target.files.length) attachImageFilesToModal(e.target.files);
      e.target.value = "";
    });
    if (txCamInput) {
      txCamInput.addEventListener("change", (e) => {
        if (e.target.files.length) attachImageFilesToModal(e.target.files);
        e.target.value = "";
      });
    }
    txDropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      txDropZone.classList.add("dragover");
    });
    txDropZone.addEventListener("dragleave", () => txDropZone.classList.remove("dragover"));
    txDropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      txDropZone.classList.remove("dragover");
      if (e.dataTransfer.files.length) attachImageFilesToModal(e.dataTransfer.files);
    });

    // Clipboard Paste (Ctrl+V) image directly into open Transaction Modal
    global.addEventListener("paste", (e) => {
      if (!document.getElementById("txModal").classList.contains("open")) return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const files = [];
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        attachImageFilesToModal(files);
      }
    });

    document.getElementById("txForm").addEventListener("submit", submitTxForm);

    // Budget Form Submit
    document.getElementById("budgetForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const total = Number(document.getElementById("budgetTotalInput").value) || 0;
      const catBudgets = {};
      document.querySelectorAll("[data-bud-cat]").forEach((inp) => {
        const v = Number(inp.value);
        if (v > 0) catBudgets[inp.dataset.budCat] = v;
      });
      await DB.saveBudget("default", total, catBudgets);
      await DB.saveBudget(state.month, total, catBudgets);
      document.getElementById("budgetModal").classList.remove("open");
      await refreshAndRender();
      showToast("月度预算配置已更新！");
    });

    // Account Form Submit
    document.getElementById("accountForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const modal = document.getElementById("accountModal");
      const type = document.getElementById("accTypeSelect").value;
      const iconMap = { debit: "bank", ewallet: "smartphone", credit: "card", investment: "trending", cash: "wallet" };
      await DB.saveAccount({
        id: modal.dataset.editAccId || undefined,
        name: document.getElementById("accNameInput").value,
        type,
        icon: iconMap[type] || "wallet",
        color: document.getElementById("accColorInput").value,
        initialBalance: Number(document.getElementById("accInitBalInput").value) || 0,
        creditLimit: Number(document.getElementById("accCreditLimitInput").value) || 0,
        includeInNetWorth: document.getElementById("accNetWorthCheck").checked,
        note: document.getElementById("accNoteInput").value
      });
      modal.classList.remove("open");
      await refreshAndRender();
      showToast("账户信息已保存！");
    });

    document.getElementById("btnDeleteAccount").addEventListener("click", async () => {
      const id = document.getElementById("accountModal").dataset.editAccId;
      if (!id) return;
      if (!confirm("确定要删除这个账户吗？（之前记过的历史账单仍会保留）")) return;
      await DB.softDeleteAccount(id);
      document.getElementById("accountModal").classList.remove("open");
      await refreshAndRender();
      showToast("已删除该账户");
    });

    // Category Form Submit
    document.getElementById("categoryForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const type = document.getElementById("catTypeSelect").value;
      const cat = await DB.saveCategory({
        type,
        name: document.getElementById("catNameInput").value,
        icon: document.getElementById("catIconSelect").value,
        color: document.getElementById("catColorInput").value
      });
      document.getElementById("categoryModal").classList.remove("open");
      await refreshAndRender();
      if (document.getElementById("txModal").classList.contains("open")) {
        setTxModalType(type, cat.id);
      }
      showToast(`已新增自定义分类「${cat.name}」`);
    });

    // Bind Native-Style Touch & Mouse Lightbox Gestures
    bindLightboxGestures();

    // Global Drag & Drop (.flvault backup or receipt image)
    const dropOverlay = document.getElementById("globalDropOverlay");
    let dragDepth = 0;
    global.addEventListener("dragenter", (e) => {
      if (document.getElementById("txModal").classList.contains("open")) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
        dragDepth++;
        dropOverlay.classList.add("active");
      }
    });
    global.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.remove("active");
    });
    global.addEventListener("dragover", (e) => e.preventDefault());
    global.addEventListener("drop", async (e) => {
      if (document.getElementById("txModal").classList.contains("open")) return;
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.remove("active");
      const files = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
      if (!files.length) return;

      const vaultFile = files.find((f) => f.name.endsWith(".flvault") || f.name.endsWith(".json"));
      if (vaultFile) {
        await handleIncomingVaultFile(vaultFile);
        return;
      }
      const csvFile = files.find((f) => f.name.endsWith(".csv"));
      if (csvFile) {
        try {
          const res = await Sync.importCSVText(await csvFile.text());
          await refreshAndRender();
          showToast(`成功拖入导入 ${res.importedCount} 笔 CSV 账单！`);
        } catch (err) {
          showToast(err.message, { type: "error" });
        }
        return;
      }
      const imgFiles = files.filter((f) => f.type.startsWith("image/"));
      if (imgFiles.length) {
        openTxModal();
        await attachImageFilesToModal(imgFiles);
      }
    });

    // Global Keyboard Shortcuts (N = New Bill, / = Search, Esc = Close Modal/Lightbox)
    global.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        document.getElementById("lightbox").classList.remove("open");
        document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
        return;
      }
      if (inInput) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        openTxModal();
      } else if (e.key === "/") {
        e.preventDefault();
        document.getElementById("globalSearchInput").focus();
      }
    });

    // Responsive Chart Resize
    global.addEventListener(
      "resize",
      U.debounce(() => {
        if (state.view === "dashboard" || state.view === "analytics") {
          renderCurrentView();
        }
      }, 220)
    );

    Sync.onSyncStatusChange((st) => renderSidebarSyncCard(st));
  }

  async function bootstrap() {
    applyTheme(state.theme);
    bindGlobalEvents();
    await DB.ensureInitialized();
    await refreshAndRender();
    await Sync.initFolderSyncState();
    await refreshAndRender();

    if (await DB.getMeta("portableAutoLoaded", false)) {
      await DB.setMeta("portableAutoLoaded", false);
      showToast("✨ 已从当前文件夹自动加载全部账单与图片！");
    }
    if (await DB.getMeta("restoredFromPhoneNative", false)) {
      await DB.setMeta("restoredFromPhoneNative", false);
      showToast("✨ 已从手机本地备份自动恢复全部账单与图片！");
    }
    if (FlowLedger.mobile && FlowLedger.mobile.isNativeAndroid()) {
      FlowLedger.mobile.mirrorToNativePhoneStorage();
      FlowLedger.mobile.drainAndroidSharedImages();
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);

  FlowLedger.app = {
    state,
    refreshAndRender,
    switchView,
    openTxModal,
    processSharedDataUrls,
    handleSmartOcrFiles,
    showToast
  };
})(window);
