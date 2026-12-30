/* ==========================================================================
   DreamSS记账 — Android Native Bridge, Touch Keypad & Hardware Back Handler
   Works seamlessly across Android APK WebView, Mobile Browsers & Desktop PC
   ========================================================================== */
(function (global) {
  "use strict";

  const FlowLedger = (global.FlowLedger = global.FlowLedger || {});
  const U = FlowLedger.utils;
  const DB = FlowLedger.db;

  function isNativeAndroid() {
    return Boolean(global.CanionNative && typeof global.CanionNative.getAppVersion === "function");
  }

  function isMobileViewport() {
    return global.innerWidth <= 820 || isNativeAndroid();
  }

  // Sync Android Status Bar Theme
  function syncNativeTheme(theme) {
    if (isNativeAndroid() && typeof global.CanionNative.setStatusBarDark === "function") {
      try {
        global.CanionNative.setStatusBarDark(theme === "dark");
      } catch (_) {}
    }
  }

  // Dual Persistence: Mirror entire IndexedDB vault into Android native internal filesDir!
  async function mirrorToNativePhoneStorage() {
    if (!isNativeAndroid() || typeof global.CanionNative.saveVaultMirror !== "function") return;
    try {
      const [transactions, accounts, categories, budgets, attachments, deviceId, revision] = await Promise.all([
        DB.getAll("transactions"),
        DB.getAll("accounts"),
        DB.getAll("categories"),
        DB.getAll("budgets"),
        DB.getAll("attachments"),
        DB.getDeviceId(),
        DB.getMeta("revision", 0)
      ]);
      const payload = JSON.stringify({
        magic: "FLOWLEDGER_VAULT_V1",
        schemaVersion: 1,
        appName: "DreamSS记账",
        exportedAt: new Date().toISOString(),
        deviceId,
        revision,
        transactions,
        accounts,
        categories,
        budgets,
        attachments
      });
      global.CanionNative.saveVaultMirror(payload);
    } catch (_) {}
  }

  // Restore from Android Native filesDir if WebView IndexedDB was ever cleared
  function loadFromNativePhoneStorage() {
    if (!isNativeAndroid() || typeof global.CanionNative.loadVaultMirror !== "function") return null;
    try {
      const raw = global.CanionNative.loadVaultMirror();
      if (!raw) return null;
      const pkg = JSON.parse(raw);
      return pkg && pkg.magic === "FLOWLEDGER_VAULT_V1" ? pkg : null;
    } catch (_) {
      return null;
    }
  }

  // Native Share / Export File on Android (WeChat / File Manager / PC Transfer)
  function shareOrSaveOnAndroid(filename, mimeType, textContent) {
    if (!isNativeAndroid() || typeof global.CanionNative.shareTextFile !== "function") return false;
    try {
      return Boolean(global.CanionNative.shareTextFile(filename, mimeType, textContent));
    } catch (_) {
      return false;
    }
  }

  // =========================================================================
  // Native On-Device Offline Chinese OCR Bridge & System Share Image Queue
  // =========================================================================
  const pendingOcrMap = new Map();

  function isOfflineOcrSupported() {
    return (
      (isNativeAndroid() && typeof global.CanionNative.recognizeReceiptAsync === "function") ||
      typeof global.__CANION_MOCK_OCR__ === "function"
    );
  }

  function runOfflineOcr(dataUrl) {
    if (typeof global.__CANION_MOCK_OCR__ === "function") {
      return Promise.resolve(global.__CANION_MOCK_OCR__(dataUrl));
    }
    if (!isNativeAndroid() || typeof global.CanionNative.recognizeReceiptAsync !== "function") {
      return Promise.reject(
        new Error("端侧离线中文 OCR 内置于 DreamSS记账 安卓 App 中，请在安卓手机 App 内使用识图或从微信/支付宝截屏点「分享 → DreamSS记账」！")
      );
    }
    return new Promise((resolve, reject) => {
      const reqId = "ocr_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const timer = setTimeout(() => {
        if (pendingOcrMap.has(reqId)) {
          pendingOcrMap.delete(reqId);
          reject(new Error("离线识图超时，请重试"));
        }
      }, 20000);

      pendingOcrMap.set(reqId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      try {
        global.CanionNative.recognizeReceiptAsync(reqId, dataUrl);
      } catch (e) {
        clearTimeout(timer);
        pendingOcrMap.delete(reqId);
        reject(e);
      }
    });
  }

  global.CanionOnOcrResult = function (reqId, jsonStr) {
    const entry = pendingOcrMap.get(reqId);
    if (!entry) return;
    pendingOcrMap.delete(reqId);
    try {
      const parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
      if (parsed && parsed.ok) {
        entry.resolve(parsed);
      } else {
        entry.reject(new Error((parsed && parsed.error) || "未识别到清晰文字"));
      }
    } catch (e) {
      entry.reject(e);
    }
  };

  // Pull shared screenshots queued by Android Intent.ACTION_SEND / ACTION_SEND_MULTIPLE
  let drainingSharedQueue = false;
  async function drainAndroidSharedImages() {
    if (drainingSharedQueue) return;
    if (!isNativeAndroid() || typeof global.CanionNative.popNextSharedImage !== "function") return;
    if (!FlowLedger.app || typeof FlowLedger.app.processSharedDataUrls !== "function") return;

    drainingSharedQueue = true;
    try {
      const sharedItems = [];
      while (true) {
        const raw = global.CanionNative.popNextSharedImage();
        if (!raw) break;
        const item = JSON.parse(raw);
        if (item && item.dataUrl) sharedItems.push(item);
      }
      if (sharedItems.length > 0) {
        await FlowLedger.app.processSharedDataUrls(sharedItems);
      }
    } catch (err) {
      if (FlowLedger.app) FlowLedger.app.showToast("读取分享截图失败：" + err.message, { type: "error" });
    } finally {
      drainingSharedQueue = false;
    }
  }

  global.CanionNotifySharedQueue = function () {
    setTimeout(drainAndroidSharedImages, 80);
  };

  // Update Bottom Tab Bar & Contextual 2-Tab Sub-Switcher
  const PAIR_GROUPS = {
    transactions: [
      { view: "transactions", label: "账单流水" },
      { view: "calendar", label: "收支日历" }
    ],
    calendar: [
      { view: "transactions", label: "账单流水" },
      { view: "calendar", label: "收支日历" }
    ],
    analytics: [
      { view: "analytics", label: "统计图表" },
      { view: "gallery", label: "凭证画廊" }
    ],
    gallery: [
      { view: "analytics", label: "统计图表" },
      { view: "gallery", label: "凭证画廊" }
    ],
    accounts: [
      { view: "accounts", label: "资产账户" },
      { view: "sync", label: "备份与同步" }
    ],
    sync: [
      { view: "accounts", label: "资产账户" },
      { view: "sync", label: "备份与同步" }
    ]
  };

  function updateMobileNavState(currentView) {
    document.querySelectorAll(".mob-tab[data-mob-view]").forEach((btn) => {
      const v = btn.dataset.mobView;
      const isMatch =
        v === currentView ||
        (v === "transactions" && currentView === "calendar") ||
        (v === "analytics" && currentView === "gallery") ||
        (v === "accounts" && currentView === "sync");
      btn.classList.toggle("active", isMatch);
    });

    const pairBar = document.getElementById("mobilePairBar");
    if (!pairBar) return;
    const group = PAIR_GROUPS[currentView];
    if (!group) {
      pairBar.innerHTML = "";
      pairBar.classList.remove("has-tabs");
      return;
    }
    pairBar.classList.add("has-tabs");
    pairBar.innerHTML = `
      <div class="mobile-pair-segmented">
        ${group
          .map(
            (it) =>
              `<button type="button" class="${it.view === currentView ? "active" : ""}" data-pair-view="${it.view}">${it.label}</button>`
          )
          .join("")}
      </div>
    `;
    pairBar.querySelectorAll("[data-pair-view]").forEach((b) => {
      b.addEventListener("click", () => {
        if (FlowLedger.app) FlowLedger.app.switchView(b.dataset.pairView);
      });
    });
  }

  function initMobileControls() {
    if (isNativeAndroid()) {
      document.documentElement.classList.add("is-native-app");
    }

    // Prevent system soft keyboard popup on amount expression input on mobile (we have dedicated calculator pad!)
    const exprInp = document.getElementById("txExprInput");
    function updateExprInputMode() {
      if (!exprInp) return;
      if (isMobileViewport()) {
        exprInp.setAttribute("inputmode", "none");
      } else {
        exprInp.removeAttribute("inputmode");
      }
    }
    updateExprInputMode();
    global.addEventListener("resize", U.debounce(updateExprInputMode, 250));

    // Bind Bottom Tab Bar
    document.querySelectorAll(".mob-tab[data-mob-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (FlowLedger.app) FlowLedger.app.switchView(btn.dataset.mobView);
      });
    });

    const fabBtn = document.getElementById("btnMobileFabAdd");
    if (fabBtn) {
      fabBtn.addEventListener("click", () => {
        if (FlowLedger.app) FlowLedger.app.openTxModal();
      });
    }

    // Bind One-Handed Touch Calculator Keypad
    document.querySelectorAll(".calc-key[data-key]").forEach((keyBtn) => {
      keyBtn.addEventListener("click", () => {
        if (!exprInp) return;
        const k = keyBtn.dataset.key;
        if (k === "BACK") {
          exprInp.value = exprInp.value.slice(0, -1);
          exprInp.dispatchEvent(new Event("input"));
        } else if (k === "CLEAR") {
          exprInp.value = "";
          exprInp.dispatchEvent(new Event("input"));
        } else if (k === "EQUAL") {
          const res = U.evalMathExpr(exprInp.value);
          if (res.valid) {
            exprInp.value = String(res.value);
            exprInp.dispatchEvent(new Event("input"));
          }
        } else {
          exprInp.value += k;
          exprInp.dispatchEvent(new Event("input"));
        }
      });
    });

    // Camera Direct Capture Input
    const camBtn = document.getElementById("btnMobileCameraCapture");
    const camInput = document.getElementById("txCameraInput");
    if (camBtn && camInput) {
      camBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        camInput.click();
      });
    }

    // Auto-mirror to native phone storage whenever local DB changes
    const debouncedNativeMirror = U.debounce(mirrorToNativePhoneStorage, 600);
    DB.onDataChange(() => {
      debouncedNativeMirror();
    });
  }

  // Android Hardware Back Button Interceptor (called by MainActivity.java)
  global.CanionHandleBack = function () {
    const lb = document.getElementById("lightbox");
    if (lb && lb.classList.contains("open")) {
      lb.classList.remove("open");
      return "HANDLED";
    }
    const openModals = document.querySelectorAll(".modal-backdrop.open");
    if (openModals.length > 0) {
      openModals[openModals.length - 1].classList.remove("open");
      return "HANDLED";
    }
    const sb = document.getElementById("sidebar");
    if (sb && sb.classList.contains("open")) {
      sb.classList.remove("open");
      document.getElementById("sidebarBackdrop").classList.remove("open");
      return "HANDLED";
    }
    if (FlowLedger.app && FlowLedger.app.state.view !== "dashboard") {
      FlowLedger.app.switchView("dashboard");
      return "HANDLED";
    }
    return "EXIT";
  };

  document.addEventListener("DOMContentLoaded", initMobileControls);

  FlowLedger.mobile = {
    isNativeAndroid,
    isMobileViewport,
    isOfflineOcrSupported,
    runOfflineOcr,
    drainAndroidSharedImages,
    syncNativeTheme,
    mirrorToNativePhoneStorage,
    loadFromNativePhoneStorage,
    shareOrSaveOnAndroid,
    updateMobileNavState
  };
})(window);
