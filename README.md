# DreamSS记账 (DreamSS Ledger)

<p align="left">
  <strong>零后端依赖 · 100% 本地隐私优先 · 支持端侧离线微信/支付宝截图识别 · 桌面网页 + 安卓原生 App 双端开源记账本</strong>
</p>

---

## 🌟 项目亮点

- **💻 电脑端零环境双击即用**：纯静态架构（`HTML + CSS + Vanilla JS + IndexedDB`），无任何外网 CDN 依赖，克隆或下载解压后直接双击 `index.html` 即可离线运行。
- **📱 安卓原生级体验 App**：
  - 底部五栏导航 + 单手 `4×4` 触控算式计算器（支持 `35.5 + 16 - 4` 实时求值）+ 直接调用相机拍小票。
  - **本地双引擎持久化防丢**：账单与压缩图片同时存储于内置 `IndexedDB` 与手机私有存储文件，断网可用、清缓存不丢数据。
- **✨ 端侧纯离线中文 OCR 支付截图自动填单（零流量 / 零隐私外传）**：
  - 安卓端内置离线中文 V2 文字识别引擎，无需联网、不依赖 Google Play 服务。
  - **手机截屏一键分享直达**：微信/支付宝付款后截屏 → 点击系统分享选择 **「识图记一笔 (DreamSS记账)」** → `0.3s` 自动提取**实付金额、商户名称、商品说明、支付时间、付款账户（含银行卡4位尾号匹配）与智能分类**，并自动挂载原图凭证。
  - **相册多图批量识别入账**：一次勾选多张支付截图分享至 **「批量识图记账 (DreamSS记账)」**（或点击顶栏 `✨ 识图`），自动生成批量预览台并执行**交易单号 + 同分钟同金额双重防重复检测**。
  - **商户分类自学习记忆**：优先学习你历史记过的同商户分类习惯，配合内置 `200+` 高频消费词库越用越准。
- **🖼️ 原生丝滑手势图片预览灯箱**：
  - 支持 **单击关闭**、**双击焦点放大 (`2.4x`) / 再双击还原**、**双指自由捏合缩放**、**单指/鼠标拖拽平移查看票据细节**、**下滑手势关闭** 及 `90°` 旋转。
- **🔄 多设备无损迁移与冲突感知合并**：
  - **本地网盘/文件夹实时落盘**：支持通过 `File System Access API` 绑定本地目录（OneDrive / 坚果云 / iCloud / U 盘），增量同步账单与 `SHA-256` 去重 WebP 图片。
  - **单文件完整同步包 (`.flvault`)**：一键导出含全部账单、账户、预算与高清凭证的单文件包，跨电脑/手机导入时自动基于 `UUID + 时间戳` 进行**智能增量合并与双端修改冲突可视化裁决**。
  - **Excel / CSV 报表兼容**：支持导出带 UTF-8 BOM 的 `.csv` 明细表（Excel 直开不乱码），并支持微信/支付宝 CSV 账单批量导入。

---

## 🚀 快速开始

### 1. 桌面网页端（Windows / macOS / Linux）
1. 克隆或下载本仓库代码：
   ```bash
   git clone https://github.com/Liuyucai0526/DreamSS-Ledger.git
   ```
2. 直接使用 Chrome / Edge 双击打开根目录下的 **`index.html`** 即可开始使用（若缺失 `data/portable-data.js` 可将 `data/portable-data.example.js` 复制一份，或直接打开亦不影响正常运行）。
3. 点击右上角 **「存入文件夹」** 选中项目目录后，记账数据将自动实时落盘至本地文件夹。

### 2. 安卓手机 App 编译或安装
- **直接下载安装包**：可在 GitHub Actions 构建产物（或 Releases）中下载已签名的 `.apk` 安装到 Android 7.0+ 手机。
- **本地自行编译 APK**（需 JDK 17 + Android SDK 34 + Gradle 8.7）：
  ```powershell
  cd android-native
  gradle assembleRelease
  ```
  或运行 `android-native/build-apk.ps1` 一键同步前端资源并输出签名安装包 `DreamSS记账_v1.3.apk`。

---

## 📂 目录结构

```text
├── index.html                  # 主单页应用入口（100% file:// 协议零跨域兼容）
├── css/
│   ├── variables.css           # 深浅双色 Bento 设计令牌
│   ├── layout.css              # 12 列响应式 Bento 网格与导航骨架
│   ├── components.css          # 卡片、表单、手势图片灯箱与批量识图组件
│   └── mobile.css              # 移动端全页面窄屏适配与单手触控键盘样式
├── js/
│   ├── utils.js                # 安全算式求值器、纯 JS SHA-256 与矢量图标库
│   ├── db.js                   # IndexedDB 引擎、Canvas WebP 压缩去重与软删除墓碑
│   ├── sync.js                 # 目录直连同步、.flvault 冲突感知增量合并与 CSV 引擎
│   ├── charts.js               # 自研零依赖 Retina 高分屏 Canvas/SVG 交互图表库
│   ├── ocr-parser.js           # 微信/支付宝双栏坐标重组、账户尾号匹配与防重解析器
│   ├── mobile.js               # 安卓原生桥接、离线 OCR 调度与物理返回手势拦截
│   ├── seed.js                 # 开箱演示数据与 Canvas 仿真电子发票/小票绘制器
│   └── app.js                  # 7 大核心业务视图与交互状态控制器
└── android-native/             # 安卓原生容器工程 (内置 ML Kit 离线中文 V2 OCR + 系统分享接收)
```

---

## 🔒 隐私与开源协议

- **100% 本地数据主权**：本项目不包含任何远程后端、统计埋点或云端上传逻辑；仓库 `.gitignore` 已默认忽略个人账单（`flowledger-vault.json`、`*.flvault`、`data/portable-data.js`、`images/`）与签名密钥（`*.keystore`），方便你安全地 Fork 或二次开发。
- 基于 [MIT License](./LICENSE) 开源分享。
