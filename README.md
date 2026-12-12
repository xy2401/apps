# 软件与命令行图鉴 (App & CLI Atlas)

帮助用户搞清楚**有哪些值得装的好软件、去哪里下载唯一正版安装包、以及每个 CLI 命令行工具都有哪些常用命令与参数作用**的内容优先静态站点。

## 技术栈（方案 A：内容与静态优先）

- **前端框架**：Astro + React（仅交互组件采用 Islands 按需水合）+ 纯原生 CSS 设计系统
- **数据校验模型**：前后端共享 [`src/schemas/catalog.ts`](./src/schemas/catalog.ts)（Zod 强类型校验）
- **Node.js 多源数据流水线**（`scripts/`）：
  - `scripts/fetch-brew.ts`：同步 Homebrew Cask & Formula 官方 API（版本、官网、原厂安装包 URL、SHA256、365 天真实安装热度）
  - `scripts/fetch-winget.ts`：解析微软 `microsoft/winget-pkgs` 仓库 YAML 清单（提取 Windows `x64`/`arm64` 官方直链安装包与 SHA256）
  - `scripts/fetch-flathub.ts`：同步 Flathub AppStream v2（高清图标、官方界面截图、开源仓库与许可证）
  - `scripts/fetch-cli.ts`：聚合 `tldr-pages`（优先中文库 `pages.zh`）高频实战示例 + `esbuild` 动态解析 `withfig/autocomplete` TypeScript 补全规范（子命令树与 `--flags` 参数字典）
- **全站静态搜索**：Pagefind（构建期生成 WASM 静态中文+英文全文索引，开发模式下自动回退 `/search-index.json`）

## 目录结构

```text
├── data/
│   ├── mappings/apps.json        # 跨平台软件与 CLI 精选种子映射及中文避坑说明（不被自动抓取覆盖）
│   └── generated/catalog.json    # Node.js 流水线自动聚合并通过 Zod 校验的完整图谱数据
├── scripts/                      # Node.js (tsx) 多源数据抓取与聚合脚本
└── src/
    ├── schemas/catalog.ts        # 采集端与渲染端共用的 Zod Schema
    ├── components/               # CatalogExplorer / DownloadMatrix / CliExplorer 交互岛
    ├── layouts/BaseLayout.astro  # 全局导航与 Ctrl+K Pagefind 搜索弹窗
    └── pages/                    # 首页、/app/[slug] 详情页、/cli 命令总览、/guide 正版下载指南
```

## 常用命令

```bash
# 重新拉取并合成跨平台软件与 CLI 数据（默认开启本地 HTTP 缓存加速）
npm run sync

# 忽略本地缓存，强制从上游拉取最新版本号与安装包直链
npm run sync:force

# 启动本地开发服务器
npm run dev

# 生成静态站点并构建 Pagefind 全文搜索索引
npm run build

# 本地预览生产静态构建产物（含 Pagefind WASM 搜索）
npm run preview
```
