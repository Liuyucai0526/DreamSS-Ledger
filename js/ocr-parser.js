/* ==========================================================================
   Canion记账 — Offline Coordinate-Aware WeChat Pay & Alipay Screenshot Parser
   Features:
   1. Two-Column Y-Coordinate Row Reconstruction (merges left labels & right values)
   2. Hero Font-Height Amount Scoring (ignores status bar battery/clock/discounts)
   3. Smart Account Matcher (零钱/零钱通/余额宝/花呗/储蓄卡/信用卡)
   4. 3-Tier Category Inference (Historical Self-Learning -> Screenshot Cat -> 200+ Keywords)
   5. Order Number & Timestamp+Amount Duplicate Guard
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;

  const NOISE_HEADER_WORDS = /^(账单详情|交易详情|支付详情|全部账单|微信支付|支付宝|支付成功|交易成功|已完成|收款成功|转账详情|二维码收款|返回|关闭|更多)$/;
  const BOTTOM_CHROME_REGEX = /(对此订单有疑惑|账单服务|常见问题|定位到此交易|申请电子回单|查看往来记录|投诉|开发票|商户服务|服务提供方)/;
  const GENERIC_PLATFORMS = /^(美团|拼多多|淘宝|天猫|京东|抖音|快手|饿了么|支付宝|微信支付|平台商户)$/;

  const CATEGORY_KEYWORDS = [
    { id: "cat_coffee", words: ["瑞幸", "luckin", "星巴克", "starbucks", "manner", "喜茶", "奈雪", "霸王茶姬", "茶百道", "古茗", "蜜雪冰城", "一点点", "沪上阿姨", "库迪", "cotti", "柠季", "益禾堂", "书亦", "茶颜悦色", "咖啡", "拿铁", "美式", "奶茶", "茶饮", "果茶", "柠檬茶"] },
    { id: "cat_food", words: ["美团外卖", "饿了么", "肯德基", "kfc", "麦当劳", "金拱门", "必胜客", "汉堡王", "塔斯汀", "萨莉亚", "海底捞", "太二", "外婆家", "西贝", "老乡鸡", "真功夫", "大米先生", "乡村基", "沙县", "兰州拉面", "猪脚饭", "隆江", "肠粉", "麻辣烫", "杨国福", "张亮", "米线", "螺蛳粉", "酸辣粉", "早餐", "包子", "豆浆", "午餐", "晚餐", "宵夜", "烧烤", "火锅", "烤肉", "自助餐", "料理", "寿司", "茶餐厅", "快餐", "面馆", "粉面", "餐厅", "饭店", "酒楼", "餐饮", "美食", "小吃", "卤味", "绝味", "周黑鸭", "紫燕百味鸡", "烘焙", "面包", "蛋糕", "好利来", "鲍师傅", "奈雪烘焙"] },
    { id: "cat_transport", words: ["滴滴", "高德打车", "曹操出行", "t3出行", "花小猪", "享道", "首汽", "如祺", "哈啰", "青桔", "美团单车", "共享单车", "打车", "网约车", "出租车", "的士", "地铁", "轨道交通", "公交", "巴士", "一卡通", "深圳通", "羊城通", "岭南通", "交通卡", "乘车码", "12306", "铁路", "火车票", "高铁", "动车", "机票", "航空", "南航", "东航", "国航", "深航", "停车", "车场", "泊车", "捷顺", "科拓", "etc", "高速", "通行费", "中国石化", "中国石油", "中海油", "壳牌", "加油", "充电桩", "特来电", "星星充电", "小桔充电", "洗车", "养车", "途虎"] },
    { id: "cat_shopping", words: ["山姆", "sams", "盒马", "沃尔玛", "永辉", "大润发", "华润万家", "物美", "天虹", "奥乐齐", "aldi", "开市客", "costco", "麦德龙", "美宜佳", "全家", "familymart", "7-eleven", "711", "罗森", "lawson", "便利蜂", "喜士多", "便利店", "超市", "生鲜", "菜市场", "钱大妈", "百果园", "鲜丰水果", "水果", "零食很忙", "赵一鸣", "良品铺子", "三只松鼠", "屈臣氏", "名创优品", "miniso", "无印良品", "muji", "杂物社", "百货", "日用", "纸巾", "洗衣液", "拼多多", "淘宝", "天猫"] },
    { id: "cat_fashion", words: ["优衣库", "uniqlo", "zara", "ur", "hm", "无印", "迪卡侬", "耐克", "nike", "阿迪达斯", "adidas", "李宁", "安踏", "斐乐", "fila", "波司登", "蕉内", "海澜之家", "太平鸟", "丝芙兰", "完美日记", "花西子", "珀莱雅", "欧莱雅", "服装", "服饰", "女装", "男装", "童装", "鞋", "美妆", "护肤", "化妆品", "理发", "美发", "造型", "美甲", "美容"] },
    { id: "cat_digital", words: ["京东", "apple", "苹果", "小米之家", "小米商城", "华为商城", "荣耀", "oppo", "vivo", "大疆", "dji", "索尼", "sony", "任天堂", "联想", "华硕", "机械键盘", "鼠标", "显示器", "耳机", "充电宝", "充电器", "数据线", "手机壳", "贴膜", "数码", "电脑", "电器", "苏宁", "顺电", "中国移动", "中国联通", "中国电信", "广电", "话费", "流量", "宽带", "云服务", "icloud", "会员订阅"] },
    { id: "cat_housing", words: ["房租", "租金", "公寓", "自如", "泊寓", "相寓", "贝壳", "链家", "物业", "管理费", "水费", "水务", "供水", "电费", "供电", "南方电网", "国家电网", "燃气", "煤气", "暖气", "维修", "开锁", "保洁", "家政", "洗衣", "丰巢", "菜鸟", "顺丰", "京东快递", "圆通", "中通", "韵达", "申通", "极兔", "邮政", "快递", "寄件"] },
    { id: "cat_fun", words: ["电影", "影城", "影院", "万达影城", "百丽宫", "cgv", "淘票票", "猫眼", "大麦", "演唱会", "话剧", "展览", "博物馆", "门票", "景区", "游乐园", "迪士尼", "环球影城", "欢乐谷", "方特", "长隆", "steam", "游戏", "腾讯游戏", "网易游戏", "米哈游", "原神", "王者荣耀", "腾讯视频", "爱奇艺", "优酷", "芒果tv", "哔哩哔哩", "bilibili", "网易云音乐", "qq音乐", "spotify", "ktv", "魅ktv", "纯k", "网吧", "网咖", "桌游", "剧本杀", "密室", "台球", "健身", "乐刻", "游泳", "羽毛球", "篮球", "网球", "瑜伽", "按摩", "足浴", "采耳", "spa"] },
    { id: "cat_health", words: ["医院", "门诊", "诊所", "社康", "卫生院", "药店", "药房", "大参林", "老百姓", "益丰", "一心堂", "海王星辰", "国大药房", "叮当快药", "买药", "体检", "美年大健康", "爱康国宾", "牙科", "口腔", "眼科", "挂号", "医疗", "医保", "药品", "维生素"] },
    { id: "cat_study", words: ["书店", "西西弗", "钟书阁", "新华书店", "当当", "图书", "书籍", "得到", "知乎", "极客时间", "慕课", "课程", "培训", "驾校", "考试", "报名费", "学费", "文具", "晨光", "得力", "打印", "复印"] },
    { id: "cat_gift", words: ["红包", "礼金", "随礼", "鲜花", "花店", "花点时间", "礼品", "礼物", "特产", "烟酒", "茶叶"] },
    { id: "cat_travel", words: ["酒店", "宾馆", "民宿", "华住", "全季", "汉庭", "亚朵", "如家", "锦江", "维也纳", "希尔顿", "万豪", "爱彼迎", "携程", "去哪儿", "飞猪", "同程", "途牛", "度假", "旅行", "旅游"] },
    { id: "cat_pet", words: ["宠物", "猫粮", "狗粮", "猫砂", "兽医", "瑞鹏", "瑞派"] },
    { id: "cat_salary", type: "income", words: ["工资", "薪资", "代发", "月薪", "稿费", "劳务"] },
    { id: "cat_bonus", type: "income", words: ["奖金", "补贴", "津贴", "年终奖", "绩效"] },
    { id: "cat_invest", type: "income", words: ["收益", "分红", "利息", "理财", "基金", "赎回"] },
    { id: "cat_reimburse", type: "income", words: ["报销", "退款", "退回", "退费", "赔付"] }
  ];

  // Clean stray OCR icon artifacts from merchant names (e.g., WeChat round brand logo misread as single letter/symbol)
  function cleanMerchantTitle(raw) {
    let s = String(raw || "").trim();
    // Strip leading single symbol or isolated single ASCII char followed by space + CJK
    s = s.replace(/^[●•·>*#@©®✓✔✕✖✗✘○◎◇◆□■△▲▼▽《》<>()（）[\]]+\s*/, "");
    s = s.replace(/^[A-Za-z0-9]\s+(?=[\u4e00-\u9fa5]{2,})/, "");
    s = s.replace(/\s*[>＞》]\s*$/, "");
    return s.trim();
  }

  // Reconstruct logical horizontal rows from OCR bounding-box lines
  function groupLinesIntoRows(rawLines) {
    if (!Array.isArray(rawLines) || rawLines.length === 0) return [];

    // Filter top phone status bar (clock, 5G, battery %) & empty lines
    const filtered = rawLines
      .map((l) => {
        const text = String(l.text || "").trim();
        const top = Number(l.top) || 0;
        const bottom = Number(l.bottom) || top + 0.025;
        const left = Number(l.left) || 0;
        const right = Number(l.right) || left + 0.2;
        const height = Math.max(0.008, bottom - top);
        return {
          text,
          top,
          bottom,
          left,
          right,
          height,
          midY: (top + bottom) / 2,
          centerX: (left + right) / 2
        };
      })
      .filter((l) => {
        if (!l.text) return false;
        // Skip phone top status bar (top 4.8% of screenshot unless huge font)
        if (l.midY < 0.048 && l.height < 0.032) return false;
        // Skip bottom Android navigation bar noise
        if (l.midY > 0.96 && l.height < 0.028) return false;
        return true;
      })
      .sort((a, b) => a.midY - b.midY);

    const rows = [];
    for (const ln of filtered) {
      let placed = false;
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 3); i--) {
        const r = rows[i];
        const tol = Math.max(0.014, Math.min(r.maxHeight, ln.height) * 0.68);
        if (Math.abs(ln.midY - r.midY) <= tol) {
          r.items.push(ln);
          r.midY = r.items.reduce((s, x) => s + x.midY, 0) / r.items.length;
          r.maxHeight = Math.max(r.maxHeight, ln.height);
          r.minLeft = Math.min(r.minLeft, ln.left);
          r.maxRight = Math.max(r.maxRight, ln.right);
          placed = true;
          break;
        }
      }
      if (!placed) {
        rows.push({
          items: [ln],
          midY: ln.midY,
          maxHeight: ln.height,
          minLeft: ln.left,
          maxRight: ln.right
        });
      }
    }

    return rows.map((r) => {
      r.items.sort((a, b) => a.left - b.left);
      r.text = r.items.map((x) => x.text).join("  ");
      r.centerX = (r.minLeft + r.maxRight) / 2;
      return r;
    });
  }

  // Fallback when only plain text (no coordinates) is available
  function plainTextToPseudoRows(fullText) {
    const lines = String(fullText || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return lines.map((text, idx) => ({
      text,
      midY: (idx + 1) / (lines.length + 2),
      maxHeight: /^([+\-−—]?\s*[¥￥]?\s*\d+\.\d{2})$/.test(text) ? 0.05 : 0.022,
      minLeft: 0.1,
      maxRight: 0.9,
      centerX: 0.5,
      items: [{ text, left: 0.1, right: 0.9, height: 0.022 }]
    }));
  }

  function parseDateTime(str) {
    if (!str) return null;
    // Matches 2026-12-30 08:35:12 or 2026年12月30日 08:35 or 2026/12/30 08:35
    const mFull = /(20\d{2})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})\s*日?\s*(\d{1,2})\s*[:：]\s*(\d{2})/.exec(str);
    if (mFull) {
      return {
        date: `${mFull[1]}-${mFull[2].padStart(2, "0")}-${mFull[3].padStart(2, "0")}`,
        time: `${mFull[4].padStart(2, "0")}:${mFull[5]}`
      };
    }
    // Matches MM月DD日 HH:mm (current year)
    const mShort = /(\d{1,2})\s*[-月/]\s*(\d{1,2})\s*日?\s+(\d{1,2})\s*[:：]\s*(\d{2})/.exec(str);
    if (mShort) {
      const yr = new Date().getFullYear();
      return {
        date: `${yr}-${mShort[1].padStart(2, "0")}-${mShort[2].padStart(2, "0")}`,
        time: `${mShort[3].padStart(2, "0")}:${mShort[4]}`
      };
    }
    return null;
  }

  function matchAccountFromHint(payMethodRaw, platform, accounts) {
    if (!accounts || !accounts.length) return "";
    const pm = String(payMethodRaw || "").toLowerCase();

    // 1. Check 4-digit card tail in user's account name or note, e.g., (8848)
    const tailMatch = /[（(](\d{4})[)）]/.exec(pm);
    if (tailMatch) {
      const tail = tailMatch[1];
      const byTail = accounts.find((a) => (a.name + " " + (a.note || "")).includes(tail));
      if (byTail) return byTail.id;
    }

    // 2. Credit card explicit match
    if (/信用卡|花呗|白条/.test(pm)) {
      const banks = ["招行", "招商", "工商", "工行", "建设", "建行", "农业", "农行", "中国银行", "中行", "交通", "交行", "平安", "中信", "浦发", "兴业", "广发", "民生", "光大"];
      for (const bk of banks) {
        if (pm.includes(bk)) {
          const hit = accounts.find((a) => a.type === "credit" && a.name.includes(bk.slice(0, 2)));
          if (hit) return hit.id;
        }
      }
      if (/花呗/.test(pm)) {
        const alipayHit = accounts.find((a) => a.name.includes("花呗") || a.name.includes("支付宝"));
        if (alipayHit) return alipayHit.id;
      }
      const anyCredit = accounts.find((a) => a.type === "credit");
      if (anyCredit) return anyCredit.id;
    }

    // 3. Bank Debit Card match
    const bankKeywords = [
      ["招商", "招行"], ["工商", "工行"], ["建设", "建行"], ["农业", "农行"],
      ["中国银行", "中行"], ["交通", "交行"], ["邮储", "邮政"], ["平安"], ["中信"], ["浦发"], ["兴业"]
    ];
    for (const group of bankKeywords) {
      if (group.some((k) => pm.includes(k))) {
        const hit = accounts.find((a) => group.some((k) => a.name.includes(k)));
        if (hit) return hit.id;
      }
    }
    if (/储蓄卡|借记卡|银行卡/.test(pm)) {
      const anyDebit = accounts.find((a) => a.type === "debit");
      if (anyDebit) return anyDebit.id;
    }

    // 4. Alipay / Yu'e Bao
    if (/余额宝|支付宝|账户余额/.test(pm) || (platform === "alipay" && !pm)) {
      const ali = accounts.find((a) => /支付宝|余额宝/.test(a.name));
      if (ali) return ali.id;
    }

    // 5. WeChat / Lingqian
    if (/零钱|微信/.test(pm) || (platform === "wechat" && !pm)) {
      const wx = accounts.find((a) => /微信|零钱/.test(a.name));
      if (wx) return wx.id;
    }

    return accounts[0].id;
  }

  function inferCategory(type, title, goodsDesc, alipayCatHint, snapshot) {
    const cats = (snapshot && snapshot.categories) || [];
    const validCats = cats.filter((c) => c.type === type);
    const fallbackId = type === "income" ? "cat_other_inc" : "cat_food";

    // Tier 1: Self-Learning from User's Own Historical Transactions!
    const cleanTitle = String(title || "").trim().toLowerCase();
    if (cleanTitle.length >= 2 && snapshot && Array.isArray(snapshot.transactions)) {
      for (const tx of snapshot.transactions) {
        if (tx.type !== type || !tx.title) continue;
        const past = tx.title.trim().toLowerCase();
        if (past === cleanTitle || (past.length >= 3 && cleanTitle.includes(past)) || (cleanTitle.length >= 3 && past.includes(cleanTitle))) {
          if (validCats.some((c) => c.id === tx.categoryId)) {
            return tx.categoryId;
          }
        }
      }
    }

    // Tier 2: Explicit Category Label printed on Alipay Screenshot (e.g., 账单分类: 餐饮美食)
    if (alipayCatHint) {
      const direct = validCats.find(
        (c) => c.name === alipayCatHint || alipayCatHint.includes(c.name.slice(0, 2)) || c.name.includes(alipayCatHint.slice(0, 2))
      );
      if (direct) return direct.id;
    }

    // Tier 3: Rich 200+ Keyword Dictionary
    const corpus = `${title || ""} ${goodsDesc || ""} ${alipayCatHint || ""}`.toLowerCase();
    for (const rule of CATEGORY_KEYWORDS) {
      const ruleType = rule.type || "expense";
      if (ruleType !== type) continue;
      if (rule.words.some((w) => corpus.includes(w.toLowerCase()))) {
        if (validCats.some((c) => c.id === rule.id)) return rule.id;
      }
    }

    return validCats[0] ? validCats[0].id : fallbackId;
  }

  function checkDuplicateTransaction(parsed, snapshot) {
    if (!snapshot || !Array.isArray(snapshot.transactions)) return { isDuplicate: false, reason: "" };
    for (const tx of snapshot.transactions) {
      if (parsed.orderNo && parsed.orderNo.length >= 14 && tx.note && tx.note.includes(parsed.orderNo)) {
        return { isDuplicate: true, reason: `交易单号后6位(${parsed.orderNo.slice(-6)})已入账` };
      }
      if (
        Math.abs(tx.amount - parsed.amount) < 0.005 &&
        tx.date === parsed.date &&
        tx.type === parsed.type &&
        parsed.hasExplicitTime &&
        tx.time === parsed.time
      ) {
        return { isDuplicate: true, reason: `${parsed.date} ${parsed.time} 同金额(¥${parsed.amount})账单已存在` };
      }
    }
    return { isDuplicate: false, reason: "" };
  }

  // Main Entry: Parse OCR output into ready-to-save transaction draft
  function parsePaymentScreenshot(ocrInput, snapshot) {
    const rawLines = ocrInput && Array.isArray(ocrInput.lines) ? ocrInput.lines : [];
    const rows = rawLines.length > 0 ? groupLinesIntoRows(rawLines) : plainTextToPseudoRows((ocrInput && ocrInput.fullText) || "");
    const joinedAll = rows.map((r) => r.text).join("\n");

    let platform = "generic";
    if (/微信支付|零钱通|零钱|微信号|财付通|收单机构/.test(joinedAll)) platform = "wechat";
    else if (/支付宝|余额宝|花呗|商品说明|商家订单号|账单分类/.test(joinedAll)) platform = "alipay";

    // Compute median row height for relative font-size scoring
    const heights = rows.map((r) => r.maxHeight).sort((a, b) => a - b);
    const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 0.022;

    // 1. Score all amount candidates
    const candidates = [];
    rows.forEach((row, rIdx) => {
      if (BOTTOM_CHROME_REGEX.test(row.text)) return;
      if (/(优惠|立减|满减|折扣|抵扣|代金券|可用余额|账户余额|信用额度)/.test(row.text) && !/(实付|合计)/.test(row.text)) return;
      // Skip rows that are clearly timestamps or order IDs
      const stripped = row.text
        .replace(/20\d{2}[-年/.]\d{1,2}[-月/.]\d{1,2}日?/g, " ")
        .replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ")
        .replace(/[（(]\d{4}[)）]/g, " ")
        .replace(/\b\d{12,36}\b/g, " ");

      const regex = /([+\-−—]?)\s*([¥￥]?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\b/g;
      let m;
      while ((m = regex.exec(stripped)) !== null) {
        const signStr = m[1] || "";
        const symStr = m[2] || "";
        const intPart = m[3].replace(/,/g, "");
        const decPart = m[4];

        // Avoid bare integers without ¥/sign unless they have 2 decimal places (.00)
        if (!decPart && !symStr && !signStr) continue;
        const val = U.roundCents(Number(intPart + (decPart !== undefined ? "." + decPart : "")));
        if (!Number.isFinite(val) || val <= 0 || val > 5000000) continue;

        let score = 0;
        const heightRatio = row.maxHeight / Math.max(0.008, medianH);
        score += Math.min(80, heightRatio * 24);
        if (decPart && decPart.length === 2) score += 22;
        if (symStr) score += 20;
        if (signStr) score += 18;
        if (row.midY >= 0.08 && row.midY <= 0.48) score += 25;
        if (row.centerX >= 0.25 && row.centerX <= 0.75) score += 12;
        if (/^[+\-−—]?\s*[¥￥]?\s*[\d,]+\.\d{2}\s*(元)?$/.test(row.text.trim())) score += 32;
        if (/(实付|应付|合计|支付金额)/.test(row.text)) score += 20;

        candidates.push({
          value: val,
          sign: signStr,
          rowIdx: rIdx,
          midY: row.midY,
          score
        });
      }
    });

    candidates.sort((a, b) => b.score - a.score);
    const bestAmt = candidates[0] || { value: 0, sign: "-", rowIdx: -1, midY: 0.25 };

    // 2. Extract Key-Value fields from table rows (handling multi-line wrapped right values!)
    const kv = {
      status: "",
      goods: "",
      merchantFull: "",
      payTime: "",
      payMethod: "",
      categoryHint: "",
      orderNo: "",
      remark: ""
    };

    const KEY_DEFS = [
      { key: "status", pattern: /^(当前状态|交易状态)\s*[:：]?\s*(.*)$/ },
      { key: "goods", pattern: /^(商品说明|商\s*品|商品名称|消费名称)\s*[:：]?\s*(.*)$/ },
      { key: "merchantFull", pattern: /^(商户全称|收款方全称|收款方|交易对方|商户名称|商家名称)\s*[:：]?\s*(.*)$/ },
      { key: "payTime", pattern: /^(支付时间|创建时间|交易时间|转账时间|收款时间|付款时间|时间)\s*[:：]?\s*(.*)$/ },
      { key: "payMethod", pattern: /^(支付方式|付款方式|收款账户|扣款方式|交易渠道)\s*[:：]?\s*(.*)$/ },
      { key: "categoryHint", pattern: /^(账单分类|分类)\s*[:：]?\s*(.*)$/ },
      { key: "orderNo", pattern: /^(交易单号|订单号|流水号|商户单号|商家订单号)\s*[:：]?\s*(.*)$/ },
      { key: "remark", pattern: /^(转账备注|付款方留言|备注|留言|标签和备注)\s*[:：]?\s*(.*)$/ }
    ];

    let activeKey = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const txt = r.text.trim();
      if (BOTTOM_CHROME_REGEX.test(txt)) {
        activeKey = null;
        continue;
      }

      let matchedKey = false;
      for (const kd of KEY_DEFS) {
        const km = kd.pattern.exec(txt);
        if (km) {
          const valPart = (km[2] || "").trim();
          // Don't overwrite transaction orderNo with secondary merchant orderNo if already captured
          if (kd.key === "orderNo" && kv.orderNo) {
            activeKey = null;
          } else {
            kv[kd.key] = valPart;
            activeKey = kd.key;
          }
          matchedKey = true;
          break;
        }
      }

      // Continuation of right-hand column value on wrapped line
      if (!matchedKey && activeKey && r.minLeft > 0.24 && r.maxHeight < medianH * 1.35) {
        if (activeKey === "orderNo") {
          const digits = txt.replace(/\s+/g, "");
          if (/^[A-Za-z0-9_-]{4,}$/.test(digits)) kv.orderNo += digits;
        } else if (activeKey === "goods" || activeKey === "merchantFull" || activeKey === "payTime") {
          kv[activeKey] = (kv[activeKey] + " " + txt).trim();
        }
      } else if (!matchedKey) {
        activeKey = null;
      }
    }

    // Fallback scan for date/time anywhere in screenshot
    let dtInfo = parseDateTime(kv.payTime) || parseDateTime(joinedAll);
    const hasExplicitTime = Boolean(dtInfo);
    if (!dtInfo) {
      dtInfo = { date: U.getTodayStr(), time: U.getNowTimeStr() };
    }

    // Fallback scan for long order number
    if (!kv.orderNo) {
      const om = /\b(4200\d{20,28}|20\d{18,30})\b/.exec(joinedAll.replace(/\s+/g, ""));
      if (om) kv.orderNo = om[1];
    }

    // 3. Extract Hero Merchant Name right above the big amount!
    let heroMerchant = "";
    if (bestAmt.rowIdx > 0) {
      for (let j = bestAmt.rowIdx - 1; j >= 0; j--) {
        const candRow = rows[j];
        if (bestAmt.midY - candRow.midY > 0.16) break;
        const cleaned = cleanMerchantTitle(candRow.text);
        if (!cleaned || cleaned.length < 2) continue;
        if (NOISE_HEADER_WORDS.test(cleaned)) continue;
        if (/^\d{1,2}:\d{2}/.test(cleaned)) continue;
        heroMerchant = cleaned;
        break;
      }
    }

    // Determine Income vs Expense
    let txType = "expense";
    if (
      bestAmt.sign === "+" ||
      /(已存入零钱|收款成功|退款成功|已全额退款|退回|转入成功)/.test(joinedAll)
    ) {
      txType = "income";
    }

    // Construct Cleanest Human-Friendly Title
    let finalTitle = heroMerchant || cleanMerchantTitle(kv.merchantFull) || cleanMerchantTitle(kv.goods);
    if (GENERIC_PLATFORMS.test(finalTitle) && kv.goods) {
      const cleanGoods = cleanMerchantTitle(kv.goods).slice(0, 22);
      if (cleanGoods && cleanGoods !== finalTitle) {
        finalTitle = `${finalTitle} · ${cleanGoods}`;
      }
    }
    if (!finalTitle) {
      finalTitle = platform === "wechat" ? "微信支付消费" : platform === "alipay" ? "支付宝消费" : "识图账单";
    }

    // Construct Note (preserving Goods / Order tail cleanly)
    const noteParts = [];
    if (kv.goods && !finalTitle.includes(kv.goods.slice(0, 8))) noteParts.push(kv.goods);
    if (kv.remark && kv.remark !== "添加") noteParts.push(kv.remark);
    if (kv.payMethod) noteParts.push(`支付:${kv.payMethod}`);
    if (kv.orderNo) noteParts.push(`单号:${kv.orderNo}`);
    const finalNote = noteParts.join(" | ").slice(0, 140);

    // Match Account & Category
    const accountId = matchAccountFromHint(kv.payMethod, platform, snapshot ? snapshot.accounts : []);
    const categoryId = inferCategory(txType, finalTitle, kv.goods, kv.categoryHint, snapshot);

    const tags = [];
    if (platform === "wechat") tags.push("微信识图");
    else if (platform === "alipay") tags.push("支付宝识图");
    else tags.push("智能识图");

    const draft = {
      type: txType,
      amount: bestAmt.value,
      categoryId,
      accountId,
      date: dtInfo.date,
      time: dtInfo.time,
      hasExplicitTime,
      title: finalTitle,
      note: finalNote,
      tags,
      platform,
      orderNo: kv.orderNo || "",
      payMethod: kv.payMethod || "",
      confidence: bestAmt.value > 0 ? "high" : "low"
    };

    const dup = checkDuplicateTransaction(draft, snapshot);
    draft.isDuplicate = dup.isDuplicate;
    draft.duplicateReason = dup.reason;
    return draft;
  }

  FlowLedger.ocr = {
    parsePaymentScreenshot,
    groupLinesIntoRows,
    cleanMerchantTitle
  };
})(window);
