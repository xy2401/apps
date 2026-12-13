import { z } from "zod";

export const CategoryIdSchema = z.enum([
  "browser-network",
  "office-knowledge",
  "media-creative",
  "archive-system",
  "communication-collab",
  "dev-editor",
  "cli-essentials",
  "games-entertainment",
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
    name: "浏览器与网络服务",
    shortName: "浏览器 / 网络",
    description: "网页浏览、Web 服务器、异地组网、防火墙抓包与网络传输工具",
  },
  {
    id: "office-knowledge",
    name: "文档笔记与桌面效率",
    shortName: "效率 / 文档",
    description: "笔记知识库、PDF 阅读、启动器、办公套件、字体与文档转换",
  },
  {
    id: "media-creative",
    name: "影音播放与图像创作",
    shortName: "影音 / 创作",
    description: "音视频播放、录屏直播、编解码器、图像绘画与三维创作",
  },
  {
    id: "archive-system",
    name: "系统内核、硬件与工具",
    shortName: "系统 / 硬件",
    description: "系统守护进程、文件系统、解压缩、磁盘硬件诊断与安全密码工具",
  },
  {
    id: "communication-collab",
    name: "跨端传输与远程协作",
    shortName: "传输 / 协作",
    description: "局域网互传、文件夹同步、SSH/远程桌面、邮件与团队即时通讯",
  },
  {
    id: "dev-editor",
    name: "开发编程与运行环境",
    shortName: "开发 / 编程",
    description: "代码编辑器、终端、编译器 SDK、基础开发库、容器与数据库",
  },
  {
    id: "cli-essentials",
    name: "命令行 (CLI) 效率工具",
    shortName: "CLI 工具",
    description: "文本检索、JSON/YAML 处理、Shell 增强与服务器运维命令",
  },
  {
    id: "games-entertainment",
    name: "游戏平台与模拟器",
    shortName: "游戏 / 娱乐",
    description: "游戏发行平台、开源单机/联机游戏、复古主机模拟器与辅助工具",
  },
];

export const PlatformIdSchema = z.enum(["windows", "macos", "linux"]);
export type PlatformId = z.infer<typeof PlatformIdSchema>;

export const PLAT_MASK = {
  windows: 1,
  macos: 2,
  linux: 4,
} as const;

export const SRC_MASK = {
  winget: 1,
  scoop: 2,
  brewFormula: 4,
  brewCask: 8,
  flathub: 16,
  github: 32,
  tldr: 64,
  fig: 128,
  apt: 256,
  dnf: 512,
  pacman: 1024,
  aur: 2048,
  apk: 4096,
} as const;

export const PackageManagerIdSchema = z.enum([
  "winget",
  "scoop",
  "brew-cask",
  "brew-formula",
  "apt",
  "dnf",
  "pacman",
  "aur",
  "apk",
  "flathub",
]);
export type PackageManagerId = z.infer<typeof PackageManagerIdSchema>;

export const LicenseFamilySchema = z.enum([
  "MIT",
  "GPL",
  "Apache-2.0",
  "AGPL",
  "MPL-2.0",
  "BSD-ISC",
  "LGPL",
  "PublicDomain",
  "OtherOSS",
  "Freeware",
  "Proprietary",
  "Unknown",
]);
export type LicenseFamily = z.infer<typeof LicenseFamilySchema>;

export interface LicenseFamilyMeta {
  id: LicenseFamily;
  label: string;
  openState: "oss" | "closed" | "unknown";
}

export const LICENSE_FAMILIES: LicenseFamilyMeta[] = [
  { id: "MIT", label: "MIT", openState: "oss" },
  { id: "GPL", label: "GPL (v2 / v3)", openState: "oss" },
  { id: "Apache-2.0", label: "Apache-2.0", openState: "oss" },
  { id: "AGPL", label: "AGPL-3.0", openState: "oss" },
  { id: "MPL-2.0", label: "MPL-2.0", openState: "oss" },
  { id: "BSD-ISC", label: "BSD / ISC", openState: "oss" },
  { id: "LGPL", label: "LGPL", openState: "oss" },
  { id: "PublicDomain", label: "Unlicense / 公有领域", openState: "oss" },
  { id: "OtherOSS", label: "其他开源协议", openState: "oss" },
  { id: "Freeware", label: "免费闭源 (Freeware)", openState: "closed" },
  { id: "Proprietary", label: "商业专有", openState: "closed" },
  { id: "Unknown", label: "未标注协议", openState: "unknown" },
];

export const SHARD_COUNT = 512;

/**
 * Deterministic 512-bucket shard hash (000..1ff) shared by Node.js builder and browser client.
 */
export function slugToShardHex(slug: string): string {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bucket = (h >>> 0) & 0x1ff;
  return bucket.toString(16).padStart(3, "0");
}

/**
 * Compact 14-element tuple for fast client-side filtering & sorting across 60,000+ apps:
 * [0:slug, 1:name, 2:summary, 3:platMask, 4:kindCode(0=gui,1=cli,2=hybrid), 5:srcMask,
 *  6:licFamIdx, 7:catIdx, 8:cliBinary("=" means same as slug), 9:licLabel("" means use LICENSE_FAMILIES[licFamIdx].label),
 *  10:domain, 11:installsOrVotes, 12:commits365d, 13:iconHint]
 */
export type CompactAppTuple = [
  string,
  string,
  string,
  number,
  number,
  number,
  number,
  number,
  string,
  string,
  string,
  number,
  number,
  string,
];

export function getTupleCliBinary(tuple: CompactAppTuple): string {
  return tuple[8] === "=" ? tuple[0] : tuple[8];
}

export function getTupleLicenseLabel(tuple: CompactAppTuple): string {
  if (tuple[9]) return tuple[9];
  return LICENSE_FAMILIES[tuple[6]]?.label ?? "";
}

export function resolveIconFromTuple(tuple: CompactAppTuple): string | undefined {
  const hint = tuple[13];
  if (hint) {
    if (hint.startsWith("@fh:")) {
      return `https://dl.flathub.org/media/${hint.slice(4)}`;
    }
    if (hint.startsWith("@gh:")) {
      return `https://avatars.githubusercontent.com/${hint.slice(4)}?s=128`;
    }
    return hint;
  }
  const domain = tuple[10];
  if (domain && domain !== "github.com" && domain.includes(".")) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
  }
  return undefined;
}

export const InstallerArtifactSchema = z.object({
  arch: z.string(),
  url: z.string(),
  installerType: z.string().optional(),
  sha256: z.string().optional(),
  scope: z.string().optional(),
});

export const PlatformDownloadSchema = z.object({
  platform: PlatformIdSchema,
  packageManager: PackageManagerIdSchema,
  packageId: z.string(),
  installCommand: z.string(),
  version: z.string().optional(),
  publisher: z.string().optional(),
  sourceRepo: z.string().optional(),
  sourceBucket: z.string().optional(),
  sourceManifestUrl: z.string().optional(),
  subPackages: z.array(z.string()).default([]),
  votes: z.number().optional(),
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
  tldrSourcePath: z.string().optional(),
  tldrSourceUrl: z.string().optional(),
  figSourcePath: z.string().optional(),
  figSourceUrl: z.string().optional(),
  examples: z.array(CliExampleSchema).default([]),
  options: z.array(CliOptionSchema).default([]),
  subcommands: z.array(CliSubcommandSchema).default([]),
  sources: z.array(z.string()).default([]),
});

export const ReleaseEventSchema = z.object({
  date: z.string(),
  version: z.string().optional(),
  subject: z.string(),
  commitSha: z.string(),
  commitUrl: z.string().optional(),
});

export type ReleaseEvent = z.infer<typeof ReleaseEventSchema>;

export const ReleaseHistorySchema = z.object({
  sourceRepo: z.string(),
  submodulePath: z.string(),
  manifestPath: z.string(),
  firstTrackedDate: z.string().optional(),
  lastUpdatedDate: z.string(),
  commits365d: z.number(),
  totalCommits: z.number(),
  events: z.array(ReleaseEventSchema).default([]),
});

export type ReleaseHistory = z.infer<typeof ReleaseHistorySchema>;

export const SubmoduleStatusSchema = z.object({
  path: z.string(),
  repo: z.string(),
  url: z.string(),
  branch: z.string(),
  kind: z.enum(["scoop-bucket", "tldr", "fig"]),
  descriptionZh: z.string(),
  commitSha: z.string(),
  commitDate: z.string(),
  commitSubject: z.string(),
  totalFiles: z.number(),
  ingestedFiles: z.number(),
});

export type SubmoduleStatus = z.infer<typeof SubmoduleStatusSchema>;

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
  homepage: z.string(),
  repoUrl: z.string().optional(),
  license: z.string(),
  licenseFamily: LicenseFamilySchema,
  isOpenSource: z.boolean(),
  openState: z.enum(["oss", "closed", "unknown"]).default("unknown"),
  pricing: z.enum(["free", "freemium", "paid"]),
  iconUrl: z.string().optional(),
  screenshots: z.array(z.string()).default([]),
  platforms: z.array(PlatformIdSchema),
  downloads: z.array(PlatformDownloadSchema),
  hasGithubRelease: z.boolean().default(false),
  installs365d: z.number().optional(),
  aurVotes: z.number().optional(),
  releaseHistory: ReleaseHistorySchema.optional(),
  tags: z.array(z.string()).default([]),
  alternatives: z.array(z.string()).default([]),
  cli: CliSpecSchema.optional(),
  score: z.number().default(0),
  updatedAt: z.string(),
});

export type AppEntry = z.infer<typeof AppEntrySchema>;
export type CliSpec = z.infer<typeof CliSpecSchema>;
export type PlatformDownload = z.infer<typeof PlatformDownloadSchema>;

export interface SourceTotals {
  winget: number;
  scoopTotal: number;
  scoopByBucket: Record<string, number>;
  brewFormula: number;
  brewCask: number;
  aptBinaryRaw: number;
  aptSourceFolded: number;
  dnfBinaryRaw: number;
  dnfSourceFolded: number;
  pacmanRaw: number;
  pacmanBaseFolded: number;
  aurRaw: number;
  aurQualified: number;
  apkBinaryRaw: number;
  apkOriginFolded: number;
  flathub: number;
  tldrZh: number;
  tldrEn: number;
  tldrUniqueCommands: number;
  figSpecs: number;
}

export interface CatalogSummary {
  generatedAt: string;
  shardCount: number;
  totalRawRecords: number;
  totalApps: number;
  totalWithCli: number;
  totalInstallers: number;
  totalReleaseHistories: number;
  sourceTotals: SourceTotals;
  submodules: SubmoduleStatus[];
  initialTopTuples: CompactAppTuple[];
  initialTopCliTuples: CompactAppTuple[];
}
