import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import vm from "node:vm";
import { gunzipSync } from "node:zlib";
import { transform } from "esbuild";
import type {
  CliSpec,
  PlatformDownload,
  ReleaseEvent,
  ReleaseHistory,
  SubmoduleStatus,
} from "../../src/schemas/catalog.js";
import { SUBMODULE_REGISTRY, isSubmoduleReady } from "./submodules.js";

const execFileAsync = promisify(execFile);
const BULK_DIR = path.resolve(process.cwd(), "data/.cache/bulk");

async function ensureBulkFile(
  filename: string,
  url: string,
  force = false,
): Promise<string> {
  const filePath = path.join(BULK_DIR, filename);
  if (!force && existsSync(filePath)) {
    return filePath;
  }
  await mkdir(BULK_DIR, { recursive: true });
  console.log(`[bulk] Downloading ${url} -> ${filename}...`);
  const res = await fetch(url, {
    headers: { "User-Agent": "app-atlas-full-sync/1.0" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(filePath, buf);
  return filePath;
}

/* ============================================================================
   1. SCOOP: All 7 Official Git Submodules (5,858 manifests + Full Git History)
   ============================================================================ */

export interface RawScoopRecord {
  bucketAlias: string;
  repoName: string;
  submodulePath: string;
  branch: string;
  needsBucketAdd: boolean;
  name: string;
  version: string;
  description: string;
  homepage?: string;
  license?: string;
  binCommands: string[];
  hasShortcuts: boolean;
  download: PlatformDownload;
  releaseHistory?: ReleaseHistory;
}

function firstStr(v?: string | string[]): string | undefined {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && typeof v[0] === "string") return v[0];
  return undefined;
}

function cleanScoopUrl(rawUrl: string): string {
  return rawUrl.replace(/#\/[^#]*$/, "");
}

function inferType(url: string): string | undefined {
  const clean = url.split("?")[0].toLowerCase();
  for (const ext of ["7z", "zip", "msi", "exe", "dmg", "pkg", "tar.xz", "tar.gz"]) {
    if (clean.endsWith(`.${ext}`)) return ext;
  }
  return undefined;
}

function parseSha256(raw?: string | string[]): string | undefined {
  const h = firstStr(raw)?.trim();
  if (!h) return undefined;
  if (/^[a-f0-9]{64}$/i.test(h)) return h.toLowerCase();
  if (h.toLowerCase().startsWith("sha256:")) {
    const rest = h.slice(7).trim();
    if (/^[a-f0-9]{64}$/i.test(rest)) return rest.toLowerCase();
  }
  return undefined;
}

function parseBinCommands(bin: unknown): string[] {
  const cmds: string[] = [];
  if (typeof bin === "string") {
    cmds.push(path.basename(bin).replace(/\.(exe|cmd|bat|ps1)$/i, ""));
  } else if (Array.isArray(bin)) {
    for (const item of bin) {
      if (typeof item === "string") {
        cmds.push(path.basename(item).replace(/\.(exe|cmd|bat|ps1)$/i, ""));
      } else if (Array.isArray(item)) {
        // [targetExe, aliasName, args?]
        const alias = typeof item[1] === "string" ? item[1] : item[0];
        if (typeof alias === "string") {
          cmds.push(path.basename(alias).replace(/\.(exe|cmd|bat|ps1)$/i, ""));
        }
      }
    }
  }
  return Array.from(new Set(cmds.map((c) => c.trim()).filter(Boolean)));
}

function extractPkgFromCommitSubject(subject: string): string | null {
  const cleaned = subject.replace(/^\[[^\]]+\]\s*/, "").trim();
  const paren = cleaned.match(/^(?:feat|fix|chore|update)\(([^)]+)\):/i);
  if (paren?.[1]) return paren[1].trim().toLowerCase();
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx <= 0 || colonIdx > 64) return null;
  const prefix = cleaned.slice(0, colonIdx).trim();
  const pkg = prefix.split("@")[0].trim().toLowerCase();
  if (/^[a-z0-9._+-]+$/.test(pkg)) return pkg;
  return null;
}

function parseVersionFromSubject(subject: string): string | undefined {
  const m =
    subject.match(/(?:Update to version|Add version)\s+v?([0-9A-Za-z._+-]+)/i) ??
    subject.match(/->\s*v?([0-9][0-9A-Za-z._+-]*)/);
  return m?.[1];
}

export async function loadAllScoopSubmodules(): Promise<{
  records: RawScoopRecord[];
  countsByBucket: Record<string, number>;
}> {
  const records: RawScoopRecord[] = [];
  const countsByBucket: Record<string, number> = {};
  const cutoffMs = Date.now() - 365 * 24 * 3600 * 1000;

  const scoopDefs = SUBMODULE_REGISTRY.filter((s) => s.kind === "scoop-bucket");

  await Promise.all(
    scoopDefs.map(async (def) => {
      if (!isSubmoduleReady(def.relPath) || !def.bucketAlias) return;
      const absSubDir = path.resolve(process.cwd(), def.relPath);
      const bucketDir = path.join(absSubDir, "bucket");

      // 1. Parse full git commit log for ALL packages in this bucket in one ~1-3s stream
      const historyByPkg = new Map<
        string,
        {
          firstDate: string;
          lastDate: string;
          commits365d: number;
          totalCommits: number;
          events: ReleaseEvent[];
        }
      >();

      try {
        const { stdout } = await execFileAsync(
          "git",
          ["-C", absSubDir, "log", "--date=short", "--pretty=%H|%ad|%s"],
          { maxBuffer: 80 * 1024 * 1024, timeout: 30_000 },
        );

        for (const line of stdout.split("\n")) {
          if (!line) continue;
          const p1 = line.indexOf("|");
          const p2 = line.indexOf("|", p1 + 1);
          if (p1 < 0 || p2 < 0) continue;

          const subject = line.slice(p2 + 1);
          const pkg = extractPkgFromCommitSubject(subject);
          if (!pkg) continue;

          const sha = line.slice(0, p1);
          const date = line.slice(p1 + 1, p2);
          const within365 = new Date(`${date}T00:00:00Z`).getTime() >= cutoffMs;

          let rec = historyByPkg.get(pkg);
          if (!rec) {
            rec = {
              firstDate: date,
              lastDate: date,
              commits365d: 0,
              totalCommits: 0,
              events: [],
            };
            historyByPkg.set(pkg, rec);
          }
          rec.firstDate = date;
          rec.totalCommits++;
          if (within365) rec.commits365d++;

          if (within365 || rec.events.length < 10) {
            rec.events.push({
              date,
              version: parseVersionFromSubject(subject),
              subject,
              commitSha: sha.slice(0, 7),
              commitUrl: `https://github.com/${def.repo}/commit/${sha}`,
            });
          }
        }
      } catch (err) {
        console.warn(`[bulk] Scoop git log warning on ${def.repo}:`, err);
      }

      // 2. Read all bucket/*.json manifests
      let files: string[] = [];
      try {
        files = (await readdir(bucketDir)).filter((f) => f.endsWith(".json")).sort();
      } catch {
        return;
      }

      countsByBucket[def.repo] = files.length;
      const bucketRecords: RawScoopRecord[] = [];

      for (const file of files) {
        try {
          const name = file.slice(0, -5);
          const doc = JSON.parse(
            await readFile(path.join(bucketDir, file), "utf8"),
          ) as {
            version?: string;
            description?: string | string[];
            homepage?: string;
            license?: string | { identifier?: string };
            bin?: unknown;
            shortcuts?: unknown[];
            url?: string | string[];
            hash?: string | string[];
            architecture?: {
              "64bit"?: { url?: string | string[]; hash?: string | string[] };
              arm64?: { url?: string | string[]; hash?: string | string[] };
            };
          };

          const version = String(doc.version ?? "");
          const description = Array.isArray(doc.description)
            ? doc.description.join(" ")
            : String(doc.description ?? "");
          const rawLicense =
            typeof doc.license === "string"
              ? doc.license
              : doc.license?.identifier;

          const installers: PlatformDownload["installers"] = [];
          for (const pair of [
            { key: "64bit" as const, arch: "x64" },
            { key: "arm64" as const, arch: "arm64" },
          ]) {
            const blk = doc.architecture?.[pair.key];
            const u = firstStr(blk?.url);
            if (u && u.startsWith("http")) {
              const cu = cleanScoopUrl(u);
              installers.push({
                arch: pair.arch,
                url: cu,
                installerType: inferType(cu),
                sha256: parseSha256(blk?.hash),
              });
            }
          }
          if (installers.length === 0) {
            const topU = firstStr(doc.url);
            if (topU && topU.startsWith("http")) {
              const cu = cleanScoopUrl(topU);
              installers.push({
                arch: "x64",
                url: cu,
                installerType: inferType(cu),
                sha256: parseSha256(doc.hash),
              });
            }
          }

          const pkgRef = def.needsBucketAdd
            ? `${def.bucketAlias}/${name}`
            : name;
          const manifestRelPath = `bucket/${file}`;
          const hist = historyByPkg.get(name.toLowerCase());

          bucketRecords.push({
            bucketAlias: def.bucketAlias!,
            repoName: def.repo,
            submodulePath: def.relPath,
            branch: def.branch,
            needsBucketAdd: Boolean(def.needsBucketAdd),
            name,
            version,
            description,
            homepage: doc.homepage?.startsWith("http") ? doc.homepage : undefined,
            license: rawLicense,
            binCommands: parseBinCommands(doc.bin),
            hasShortcuts: Array.isArray(doc.shortcuts) && doc.shortcuts.length > 0,
            download: {
              platform: "windows",
              packageManager: "scoop",
              packageId: pkgRef,
              installCommand: def.needsBucketAdd
                ? `scoop bucket add ${def.bucketAlias} && scoop install ${pkgRef}`
                : `scoop install ${name}`,
              version: version || undefined,
              sourceRepo: def.repo,
              sourceBucket: def.bucketAlias,
              sourceManifestUrl: `https://github.com/${def.repo}/blob/${def.branch}/${manifestRelPath}`,
              installers,
            },
            releaseHistory: hist
              ? {
                  sourceRepo: def.repo,
                  submodulePath: def.relPath,
                  manifestPath: manifestRelPath,
                  firstTrackedDate: hist.firstDate,
                  lastUpdatedDate: hist.lastDate,
                  commits365d: hist.commits365d,
                  totalCommits: hist.totalCommits,
                  events: hist.events,
                }
              : undefined,
          });
        } catch {
          // skip invalid json
        }
      }

      records.push(...bucketRecords);
    }),
  );

  return { records, countsByBucket };
}

/* ============================================================================
   2. HOMEBREW: Full formula.json (8,772) + cask.json (7,909) + 365d Analytics
   ============================================================================ */

export interface RawBrewFormula {
  name: string;
  desc: string;
  homepage?: string;
  license?: string;
  version?: string;
  sourceUrl?: string;
  installs365d: number;
  downloads: PlatformDownload[];
}

export interface RawBrewCask {
  token: string;
  names: string[];
  desc: string;
  homepage?: string;
  version?: string;
  binaries: string[];
  installs365d: number;
  download: PlatformDownload;
}

export async function loadAllHomebrewBulk(force = false): Promise<{
  formulas: RawBrewFormula[];
  casks: RawBrewCask[];
}> {
  const [fPath, cPath, f365Path, c365Path] = await Promise.all([
    ensureBulkFile(
      "brew-formula.json",
      "https://formulae.brew.sh/api/formula.json",
      force,
    ),
    ensureBulkFile(
      "brew-cask.json",
      "https://formulae.brew.sh/api/cask.json",
      force,
    ),
    ensureBulkFile(
      "brew-formula-365d.json",
      "https://formulae.brew.sh/api/analytics/install-on-request/365d.json",
      force,
    ),
    ensureBulkFile(
      "brew-cask-365d.json",
      "https://formulae.brew.sh/api/analytics/cask-install/365d.json",
      force,
    ),
  ]);

  const formulaInstalls = new Map<string, number>();
  const f365Json = JSON.parse(await readFile(f365Path, "utf8")) as {
    items?: Array<{ formula?: string; count?: string }>;
  };
  for (const it of f365Json.items ?? []) {
    if (!it.formula || !it.count) continue;
    const base = it.formula.split(" ")[0];
    const num = Number(it.count.replace(/,/g, "")) || 0;
    formulaInstalls.set(base, (formulaInstalls.get(base) ?? 0) + num);
  }

  const caskInstalls = new Map<string, number>();
  const c365Json = JSON.parse(await readFile(c365Path, "utf8")) as {
    items?: Array<{ cask?: string; count?: string }>;
  };
  for (const it of c365Json.items ?? []) {
    if (!it.cask || !it.count) continue;
    const num = Number(it.count.replace(/,/g, "")) || 0;
    caskInstalls.set(it.cask, (caskInstalls.get(it.cask) ?? 0) + num);
  }

  const rawFormulas = JSON.parse(await readFile(fPath, "utf8")) as Array<{
    name: string;
    desc?: string | null;
    license?: string | null;
    homepage?: string;
    deprecated?: boolean;
    disabled?: boolean;
    versions?: { stable?: string | null };
    urls?: { stable?: { url?: string } };
  }>;

  const formulas: RawBrewFormula[] = [];
  for (const f of rawFormulas) {
    if (!f.name || f.disabled) continue;
    const dlBase: PlatformDownload = {
      platform: "macos",
      packageManager: "brew-formula",
      packageId: f.name,
      installCommand: `brew install ${f.name}`,
      version: f.versions?.stable ?? undefined,
      sourceRepo: "Homebrew/homebrew-core",
      sourceBucket: "formula",
      sourceManifestUrl: `https://formulae.brew.sh/formula/${f.name}`,
      installers: [],
    };
    formulas.push({
      name: f.name,
      desc: f.desc ?? "",
      homepage: f.homepage?.startsWith("http") ? f.homepage : undefined,
      license: f.license ?? undefined,
      version: f.versions?.stable ?? undefined,
      sourceUrl: f.urls?.stable?.url,
      installs365d: formulaInstalls.get(f.name) ?? 0,
      downloads: [dlBase, { ...dlBase, platform: "linux" }],
    });
  }

  const rawCasks = JSON.parse(await readFile(cPath, "utf8")) as Array<{
    token: string;
    name?: string[];
    desc?: string | null;
    homepage?: string;
    url?: string;
    version?: string;
    sha256?: string;
    disabled?: boolean;
    artifacts?: Array<{ binary?: unknown[] }>;
  }>;

  const casks: RawBrewCask[] = [];
  for (const c of rawCasks) {
    if (!c.token || c.disabled) continue;
    const binaries: string[] = [];
    for (const art of c.artifacts ?? []) {
      if (Array.isArray(art.binary)) {
        for (const b of art.binary) {
          if (typeof b === "string") {
            binaries.push(path.basename(b));
          }
        }
      }
    }

    const installers =
      c.url && c.url.startsWith("http")
        ? [
            {
              arch:
                c.url.includes("arm64") || c.url.includes("aarch64")
                  ? "arm64"
                  : "universal",
              url: c.url,
              installerType: inferType(c.url),
              sha256:
                c.sha256 && c.sha256 !== "no_check" ? c.sha256 : undefined,
            },
          ]
        : [];

    casks.push({
      token: c.token,
      names: Array.isArray(c.name) ? c.name : [],
      desc: c.desc ?? "",
      homepage: c.homepage?.startsWith("http") ? c.homepage : undefined,
      version: c.version?.split(",")[0],
      binaries,
      installs365d: caskInstalls.get(c.token) ?? 0,
      download: {
        platform: "macos",
        packageManager: "brew-cask",
        packageId: c.token,
        installCommand: `brew install --cask ${c.token}`,
        version: c.version?.split(",")[0],
        sourceRepo: "Homebrew/homebrew-cask",
        sourceBucket: "cask",
        sourceManifestUrl: `https://formulae.brew.sh/cask/${c.token}`,
        installers,
      },
    });
  }

  return { formulas, casks };
}

/* ============================================================================
   3. WINGET: Full 16,885 Official Microsoft SQLite Index (source.msix -> index.db)
   ============================================================================ */

export interface RawWingetRecord {
  id: string;
  name: string;
  version: string;
  moniker?: string;
  publisher?: string;
  commands: string[];
  tags: string[];
  download: PlatformDownload;
}

export async function loadAllWingetSqlite(force = false): Promise<RawWingetRecord[]> {
  const dbPath = path.join(BULK_DIR, "winget-index.db");
  if (force || !existsSync(dbPath)) {
    const msixPath = await ensureBulkFile(
      "winget-source.msix",
      "https://cdn.winget.microsoft.com/cache/source.msix",
      force,
    );
    await execFileAsync("python3", [
      "-c",
      `import zipfile; z=zipfile.ZipFile(${JSON.stringify(msixPath)}); open(${JSON.stringify(dbPath)}, 'wb').write(z.read('Public/index.db'))`,
    ]);
  }

  const db = new DatabaseSync(dbPath, { open: true });

  // Latest manifest row per unique package id
  const mainRows = db
    .prepare(
      `
      SELECT
        m.rowid AS manifest_rowid,
        i.id AS pkg_id,
        n.name AS pkg_name,
        v.version AS pkg_version,
        mk.moniker AS pkg_moniker
      FROM (
        SELECT MAX(rowid) AS max_rowid
        FROM manifest
        GROUP BY id
      ) latest
      JOIN manifest m ON m.rowid = latest.max_rowid
      JOIN ids i ON m.id = i.rowid
      JOIN names n ON m.name = n.rowid
      JOIN versions v ON m.version = v.rowid
      LEFT JOIN monikers mk ON m.moniker = mk.rowid
      `,
    )
    .all() as Array<{
    manifest_rowid: number;
    pkg_id: string;
    pkg_name: string;
    pkg_version: string;
    pkg_moniker: string | null;
  }>;

  const cmdRows = db
    .prepare(
      `
      SELECT cm.manifest AS m_id, c.command AS cmd
      FROM commands_map cm
      JOIN commands c ON cm.command = c.rowid
      `,
    )
    .all() as Array<{ m_id: number; cmd: string }>;

  const cmdsByManifest = new Map<number, string[]>();
  for (const r of cmdRows) {
    let arr = cmdsByManifest.get(r.m_id);
    if (!arr) {
      arr = [];
      cmdsByManifest.set(r.m_id, arr);
    }
    if (arr.length < 6) arr.push(r.cmd);
  }

  const tagRows = db
    .prepare(
      `
      SELECT tm.manifest AS m_id, t.tag AS tag
      FROM tags_map tm
      JOIN tags t ON tm.tag = t.rowid
      `,
    )
    .all() as Array<{ m_id: number; tag: string }>;

  const tagsByManifest = new Map<number, string[]>();
  for (const r of tagRows) {
    let arr = tagsByManifest.get(r.m_id);
    if (!arr) {
      arr = [];
      tagsByManifest.set(r.m_id, arr);
    }
    if (arr.length < 8) arr.push(r.tag);
  }

  db.close();

  const out: RawWingetRecord[] = [];
  for (const row of mainRows) {
    if (!row.pkg_id || !row.pkg_id.includes(".")) continue;
    const parts = row.pkg_id.split(".");
    const publisherPrefix = parts[0];
    const firstChar = row.pkg_id[0].toLowerCase();
    const manifestDirUrl = `https://github.com/microsoft/winget-pkgs/tree/master/manifests/${firstChar}/${parts.join("/")}`;

    const moniker =
      row.pkg_moniker && row.pkg_moniker.trim()
        ? row.pkg_moniker.trim()
        : undefined;

    out.push({
      id: row.pkg_id,
      name: row.pkg_name || row.pkg_id,
      version: row.pkg_version || "",
      moniker,
      publisher: publisherPrefix,
      commands: cmdsByManifest.get(row.manifest_rowid) ?? [],
      tags: tagsByManifest.get(row.manifest_rowid) ?? [],
      download: {
        platform: "windows",
        packageManager: "winget",
        packageId: row.pkg_id,
        installCommand: `winget install --id ${row.pkg_id} -e`,
        version: row.pkg_version || undefined,
        publisher: publisherPrefix,
        sourceRepo: "microsoft/winget-pkgs",
        sourceBucket: "winget",
        sourceManifestUrl: manifestDirUrl,
        installers: [],
      },
    });
  }

  return out;
}

/* ============================================================================
   4. FLATHUB: Full 3,462 Desktop/Console Apps from appstream.xml.gz (incl. zh!)
   ============================================================================ */

export interface RawFlathubRecord {
  id: string;
  name: string;
  nameZh?: string;
  summaryEn: string;
  summaryZh?: string;
  license?: string;
  homepage?: string;
  repoUrl?: string;
  iconUrl?: string;
  screenshots: string[];
  categories: string[];
  isConsole: boolean;
  download: PlatformDownload;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export async function loadAllFlathubXml(force = false): Promise<RawFlathubRecord[]> {
  const gzPath = await ensureBulkFile(
    "flathub-appstream.xml.gz",
    "https://dl.flathub.org/repo/appstream/x86_64/appstream.xml.gz",
    force,
  );

  const xml = gunzipSync(await readFile(gzPath)).toString("utf8");
  const out: RawFlathubRecord[] = [];

  const compRegex = /<component\b([^>]*)>([\s\S]*?)<\/component>/g;
  let match: RegExpExecArray | null;

  while ((match = compRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const body = match[2];

    const typeMatch = attrs.match(/type="([^"]+)"/);
    const ctype = typeMatch?.[1] ?? "";
    if (
      ctype !== "desktop" &&
      ctype !== "desktop-application" &&
      ctype !== "console-application"
    ) {
      continue;
    }

    const idRaw = body.match(/<id>([^<]+)<\/id>/)?.[1]?.trim();
    if (!idRaw) continue;
    const id = idRaw.replace(/\.desktop$/i, "");

    const nameEn = decodeXmlEntities(
      body.match(/<name>([^<]+)<\/name>/)?.[1]?.trim() ?? id,
    );
    const nameZhRaw = body.match(
      /<name\s+xml:lang="zh(?:[-_](?:CN|Hans))?">([^<]+)<\/name>/i,
    )?.[1];
    const nameZh = nameZhRaw ? decodeXmlEntities(nameZhRaw.trim()) : undefined;

    const summaryEn = decodeXmlEntities(
      body.match(/<summary>([^<]+)<\/summary>/)?.[1]?.trim() ?? "",
    );
    const summaryZhRaw = body.match(
      /<summary\s+xml:lang="zh(?:[-_](?:CN|Hans))?">([^<]+)<\/summary>/i,
    )?.[1];
    const summaryZh = summaryZhRaw
      ? decodeXmlEntities(summaryZhRaw.trim())
      : undefined;

    const license = body
      .match(/<project_license>([^<]+)<\/project_license>/)?.[1]
      ?.trim();

    const homepage = body
      .match(/<url\s+type="homepage">([^<]+)<\/url>/)?.[1]
      ?.trim();
    const vcsUrl = body
      .match(/<url\s+type="vcs-browser">([^<]+)<\/url>/)?.[1]
      ?.trim();

    const iconUrl = body
      .match(/<icon\b[^>]*type="remote"[^>]*>([^<]+)<\/icon>/)?.[1]
      ?.trim();

    const screenshots: string[] = [];
    const imgRegex = /<image\b[^>]*type="source"[^>]*>([^<]+)<\/image>/g;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(body)) !== null && screenshots.length < 3) {
      const u = imgMatch[1].trim();
      if (u.startsWith("http")) screenshots.push(u);
    }

    const categories: string[] = [];
    const catRegex = /<category>([^<]+)<\/category>/g;
    let catMatch: RegExpExecArray | null;
    while ((catMatch = catRegex.exec(body)) !== null) {
      categories.push(catMatch[1].trim());
    }

    out.push({
      id,
      name: nameEn,
      nameZh,
      summaryEn,
      summaryZh,
      license: license ? decodeXmlEntities(license) : undefined,
      homepage: homepage?.startsWith("http")
        ? decodeXmlEntities(homepage)
        : undefined,
      repoUrl: vcsUrl?.startsWith("http")
        ? decodeXmlEntities(vcsUrl)
        : undefined,
      iconUrl: iconUrl?.startsWith("http") ? iconUrl : undefined,
      screenshots,
      categories,
      isConsole: ctype === "console-application",
      download: {
        platform: "linux",
        packageManager: "flathub",
        packageId: id,
        installCommand: `flatpak install flathub ${id}`,
        sourceRepo: "flathub/flathub",
        sourceBucket: "appstream",
        sourceManifestUrl: `https://flathub.org/apps/${id}`,
        installers: [],
      },
    });
  }

  return out;
}

/* ============================================================================
   5. TLDR & FIG: Full Local Git Submodules (All ~5,200+ tldr + ~550+ Fig CLI specs)
   ============================================================================ */

export interface ParsedTldrEntry {
  command: string;
  summary: string;
  platform: string;
  lang: "zh" | "en";
  sourcePath: string;
  sourceUrl: string;
  examples: CliSpec["examples"];
}

function parseTldrContent(
  md: string,
  platform: string,
  lang: "zh" | "en",
): { summary: string; examples: CliSpec["examples"] } {
  const summaryLines: string[] = [];
  const examples: CliSpec["examples"] = [];
  let pendingDesc: string | null = null;

  for (const rawLine of md.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("# ")) continue;
    if (line.startsWith(">")) {
      const clean = line
        .replace(/^>\s*/, "")
        .replace(/<https?:\/\/[^>]+>/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (
        clean &&
        !clean.toLowerCase().startsWith("more information") &&
        !clean.startsWith("更多信息")
      ) {
        summaryLines.push(clean);
      }
      continue;
    }
    if (line.startsWith("- ")) {
      pendingDesc = line.slice(2).replace(/[:：]\s*$/, "").trim();
      continue;
    }
    if (pendingDesc && line.startsWith("`") && line.endsWith("`")) {
      const cmd = line.slice(1, -1).trim();
      if (cmd) {
        examples.push({ description: pendingDesc, command: cmd, lang });
      }
      pendingDesc = null;
    }
  }

  return { summary: summaryLines.join(" "), examples };
}

export async function loadAllTldrSubmodule(): Promise<{
  byCommand: Map<string, ParsedTldrEntry>;
  zhCount: number;
  enCount: number;
}> {
  const byCommand = new Map<string, ParsedTldrEntry>();
  let zhCount = 0;
  let enCount = 0;

  if (!isSubmoduleReady("submodules/tldr")) {
    return { byCommand, zhCount, enCount };
  }

  const baseDir = path.resolve(process.cwd(), "submodules/tldr");
  const platforms = [
    "common",
    "linux",
    "osx",
    "windows",
    "freebsd",
    "openbsd",
    "netbsd",
    "sunos",
    "android",
  ];

  for (const langInfo of [
    { dir: "pages.zh", lang: "zh" as const },
    { dir: "pages", lang: "en" as const },
  ]) {
    for (const plat of platforms) {
      const dirPath = path.join(baseDir, langInfo.dir, plat);
      let files: string[] = [];
      try {
        files = (await readdir(dirPath)).filter((f) => f.endsWith(".md")).sort();
      } catch {
        continue;
      }

      for (const file of files) {
        const cmdName = file.slice(0, -3).toLowerCase();
        // Prefer pages.zh over pages, and earlier platforms (common) over OS-specific
        if (byCommand.has(cmdName)) continue;

        try {
          const md = await readFile(path.join(dirPath, file), "utf8");
          const parsed = parseTldrContent(md, plat, langInfo.lang);
          if (parsed.examples.length === 0) continue;

          const relPath = `${langInfo.dir}/${plat}/${file}`;
          if (langInfo.lang === "zh") zhCount++;
          else enCount++;

          byCommand.set(cmdName, {
            command: cmdName,
            summary: parsed.summary,
            platform: plat,
            lang: langInfo.lang,
            sourcePath: relPath,
            sourceUrl: `https://github.com/tldr-pages/tldr/blob/main/${relPath}`,
            examples: parsed.examples,
          });
        } catch {
          // ignore
        }
      }
    }
  }

  return { byCommand, zhCount, enCount };
}

function createSafeStubProxy(): unknown {
  const fn = () => createSafeStubProxy();
  return new Proxy(fn, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === "default") return createSafeStubProxy();
      if (prop === "map" || prop === "filter" || prop === "slice") return () => [];
      return createSafeStubProxy();
    },
    apply() {
      return createSafeStubProxy();
    },
  });
}

interface RawFigOption {
  name?: string | string[];
  description?: string;
  isPersistent?: boolean;
  args?: { name?: string } | Array<{ name?: string }>;
}

interface RawFigSubcommand {
  name?: string | string[];
  description?: string;
  options?: RawFigOption[];
  subcommands?: RawFigSubcommand[];
}

function toStrArr(v: unknown): string[] {
  if (typeof v === "string" && v.trim()) return [v.trim()];
  if (Array.isArray(v)) {
    return v
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim());
  }
  return [];
}

function normFigOptions(raw: unknown, limit = 28): CliSpec["options"] {
  if (!Array.isArray(raw)) return [];
  const out: CliSpec["options"] = [];
  for (const it of raw as RawFigOption[]) {
    if (!it || typeof it !== "object") continue;
    const flags = toStrArr(it.name);
    if (flags.length === 0) continue;
    let argName: string | undefined;
    if (Array.isArray(it.args) && typeof it.args[0]?.name === "string") {
      argName = it.args[0].name;
    } else if (
      it.args &&
      !Array.isArray(it.args) &&
      typeof it.args.name === "string"
    ) {
      argName = it.args.name;
    }
    out.push({
      flags,
      description:
        typeof it.description === "string" && it.description.trim()
          ? it.description.trim()
          : "命令行选项",
      argName,
    });
    if (out.length >= limit) break;
  }
  return out;
}

function normFigSubs(raw: unknown, limit = 32): CliSpec["subcommands"] {
  if (!Array.isArray(raw)) return [];
  const out: CliSpec["subcommands"] = [];
  for (const s of raw as RawFigSubcommand[]) {
    if (!s || typeof s !== "object") continue;
    const names = toStrArr(s.name);
    if (names.length === 0) continue;
    const nested: Array<{ name: string; description: string }> = [];
    if (Array.isArray(s.subcommands)) {
      for (const n of s.subcommands.slice(0, 10)) {
        const nn = toStrArr(n?.name);
        if (nn.length === 0) continue;
        nested.push({
          name: nn.join(", "),
          description:
            typeof n?.description === "string" ? n.description.trim() : "",
        });
      }
    }
    out.push({
      name: names.join(", "),
      description:
        typeof s.description === "string" ? s.description.trim() : "",
      options: normFigOptions(s.options, 8),
      subcommands: nested,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export interface ParsedFigEntry {
  command: string;
  description?: string;
  sourcePath: string;
  sourceUrl: string;
  options: CliSpec["options"];
  subcommands: CliSpec["subcommands"];
}

async function evalFigFile(absPath: string): Promise<{
  description?: string;
  options?: unknown;
  subcommands?: unknown;
} | null> {
  try {
    const tsCode = await readFile(absPath, "utf8");
    const compiled = await transform(tsCode, {
      loader: "ts",
      format: "cjs",
      target: "es2022",
    });
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    vm.runInNewContext(
      compiled.code,
      {
        module: mod,
        exports: mod.exports,
        require: () => createSafeStubProxy(),
        console: { log() {}, warn() {}, error() {} },
      },
      { timeout: 250 },
    );
    const exp = (mod.exports.default ?? mod.exports) as Record<string, unknown>;
    return exp && typeof exp === "object" ? exp : null;
  } catch {
    return null;
  }
}

export async function loadAllFigSubmodule(): Promise<Map<string, ParsedFigEntry>> {
  const byCommand = new Map<string, ParsedFigEntry>();
  if (!isSubmoduleReady("submodules/fig-autocomplete")) {
    return byCommand;
  }

  const srcDir = path.resolve(process.cwd(), "submodules/fig-autocomplete/src");
  const entries = await readdir(srcDir, { withFileTypes: true });

  for (const ent of entries) {
    if (ent.name.startsWith(".") || ent.name.startsWith("@")) continue;
    let cmdName = "";
    let relPath = "";
    let absTarget = "";

    if (ent.isFile() && ent.name.endsWith(".ts")) {
      cmdName = ent.name.slice(0, -3).toLowerCase();
      relPath = `src/${ent.name}`;
      absTarget = path.join(srcDir, ent.name);
    } else if (ent.isDirectory()) {
      cmdName = ent.name.toLowerCase();
      const idxPath = path.join(srcDir, ent.name, "index.ts");
      if (existsSync(idxPath)) {
        relPath = `src/${ent.name}/index.ts`;
        absTarget = idxPath;
      } else {
        continue;
      }
    } else {
      continue;
    }

    let spec = await evalFigFile(absTarget);
    let options = normFigOptions(spec?.options);
    let subcommands = normFigSubs(spec?.subcommands);

    // Handle versioned Fig directories (e.g. src/gh/2.0.0.ts, src/docker/...)
    if (options.length === 0 && subcommands.length === 0) {
      try {
        const subDir = path.join(srcDir, cmdName);
        if (existsSync(subDir)) {
          const verFiles = (await readdir(subDir))
            .filter((f) => /^[0-9].*\.ts$/.test(f))
            .sort((a, b) =>
              a.localeCompare(b, undefined, { numeric: true }),
            );
          const latestVer = verFiles[verFiles.length - 1];
          if (latestVer) {
            relPath = `src/${cmdName}/${latestVer}`;
            spec = await evalFigFile(path.join(subDir, latestVer));
            options = normFigOptions(spec?.options);
            subcommands = normFigSubs(spec?.subcommands);
          }
        }
      } catch {
        // ignore
      }
    }

    if (options.length > 0 || subcommands.length > 0) {
      byCommand.set(cmdName, {
        command: cmdName,
        description:
          typeof spec?.description === "string"
            ? spec.description.trim()
            : undefined,
        sourcePath: relPath,
        sourceUrl: `https://github.com/withfig/autocomplete/blob/master/${relPath}`,
        options,
        subcommands,
      });
    }
  }

  return byCommand;
}

export { collectSubmoduleStatuses } from "./submodules.js";
export type { SubmoduleStatus };
