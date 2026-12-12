import { z } from "zod";

export const CategoryIdSchema = z.enum([
  "browser-network",
  "office-knowledge",
  "media-creative",
  "archive-system",
  "communication-collab",
  "dev-editor",
  "cli-essentials",
]);

export type CategoryId = z.infer<typeof CategoryIdSchema>;

export interface CategoryMeta {
  id: CategoryId;
  name: string;
  shortName: string;
  description: string;
}

export const CATEGORIES: CategoryMeta[] = [
  {
    id: "browser-network",
    name: "浏览器与网络传输",
    shortName: "浏览器 / 网络",
    description: "网页浏览、局域网组网、抓包诊断与命令行网络请求工具",
  },
  {
    id: "office-knowledge",
    name: "文档笔记与桌面效率",
    shortName: "效率 / 文档",
    description: "笔记知识库、PDF 阅读、启动器、全局文件搜索与文档转换",
  },
  {
    id: "media-creative",
    name: "影音播放与创作处理",
    shortName: "影音 / 创作",
    description: "万能播放器、录屏直播、音视频转码压缩、图像与三维创作",
  },
  {
    id: "archive-system",
    name: "解压缩与系统工具",
    shortName: "系统 / 解压",
    description: "无广告解压缩、磁盘空间分析、启动盘制作与硬件系统监控",
  },
  {
    id: "communication-collab",
    name: "跨端传输与远程协作",
    shortName: "传输 / 协作",
    description: "局域网互传文件、点对点同步、开源远程桌面与团队沟通",
  },
  {
    id: "dev-editor",
    name: "代码编辑与开发环境",
    shortName: "编辑器 / 开发",
    description: "主流代码编辑器、现代化终端模拟器、数据库与接口调试",
  },
  {
    id: "cli-essentials",
    name: "必装命令行 (CLI) 神器",
    shortName: "CLI 神器",
    description: "文本检索、JSON 处理、版本控制、包管理与高颜值终端效率工具",
  },
];

export const PlatformIdSchema = z.enum(["windows", "macos", "linux"]);
export type PlatformId = z.infer<typeof PlatformIdSchema>;

export const InstallerArtifactSchema = z.object({
  arch: z.string(), // x64, arm64, universal, neutral
  url: z.string().url(),
  installerType: z.string().optional(), // exe, msi, msix, inno, nullsoft, zip, dmg, pkg
  sha256: z.string().optional(),
  scope: z.string().optional(),
});

export const PlatformDownloadSchema = z.object({
  platform: PlatformIdSchema,
  packageManager: z.enum(["winget", "brew-cask", "brew-formula", "flathub"]),
  packageId: z.string(),
  installCommand: z.string(),
  version: z.string().optional(),
  publisher: z.string().optional(),
  sourceManifestUrl: z.string().url().optional(),
  installers: z.array(InstallerArtifactSchema).default([]),
});

export const CliOptionSchema = z.object({
  flags: z.array(z.string()),
  description: z.string(),
  argName: z.string().optional(),
  isPersistent: z.boolean().optional(),
});

export const CliSubcommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  options: z.array(CliOptionSchema).default([]),
  subcommands: z
    .array(
      z.object({
        name: z.string(),
        description: z.string(),
      }),
    )
    .default([]),
});

export const CliExampleSchema = z.object({
  description: z.string(),
  command: z.string(),
  lang: z.enum(["zh", "en"]),
});

export const CliSpecSchema = z.object({
  binary: z.string(),
  summary: z.string(),
  tldrPlatform: z.string().optional(),
  examples: z.array(CliExampleSchema).default([]),
  options: z.array(CliOptionSchema).default([]),
  subcommands: z.array(CliSubcommandSchema).default([]),
  sources: z.array(z.string()).default([]),
});

export const AppSeedMappingSchema = z.object({
  slug: z.string(),
  name: z.string(),
  category: CategoryIdSchema,
  kind: z.enum(["gui", "cli", "hybrid"]),
  taglineZh: z.string(),
  summaryZh: z.string(),
  safetyTipZh: z.string().optional(),
  tags: z.array(z.string()).default([]),
  alternatives: z.array(z.string()).default([]),
  isOpenSource: z.boolean().default(false),
  pricing: z.enum(["free", "freemium", "paid"]).default("free"),
  fallbackHomepage: z.string().url().optional(),
  wingetId: z.string().optional(),
  brewCask: z.string().optional(),
  brewFormula: z.string().optional(),
  flathubId: z.string().optional(),
  cliBinary: z.string().optional(),
  figSpec: z.string().optional(),
  tldrPage: z.string().optional(),
});

export type AppSeedMapping = z.infer<typeof AppSeedMappingSchema>;

export const AppEntrySchema = z.object({
  slug: z.string(),
  name: z.string(),
  officialNames: z.array(z.string()).default([]),
  category: CategoryIdSchema,
  kind: z.enum(["gui", "cli", "hybrid"]),
  taglineZh: z.string(),
  summaryZh: z.string(),
  upstreamSummaryEn: z.string().optional(),
  safetyTipZh: z.string().optional(),
  homepage: z.string().url(),
  repoUrl: z.string().url().optional(),
  license: z.string().optional(),
  isOpenSource: z.boolean(),
  pricing: z.enum(["free", "freemium", "paid"]),
  iconUrl: z.string().url().optional(),
  screenshots: z.array(z.string().url()).default([]),
  platforms: z.array(PlatformIdSchema),
  downloads: z.array(PlatformDownloadSchema),
  installs365d: z.number().optional(),
  tags: z.array(z.string()).default([]),
  alternatives: z.array(z.string()).default([]),
  cli: CliSpecSchema.optional(),
  updatedAt: z.string(),
});

export type AppEntry = z.infer<typeof AppEntrySchema>;
export type CliSpec = z.infer<typeof CliSpecSchema>;
export type PlatformDownload = z.infer<typeof PlatformDownloadSchema>;

export const CatalogBundleSchema = z.object({
  generatedAt: z.string(),
  totalApps: z.number(),
  totalWithCli: z.number(),
  totalInstallers: z.number(),
  apps: z.array(AppEntrySchema),
});

export type CatalogBundle = z.infer<typeof CatalogBundleSchema>;
