import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ReleaseEvent,
  ReleaseHistory,
  SubmoduleStatus,
} from "../../src/schemas/catalog.js";

const execFileAsync = promisify(execFile);

export interface SubmoduleDef {
  dirName: string; // e.g. "scoop-main"
  relPath: string; // e.g. "submodules/scoop-main"
  repo: string; // e.g. "ScoopInstaller/Main"
  branch: string;
  kind: "scoop-bucket" | "tldr" | "fig";
  bucketAlias?: string;
  needsBucketAdd?: boolean;
  descriptionZh: string;
}

export const SUBMODULE_REGISTRY: SubmoduleDef[] = [
  {
    dirName: "scoop-main",
    relPath: "submodules/scoop-main",
    repo: "ScoopInstaller/Main",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "main",
    needsBucketAdd: false,
    descriptionZh: "Scoop 默认核心命令行与便携基础工具仓库",
  },
  {
    dirName: "scoop-extras",
    relPath: "submodules/scoop-extras",
    repo: "ScoopInstaller/Extras",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "extras",
    needsBucketAdd: true,
    descriptionZh: "Scoop 图形界面桌面软件扩展仓库",
  },
  {
    dirName: "scoop-versions",
    relPath: "submodules/scoop-versions",
    repo: "ScoopInstaller/Versions",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "versions",
    needsBucketAdd: true,
    descriptionZh: "Scoop 历史版本、LTS、Beta 与 Nightly 多版本仓库",
  },
  {
    dirName: "scoop-games",
    relPath: "submodules/scoop-games",
    repo: "ScoopInstaller/Games",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "games",
    needsBucketAdd: true,
    descriptionZh: "Scoop 开源游戏、游戏启动器与周边工具仓库",
  },
  {
    dirName: "scoop-java",
    relPath: "submodules/scoop-java",
    repo: "ScoopInstaller/Java",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "java",
    needsBucketAdd: true,
    descriptionZh: "Scoop OpenJDK / Temurin / GraalVM 等 Java 发行版仓库",
  },
  {
    dirName: "scoop-nonportable",
    relPath: "submodules/scoop-nonportable",
    repo: "ScoopInstaller/Nonportable",
    branch: "master",
    kind: "scoop-bucket",
    bucketAlias: "nonportable",
    needsBucketAdd: true,
    descriptionZh: "Scoop 需系统驱动或系统服务的非便携安装包仓库",
  },
  {
    dirName: "scoop-sysinternals",
    relPath: "submodules/scoop-sysinternals",
    repo: "ScoopInstaller/Sysinternals",
    branch: "main",
    kind: "scoop-bucket",
    bucketAlias: "sysinternals",
    needsBucketAdd: true,
    descriptionZh: "微软 Sysinternals 底层进程、自启与磁盘诊断工具仓库",
  },
  {
    dirName: "tldr",
    relPath: "submodules/tldr",
    repo: "tldr-pages/tldr",
    branch: "main",
    kind: "tldr",
    descriptionZh: "社区维护的多语言 CLI 高频实战命令示例库（含 pages.zh 中文库）",
  },
  {
    dirName: "fig-autocomplete",
    relPath: "submodules/fig-autocomplete",
    repo: "withfig/autocomplete",
    branch: "master",
    kind: "fig",
    descriptionZh: "500+ 命令行工具的子命令树与参数选项 TypeScript 规范库",
  },
];

export function isSubmoduleReady(relSubmodulePath: string): boolean {
  const abs = path.resolve(process.cwd(), relSubmodulePath);
  return existsSync(path.join(abs, ".git"));
}

export async function readSubmoduleText(
  relSubmodulePath: string,
  fileInsideRepo: string,
): Promise<string | null> {
  try {
    const full = path.resolve(process.cwd(), relSubmodulePath, fileInsideRepo);
    return await readFile(full, "utf8");
  } catch {
    return null;
  }
}

function parseVersionFromSubject(subject: string): string | undefined {
  // Common Scoop commit patterns:
  // "vscode: Update to version 1.150.0"
  // "7zip@26.06: Update to version 26.06"
  // "obs-studio: Add version 30.0.0"
  // "jq: 1.7 -> 1.7.1"
  const m =
    subject.match(/(?:Update to version|Add version)\s+v?([0-9A-Za-z._+-]+)/i) ??
    subject.match(/->\s*v?([0-9][0-9A-Za-z._+-]*)/);
  return m?.[1];
}

interface RawCommitRecord {
  sha: string;
  date: string;
  subject: string;
}

// Map<"ScoopInstaller/Extras", Map<"bucket/vscode.json", RawCommitRecord[]>>
const repoHistoryCache = new Map<string, Map<string, RawCommitRecord[]>>();

function extractPackageNameFromSubject(subject: string): string | null {
  // Matches:
  // "vscode: Update to version 1.150.0"
  // "aida64business@8.50.8600: Fix hash"
  // "[autoupdate] 7zip: Update to version 26.06"
  // "feat(draw.io): ..."
  const cleaned = subject.replace(/^\[[^\]]+\]\s*/, "").trim();
  const paren = cleaned.match(/^(?:feat|fix|chore|update)\(([^)]+)\):/i);
  if (paren?.[1]) return paren[1].trim().toLowerCase();

  const colonIdx = cleaned.indexOf(":");
  if (colonIdx <= 0 || colonIdx > 60) return null;
  const prefix = cleaned.slice(0, colonIdx).trim();
  const pkg = prefix.split("@")[0].trim().toLowerCase();
  if (/^[a-z0-9._+-]+$/.test(pkg)) return pkg;
  return null;
}

export async function preloadScoopGitHistories(
  targetManifestsByRepo: Map<string, Set<string>>,
): Promise<void> {
  await Promise.all(
    Array.from(targetManifestsByRepo.entries()).map(
      async ([repoName, targetPaths]) => {
        if (targetPaths.size === 0 || repoHistoryCache.has(repoName)) return;
        const def = SUBMODULE_REGISTRY.find((s) => s.repo === repoName);
        if (!def || !isSubmoduleReady(def.relPath)) return;

        const absDir = path.resolve(process.cwd(), def.relPath);
        const fileMap = new Map<string, RawCommitRecord[]>();
        const pkgToManifest = new Map<string, string>();

        for (const p of targetPaths) {
          fileMap.set(p, []);
          const base = path.basename(p, ".json").toLowerCase();
          pkgToManifest.set(base, p);
        }

        try {
          const { stdout } = await execFileAsync(
            "git",
            ["-C", absDir, "log", "--date=short", "--pretty=%H|%ad|%s"],
            { maxBuffer: 64 * 1024 * 1024, timeout: 25_000 },
          );

          for (const rawLine of stdout.split("\n")) {
            if (!rawLine) continue;
            const firstPipe = rawLine.indexOf("|");
            const secondPipe = rawLine.indexOf("|", firstPipe + 1);
            if (firstPipe < 0 || secondPipe < 0) continue;

            const subject = rawLine.slice(secondPipe + 1);
            const pkg = extractPackageNameFromSubject(subject);
            if (!pkg) continue;

            const manifestPath = pkgToManifest.get(pkg);
            if (!manifestPath) continue;

            fileMap.get(manifestPath)!.push({
              sha: rawLine.slice(0, firstPipe),
              date: rawLine.slice(firstPipe + 1, secondPipe),
              subject,
            });
          }

          // Fallback for any manifest whose commits used non-standard subjects
          for (const [manifestPath, list] of fileMap.entries()) {
            if (list.length > 0) continue;
            try {
              const { stdout: singleOut } = await execFileAsync(
                "git",
                [
                  "-C",
                  absDir,
                  "log",
                  "-n",
                  "30",
                  "--date=short",
                  "--pretty=%H|%ad|%s",
                  "--",
                  manifestPath,
                ],
                { timeout: 8000 },
              );
              for (const line of singleOut.split("\n")) {
                if (!line.trim()) continue;
                const p1 = line.indexOf("|");
                const p2 = line.indexOf("|", p1 + 1);
                if (p1 < 0 || p2 < 0) continue;
                list.push({
                  sha: line.slice(0, p1),
                  date: line.slice(p1 + 1, p2),
                  subject: line.slice(p2 + 1),
                });
              }
            } catch {
              // ignore
            }
          }
        } catch (err) {
          console.warn(`[submodules] git log failed for ${repoName}:`, err);
        }

        repoHistoryCache.set(repoName, fileMap);
      },
    ),
  );
}

export function buildReleaseHistory(
  repoName: string,
  manifestPath: string,
): ReleaseHistory | undefined {
  const def = SUBMODULE_REGISTRY.find((s) => s.repo === repoName);
  if (!def) return undefined;
  const commits = repoHistoryCache.get(repoName)?.get(manifestPath);
  if (!commits || commits.length === 0) return undefined;

  const latestDate = commits[0].date;
  const oldestDate = commits[commits.length - 1].date;

  // Cutoff for trailing 365 days relative to now (or latest commit if ahead)
  const refTime = Math.max(
    Date.now(),
    new Date(`${latestDate}T00:00:00Z`).getTime(),
  );
  const cutoffMs = refTime - 365 * 24 * 3600 * 1000;

  let commits365d = 0;
  const events: ReleaseEvent[] = [];

  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    const t = new Date(`${c.date}T00:00:00Z`).getTime();
    const withinYear = t >= cutoffMs;
    if (withinYear) commits365d++;

    // Keep all events within past 365 days for the heatmap + at least top 12 historical events for version timeline
    if (withinYear || events.length < 12) {
      events.push({
        date: c.date,
        version: parseVersionFromSubject(c.subject),
        subject: c.subject,
        commitSha: c.sha.slice(0, 7),
        commitUrl: `https://github.com/${repoName}/commit/${c.sha}`,
      });
    }
  }

  return {
    sourceRepo: repoName,
    submodulePath: def.relPath,
    manifestPath,
    firstTrackedDate: oldestDate,
    lastUpdatedDate: latestDate,
    commits365d,
    totalCommits: commits.length,
    events,
  };
}

async function countFilesRecursive(
  dir: string,
  ext: string,
): Promise<number> {
  let count = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        count += await countFilesRecursive(full, ext);
      } else if (ent.isFile() && ent.name.endsWith(ext)) {
        count++;
      }
    }
  } catch {
    // ignore missing dir
  }
  return count;
}

export async function collectSubmoduleStatuses(): Promise<SubmoduleStatus[]> {
  const results: SubmoduleStatus[] = [];

  for (const def of SUBMODULE_REGISTRY) {
    if (!isSubmoduleReady(def.relPath)) continue;
    const absDir = path.resolve(process.cwd(), def.relPath);

    let commitSha = "";
    let commitDate = "";
    let commitSubject = "";
    try {
      const { stdout } = await execFileAsync("git", [
        "-C",
        absDir,
        "log",
        "-n",
        "1",
        "--date=short",
        "--format=%H|%ad|%s",
      ]);
      const parts = stdout.trim().split("|");
      commitSha = (parts[0] ?? "").slice(0, 7);
      commitDate = parts[1] ?? "";
      commitSubject = parts.slice(2).join("|");
    } catch {
      continue;
    }

    let totalFiles = 0;
    if (def.kind === "scoop-bucket") {
      totalFiles = await countFilesRecursive(path.join(absDir, "bucket"), ".json");
    } else if (def.kind === "tldr") {
      const zh = await countFilesRecursive(path.join(absDir, "pages.zh"), ".md");
      const en = await countFilesRecursive(path.join(absDir, "pages"), ".md");
      totalFiles = zh + en;
    } else if (def.kind === "fig") {
      totalFiles = await countFilesRecursive(path.join(absDir, "src"), ".ts");
    }

    results.push({
      path: def.relPath,
      repo: def.repo,
      url: `https://github.com/${def.repo}`,
      branch: def.branch,
      kind: def.kind,
      descriptionZh: def.descriptionZh,
      commitSha,
      commitDate,
      commitSubject,
      totalFiles,
      ingestedFiles: totalFiles,
    });
  }

  return results;
}

export interface CompactScoopPackage {
  b: string; // bucket alias: main, extras, games, versions, java, nonportable, sysinternals
  n: string; // package name
  v: string; // version
  d: string; // description
  h: string; // homepage
  l: string; // license
}

export async function writeFullScoopBucketsIndex(
  outFilePath: string,
): Promise<number> {
  const items: CompactScoopPackage[] = [];

  for (const def of SUBMODULE_REGISTRY) {
    if (def.kind !== "scoop-bucket" || !def.bucketAlias) continue;
    if (!isSubmoduleReady(def.relPath)) continue;

    const bucketDir = path.resolve(process.cwd(), def.relPath, "bucket");
    let files: string[] = [];
    try {
      files = (await readdir(bucketDir)).filter((f) => f.endsWith(".json")).sort();
    } catch {
      continue;
    }

    for (const file of files) {
      try {
        const raw = JSON.parse(
          await readFile(path.join(bucketDir, file), "utf8"),
        ) as {
          version?: string;
          description?: string | string[];
          homepage?: string;
          license?: string | { identifier?: string };
        };
        const desc = Array.isArray(raw.description)
          ? raw.description.join(" ")
          : (raw.description ?? "");
        const lic =
          typeof raw.license === "string"
            ? raw.license
            : (raw.license?.identifier ?? "");
        items.push({
          b: def.bucketAlias,
          n: file.slice(0, -5),
          v: String(raw.version ?? ""),
          d: desc.slice(0, 140),
          h: String(raw.homepage ?? ""),
          l: lic.slice(0, 36),
        });
      } catch {
        // skip malformed json if any
      }
    }
  }

  await mkdir(path.dirname(outFilePath), { recursive: true });
  await writeFile(outFilePath, JSON.stringify(items), "utf8");
  return items.length;
}
