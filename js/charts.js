/* ==========================================================================
   FlowLedger · 流光记账 — High-DPI Interactive Canvas & SVG Chart Engine
   Zero External Dependencies · Retina Crisp · Theme-Aware
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;

  function cssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function setupHiDPICanvas(canvas, width, height) {
    const dpr = Math.min(global.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function drawSmoothCurve(ctx, pts) {
    if (pts.length === 0) return;
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) return;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? 0 : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
    }
  }

  // 1. Dual Smooth Area-Line Trend Chart (Expense vs Income)
  function renderTrendChart(container, series, opts = {}) {
    if (!container) return;
    container.innerHTML = `
      <div class="chart-box">
        <canvas class="chart-canvas"></canvas>
        <div class="chart-tooltip"></div>
      </div>
    `;
    const box = container.querySelector(".chart-box");
    const canvas = container.querySelector("canvas");
    const tooltip = container.querySelector(".chart-tooltip");
    const height = opts.height || 245;
    const width = Math.max(260, container.clientWidth || 560);

    const ctx = setupHiDPICanvas(canvas, width, height);
    const isNarrow = width < 420;
    const pad = { top: 20, right: isNarrow ? 12 : 18, bottom: 30, left: isNarrow ? 44 : 54 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const gridColor = cssVar("--chart-grid", "rgba(148,163,184,0.18)");
    const labelColor = cssVar("--chart-label", "#64748b");
    const expColor = cssVar("--expense-color", "#f43f5e");
    const incColor = cssVar("--income-color", "#10b981");

    const maxVal = Math.max(
      100,
      ...series.map((d) => Math.max(d.expense || 0, d.income || 0))
    ) * 1.15;

    const getX = (idx) =>
      series.length <= 1 ? pad.left + plotW / 2 : pad.left + (idx / (series.length - 1)) * plotW;
    const getY = (val) => pad.top + plotH - (Math.min(val, maxVal) / maxVal) * plotH;

    const expPts = series.map((d, i) => ({ x: getX(i), y: getY(d.expense || 0) }));
    const incPts = series.map((d, i) => ({ x: getX(i), y: getY(d.income || 0) }));

    function paint(hoverIdx = -1) {
      ctx.clearRect(0, 0, width, height);

      // Horizontal Grid & Y Labels
      const steps = 4;
      ctx.font = "600 11px Inter, sans-serif";
      ctx.fillStyle = labelColor;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";

      for (let s = 0; s <= steps; s++) {
        const val = (maxVal / steps) * s;
        const y = getY(val);
        ctx.beginPath();
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.setLineDash(s === 0 ? [] : [4, 4]);
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.setLineDash([]);

        const lbl = val >= 10000 ? (val / 10000).toFixed(1) + "w" : val >= 1000 ? (val / 1000).toFixed(1) + "k" : Math.round(val);
        ctx.fillText("¥" + lbl, pad.left - 8, y);
      }

      // X Labels (skip penultimate tick if too close to final tick so dates never collide)
      ctx.textBaseline = "top";
      const stride = Math.max(1, Math.ceil(series.length / (isNarrow ? 4 : 8)));
      const minEndGap = Math.max(4, Math.floor(stride * 0.75));
      for (let i = 0; i < series.length; i++) {
        const isLast = i === series.length - 1;
        const isTick = i % stride === 0 && (series.length - 1 - i >= minEndGap);
        if (isTick || isLast) {
          ctx.fillStyle = labelColor;
          ctx.textAlign = i === 0 ? "left" : isLast ? "right" : "center";
          ctx.fillText(series[i].label, getX(i), pad.top + plotH + 10);
        }
      }

      // Income Area + Line
      if (incPts.length > 0) {
        const gradInc = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        gradInc.addColorStop(0, "rgba(16, 185, 129, 0.25)");
        gradInc.addColorStop(1, "rgba(16, 185, 129, 0.0)");
        ctx.beginPath();
        drawSmoothCurve(ctx, incPts);
        ctx.lineTo(incPts[incPts.length - 1].x, pad.top + plotH);
        ctx.lineTo(incPts[0].x, pad.top + plotH);
        ctx.closePath();
        ctx.fillStyle = gradInc;
        ctx.fill();

        ctx.beginPath();
        drawSmoothCurve(ctx, incPts);
        ctx.strokeStyle = incColor;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      // Expense Area + Line
      if (expPts.length > 0) {
        const gradExp = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        gradExp.addColorStop(0, "rgba(244, 63, 94, 0.30)");
        gradExp.addColorStop(1, "rgba(244, 63, 94, 0.0)");
        ctx.beginPath();
        drawSmoothCurve(ctx, expPts);
        ctx.lineTo(expPts[expPts.length - 1].x, pad.top + plotH);
        ctx.lineTo(expPts[0].x, pad.top + plotH);
        ctx.closePath();
        ctx.fillStyle = gradExp;
        ctx.fill();

        ctx.beginPath();
        drawSmoothCurve(ctx, expPts);
        ctx.strokeStyle = expColor;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }

      // Hover Crosshair & Active Dots
      if (hoverIdx >= 0 && hoverIdx < series.length) {
        const hx = getX(hoverIdx);
        ctx.beginPath();
        ctx.strokeStyle = cssVar("--brand-500", "#6366f1");
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        [
          { pt: incPts[hoverIdx], color: incColor },
          { pt: expPts[hoverIdx], color: expColor }
        ].forEach(({ pt, color }) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#fff";
          ctx.stroke();
        });
      }
    }

    paint(-1);
    let lastIdx = -1;
    let rafId = 0;

    function handleTrendPointer(clientX) {
      if (!series.length) return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const rect = canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const ratio = Math.max(0, Math.min(1, (mx - pad.left) / Math.max(1, plotW)));
        const idx = Math.round(ratio * (series.length - 1));
        if (idx === lastIdx) return;
        lastIdx = idx;
        paint(idx);

        const d = series[idx];
        const net = U.roundCents((d.income || 0) - (d.expense || 0));
        tooltip.innerHTML = `
          <div style="font-weight:800;margin-bottom:4px">${U.escapeHtml(d.fullLabel || d.label)}</div>
          <div style="display:flex;justify-content:space-between;gap:14px;color:var(--expense-color)">
            <span>支出</span><strong class="num">${U.formatCurrency(d.expense || 0)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;color:var(--income-color)">
            <span>收入</span><strong class="num">${U.formatCurrency(d.income || 0)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;margin-top:3px;padding-top:3px;border-top:1px solid var(--border-subtle)">
            <span>净结余</span><strong class="num">${U.formatCurrency(net, { signed: true })}</strong>
          </div>
        `;
        tooltip.classList.add("visible");
        const hx = getX(idx);
        const ttW = tooltip.offsetWidth || 156;
        const rawLeft = hx > width * 0.55 ? hx - ttW - 10 : hx + 10;
        tooltip.style.left = Math.max(6, Math.min(width - ttW - 6, rawLeft)) + "px";
        tooltip.style.top = "14px";
      });
    }

    canvas.addEventListener("mousemove", (e) => handleTrendPointer(e.clientX));
    canvas.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches[0]) handleTrendPointer(e.touches[0].clientX);
    }, { passive: true });
    canvas.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches[0]) handleTrendPointer(e.touches[0].clientX);
    }, { passive: true });

    canvas.addEventListener("mouseleave", () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastIdx = -1;
      paint(-1);
      tooltip.classList.remove("visible");
    });
  }

  // 2. Interactive SVG Donut Chart
  function renderDonutChart(container, items, opts = {}) {
    if (!container) return;
    const total = items.reduce((acc, it) => acc + (it.value || 0), 0);
    const centerTitle = opts.centerTitle || "总支出";

    if (total <= 0 || items.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:28px 10px"><span>暂无该周期分类数据</span></div>`;
      return;
    }

    const size = opts.size || 216;
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 24;
    const circumference = 2 * Math.PI * r;
    let offsetAcc = 0;

    const circlesHtml = items
      .map((it, idx) => {
        const frac = it.value / total;
        const segLen = Math.max(2, frac * circumference - (items.length > 1 ? 3 : 0));
        const dashArray = `${segLen} ${circumference - segLen}`;
        const dashOffset = -offsetAcc;
        offsetAcc += frac * circumference;
        const pct = ((it.value / total) * 100).toFixed(1);
        return `<circle class="donut-seg" data-idx="${idx}" data-id="${U.escapeHtml(it.id)}"
          cx="${cx}" cy="${cy}" r="${r}" fill="none"
          stroke="${it.color}" stroke-width="24"
          stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}"
          stroke-linecap="butt"
          style="cursor:pointer;transition:stroke-width 180ms ease, opacity 180ms ease;transform:rotate(-90deg);transform-origin:${cx}px ${cy}px"
          data-name="${U.escapeHtml(it.name)}" data-val="${U.escapeHtml(U.formatCurrency(it.value, { masked: opts.masked }))}" data-pct="${pct}%" />`;
      })
      .join("");

    const defaultFormatted = U.formatCurrency(total, { compact: total >= 100000, masked: opts.masked });

    container.innerHTML = `
      <div style="position:relative;width:${size}px;height:${size}px;margin:0 auto">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--bg-subtle)" stroke-width="24"/>
          ${circlesHtml}
        </svg>
        <div class="donut-center" style="position:absolute;inset:36px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;pointer-events:none">
          <span class="dc-label" style="font-size:12px;color:var(--text-muted);font-weight:600">${U.escapeHtml(centerTitle)}</span>
          <strong class="dc-val num" style="font-size:18px;font-weight:800;margin-top:2px">${defaultFormatted}</strong>
          <span class="dc-pct" style="font-size:11px;color:var(--brand-500);font-weight:700;min-height:16px"></span>
        </div>
      </div>
    `;

    const lblEl = container.querySelector(".dc-label");
    const valEl = container.querySelector(".dc-val");
    const pctEl = container.querySelector(".dc-pct");
    const segs = container.querySelectorAll(".donut-seg");

    segs.forEach((seg) => {
      seg.addEventListener("mouseenter", () => {
        segs.forEach((s) => (s.style.opacity = s === seg ? "1" : "0.45"));
        seg.setAttribute("stroke-width", "29");
        lblEl.textContent = seg.dataset.name;
        valEl.textContent = seg.dataset.val;
        pctEl.textContent = "占比 " + seg.dataset.pct;
      });
      seg.addEventListener("mouseleave", () => {
        segs.forEach((s) => {
          s.style.opacity = "1";
          s.setAttribute("stroke-width", "24");
        });
        lblEl.textContent = centerTitle;
        valEl.textContent = defaultFormatted;
        pctEl.textContent = "";
      });
      if (typeof opts.onSelect === "function") {
        seg.addEventListener("click", () => opts.onSelect(seg.dataset.id));
      }
    });
  }

  // 3. Grouped Monthly Income vs Expense Bar Chart + Net Line
  function renderMonthlyBarChart(container, monthsData, opts = {}) {
    if (!container) return;
    container.innerHTML = `
      <div class="chart-box">
        <canvas class="chart-canvas"></canvas>
        <div class="chart-tooltip"></div>
      </div>
    `;
    const canvas = container.querySelector("canvas");
    const tooltip = container.querySelector(".chart-tooltip");
    const height = opts.height || 250;
    const width = Math.max(280, container.clientWidth || 640);
    const ctx = setupHiDPICanvas(canvas, width, height);

    const pad = { top: 22, right: 20, bottom: 34, left: 56 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const gridColor = cssVar("--chart-grid", "rgba(148,163,184,0.18)");
    const labelColor = cssVar("--chart-label", "#64748b");
    const expColor = cssVar("--expense-color", "#f43f5e");
    const incColor = cssVar("--income-color", "#10b981");

    const maxVal = Math.max(
      500,
      ...monthsData.map((m) => Math.max(m.income || 0, m.expense || 0))
    ) * 1.15;

    const groupW = plotW / Math.max(1, monthsData.length);
    const barW = Math.min(24, Math.max(8, groupW * 0.26));

    function roundRectTop(x, y, w, h, r) {
      if (h <= 0) return;
      const rad = Math.min(r, w / 2, h);
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();
    }

    function paint(hoverIdx = -1) {
      ctx.clearRect(0, 0, width, height);

      const steps = 4;
      ctx.font = "600 11px Inter, sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let s = 0; s <= steps; s++) {
        const val = (maxVal / steps) * s;
        const y = pad.top + plotH - (val / maxVal) * plotH;
        ctx.beginPath();
        ctx.strokeStyle = gridColor;
        ctx.setLineDash(s === 0 ? [] : [4, 4]);
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = labelColor;
        const lbl = val >= 10000 ? (val / 10000).toFixed(1) + "w" : val >= 1000 ? (val / 1000).toFixed(1) + "k" : Math.round(val);
        ctx.fillText("¥" + lbl, pad.left - 8, y);
      }

      monthsData.forEach((m, i) => {
        const cx = pad.left + groupW * i + groupW / 2;
        if (i === hoverIdx) {
          ctx.fillStyle = cssVar("--brand-soft", "rgba(99,102,241,0.1)");
          ctx.fillRect(pad.left + groupW * i + 4, pad.top, groupW - 8, plotH);
        }

        const incH = ((m.income || 0) / maxVal) * plotH;
        const expH = ((m.expense || 0) / maxVal) * plotH;

        ctx.fillStyle = incColor;
        roundRectTop(cx - barW - 2, pad.top + plotH - incH, barW, incH, 5);

        ctx.fillStyle = expColor;
        roundRectTop(cx + 2, pad.top + plotH - expH, barW, expH, 5);

        ctx.fillStyle = labelColor;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(m.label, cx, pad.top + plotH + 10);
      });
    }

    paint(-1);
    let lastBarIdx = -1;
    let barRafId = 0;

    function handleBarPointer(clientX) {
      if (barRafId) return;
      barRafId = requestAnimationFrame(() => {
        barRafId = 0;
        const rect = canvas.getBoundingClientRect();
        const mx = clientX - rect.left - pad.left;
        const idx = Math.floor(mx / groupW);
        if (idx < 0 || idx >= monthsData.length) {
          if (lastBarIdx !== -1) {
            lastBarIdx = -1;
            paint(-1);
          }
          tooltip.classList.remove("visible");
          return;
        }
        if (idx === lastBarIdx) return;
        lastBarIdx = idx;
        paint(idx);
        const m = monthsData[idx];
        const net = U.roundCents((m.income || 0) - (m.expense || 0));
        tooltip.innerHTML = `
          <div style="font-weight:800;margin-bottom:4px">${U.escapeHtml(m.fullLabel || m.label)}</div>
          <div style="display:flex;justify-content:space-between;gap:14px;color:var(--income-color)">
            <span>总收入</span><strong class="num">${U.formatCurrency(m.income || 0)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;color:var(--expense-color)">
            <span>总支出</span><strong class="num">${U.formatCurrency(m.expense || 0)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;margin-top:3px;padding-top:3px;border-top:1px solid var(--border-subtle)">
            <span>月结余</span><strong class="num">${U.formatCurrency(net, { signed: true })}</strong>
          </div>
        `;
        tooltip.classList.add("visible");
        const cx = pad.left + groupW * idx + groupW / 2;
        const ttW = tooltip.offsetWidth || 156;
        const rawLeft = cx > width * 0.55 ? cx - ttW - 10 : cx + 10;
        tooltip.style.left = Math.max(6, Math.min(width - ttW - 6, rawLeft)) + "px";
        tooltip.style.top = "12px";
      });
    }

    canvas.addEventListener("mousemove", (e) => handleBarPointer(e.clientX));
    canvas.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches[0]) handleBarPointer(e.touches[0].clientX);
    }, { passive: true });
    canvas.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches[0]) handleBarPointer(e.touches[0].clientX);
    }, { passive: true });

    canvas.addEventListener("mouseleave", () => {
      if (barRafId) {
        cancelAnimationFrame(barRafId);
        barRafId = 0;
      }
      lastBarIdx = -1;
      paint(-1);
      tooltip.classList.remove("visible");
    });
  }

  // 4. Budget Health Ring Gauge
  function renderBudgetGauge(spent, totalBudget, opts = {}) {
    if (!totalBudget || totalBudget <= 0) {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0">
          <div>
            <div style="font-size:13px;color:var(--text-muted)">尚未设置本月总预算</div>
            <div style="font-size:12px;color:var(--text-faint);margin-top:4px">设定预算可实时监控日均可用额度与超支预警</div>
          </div>
        </div>
      `;
    }
    const pct = Math.min(999, Math.round((spent / totalBudget) * 100));
    const visualPct = Math.min(100, (spent / totalBudget) * 100);
    let ringColor = "var(--income-color)";
    let statusText = "预算充裕";
    if (pct >= 100) {
      ringColor = "var(--expense-color)";
      statusText = "已超支预警";
    } else if (pct >= 80) {
      ringColor = "var(--warning-color)";
      statusText = "接近预算上限";
    }

    const r = 38;
    const c = 2 * Math.PI * r;
    const dash = (visualPct / 100) * c;
    const remain = U.roundCents(totalBudget - spent);

    return `
      <div style="display:flex;align-items:center;gap:18px">
        <div style="position:relative;width:92px;height:92px;flex-shrink:0">
          <svg width="92" height="92" viewBox="0 0 92 92">
            <circle cx="46" cy="46" r="${r}" fill="none" stroke="var(--bg-subtle)" stroke-width="9"/>
            <circle cx="46" cy="46" r="${r}" fill="none" stroke="${ringColor}" stroke-width="9"
              stroke-linecap="round" stroke-dasharray="${dash} ${c}"
              style="transform:rotate(-90deg);transform-origin:46px 46px;transition:stroke-dasharray 500ms ease"/>
          </svg>
          <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
            <strong class="num" style="font-size:16px;font-weight:800">${pct}%</strong>
            <span style="font-size:10px;color:var(--text-muted)">已用</span>
          </div>
        </div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="trend-pill ${pct >= 100 ? "expense" : "income"}">${statusText}</span>
          </div>
          <div style="margin-top:8px;font-size:12.5px;color:var(--text-muted)">
            ${remain >= 0 ? "剩余可用预算" : "已超出预算"}
          </div>
          <div class="num" style="font-size:21px;font-weight:800;color:${remain >= 0 ? "var(--text-primary)" : "var(--expense-color)"}">
            ${U.formatCurrency(Math.abs(remain), { masked: opts.masked })}
          </div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px">
            总预算 ${U.formatCurrency(totalBudget, { masked: opts.masked })} · ${opts.dailyHint || ""}
          </div>
        </div>
      </div>
    `;
  }

  FlowLedger.charts = {
    renderTrendChart,
    renderDonutChart,
    renderMonthlyBarChart,
    renderBudgetGauge
  };
})(window);
