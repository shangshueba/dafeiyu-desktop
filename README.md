# 大肥鱼桌面版（Dafeiyu Desktop）v1.4.1

> 跨平台透明桌面陪伴宠 · 7 套高精内置皮肤 · 方程式新闻实时快讯 · 币安行情哨兵 · 剪贴板 CA 速查 · GMGN / 币安只读小账本（支持 macOS & Windows）

[![Release](https://img.shields.io/github/v/release/shangshueba/dafeiyu-desktop?label=Release)](https://github.com/shangshueba/dafeiyu-desktop/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-blue)](https://github.com/shangshueba/dafeiyu-desktop/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Author X](https://img.shields.io/badge/Author-%40shangshuss-black)](https://x.com/shangshuss)

[下载最新正式版 (Win / Mac)](https://github.com/shangshueba/dafeiyu-desktop/releases/latest) · [作者的 X (@shangshuss)](https://x.com/shangshuss) · [旧版浏览器插件仓库](https://github.com/shangshueba/dafeiyu)

![大肥鱼桌面版 v1.0.0 宣传总图](promo/dafeiyu-v1.0-promo-poster.png)

---

## 项目简介

**大肥鱼桌面版** 是一款基于 Electron 构建的开源跨平台桌宠工具，为链上冲狗玩家与二级交易者提供轻量、不打扰、可直达核心信息面的桌面陪伴体验：

- 保留「大肥鱼」v0.1 原画分层立绘与 WebGL 局部网格骨骼（60 FPS 物理晃尾、眼神追随、呆毛轻摆与经典“叽”音效）。
- 内置 **7 套高精主题皮肤**（大肥鱼、奶蛙、CZ、一姐、老马、皮衣黄、懂王），并支持导入符合 `4×3` 图集规范的自定义皮肤包。
- 开箱即用：行情、快讯、CA 速查均无需填写任何 API Key；如需要查看个人资产与盈亏，可按需配置**只读权限**的 Binance 或 GMGN API。
- **v1.4.1 更新**：彻底根治长时间挂机后公网 WebSocket 节点静默丢失部分分片/买入订阅导致的聪明钱漏报——新增每 15 分钟零中断双连接平滑轮换（Make-Before-Break）、单向偏斜自愈检测、`eth_subscribe` 确认超时看门狗与更宽的回执延迟重试窗口；新增 BSC NodeReal 备用节点与 X Layer 首选节点优化，并在聪明钱工具栏增加一键「重连节点」按钮。
- **v1.4.0 更新**：聪明钱全面升级为 **7 条 EVM 公链通用监控（BSC / ETH / Base / HyperEVM / Robinhood / Elysium / X Layer）+ Solana**（所有导入的 `0x` 地址自动跨链通用、顶部一键开关并带实时连接状态）；播报气泡与动态卡片用对应公链图标替换原绿点；全新支持 **未发射内盘代币实时市值（FDV）与单价计算**（适配 Four.meme、Flap.sh、Pump.fun 及全链通用 `totalSupply` 链上估值，彻底消除 `- · -`）；优化气泡右上角 `×` 按钮为一键清空全部排队弹窗。
- **v1.3.0 更新**：全新内置 **「奶蛙」** 高精皮肤（12 套动作图集、奶油黄气泡主题、专属台词与蛙鸣点击音效）；同时加固聪明钱实时监控防漏报机制（新增 WebSocket 静默断流心跳看门狗、RPC 节点延迟重试且不再永久拉黑未就绪交易、优化聚合路由交易识别，并在系统休眠/解锁后自动重连）。
- **v1.2.0 更新**：全面升级聪明钱追踪的大名单体验——单行紧凑列表（支持 EVM / SOL 切换与备注/地址搜索，容量提升至 1000 地址并采用 EVM 分片/Solana 分批 WS 订阅）、一键导入 GMGN 导出格式、扩充至 20 种差异化提醒音效并支持按地址单独配置（切换即自动试听）、弹窗与动态卡片「去 GMGN」绿色按钮与「复制 CA」黄色按钮区分。
- **v1.1.1 更新**：彻底屏蔽第三方批量钓鱼空投、假冒 Transfer 投毒与粉尘转账，防止聪明钱监控把他人强转的诈骗币误报为买入。
- **v1.1.0 更新**：全新上线 **聪明钱实时追踪**（免 API Key 直连 EVM 四链与 Solana WebSocket），支持钱包备注名与自定义字体颜色、第一时间识别买入/卖出并弹窗、标明公链与代币并一键跳转到 GMGN 代币详情页；支持聪明钱独立提示音设置。
- **v1.0.3 更新**：CZ、何一、马斯克推文气泡与快讯收件箱展示对应人物专属头像（替换默认小圆点，一眼区分发言人）。
- **v1.0.2 更新**：新增 CZ / 何一 / 马斯克推文双路实时加速（Tree News WS 并发抢跑 ＋ 1 秒/1.5 秒专道 ETag 轮询与跨源去重），并新增 8 种消息推送提示音选择、试听与 0–100% 音量调节。
- **v1.0.1 更新**：修复方程式新闻未订阅频道挤占 200 条本地历史导致旧消息循环弹窗、以及“全部已读”水位线与桌面排队气泡未同步持久化的缺陷。

---

## 核心功能一览

1. **透明不抢焦点桌面陪伴 & 12 种互动动作**
   - macOS / Windows 双端置顶悬浮，仅在鼠标悬停角色、气泡或菜单时响应，其余区域完全点击穿透。
   - 支持跨显示器自由拖拽与坐标记忆、收进口袋休息、状态栏快捷面板、5 套工作台配色主题、中英双语切换。
   - 12 套互动动作：待机、打盹、摸头害羞、看报、落袋欢呼、递纸安慰、连点气鼓鼓、拎起摆腿、角落探头等。
2. **剪贴板 CA 自动 / 快捷速查**
   - 自动识别 EVM（`0x...`）与 Solana 合约地址或常见行情链接（GMGN / DexScreener 等），严格过滤聊天文本、交易哈希与本地路径防误触。
   - 支持手动快捷键（默认 `Cmd/Ctrl + Shift + X`）、右键菜单或小屋触发，查看实时池子价格/流动性并一键跳转 GMGN / DexScreener。
3. **方程式新闻（Equation News）实时快讯**
   - 免 API Key 直连官方 WebSocket（`wss://api.eqn.news/public/ws`）与多频道 REST 补漏。
   - 支持频道订阅、关键词/币种高亮强提醒、屏蔽词降噪、AI 中文要点与收件箱历史重播。
4. **价格异动哨兵**
   - 免 Key 直连币安公开行情流监控自选币对，支持目标价突破/跌破与短时急涨急跌告警。
   - 触发拉升时联动桌宠跳跃欢呼，大幅回调时自动切换递纸安慰动作。
5. **前台窗口智能感知 + GMGN / 币安只读小账本**
   - 单击桌宠时自动感知当前前台窗口：看 **Binance** 网页或币安桌面客户端时自动查币安总资产与 UTC 今日盈亏估算；看 **GMGN** 网页时自动识别当前链并查主币余额与 1 日已实现盈亏；其余场景摸头陪伴。
   - 内置冷却防限频与缓存机制，可在设置中改为固定模式或按网站分流。
6. **可插拔皮肤系统**
   - 支持一键切换内置皮肤或导入第三方文件夹皮肤包（含专属动作图集、主题配色、语录与点击音效），并具备路径穿越防护。

---

## 下载与安装（Windows / macOS）

普通用户请直接前往 [GitHub Releases 最新版](https://github.com/shangshueba/dafeiyu-desktop/releases/latest) 下载对应系统的安装包（**请勿使用源码页的 Download ZIP，该压缩包不含已构建的可执行文件**）：

| 系统 / 架构 | 推荐安装包 | 说明 |
| --- | --- | --- |
| **macOS (Apple Silicon M1–M4)** | `dafeiyu-1.4.1-mac-arm64.dmg` | Apple 官方签名与公证，推荐安装镜像（也提供 `dafeiyu-1.4.1-mac-arm64.zip`） |
| **macOS (Intel 芯片)** | `dafeiyu-1.4.1-mac-x64.dmg` | Apple 官方签名与公证，推荐安装镜像（也提供 `dafeiyu-1.4.1-mac-x64.zip`） |
| **Windows 10 / 11 (64 位 安装版)** | `dafeiyu-1.4.1-win-setup.exe` | NSIS 安装向导，支持自选安装目录、桌面与开始菜单快捷方式 |
| **Windows 10 / 11 (64 位 绿色便携版)** | `dafeiyu-1.4.1-win-portable.exe` | 免安装单文件，双击即可运行 |
| **完整性校验** | `SHA256SUMS.txt` | 所有构建产物的 SHA-256 校验清单 |

### macOS 安装与首次打开指引

1. 根据 Mac 芯片型号下载 `mac-arm64`（M 系列）或 `mac-x64`（Intel）对应的 `.dmg`（或 `.zip`）。
2. 双击打开 `.dmg`，将 **大肥鱼** 拖入 **Applications（应用程序）** 文件夹。
3. **直接双击打开即可**：macOS 正式包已使用 Apple Developer ID 签名并通过 **Apple 官方公证（Notarized）**，无需终端命令或额外绕过拦截，双击即可正常启动。
4. **浏览器前台感知授权（可选）**：首次在 Chrome / Edge / Safari 页面单击桌宠时，macOS 会弹出一次“自动化”授权框以读取当前活动标签页地址，点击“允许”即可实现看盘页面自动分流；若暂不授权，程序会自动回退为窗口标题识别。

### Windows 安装与首次打开指引

1. **安装版**：下载并运行 `dafeiyu-1.0.0-win-setup.exe`，按向导完成安装即可（不强制管理员权限）。
2. **绿色版**：下载 `dafeiyu-1.0.0-win-portable.exe`，放到任意文件夹双击直接运行。
3. **关于 SmartScreen 提示**：由于开源版本未购买商业代码签名证书，首次运行如弹出 Windows Defender SmartScreen 提示，点击 **更多信息 → 仍要运行**。

### 校验安装包完整性（可选）

```bash
# macOS
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

```powershell
# Windows PowerShell
Get-FileHash .\dafeiyu-1.0.0-win-setup.exe -Algorithm SHA256
```

---

## 账户 API 配置说明（可选 · 仅限只读）

- **不填任何 API 也能使用全部桌面陪伴、方程式新闻、行情异动哨兵和 CA 速查功能。**
- 若需启用个人资产小账本，请打开软件内「小屋 → 账户数据」自行填写：
  - **币安（Binance）**：在币安官方 API 管理页创建仅勾选 **允许读取（Enable Reading）** 的系统生成 API Key & Secret。**切勿开启现货/合约交易、划转或提币权限。**
  - **GMGN**：填入 GMGN 只读 API Key，并按链填写需要统计的公开钱包地址。**绝不要填入任何钱包私钥、助记词或签名凭据。**

---

## 安全与隐私承诺

- **零内置凭据**：本仓库源码与所有发行包均经过隐私审计，**不包含**任何开发者的 API Key、Secret、个人钱包地址、浏览器记录或本地配置。
- **本地系统级加密存储**：您在客户端内填写的 API 凭据仅保存在本机用户目录，并调用 Electron `safeStorage`（macOS 钥匙串 / Windows DPAPI）加密保护，不会上传至任何第三方服务器。
- **纯直连架构**：所有行情、新闻、合约与账户只读请求均从本机直接连接对应服务官网接口，无任何中转代理或遥测统计。
- **软件内检查更新**：小屋右上角“检查更新”按钮仅以只读方式请求本仓库公开的 GitHub Releases 元数据，自动匹配当前系统与芯片架构的安装包并跳转下载。

---

## 从源码运行与自行打包

环境要求：**Node.js 20+**（推荐 Node 22 LTS）与 npm。

```bash
# 1. 克隆仓库
git clone https://github.com/shangshueba/dafeiyu-desktop.git
cd dafeiyu-desktop

# 2. 安装依赖
npm ci

# 3. 运行单元测试与 Electron 冒烟测试
npm test
npm run test:smoke

# 4. 本地启动桌面版
npm start
```

### 自行构建发行安装包

```bash
# macOS (生成 arm64 + x64 DMG 与 ZIP 到 dist/)
npm run dist:mac

# Windows (建议在 Windows 环境运行，生成 NSIS 安装包与便携版到 dist/)
npm run dist:win
```

---

## 相关项目与开源协议

- 旧版浏览器陪伴扩展归档仓库：[shangshueba/dafeiyu](https://github.com/shangshueba/dafeiyu)
- 本项目基于 [MIT License](LICENSE) 开源。
- 作者：恶霸（X: [@shangshuss](https://x.com/shangshuss)）
