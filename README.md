# 软件与命令行图鉴 (App & CLI Atlas)

全量跨平台软件、包管理器下载渠道与 CLI 命令行用法索引静态站点，聚合 **Windows、macOS 与 Linux 十一大开源软件源与命令文档仓库**（扫描 **36 万+ 条**上游记录，子包折叠与跨平台归并后涵盖 **8 万+ 款**独立软件与命令行工具）。

## 技术栈与架构

- **前端框架**：Astro 7 + React 19 Islands + 原生 CSS 设计系统
- **数据模型与分片**：[`src/schemas/catalog.ts`](./src/schemas/catalog.ts)（Zod 类型模型 + 14 元组紧凑检索索引 + **512 桶 FNV-1a 哈希按需详情分片**）
- **本地 Git 子模块（`.gitmodules`，共 9 个仓库）**：
  - Scoop 七大官方仓库：`Main`、`Extras`、`Versions`、`Games`、`Java`、`Nonportable`、`Sysinternals`（全量清单 + `git log` 52 周版本更新热力日历）
  - CLI 文档与参数树：`tldr-pages/tldr`（优先 `pages.zh` 中文页）+ `withfig/autocomplete`（`esbuild` + `node:vm` 提取子命令与参数选项树）
- **远程官方全量索引源（Node.js 22 内置 `node:sqlite` + `node:zlib` Gzip/Zstd + 纯 JS USTAR 解析）**：
  - **Windows**：Winget 官方 `source.msix` (`Public/index.db`)
  - **macOS / Linux**：Homebrew `formula.json` & `cask.json`（含 365 天安装量统计）
  - **Linux 原生发行版与社区源**：
    - Debian / Ubuntu `APT`（`Packages.gz`，按 `Source` 折叠拆分包）
    - Fedora / RHEL `DNF`（`primary.sqlite.zst`，按 `rpm_sourcerpm` 折叠拆分包）
    - Arch Linux `Pacman`（`core` / `extra` / `multilib` `.db.tar.gz`，按 `%BASE%` 折叠拆分包）
    - Arch `AUR`（`packages-meta-ext-v1.json.gz`，`NumVotes ≥ 5` 或 `Popularity ≥ 0.05` 基础门槛 + `-bin`/`-git` 变体折叠）
    - Alpine Linux `APK`（`main` / `community` `APKINDEX.tar.gz`，按 `o:` 折叠并提取 `cmd:*` CLI 命令与 SPDX 协议）
  - **Linux 跨发行版桌面源**：Flathub AppStream (`appstream.xml.gz`，提取中文简介、图标与截图）

## 目录结构

```text
├── .gitmodules                   # 9 个上游 Git 子模块声明（Scoop 7 仓库 + tldr + Fig）
├── submodules/                   # 本地挂载的上游子模块工作树
├── data/
│   ├── mappings/apps.json        # 可选中文简介补充与跨源别名提示（不限制全量入库）
│   └── generated/summary.json    # 构建摘要、子模块 Commit 状态与首屏热门词条
├── scripts/
│   ├── build-catalog.ts          # 十一大生态全量归一、客观评分与 512 分片生成入口
│   └── lib/                      # bulk-sources / linux-sources / license / submodules 模块
└── src/
    ├── schemas/catalog.ts        # 前后端共享 Schema、位掩码与分片哈希函数
    ├── components/               # CatalogExplorer / AppDetailView / DownloadMatrix / ReleaseCalendar / CliExplorer
    ├── layouts/BaseLayout.astro  # 导航栏与全局 Ctrl+K 毫秒级检索弹窗
    └── pages/                    # 首页 (/)、通用详情页 (/app?id=...)、/cli、/guide、/sources
```

## 快速开始

```bash
# 1. 初始化并拉取全部 9 个上游 Git 子模块
git submodule update --init --recursive

# 2. 安装依赖（需 Node.js >= 22.23）
npm install

# 3. 同步全部 11 大上游生态并生成紧凑索引与 512 个详情分片（默认启用 data/.cache/bulk 缓存）
npm run sync

# 强制重新下载远程全量包索引并重建分片
npm run sync:force

# 4. 启动开发服务器
npm run dev

# 5. 构建静态生产站点
npm run build
```
