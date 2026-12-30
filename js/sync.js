/* ==========================================================================
   FlowLedger · 流光记账 — Multi-Device Migration & Smart Incremental Sync Engine
   1. Local Cloud-Drive / USB Folder Mount (File System Access API)
   2. Full Vault Package (.flvault) Export & Conflict-Aware Incremental Merge
   3. Excel-Compatible UTF-8 BOM CSV Export & Smart Import
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;
  const DB = FlowLedger.db;

  const VAULT_MAGIC = "FLOWLEDGER_VAULT_V1";
  const FOLDER_MANIFEST_FILE = "flowledger-vault.json";

  let syncState = {
    status: "local", // 'local' | 'connected' | 'needs_permission' | 'syncing' | 'error'
    folderName: null,
    lastSyncAt: null,
    message: "数据已安全保存在本机"
  };
  const statusListeners = [];

  function onSyncStatusChange(fn) {
    statusListeners.push(fn);
  }

  function updateStatus(patch) {
    syncState = { ...syncState, ...patch };
    for (const fn of statusListeners) {
      try { fn(syncState); } catch (_) {}
    }
  }

  function getSyncState() {
    return syncState;
  }

  function isFolderSyncSupported() {
    return typeof global.showDirectoryPicker === "function";
  }

  // Compare two transaction records to see if core business fields diverged
  function hasTransactionDiverged(a, b) {
    return (
      a.amount !== b.amount ||
      a.type !== b.type ||
      a.categoryId !== b.categoryId ||
      a.accountId !== b.accountId ||
      (a.toAccountId || null) !== (b.toAccountId || null) ||
      a.date !== b.date ||
      a.title !== b.title ||
      a.note !== b.note ||
      Boolean(a.deletedAt) !== Boolean(b.deletedAt) ||
      JSON.stringify(a.attachmentIds || []) !== JSON.stringify(b.attachmentIds || [])
    );
  }

  // Analyze incoming package against local DB for incremental merge & conflict detection
  async function analyzeMerge(incomingPkg, opts = {}) {
    if (!incomingPkg || incomingPkg.magic !== VAULT_MAGIC) {
      throw new Error("无法识别该备份文件，请选择正确的 .flvault 同步包");
    }

    const [localTx, localAcc, localCat, localBudgets, localAtt, localDeviceId] = await Promise.all([
      DB.getAll("transactions"),
      DB.getAll("accounts"),
      DB.getAll("categories"),
      DB.getAll("budgets"),
      DB.getAll("attachments"),
      DB.getDeviceId()
    ]);

    const txMap = new Map(localTx.map((r) => [r.id, r]));
    const accMap = new Map(localAcc.map((r) => [r.id, r]));
    const catMap = new Map(localCat.map((r) => [r.id, r]));
    const budMap = new Map(localBudgets.map((r) => [r.id, r]));
    const attMap = new Map(localAtt.map((r) => [r.id, r]));

    const plan = {
      remoteDeviceId: incomingPkg.deviceId || "unknown",
      exportedAt: incomingPkg.exportedAt,
      txToAdd: [],
      txToUpdate: [],
      txUnchanged: 0,
      txConflicts: [],
      accToUpsert: [],
      catToUpsert: [],
      budToUpsert: [],
      attToAdd: []
    };

    for (const rTx of incomingPkg.transactions || []) {
      const lTx = txMap.get(rTx.id);
      if (!lTx) {
        plan.txToAdd.push(rTx);
      } else if (lTx.updatedAt === rTx.updatedAt || !hasTransactionDiverged(lTx, rTx)) {
        plan.txUnchanged++;
      } else {
        // Both exist and have different content & updatedAt!
        // Flag as conflict when interactive review is requested so user can inspect or choose LWW
        if (opts.detectConflicts !== false) {
          plan.txConflicts.push({
            id: rTx.id,
            local: lTx,
            remote: rTx,
            recommended: (rTx.updatedAt || "") >= (lTx.updatedAt || "") ? "remote" : "local"
          });
        } else if ((rTx.updatedAt || "") > (lTx.updatedAt || "")) {
          plan.txToUpdate.push(rTx);
        }
      }
    }

    for (const rAcc of incomingPkg.accounts || []) {
      const lAcc = accMap.get(rAcc.id);
      if (!lAcc || (rAcc.updatedAt || "") > (lAcc.updatedAt || "")) {
        plan.accToUpsert.push(rAcc);
      }
    }

    for (const rCat of incomingPkg.categories || []) {
      const lCat = catMap.get(rCat.id);
      if (!lCat || (rCat.updatedAt || "") > (lCat.updatedAt || "")) {
        plan.catToUpsert.push(rCat);
      }
    }

    for (const rBud of incomingPkg.budgets || []) {
      const lBud = budMap.get(rBud.id);
      if (!lBud || (rBud.updatedAt || "") > (lBud.updatedAt || "")) {
        plan.budToUpsert.push(rBud);
      }
    }

    for (const rAtt of incomingPkg.attachments || []) {
      if (!attMap.has(rAtt.id) && rAtt.dataUrl) {
        plan.attToAdd.push(rAtt);
      }
    }

    return plan;
  }

  async function applyMergePlan(plan, conflictChoices = {}) {
    const finalTx = [...plan.txToAdd, ...plan.txToUpdate];
    for (const c of plan.txConflicts) {
      const pick = conflictChoices[c.id] || c.recommended;
      if (pick === "remote") finalTx.push(c.remote);
    }

    if (plan.attToAdd.length) await DB.putMany("attachments", plan.attToAdd);
    if (plan.catToUpsert.length) await DB.putMany("categories", plan.catToUpsert);
    if (plan.accToUpsert.length) await DB.putMany("accounts", plan.accToUpsert);
    if (plan.budToUpsert.length) await DB.putMany("budgets", plan.budToUpsert);
    if (finalTx.length) await DB.putMany("transactions", finalTx);

    if (finalTx.length || plan.attToAdd.length) {
      await DB.setMeta("isDemoMode", false);
    }
    const now = new Date().toISOString();
    await DB.setMeta("lastSyncAt", now);
    updateStatus({ lastSyncAt: now });

    return {
      addedTx: plan.txToAdd.length,
      updatedTx: plan.txToUpdate.length + plan.txConflicts.filter((c) => (conflictChoices[c.id] || c.recommended) === "remote").length,
      addedAtt: plan.attToAdd.length,
      upsertedAcc: plan.accToUpsert.length
    };
  }

  async function overwriteVaultWithPackage(pkg) {
    if (!pkg || pkg.magic !== VAULT_MAGIC) {
      throw new Error("无法识别该备份文件格式");
    }
    await Promise.all([
      DB.clearStore("transactions"),
      DB.clearStore("accounts"),
      DB.clearStore("categories"),
      DB.clearStore("budgets"),
      DB.clearStore("attachments")
    ]);
    await DB.putMany("categories", pkg.categories || []);
    await DB.putMany("accounts", pkg.accounts || []);
    await DB.putMany("budgets", pkg.budgets || []);
    await DB.putMany("attachments", pkg.attachments || []);
    await DB.putMany("transactions", pkg.transactions || []);
    const now = new Date().toISOString();
    await DB.setMeta("isDemoMode", false);
    await DB.setMeta("lastSyncAt", now);
    updateStatus({ lastSyncAt: now });
  }

  // Build full self-contained .flvault object
  async function buildFullPackageObject(includeInlineImages = true) {
    const [transactions, accounts, categories, budgets, attachments, deviceId, revision] = await Promise.all([
      DB.getAll("transactions"),
      DB.getAll("accounts"),
      DB.getAll("categories"),
      DB.getAll("budgets"),
      DB.getAll("attachments"),
      DB.getDeviceId(),
      DB.getMeta("revision", 0)
    ]);

    return {
      magic: VAULT_MAGIC,
      schemaVersion: 1,
      appName: "DreamSS记账",
      exportedAt: new Date().toISOString(),
      deviceId,
      revision,
      transactions,
      accounts,
      categories,
      budgets,
      attachments: includeInlineImages
        ? attachments
        : attachments.map((a) => ({
            id: a.id,
            fileName: a.fileName,
            mimeType: a.mimeType,
            width: a.width,
            height: a.height,
            size: a.size,
            createdAt: a.createdAt
          }))
    };
  }

  function triggerDownloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function exportVaultFile() {
    const pkg = await buildFullPackageObject(true);
    const json = JSON.stringify(pkg, null, 2);
    const stamp = U.getTodayStr().replace(/-/g, "") + "_" + U.getNowTimeStr().replace(":", "");
    const filename = `DreamSS记账_完整同步包_${stamp}.flvault`;

    // On Android Native App, directly open Android system Share Sheet (send to WeChat / Save to Phone)!
    if (FlowLedger.mobile && FlowLedger.mobile.isNativeAndroid()) {
      const shared = FlowLedger.mobile.shareOrSaveOnAndroid(filename, "application/octet-stream", json);
      if (shared) {
        const now = new Date().toISOString();
        await DB.setMeta("lastSyncAt", now);
        updateStatus({ lastSyncAt: now });
        return { filename, size: json.length, txCount: pkg.transactions.length, attCount: pkg.attachments.length, nativeShared: true };
      }
    }

    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    triggerDownloadBlob(blob, filename);
    const now = new Date().toISOString();
    await DB.setMeta("lastSyncAt", now);
    updateStatus({ lastSyncAt: now });
    return { filename, size: blob.size, txCount: pkg.transactions.length, attCount: pkg.attachments.length };
  }

  // =========================================================================
  // Local Cloud-Drive / USB Folder Real-Time Sync (File System Access API)
  // =========================================================================
  async function initFolderSyncState() {
    const lastSyncAt = await DB.getMeta("lastSyncAt", null);
    const handle = await DB.getMeta("syncDirHandle", null);
    const folderName = await DB.getMeta("syncFolderName", null);

    if (!handle || !isFolderSyncSupported()) {
      updateStatus({
        status: "local",
        folderName: null,
        lastSyncAt,
        message: "保存在本机 · 可绑定文件夹或导出备份包"
      });
      return;
    }

    try {
      const perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        updateStatus({
          status: "connected",
          folderName: folderName || handle.name,
          lastSyncAt,
          message: `正在自动保存到「${folderName || handle.name}」`
        });
        await syncWithFolder({ requestPermission: false, silent: true });
      } else {
        updateStatus({
          status: "needs_permission",
          folderName: folderName || handle.name,
          lastSyncAt,
          message: `已关联「${folderName || handle.name}」，点击可恢复自动保存`
        });
      }
    } catch (_) {
      updateStatus({
        status: "local",
        folderName: null,
        lastSyncAt,
        message: "保存在本机"
      });
    }
  }

  async function bindSyncFolder() {
    if (!isFolderSyncSupported()) {
      throw new Error("当前浏览器暂不支持直接读写本地文件夹（推荐使用 Chrome 或 Edge），您可使用「导出完整备份包 (.flvault)」来备份和同步数据。");
    }
    const dirHandle = await global.showDirectoryPicker({ mode: "readwrite" });
    await DB.setMeta("syncDirHandle", dirHandle);
    await DB.setMeta("syncFolderName", dirHandle.name);
    updateStatus({
      status: "connected",
      folderName: dirHandle.name,
      message: `正在同步至「${dirHandle.name}」...`
    });
    return await syncWithFolder({ requestPermission: false, silent: false });
  }

  async function unbindSyncFolder() {
    await DB.setMeta("syncDirHandle", null);
    await DB.setMeta("syncFolderName", null);
    updateStatus({
      status: "local",
      folderName: null,
      message: "已取消文件夹绑定，数据仍保留在本机"
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function syncWithFolder(opts = {}) {
    const dirHandle = await DB.getMeta("syncDirHandle", null);
    if (!dirHandle) throw new Error("尚未绑定同步文件夹");

    let perm = await dirHandle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted" && opts.requestPermission) {
      perm = await dirHandle.requestPermission({ mode: "readwrite" });
    }
    if (perm !== "granted") {
      updateStatus({
        status: "needs_permission",
        folderName: dirHandle.name,
        message: `点击允许写入文件夹「${dirHandle.name}」`
      });
      return { skipped: true };
    }

    updateStatus({ status: "syncing", folderName: dirHandle.name, message: "正在保存账单与图片..." });

    try {
      const imgDir = await dirHandle.getDirectoryHandle("images", { create: true });

      // Step 1: Check if remote flowledger-vault.json exists and pull missing records + images
      let pulledStats = { addedTx: 0, updatedTx: 0, addedAtt: 0 };
      let remotePkg = null;
      try {
        const remoteFileHandle = await dirHandle.getFileHandle(FOLDER_MANIFEST_FILE, { create: false });
        const remoteFile = await remoteFileHandle.getFile();
        const remoteText = await remoteFile.text();
        if (remoteText.trim()) {
          remotePkg = JSON.parse(remoteText);
        }
      } catch (_) {
        remotePkg = null;
      }

      if (remotePkg && remotePkg.magic === VAULT_MAGIC) {
        const localAtt = await DB.getAll("attachments");
        const localAttIds = new Set(localAtt.map((a) => a.id));
        const hydratedAtts = [];

        for (const metaAtt of remotePkg.attachments || []) {
          if (localAttIds.has(metaAtt.id)) continue;
          if (metaAtt.dataUrl) {
            hydratedAtts.push(metaAtt);
            continue;
          }
          const ext = metaAtt.mimeType === "image/jpeg" ? ".jpg" : ".webp";
          try {
            const imgFileHandle = await imgDir.getFileHandle(metaAtt.id + ext, { create: false });
            const imgFile = await imgFileHandle.getFile();
            const dataUrl = await blobToDataUrl(imgFile);
            const saved = await DB.saveDataUrlAttachment(dataUrl, metaAtt.fileName);
            hydratedAtts.push(saved);
          } catch (_) {}
        }
        remotePkg.attachments = hydratedAtts;
        const plan = await analyzeMerge(remotePkg, { detectConflicts: false });
        pulledStats = await applyMergePlan(plan);
      }

      // Step 2: Push merged state + incremental images back to folder
      const outPkg = await buildFullPackageObject(false);
      const allAtt = await DB.getAll("attachments");

      for (const att of allAtt) {
        const ext = att.mimeType === "image/jpeg" ? ".jpg" : ".webp";
        const fname = att.id + ext;
        let exists = false;
        try {
          await imgDir.getFileHandle(fname, { create: false });
          exists = true;
        } catch (_) {
          exists = false;
        }
        if (!exists && att.dataUrl) {
          const fh = await imgDir.getFileHandle(fname, { create: true });
          const writable = await fh.createWritable();
          await writable.write(U.dataUrlToUint8Array(att.dataUrl));
          await writable.close();
        }
      }

      const manifestHandle = await dirHandle.getFileHandle(FOLDER_MANIFEST_FILE, { create: true });
      const writable = await manifestHandle.createWritable();
      await writable.write(JSON.stringify(outPkg, null, 2));
      await writable.close();

      // Step 3: Also write portable-data.js so zipping FlowLedger folder works out-of-the-box on any PC!
      const fullPortablePkg = await buildFullPackageObject(true);
      const portableJsContent =
        "/* FlowLedger Portable Auto-Load Bundle — Generated " +
        fullPortablePkg.exportedAt +
        " */\nwindow.FLOWLEDGER_PORTABLE_VAULT = " +
        JSON.stringify(fullPortablePkg) +
        ";\n";

      // Whether user selected `FlowLedger` root folder (contains index.html or `data` subfolder) OR `FlowLedger/data` itself, write neatly!
      let targetPortableDir = dirHandle;
      if (dirHandle.name.toLowerCase() !== "data") {
        try {
          await dirHandle.getFileHandle("index.html", { create: false });
          targetPortableDir = await dirHandle.getDirectoryHandle("data", { create: true });
        } catch (_) {
          targetPortableDir = dirHandle;
        }
      }
      const portableFileHandle = await targetPortableDir.getFileHandle("portable-data.js", { create: true });
      const pWritable = await portableFileHandle.createWritable();
      await pWritable.write(portableJsContent);
      await pWritable.close();
      await DB.setMeta("lastPortableStamp", fullPortablePkg.exportedAt);

      const now = new Date().toISOString();
      await DB.setMeta("lastSyncAt", now);
      updateStatus({
        status: "connected",
        folderName: dirHandle.name,
        lastSyncAt: now,
        message: `已自动保存到「${dirHandle.name}」`
      });
      return { skipped: false, pulledStats };
    } catch (err) {
      updateStatus({
        status: "error",
        folderName: dirHandle.name,
        message: "保存失败：" + (err.message || "文件夹无法写入")
      });
      throw err;
    }
  }

  const debouncedAutoSync = U.debounce(() => {
    if (syncState.status === "connected") {
      syncWithFolder({ requestPermission: false, silent: true }).catch(() => {});
    }
  }, 950);

  DB.onDataChange(() => {
    debouncedAutoSync();
  });

  // =========================================================================
  // Excel-Compatible UTF-8 BOM CSV Export & Smart Import
  // =========================================================================
  function csvCell(v) {
    const s = String(v === undefined || v === null ? "" : v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportCSV(transactions, snapshot) {
    const headers = ["日期", "时间", "类型", "分类", "标题", "金额", "账户", "转入账户", "标签", "备注", "图片凭证数"];
    const typeLabel = { expense: "支出", income: "收入", transfer: "转账" };
    const rows = [headers.join(",")];

    for (const t of transactions) {
      const cat = snapshot.catMap[t.categoryId];
      const acc = snapshot.accMap[t.accountId];
      const toAcc = t.toAccountId ? snapshot.accMap[t.toAccountId] : null;
      rows.push(
        [
          t.date,
          t.time || "",
          typeLabel[t.type] || "支出",
          cat ? cat.name : "",
          t.title || "",
          t.amount.toFixed(2),
          acc ? acc.name : "",
          toAcc ? toAcc.name : "",
          (t.tags || []).join(";"),
          t.note || "",
          (t.attachmentIds || []).length
        ]
          .map(csvCell)
          .join(",")
      );
    }

    const csvContent = "\uFEFF" + rows.join("\r\n");
    const filename = `DreamSS记账_账单报表_${U.getTodayStr().replace(/-/g, "")}.csv`;
    if (FlowLedger.mobile && FlowLedger.mobile.isNativeAndroid()) {
      if (FlowLedger.mobile.shareOrSaveOnAndroid(filename, "text/csv", csvContent)) {
        return { filename, count: transactions.length, nativeShared: true };
      }
    }
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    triggerDownloadBlob(blob, filename);
    return { filename, count: transactions.length };
  }

  function parseCSVRows(text) {
    const clean = text.replace(/^\uFEFF/, "");
    const rows = [];
    let cur = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"' && clean[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cur.push(field.trim());
        field = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && clean[i + 1] === "\n") i++;
        cur.push(field.trim());
        if (cur.some((c) => c !== "")) rows.push(cur);
        cur = [];
        field = "";
      } else {
        field += ch;
      }
    }
    if (field || cur.length) {
      cur.push(field.trim());
      if (cur.some((c) => c !== "")) rows.push(cur);
    }
    return rows;
  }

  async function importCSVText(text) {
    const rows = parseCSVRows(text);
    if (rows.length < 2) throw new Error("CSV 文件中没有找到有效的数据行");

    // Locate header row (supports FlowLedger CSV, WeChat Pay CSV, Alipay CSV)
    let headerIdx = 0;
    for (let i = 0; i < Math.min(rows.length, 25); i++) {
      const joined = rows[i].join("|");
      if (/(日期|交易时间|时间)/.test(joined) && /(金额)/.test(joined)) {
        headerIdx = i;
        break;
      }
    }

    const headers = rows[headerIdx];
    const findCol = (regex) => headers.findIndex((h) => regex.test(h));
    const idxDate = findCol(/日期|交易时间|创建时间/);
    const idxTime = findCol(/^时间$/);
    const idxType = findCol(/类型|收\/支/);
    const idxCat = findCol(/分类|交易类型/);
    const idxTitle = findCol(/标题|商品|交易对方/);
    const idxAmount = findCol(/金额/);
    const idxAcc = findCol(/^账户$|支付方式/);
    const idxTags = findCol(/标签/);
    const idxNote = findCol(/备注/);

    if (idxDate === -1 || idxAmount === -1) {
      throw new Error("未能识别 CSV 表头，请确保包含「日期/交易时间」和「金额」列");
    }

    const snapshot = await DB.loadSnapshot();
    const defaultAcc = snapshot.accounts[0] ? snapshot.accounts[0].id : "acc_wechat";
    let importedCount = 0;

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r[idxDate] || !r[idxAmount]) continue;

      const rawAmt = String(r[idxAmount]).replace(/[¥￥,\s]/g, "");
      const amt = Math.abs(Number(rawAmt));
      if (!Number.isFinite(amt) || amt <= 0) continue;

      const rawDate = r[idxDate];
      const dateMatch = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(rawDate);
      const dateStr = dateMatch
        ? `${dateMatch[1]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[3].padStart(2, "0")}`
        : U.getTodayStr();
      const timeMatch = /(\d{1,2}:\d{2})/.exec(idxTime !== -1 && r[idxTime] ? r[idxTime] : rawDate);
      const timeStr = timeMatch ? timeMatch[1].padStart(5, "0") : "12:00";

      const rawType = idxType !== -1 ? r[idxType] : "";
      let type = "expense";
      if (/收入|转入/.test(rawType)) type = "income";
      else if (/转账|不计收支/.test(rawType)) type = "transfer";

      const catName = idxCat !== -1 ? r[idxCat] : "";
      const matchedCat = snapshot.categories.find((c) => c.type === type && (c.name === catName || catName.includes(c.name.slice(0, 2))));
      const fallbackCat = type === "income" ? "cat_other_inc" : "cat_other_exp";

      const accName = idxAcc !== -1 ? r[idxAcc] : "";
      const matchedAcc = snapshot.accounts.find((a) => accName && (a.name.includes(accName) || accName.includes(a.name.slice(0, 2))));

      await DB.saveTransaction({
        type,
        amount: amt,
        categoryId: matchedCat ? matchedCat.id : fallbackCat,
        accountId: matchedAcc ? matchedAcc.id : defaultAcc,
        toAccountId: type === "transfer" && snapshot.accounts[1] ? snapshot.accounts[1].id : null,
        date: dateStr,
        time: timeStr,
        title: (idxTitle !== -1 ? r[idxTitle] : "") || catName || "导入账单",
        note: idxNote !== -1 ? r[idxNote] : "",
        tags: idxTags !== -1 && r[idxTags] ? r[idxTags].split(/[;,，]/).map((s) => s.trim()).filter(Boolean) : ["CSV导入"]
      });
      importedCount++;
    }

    return { importedCount };
  }

  FlowLedger.sync = {
    VAULT_MAGIC,
    isFolderSyncSupported,
    onSyncStatusChange,
    getSyncState,
    initFolderSyncState,
    bindSyncFolder,
    unbindSyncFolder,
    syncWithFolder,
    exportVaultFile,
    analyzeMerge,
    applyMergePlan,
    overwriteVaultWithPackage,
    exportCSV,
    importCSVText
  };
})(window);
