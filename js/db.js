/* ==========================================================================
   FlowLedger · 流光记账 — IndexedDB Storage & Smart Image Compression Engine
   Supports Massive Transactions, Multi-Photo Attachments & Sync Tombstones
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;

  const DB_NAME = "FlowLedger_Vault_v1";
  const DB_VERSION = 1;
  const STORES = ["transactions", "accounts", "categories", "budgets", "attachments", "meta"];

  let dbInstance = null;
  let deviceIdCache = null;
  let attachmentsMemCache = null;
  const changeListeners = [];

  const DEFAULT_CATEGORIES = [
    // Expense (14)
    { id: "cat_food", type: "expense", name: "餐饮美食", icon: "utensils", color: "#f43f5e", sortOrder: 1 },
    { id: "cat_coffee", type: "expense", name: "咖啡茶饮", icon: "coffee", color: "#d97706", sortOrder: 2 },
    { id: "cat_transport", type: "expense", name: "交通出行", icon: "car", color: "#0ea5e9", sortOrder: 3 },
    { id: "cat_shopping", type: "expense", name: "日用百货", icon: "shopping", color: "#8b5cf6", sortOrder: 4 },
    { id: "cat_fashion", type: "expense", name: "服饰美妆", icon: "shirt", color: "#ec4899", sortOrder: 5 },
    { id: "cat_housing", type: "expense", name: "居住物业", icon: "home", color: "#6366f1", sortOrder: 6 },
    { id: "cat_digital", type: "expense", name: "数码电器", icon: "cpu", color: "#3b82f6", sortOrder: 7 },
    { id: "cat_fun", type: "expense", name: "休闲娱乐", icon: "film", color: "#a855f7", sortOrder: 8 },
    { id: "cat_health", type: "expense", name: "医疗健康", icon: "heart", color: "#ef4444", sortOrder: 9 },
    { id: "cat_study", type: "expense", name: "学习进修", icon: "book", color: "#14b8a6", sortOrder: 10 },
    { id: "cat_gift", type: "expense", name: "人情往来", icon: "gift", color: "#f97316", sortOrder: 11 },
    { id: "cat_travel", type: "expense", name: "旅行度假", icon: "plane", color: "#06b6d4", sortOrder: 12 },
    { id: "cat_pet", type: "expense", name: "居家萌宠", icon: "paw", color: "#eab308", sortOrder: 13 },
    { id: "cat_other_exp", type: "expense", name: "其他支出", icon: "tag", color: "#64748b", sortOrder: 14 },
    // Income (6)
    { id: "cat_salary", type: "income", name: "薪资收入", icon: "briefcase", color: "#10b981", sortOrder: 1 },
    { id: "cat_bonus", type: "income", name: "奖金补贴", icon: "award", color: "#059669", sortOrder: 2 },
    { id: "cat_invest", type: "income", name: "理财收益", icon: "trending", color: "#0ea5e9", sortOrder: 3 },
    { id: "cat_side", type: "income", name: "兼职副业", icon: "sparkles", color: "#8b5cf6", sortOrder: 4 },
    { id: "cat_reimburse", type: "income", name: "报销回款", icon: "shield", color: "#14b8a6", sortOrder: 5 },
    { id: "cat_other_inc", type: "income", name: "其他收入", icon: "tag", color: "#64748b", sortOrder: 6 }
  ];

  const DEFAULT_ACCOUNTS = [
    { id: "acc_cmb_debit", name: "招商银行储蓄卡", type: "debit", icon: "bank", color: "#ef4444", initialBalance: 26800, creditLimit: 0, includeInNetWorth: true, sortOrder: 1, note: "工资主卡 / 日常储蓄" },
    { id: "acc_wechat", name: "微信零钱通", type: "ewallet", icon: "smartphone", color: "#10b981", initialBalance: 3420, creditLimit: 0, includeInNetWorth: true, sortOrder: 2, note: "日常扫码与小额支付" },
    { id: "acc_alipay", name: "支付宝余额宝", type: "ewallet", icon: "smartphone", color: "#0ea5e9", initialBalance: 8650, creditLimit: 0, includeInNetWorth: true, sortOrder: 3, note: "网购与生活缴费" },
    { id: "acc_cmb_credit", name: "招行经典白信用卡", type: "credit", icon: "card", color: "#6366f1", initialBalance: -1280, creditLimit: 50000, includeInNetWorth: true, sortOrder: 4, note: "每月 25 日还款" },
    { id: "acc_fund", name: "稳健理财账户", type: "investment", icon: "trending", color: "#8b5cf6", initialBalance: 50000, creditLimit: 0, includeInNetWorth: true, sortOrder: 5, note: "中低风险债基组合" },
    { id: "acc_cash", name: "随身现金", type: "cash", icon: "wallet", color: "#f59e0b", initialBalance: 600, creditLimit: 0, includeInNetWorth: true, sortOrder: 6, note: "备用现金" }
  ];

  function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        const db = e.target.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: name === "meta" ? "key" : "id" });
          }
        }
      };
      req.onsuccess = function (e) {
        dbInstance = e.target.result;
        resolve(dbInstance);
      };
      req.onerror = function (e) {
        reject(e.target.error || new Error("无法打开本地账本存储，请检查浏览器隐私模式设置"));
      };
    });
  }

  async function getAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async function getOne(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async function putOne(storeName, record) {
    if (storeName === "attachments") attachmentsMemCache = null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function putMany(storeName, records) {
    if (!records || !records.length) return;
    if (storeName === "attachments") attachmentsMemCache = null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      for (const rec of records) store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function clearStore(storeName) {
    if (storeName === "attachments") attachmentsMemCache = null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function getMeta(key, fallback = null) {
    const rec = await getOne("meta", key);
    return rec ? rec.value : fallback;
  }

  async function setMeta(key, value) {
    await putOne("meta", { key, value });
    return value;
  }

  async function getDeviceId() {
    if (deviceIdCache) return deviceIdCache;
    let id = await getMeta("deviceId");
    if (!id) {
      id = "dev_" + U.uuid().slice(0, 8);
      await setMeta("deviceId", id);
    }
    deviceIdCache = id;
    return id;
  }

  function onDataChange(fn) {
    changeListeners.push(fn);
  }

  async function emitChange(reason) {
    const rev = (await getMeta("revision", 0)) + 1;
    await setMeta("revision", rev);
    await setMeta("lastModifiedAt", new Date().toISOString());
    for (const fn of changeListeners) {
      try { fn(reason, rev); } catch (_) {}
    }
  }

  async function ensureInitialized() {
    await openDB();
    await getDeviceId();

    const portablePkg = global.FLOWLEDGER_PORTABLE_VAULT;
    // Free global reference after capturing so large portable bundle doesn't linger twice in RAM
    global.FLOWLEDGER_PORTABLE_VAULT = null;

    const initializedBefore = await getMeta("vaultInitialized", false);
    const isDemoMode = await getMeta("isDemoMode", false);

    // Case 0: Running inside Android Native App and WebView IndexedDB was cleared -> Auto-restore from phone native filesDir!
    if (!initializedBefore && FlowLedger.mobile && FlowLedger.mobile.isNativeAndroid()) {
      const phoneMirrorPkg = FlowLedger.mobile.loadFromNativePhoneStorage();
      if (phoneMirrorPkg) {
        await putMany("categories", phoneMirrorPkg.categories && phoneMirrorPkg.categories.length ? phoneMirrorPkg.categories : DEFAULT_CATEGORIES);
        await putMany("accounts", phoneMirrorPkg.accounts && phoneMirrorPkg.accounts.length ? phoneMirrorPkg.accounts : DEFAULT_ACCOUNTS);
        await putMany("budgets", phoneMirrorPkg.budgets || []);
        await putMany("attachments", phoneMirrorPkg.attachments || []);
        await putMany("transactions", phoneMirrorPkg.transactions || []);
        await setMeta("isDemoMode", false);
        await setMeta("vaultInitialized", true);
        await setMeta("restoredFromPhoneNative", true);
        return;
      }
    }

    // Case 1: Portable folder carries real data (unzipped on a new PC or updated folder received!)
    if (portablePkg && portablePkg.magic === "FLOWLEDGER_VAULT_V1") {
      const lastImportedStamp = await getMeta("lastPortableStamp", "");
      if (!initializedBefore || isDemoMode) {
        // Fresh browser or still on demo data -> directly hydrate real portable data!
        await Promise.all([
          clearStore("transactions"),
          clearStore("accounts"),
          clearStore("categories"),
          clearStore("budgets"),
          clearStore("attachments")
        ]);
        await putMany("categories", portablePkg.categories && portablePkg.categories.length ? portablePkg.categories : DEFAULT_CATEGORIES);
        await putMany("accounts", portablePkg.accounts && portablePkg.accounts.length ? portablePkg.accounts : DEFAULT_ACCOUNTS);
        await putMany("budgets", portablePkg.budgets || []);
        await putMany("attachments", portablePkg.attachments || []);
        await putMany("transactions", portablePkg.transactions || []);
        await setMeta("isDemoMode", false);
        await setMeta("vaultInitialized", true);
        await setMeta("lastPortableStamp", portablePkg.exportedAt || "");
        await setMeta("portableAutoLoaded", true);
        return;
      } else if (portablePkg.exportedAt && portablePkg.exportedAt !== lastImportedStamp && FlowLedger.sync) {
        // Existing real data on this PC + newer/different portable folder unzipped -> auto incremental merge!
        const plan = await FlowLedger.sync.analyzeMerge(portablePkg, { detectConflicts: false });
        await FlowLedger.sync.applyMergePlan(plan);
        await setMeta("lastPortableStamp", portablePkg.exportedAt);
        await setMeta("portableAutoMerged", plan.txToAdd.length + plan.txToUpdate.length);
      }
    }

    const cats = await getAll("categories");
    if (cats.length === 0) {
      const now = "2026-01-01T00:00:00.000Z";
      await putMany(
        "categories",
        DEFAULT_CATEGORIES.map((c) => ({ ...c, createdAt: now, updatedAt: now, deletedAt: null }))
      );
    }
    const accs = await getAll("accounts");
    if (!initializedBefore && accs.length === 0) {
      const now = new Date().toISOString();
      await putMany(
        "accounts",
        DEFAULT_ACCOUNTS.map((a) => ({ ...a, createdAt: now, updatedAt: now, deletedAt: null }))
      );
      if (FlowLedger.seed && typeof FlowLedger.seed.populateDemoData === "function") {
        await FlowLedger.seed.populateDemoData();
        await setMeta("isDemoMode", true);
      }
      await setMeta("vaultInitialized", true);
    }
  }

  // Image smart resize & WebP compression + SHA-256 content-addressed storage
  function loadImageFromFile(fileOrDataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片解码失败，请确认文件格式有效"));
      if (typeof fileOrDataUrl === "string") {
        img.src = fileOrDataUrl;
      } else {
        const reader = new FileReader();
        reader.onload = (e) => { img.src = e.target.result; };
        reader.onerror = () => reject(new Error("读取图片文件失败"));
        reader.readAsDataURL(fileOrDataUrl);
      }
    });
  }

  function renderImageToDataUrl(img, maxEdge, quality) {
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxEdge || h > maxEdge) {
      const ratio = Math.min(maxEdge / w, maxEdge / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    let dataUrl = canvas.toDataURL("image/webp", quality);
    let mimeType = "image/webp";
    if (!dataUrl.startsWith("data:image/webp")) {
      dataUrl = canvas.toDataURL("image/jpeg", quality);
      mimeType = "image/jpeg";
    }
    return { dataUrl, mimeType, width: w, height: h };
  }

  async function processAndSaveImage(file, opts = {}) {
    const img = await loadImageFromFile(file);
    const maxEdge = opts.keepHD ? 2400 : 1600;
    const main = renderImageToDataUrl(img, maxEdge, opts.keepHD ? 0.90 : 0.84);
    const thumb = renderImageToDataUrl(img, 280, 0.76);

    const bytes = U.dataUrlToUint8Array(main.dataUrl);
    const id = await U.sha256Hex(bytes);

    const existing = await getOne("attachments", id);
    if (existing) return existing;

    const record = {
      id,
      fileName: file.name || `凭证_${id.slice(0, 8)}.webp`,
      mimeType: main.mimeType,
      width: main.width,
      height: main.height,
      size: bytes.byteLength,
      dataUrl: main.dataUrl,
      thumbDataUrl: thumb.dataUrl,
      createdAt: new Date().toISOString()
    };
    await putOne("attachments", record);
    return record;
  }

  async function saveDataUrlAttachment(dataUrl, fileName) {
    const img = await loadImageFromFile(dataUrl);
    const thumb = renderImageToDataUrl(img, 280, 0.76);
    const bytes = U.dataUrlToUint8Array(dataUrl);
    const id = await U.sha256Hex(bytes);
    const mimeMatch = /^data:([^;]+);/.exec(dataUrl);
    const record = {
      id,
      fileName: fileName || `receipt_${id.slice(0, 8)}.webp`,
      mimeType: mimeMatch ? mimeMatch[1] : "image/webp",
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      size: bytes.byteLength,
      dataUrl,
      thumbDataUrl: thumb.dataUrl,
      createdAt: new Date().toISOString()
    };
    await putOne("attachments", record);
    return record;
  }

  // CRUD Operations
  async function saveTransaction(input) {
    const now = new Date().toISOString();
    const deviceId = await getDeviceId();
    const existing = input.id ? await getOne("transactions", input.id) : null;

    const record = {
      id: input.id || U.uuid(),
      type: input.type || "expense",
      amount: U.roundCents(Math.abs(Number(input.amount) || 0)),
      categoryId: input.type === "transfer" ? "cat_transfer" : input.categoryId,
      accountId: input.accountId,
      toAccountId: input.type === "transfer" ? input.toAccountId : null,
      date: input.date || U.getTodayStr(),
      time: input.time || U.getNowTimeStr(),
      title: String(input.title || "").trim(),
      note: String(input.note || "").trim(),
      tags: Array.isArray(input.tags) ? input.tags.filter(Boolean) : [],
      attachmentIds: Array.isArray(input.attachmentIds) ? input.attachmentIds : [],
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      deletedAt: null,
      deviceId
    };

    await putOne("transactions", record);
    await emitChange("saveTransaction");
    return record;
  }

  async function softDeleteTransaction(id) {
    const rec = await getOne("transactions", id);
    if (!rec) return null;
    rec.deletedAt = new Date().toISOString();
    rec.updatedAt = rec.deletedAt;
    rec.deviceId = await getDeviceId();
    await putOne("transactions", rec);
    await emitChange("deleteTransaction");
    return rec;
  }

  async function restoreTransaction(id) {
    const rec = await getOne("transactions", id);
    if (!rec) return null;
    rec.deletedAt = null;
    rec.updatedAt = new Date().toISOString();
    rec.deviceId = await getDeviceId();
    await putOne("transactions", rec);
    await emitChange("restoreTransaction");
    return rec;
  }

  async function saveAccount(input) {
    const now = new Date().toISOString();
    const existing = input.id ? await getOne("accounts", input.id) : null;
    const record = {
      id: input.id || "acc_" + U.uuid().slice(0, 8),
      name: String(input.name || "未命名账户").trim(),
      type: input.type || "debit",
      icon: input.icon || "wallet",
      color: input.color || "#6366f1",
      initialBalance: U.roundCents(Number(input.initialBalance) || 0),
      creditLimit: U.roundCents(Number(input.creditLimit) || 0),
      includeInNetWorth: input.includeInNetWorth !== false,
      sortOrder: existing ? existing.sortOrder : Date.now(),
      note: String(input.note || "").trim(),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      deletedAt: null
    };
    await putOne("accounts", record);
    await emitChange("saveAccount");
    return record;
  }

  async function softDeleteAccount(id) {
    const rec = await getOne("accounts", id);
    if (!rec) return;
    rec.deletedAt = new Date().toISOString();
    rec.updatedAt = rec.deletedAt;
    await putOne("accounts", rec);
    await emitChange("deleteAccount");
  }

  async function saveCategory(input) {
    const now = new Date().toISOString();
    const existing = input.id ? await getOne("categories", input.id) : null;
    const record = {
      id: input.id || "cat_" + U.uuid().slice(0, 8),
      type: input.type || "expense",
      name: String(input.name || "新分类").trim(),
      icon: input.icon || "tag",
      color: input.color || "#6366f1",
      sortOrder: existing ? existing.sortOrder : 99,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      deletedAt: null
    };
    await putOne("categories", record);
    await emitChange("saveCategory");
    return record;
  }

  async function saveBudget(monthKey, totalBudget, categoryBudgets) {
    const now = new Date().toISOString();
    const record = {
      id: monthKey || "default",
      totalBudget: U.roundCents(Number(totalBudget) || 0),
      categoryBudgets: categoryBudgets || {},
      updatedAt: now
    };
    await putOne("budgets", record);
    await emitChange("saveBudget");
    return record;
  }

  async function clearDemoAndReset() {
    await clearStore("transactions");
    await clearStore("attachments");
    await clearStore("budgets");
    const accs = await getAll("accounts");
    const now = new Date().toISOString();
    for (const a of accs) {
      a.initialBalance = 0;
      a.updatedAt = now;
    }
    await putMany("accounts", accs);
    await setMeta("isDemoMode", false);
    await emitChange("clearDemo");
  }

  // Load full snapshot with real-time computed balances & memory-cached attachments
  async function loadSnapshot() {
    const [allTx, allAcc, allCat, allBudgets, allAtt, isDemoMode, revision, lastSyncAt, syncFolderName] =
      await Promise.all([
        getAll("transactions"),
        getAll("accounts"),
        getAll("categories"),
        getAll("budgets"),
        attachmentsMemCache ? Promise.resolve(attachmentsMemCache) : getAll("attachments").then((res) => (attachmentsMemCache = res)),
        getMeta("isDemoMode", false),
        getMeta("revision", 0),
        getMeta("lastSyncAt", null),
        getMeta("syncFolderName", null)
      ]);

    const transactions = allTx
      .filter((t) => !t.deletedAt)
      .sort((a, b) => {
        const cmpDate = b.date.localeCompare(a.date);
        if (cmpDate !== 0) return cmpDate;
        const cmpTime = (b.time || "").localeCompare(a.time || "");
        if (cmpTime !== 0) return cmpTime;
        return (b.createdAt || "").localeCompare(a.createdAt || "");
      });

    const accounts = allAcc
      .filter((a) => !a.deletedAt)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    const categories = allCat
      .filter((c) => !c.deletedAt)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    const catMap = {};
    for (const c of categories) catMap[c.id] = c;
    catMap.cat_transfer = { id: "cat_transfer", type: "transfer", name: "账户互转", icon: "transfer", color: "#0ea5e9" };

    const accBalanceMap = {};
    for (const a of accounts) accBalanceMap[a.id] = U.roundCents(a.initialBalance || 0);

    for (const t of transactions) {
      if (t.type === "expense") {
        if (accBalanceMap[t.accountId] !== undefined) {
          accBalanceMap[t.accountId] = U.roundCents(accBalanceMap[t.accountId] - t.amount);
        }
      } else if (t.type === "income") {
        if (accBalanceMap[t.accountId] !== undefined) {
          accBalanceMap[t.accountId] = U.roundCents(accBalanceMap[t.accountId] + t.amount);
        }
      } else if (t.type === "transfer") {
        if (accBalanceMap[t.accountId] !== undefined) {
          accBalanceMap[t.accountId] = U.roundCents(accBalanceMap[t.accountId] - t.amount);
        }
        if (t.toAccountId && accBalanceMap[t.toAccountId] !== undefined) {
          accBalanceMap[t.toAccountId] = U.roundCents(accBalanceMap[t.toAccountId] + t.amount);
        }
      }
    }

    let totalAssets = 0;
    let totalLiabilities = 0;
    const accMap = {};
    for (const a of accounts) {
      a.currentBalance = accBalanceMap[a.id] || 0;
      accMap[a.id] = a;
      if (a.includeInNetWorth) {
        if (a.currentBalance >= 0) totalAssets = U.roundCents(totalAssets + a.currentBalance);
        else totalLiabilities = U.roundCents(totalLiabilities + Math.abs(a.currentBalance));
      }
    }

    const attMap = {};
    let totalImageBytes = 0;
    for (const att of allAtt) {
      attMap[att.id] = att;
      totalImageBytes += att.size || 0;
    }

    const budgetMap = {};
    for (const b of allBudgets) budgetMap[b.id] = b;

    return {
      transactions,
      rawTransactions: allTx,
      accounts,
      rawAccounts: allAcc,
      categories,
      rawCategories: allCat,
      budgets: allBudgets,
      budgetMap,
      attachments: allAtt,
      attMap,
      catMap,
      accMap,
      totalAssets,
      totalLiabilities,
      netWorth: U.roundCents(totalAssets - totalLiabilities),
      totalImageBytes,
      isDemoMode,
      revision,
      lastSyncAt,
      syncFolderName
    };
  }

  FlowLedger.db = {
    openDB,
    getAll,
    getOne,
    putOne,
    putMany,
    clearStore,
    getMeta,
    setMeta,
    getDeviceId,
    onDataChange,
    ensureInitialized,
    processAndSaveImage,
    saveDataUrlAttachment,
    saveTransaction,
    softDeleteTransaction,
    restoreTransaction,
    saveAccount,
    softDeleteAccount,
    saveCategory,
    saveBudget,
    clearDemoAndReset,
    loadSnapshot,
    DEFAULT_CATEGORIES,
    DEFAULT_ACCOUNTS
  };
})(window);
