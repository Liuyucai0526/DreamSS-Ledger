/* ==========================================================================
   FlowLedger · 流光记账 — Out-of-the-Box Rich Demo Data & Digital Receipt Drawer
   Generates Realistic Multi-Month Bills + 3 Canvas-Rendered Receipt Images
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;

  // Draw crisp realistic simulated receipt/invoice on offscreen Canvas
  function drawSimulatedReceipt(config) {
    const w = 520;
    const h = 700;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Soft textured paper background
    ctx.fillStyle = config.paperBg || "#fcfbf7";
    ctx.fillRect(0, 0, w, h);

    // Top accent bar
    ctx.fillStyle = config.accent || "#4f46e5";
    ctx.fillRect(0, 0, w, 14);

    // Store / Voucher Header
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 24px 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(config.merchant, w / 2, 64);

    ctx.fillStyle = "#64748b";
    ctx.font = "600 13px 'Microsoft YaHei', sans-serif";
    ctx.fillText(config.subtitle, w / 2, 92);

    // Dashed divider
    function dashedLine(y) {
      ctx.beginPath();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1.5;
      ctx.moveTo(36, y);
      ctx.lineTo(w - 36, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    dashedLine(116);

    // Meta lines
    ctx.textAlign = "left";
    ctx.fillStyle = "#475569";
    ctx.font = "500 13px Consolas, 'Microsoft YaHei', monospace";
    ctx.fillText(`单据编号：${config.orderNo}`, 40, 144);
    ctx.fillText(`交易时间：${config.dateTime}`, 40, 168);
    ctx.fillText(`支付方式：${config.payMethod}`, 40, 192);

    dashedLine(214);

    // Table Header
    ctx.fillStyle = "#0f172a";
    ctx.font = "700 14px 'Microsoft YaHei', sans-serif";
    ctx.fillText("商品 / 项目明细", 40, 242);
    ctx.textAlign = "right";
    ctx.fillText("数量", 370, 242);
    ctx.fillText("金额", w - 40, 242);

    // Line items
    let y = 278;
    ctx.font = "500 14px 'Microsoft YaHei', sans-serif";
    for (const item of config.items) {
      ctx.textAlign = "left";
      ctx.fillStyle = "#1e293b";
      ctx.fillText(item.name, 40, y);
      ctx.textAlign = "right";
      ctx.fillStyle = "#64748b";
      ctx.fillText("x" + item.qty, 370, y);
      ctx.fillStyle = "#0f172a";
      ctx.fillText("¥" + item.price.toFixed(2), w - 40, y);
      y += 34;
    }

    dashedLine(y + 10);

    // Total
    ctx.textAlign = "left";
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 18px 'Microsoft YaHei', sans-serif";
    ctx.fillText("实付合计 (RMB)", 40, y + 50);

    ctx.textAlign = "right";
    ctx.fillStyle = config.accent || "#e11d48";
    ctx.font = "800 28px Inter, 'Microsoft YaHei', sans-serif";
    ctx.fillText("¥" + config.total.toFixed(2), w - 40, y + 52);

    // Red Electronic Stamp Seal
    ctx.save();
    ctx.translate(w - 130, y + 135);
    ctx.rotate(-0.18);
    ctx.strokeStyle = "rgba(225, 29, 72, 0.72)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 68, 44, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.lineWidth = 1.2;
    ctx.ellipse(0, 0, 61, 37, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(225, 29, 72, 0.76)";
    ctx.font = "700 13px 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(config.stampTop || "电子凭证已核验", 0, -6);
    ctx.font = "600 11px 'Microsoft YaHei', sans-serif";
    ctx.fillText("DREAMSS LEDGER VERIFIED", 0, 14);
    ctx.restore();

    // Decorative Barcode at Bottom
    const barY = h - 86;
    let bx = 76;
    ctx.fillStyle = "#1e293b";
    for (let i = 0; i < 66; i++) {
      const bw = (i * 7) % 3 === 0 ? 4 : (i % 2 === 0 ? 2 : 1.5);
      ctx.fillRect(bx, barY, bw, 38);
      bx += bw + ((i * 3) % 4) + 1.5;
      if (bx > w - 80) break;
    }
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 11px Consolas, monospace";
    ctx.textAlign = "center";
    ctx.fillText(`${config.orderNo} · DreamSS记账本地高清票据存档`, w / 2, h - 26);

    let url = canvas.toDataURL("image/webp", 0.86);
    if (!url.startsWith("data:image/webp")) {
      url = canvas.toDataURL("image/jpeg", 0.86);
    }
    return url;
  }

  async function populateDemoData() {
    const DB = FlowLedger.db;
    const today = U.getTodayStr();
    const curMonth = U.getMonthKey(today);
    const prevMonth = U.shiftMonth(curMonth, -1);

    // Helper to clamp day safely inside curMonth or prevMonth
    function safeDate(monthKey, desiredDay) {
      const [y, m] = monthKey.split("-").map(Number);
      const maxD = new Date(y, m, 0).getDate();
      const todayDay = monthKey === curMonth ? Number(today.slice(8, 10)) : maxD;
      const d = Math.max(1, Math.min(desiredDay, todayDay, maxD));
      return `${monthKey}-${String(d).padStart(2, "0")}`;
    }

    // 1. Generate 3 crisp simulated receipt attachments
    const dSam = safeDate(curMonth, Math.max(1, Number(today.slice(8, 10)) - 2));
    const dCoffee = today;
    const dDigital = safeDate(curMonth, Math.max(1, Number(today.slice(8, 10)) - 5));

    const attSam = await DB.saveDataUrlAttachment(
      drawSimulatedReceipt({
        merchant: "SAM'S CLUB 山姆会员商店",
        subtitle: "线下门店自助收银电子小票",
        accent: "#0284c7",
        orderNo: "SM20268849201",
        dateTime: `${dSam} 19:24`,
        payMethod: "微信零钱通",
        stampTop: "零售购物电子小票",
        items: [
          { name: "Member's Mark 澳洲谷饲眼肉牛排", qty: 1, price: 168.0 },
          { name: "有机鲜牛奶 2L 家庭装", qty: 1, price: 39.8 },
          { name: "秘鲁进口大蓝莓礼盒", qty: 1, price: 69.9 },
          { name: "原味伯爵瑞士卷 16枚装", qty: 1, price: 59.8 },
          { name: "现烤原味麻薯面包 24个", qty: 1, price: 29.8 }
        ],
        total: 367.3
      }),
      "山姆会员店采购小票.webp"
    );

    const attCoffee = await DB.saveDataUrlAttachment(
      drawSimulatedReceipt({
        merchant: "MANNER COFFEE",
        subtitle: "精品咖啡门店堂食点单凭证 #A086",
        accent: "#d97706",
        orderNo: "MN2026109432",
        dateTime: `${dCoffee} 09:15`,
        payMethod: "微信零钱通",
        stampTop: "门店现制核销单",
        items: [
          { name: "桂花龙井燕麦拿铁 (大杯/热)", qty: 1, price: 20.0 },
          { name: "海盐芝士法式可颂", qty: 1, price: 18.0 }
        ],
        total: 38.0
      }),
      "Manner咖啡电子水单.webp"
    );

    const attDigital = await DB.saveDataUrlAttachment(
      drawSimulatedReceipt({
        merchant: "电子发票（普通发票）",
        subtitle: "京东自营数码旗舰店 · 增值税电子凭证",
        accent: "#4f46e5",
        paperBg: "#fffdf9",
        orderNo: "JD25490018274",
        dateTime: `${dDigital} 14:38`,
        payMethod: "招行经典白信用卡",
        stampTop: "电子发票专用章",
        items: [
          { name: "无线三模客制化机械键盘铝坨坨", qty: 1, price: 369.0 },
          { name: "氮化镓 GaN 65W 多口快充充电器", qty: 1, price: 90.0 }
        ],
        total: 459.0
      }),
      "京东数码电子发票.webp"
    );

    const curDay = Number(today.slice(8, 10));
    const rel = (offset) => U.shiftDays(today, offset);

    // 2. Seed rich transactions across current month & previous month
    const demoTxs = [
      // Current Month / Recent Days
      { type: "expense", amount: 38.0, categoryId: "cat_coffee", accountId: "acc_wechat", date: dCoffee, time: "09:15", title: "Manner 桂花拿铁与早餐可颂", tags: ["早餐", "通勤"], note: "自带杯减免后加购烘焙", attachmentIds: [attCoffee.id] },
      { type: "expense", amount: 26.5, categoryId: "cat_transport", accountId: "acc_alipay", date: dCoffee, time: "08:42", title: "滴滴快车早高峰通勤", tags: ["通勤"], note: "下雨天打车到公司" },
      { type: "expense", amount: 68.0, categoryId: "cat_food", accountId: "acc_wechat", date: rel(-1), time: "12:30", title: "日式寿喜烧双人工作午餐", tags: ["工作餐"], note: "和同事AA分摊后金额" },
      { type: "income", amount: 215.6, categoryId: "cat_invest", accountId: "acc_fund", date: rel(-1), time: "16:00", title: "稳健债基周度分红收益", tags: ["被动收入"], note: "自动复投净值增长" },
      { type: "expense", amount: 367.3, categoryId: "cat_shopping", accountId: "acc_wechat", date: dSam, time: "19:24", title: "山姆会员店周末家庭采购", tags: ["家庭", "超市"], note: "牛排、鲜奶与一周水果补给", attachmentIds: [attSam.id] },
      { type: "expense", amount: 186.0, categoryId: "cat_food", accountId: "acc_cmb_credit", date: rel(-3), time: "20:10", title: "潮汕鲜切牛肉火锅聚餐", tags: ["聚餐", "周末"], note: "招行掌上生活满减券" },
      { type: "expense", amount: 459.0, categoryId: "cat_digital", accountId: "acc_cmb_credit", date: dDigital, time: "14:38", title: "三模机械键盘与 65W 氮化镓快充", tags: ["数码", "办公生产力"], note: "附电子普通发票可保修三年", attachmentIds: [attDigital.id] },
      { type: "transfer", amount: 2000.0, categoryId: "cat_transfer", accountId: "acc_cmb_debit", toAccountId: "acc_cmb_credit", date: rel(-4), time: "10:20", title: "招行信用卡账单自动还款", tags: ["信用卡还款"], note: "储蓄卡约定还款" },
      { type: "expense", amount: 89.0, categoryId: "cat_fun", accountId: "acc_alipay", date: rel(-6), time: "21:00", title: "IMAX 周末科幻电影票两张", tags: ["娱乐", "周末"], note: "万达影城激光IMAX厅" },
      { type: "expense", amount: 2450.0, categoryId: "cat_housing", accountId: "acc_cmb_debit", date: safeDate(curMonth, 1), time: "09:00", title: "本月公寓房租与物业水电", tags: ["固定支出", "家庭"], note: "押一付一月度结算" },
      { type: "income", amount: 18500.0, categoryId: "cat_salary", accountId: "acc_cmb_debit", date: safeDate(curMonth, Math.min(5, curDay)), time: "10:05", title: "本月税后薪资发放", tags: ["主业薪资"], note: "基本工资 + 绩效津贴" },
      { type: "expense", amount: 329.0, categoryId: "cat_fashion", accountId: "acc_alipay", date: safeDate(curMonth, Math.min(8, curDay)), time: "22:15", title: "优衣库防风夹克与打底衫", tags: ["换季穿搭"], note: "" },
      { type: "expense", amount: 128.0, categoryId: "cat_study", accountId: "acc_wechat", date: safeDate(curMonth, Math.min(10, curDay)), time: "15:40", title: "技术架构专业书籍与年度专栏", tags: ["自我提升"], note: "" },
      { type: "income", amount: 1200.0, categoryId: "cat_side", accountId: "acc_alipay", date: safeDate(curMonth, Math.min(12, curDay)), time: "18:30", title: "独立前端设计咨询稿酬", tags: ["副业"], note: "" },

      // Previous Month Records (for MoM comparison & Multi-month Bar Chart)
      { type: "income", amount: 18500.0, categoryId: "cat_salary", accountId: "acc_cmb_debit", date: safeDate(prevMonth, 5), time: "10:00", title: "上月税后薪资入账", tags: ["主业薪资"], note: "" },
      { type: "income", amount: 860.0, categoryId: "cat_reimburse", accountId: "acc_cmb_debit", date: safeDate(prevMonth, 18), time: "14:20", title: "差旅交通住宿费公司报销回款", tags: ["报销"], note: "" },
      { type: "expense", amount: 2450.0, categoryId: "cat_housing", accountId: "acc_cmb_debit", date: safeDate(prevMonth, 1), time: "09:00", title: "上月房租与物业管理费", tags: ["固定支出"], note: "" },
      { type: "expense", amount: 1280.0, categoryId: "cat_food", accountId: "acc_wechat", date: safeDate(prevMonth, 14), time: "19:30", title: "上月日常餐饮与朋友聚会汇总", tags: ["餐饮"], note: "" },
      { type: "expense", amount: 680.0, categoryId: "cat_shopping", accountId: "acc_alipay", date: safeDate(prevMonth, 11), time: "20:00", title: "家居日用消耗品与纸品囤货", tags: ["超市"], note: "" },
      { type: "expense", amount: 340.0, categoryId: "cat_transport", accountId: "acc_alipay", date: safeDate(prevMonth, 22), time: "08:50", title: "地铁公交月票与网约车出行", tags: ["通勤"], note: "" },
      { type: "expense", amount: 520.0, categoryId: "cat_health", accountId: "acc_cmb_debit", date: safeDate(prevMonth, 25), time: "11:10", title: "年度洁牙护理与常备维生素", tags: ["健康"], note: "" }
    ];

    // Add 3 earlier months light records so 6-month bar chart looks lush & authentic
    for (let mOff = -2; mOff >= -4; mOff--) {
      const mKey = U.shiftMonth(curMonth, mOff);
      demoTxs.push(
        { type: "income", amount: 18500 + (mOff === -3 ? 2400 : 0), categoryId: "cat_salary", accountId: "acc_cmb_debit", date: safeDate(mKey, 5), time: "10:00", title: `${U.formatMonthLabel(mKey)}税后工资`, tags: ["主业薪资"], note: "" },
        { type: "expense", amount: 2450, categoryId: "cat_housing", accountId: "acc_cmb_debit", date: safeDate(mKey, 2), time: "09:30", title: `${U.formatMonthLabel(mKey)}房租物业`, tags: ["固定支出"], note: "" },
        { type: "expense", amount: 2100 + Math.abs(mOff) * 320, categoryId: "cat_food", accountId: "acc_wechat", date: safeDate(mKey, 15), time: "18:45", title: `${U.formatMonthLabel(mKey)}日常餐饮与生活开支`, tags: ["日常"], note: "" }
      );
    }

    const deviceId = await DB.getDeviceId();
    const now = new Date().toISOString();
    const txRecords = demoTxs.map((t) => ({
      id: U.uuid(),
      type: t.type,
      amount: t.amount,
      categoryId: t.categoryId,
      accountId: t.accountId,
      toAccountId: t.toAccountId || null,
      date: t.date,
      time: t.time,
      title: t.title,
      note: t.note || "",
      tags: t.tags || [],
      attachmentIds: t.attachmentIds || [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId
    }));

    await DB.putMany("transactions", txRecords);

    // 3. Seed Monthly Budget
    await DB.putOne("budgets", {
      id: "default",
      totalBudget: 6500,
      categoryBudgets: {
        cat_food: 1800,
        cat_housing: 2500,
        cat_shopping: 800,
        cat_digital: 600,
        cat_transport: 400,
        cat_fun: 400
      },
      updatedAt: now
    });
  }

  FlowLedger.seed = {
    populateDemoData,
    drawSimulatedReceipt
  };
})(window);
