import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import type { PlatformDownload } from "../../src/schemas/catalog.js";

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
  console.log(`[linux-bulk] Downloading ${url} -> ${filename}...`);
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
   Shared Pure-JS USTAR .tar.gz Reader & Sub-package Folding Helpers
   ============================================================================ */

interface TarTextEntry {
  name: string;
  text: string;
}

function readTarGzTextEntries(
  gzBuffer: Buffer,
  predicate: (entryName: string) => boolean,
): TarTextEntry[] {
  const tar = gunzipSync(gzBuffer);
  const out: TarTextEntry[] = [];
  let off = 0;
  const len = tar.length;

  while (off + 512 <= len) {
    if (tar[off] === 0) {
      off += 512;
      continue;
    }
    const nameRaw = tar
      .subarray(off, off + 100)
      .toString("utf8")
      .replace(/\0.*$/, "");
    const prefix = tar
      .subarray(off + 345, off + 500)
      .toString("utf8")
      .replace(/\0.*$/, "");
    const fullName = prefix ? `${prefix}/${nameRaw}` : nameRaw;

    const sizeOctal = tar
      .subarray(off + 124, off + 136)
      .toString("ascii")
      .replace(/\0.*$/, "")
      .trim();
    const size = parseInt(sizeOctal || "0", 8) || 0;
    const typeFlag = tar[off + 156];
    const dataStart = off + 512;

    // '0' (ASCII 48) or '\0' (0) indicates regular file
    if ((typeFlag === 48 || typeFlag === 0) && size > 0 && predicate(fullName)) {
      out.push({
        name: fullName,
        text: tar.subarray(dataStart, dataStart + size).toString("utf8"),
      });
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}

const AUX_SUFFIX_RE =
  /-(?:dev|devel|doc|docs|dbg|dbgsym|debug|debuginfo|debugsource|common|data|libs|headers|static|openrc|runit|s6|dinit|pyc|l10n|i18n|locale|man|examples|tests|bash-completion|zsh-completion|fish-completion|completions)$/i;

const DEBUG_ONLY_RE = /-(?:dbg|dbgsym|debug|debuginfo|debugsource)$/i;

function isAuxSubpackage(pkgName: string, sourceBase: string): boolean {
  if (pkgName === sourceBase) return false;
  if (AUX_SUFFIX_RE.test(pkgName)) return true;
  if (/-lang(?:-.+)?$/i.test(pkgName) || /-l10n-.+$/i.test(pkgName)) return true;
  // Shared library split from a non-lib project (e.g. curl -> libcurl4t64)
  if (
    !sourceBase.startsWith("lib") &&
    pkgName.startsWith("lib") &&
    /[0-9]/.test(pkgName)
  ) {
    return true;
  }
  return false;
}

function isInternalCompilerShimGroup(
  sourceBase: string,
  pkgNames: string[],
): boolean {
  if (pkgNames.length === 0) return true;
  // Debian & Fedora package thousands of internal crates/Go modules purely as -dev/-devel build deps.
  // Any Rust/Go project that actually builds an executable (e.g. ripgrep, bat, hugo, lazygit) has a non-dev binary package and is kept!
  if (
    sourceBase.startsWith("rust-") ||
    sourceBase.startsWith("librust-") ||
    sourceBase.startsWith("golang-")
  ) {
    const allDev = pkgNames.every(
      (n) =>
        n.endsWith("-dev") ||
        n.endsWith("-devel") ||
        DEBUG_ONLY_RE.test(n) ||
        n.endsWith("-doc"),
    );
    if (allDev) return true;
  }
  // Skip pure debug/translation-only orphan groups
  if (pkgNames.every((n) => DEBUG_ONLY_RE.test(n))) return true;
  return false;
}

function rankPrimaryCandidate(pkgName: string, sourceBase: string): number {
  let score = 0;
  const strippedSource = sourceBase.replace(/^(?:rust|python|golang|perl|ruby)-/, "");
  if (pkgName === strippedSource && strippedSource !== sourceBase) score -= 120;
  if (pkgName === sourceBase) score -= 100;
  if (isAuxSubpackage(pkgName, sourceBase)) score += 60;
  if (DEBUG_ONLY_RE.test(pkgName)) score += 200;
  if (!sourceBase.startsWith("lib") && pkgName.startsWith("lib")) score += 40;
  score += pkgName.length * 0.5;
  return score;
}

const GUI_DEP_RE =
  /(?:^|[\s,])(?:libgtk|gtk3|gtk4|gtkmm|libqt5gui|libqt6gui|qt5-base|qt6-base|wxwidgets|libwxgtk|electron|hicolor-icon-theme|libwayland-client|wayland|libsdl2|sdl2|sdl3|libfltk|fltk)(?:$|[\s,>=:(])/i;

/* ============================================================================
   1. ARCH LINUX OFFICIAL (Pacman: core + extra + multilib)
   ============================================================================ */

export interface LinuxDistroRecord {
  sourceBase: string;
  primaryPkg: string;
  version: string;
  description: string;
  homepage?: string;
  license?: string;
  section?: string;
  isGui: boolean;
  isCli: boolean;
  cliCommands: string[];
  tags: string[];
  download: PlatformDownload;
}

interface RawArchPkg {
  repo: "core" | "extra" | "multilib";
  name: string;
  base: string;
  version: string;
  desc: string;
  url?: string;
  licenses: string[];
  sha256?: string;
  dependsText: string;
}

function parseArchDesc(
  repo: "core" | "extra" | "multilib",
  text: string,
): RawArchPkg | null {
  const sections = new Map<string, string[]>();
  let currentKey = "";
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      currentKey = "";
      continue;
    }
    if (line.startsWith("%") && line.endsWith("%") && line.length > 2) {
      currentKey = line.slice(1, -1);
      sections.set(currentKey, []);
    } else if (currentKey) {
      sections.get(currentKey)!.push(line);
    }
  }

  const name = sections.get("NAME")?.[0];
  if (!name) return null;
  const base = sections.get("BASE")?.[0] || name;
  const version = sections.get("VERSION")?.[0] || "";
  const desc = sections.get("DESC")?.[0] || "";
  const url = sections.get("URL")?.[0];
  const licenses = sections.get("LICENSE") ?? [];
  const sha256 = sections.get("SHA256SUM")?.[0];
  const dependsText = (sections.get("DEPENDS") ?? []).join(" ");

  return {
    repo,
    name,
    base,
    version,
    desc,
    url,
    licenses,
    sha256,
    dependsText,
  };
}

export async function loadAllArchPacman(force = false): Promise<{
  rawCount: number;
  records: LinuxDistroRecord[];
}> {
  const repos: Array<{
    repo: "core" | "extra" | "multilib";
    file: string;
    url: string;
  }> = [
    {
      repo: "core",
      file: "arch-core.db.tar.gz",
      url: "https://geo.mirror.pkgbuild.com/core/os/x86_64/core.db.tar.gz",
    },
    {
      repo: "extra",
      file: "arch-extra.db.tar.gz",
      url: "https://geo.mirror.pkgbuild.com/extra/os/x86_64/extra.db.tar.gz",
    },
    {
      repo: "multilib",
      file: "arch-multilib.db.tar.gz",
      url: "https://geo.mirror.pkgbuild.com/multilib/os/x86_64/multilib.db.tar.gz",
    },
  ];

  const grouped = new Map<string, RawArchPkg[]>();
  let rawCount = 0;

  for (const r of repos) {
    const gzPath = await ensureBulkFile(r.file, r.url, force);
    const buf = await readFile(gzPath);
    const entries = readTarGzTextEntries(buf, (n) => n.endsWith("/desc"));
    for (const e of entries) {
      const parsed = parseArchDesc(r.repo, e.text);
      if (!parsed) continue;
      rawCount++;
      const key = parsed.base;
      const list = grouped.get(key);
      if (list) list.push(parsed);
      else grouped.set(key, [parsed]);
    }
  }

  const records: LinuxDistroRecord[] = [];
  for (const [base, members] of grouped.entries()) {
    // Skip pure 32-bit multilib compatibility wrappers (lib32-*) unless standalone
    if (base.startsWith("lib32-")) continue;

    members.sort(
      (a, b) =>
        rankPrimaryCandidate(a.name, base) - rankPrimaryCandidate(b.name, base),
    );
    const primary = members[0];
    const subPackages = members
      .slice(1)
      .map((m) => m.name)
      .filter((n) => !DEBUG_ONLY_RE.test(n))
      .slice(0, 12);

    const isGui = members.some((m) => GUI_DEP_RE.test(m.dependsText));

    records.push({
      sourceBase: base,
      primaryPkg: primary.name,
      version: primary.version,
      description: primary.desc,
      homepage: primary.url,
      license: primary.licenses.join(" AND ") || undefined,
      section: primary.repo,
      isGui,
      isCli: !isGui,
      cliCommands: [],
      tags: [],
      download: {
        platform: "linux",
        packageManager: "pacman",
        packageId: primary.name,
        installCommand: `sudo pacman -S ${primary.name}`,
        version: primary.version,
        sourceRepo: `archlinux/${primary.repo}`,
        sourceBucket: primary.repo,
        sourceManifestUrl: `https://archlinux.org/packages/${primary.repo}/x86_64/${primary.name}/`,
        subPackages,
        installers: [],
      },
    });
  }

  return { rawCount, records };
}

/* ============================================================================
   2. ALPINE LINUX (APK: main + community — includes SPDX L: & exact cmd: binaries!)
   ============================================================================ */

interface RawAlpinePkg {
  repo: "main" | "community";
  name: string;
  origin: string;
  version: string;
  desc: string;
  url?: string;
  license?: string;
  depends: string;
  cmds: string[];
}

function parseAlpineIndex(
  repo: "main" | "community",
  text: string,
): RawAlpinePkg[] {
  const out: RawAlpinePkg[] = [];
  const blocks = text.split("\n\n");
  for (const block of blocks) {
    if (!block.trim()) continue;
    let name = "";
    let origin = "";
    let version = "";
    let desc = "";
    let url: string | undefined;
    let license: string | undefined;
    let depends = "";
    const cmds: string[] = [];

    for (const line of block.split("\n")) {
      if (line.length < 3 || line[1] !== ":") continue;
      const code = line[0];
      const val = line.slice(2).trim();
      switch (code) {
        case "P":
          name = val;
          break;
        case "o":
          origin = val;
          break;
        case "V":
          version = val;
          break;
        case "T":
          desc = val;
          break;
        case "U":
          url = val;
          break;
        case "L":
          license = val;
          break;
        case "D":
          depends = val;
          break;
        case "p": {
          for (const tok of val.split(/\s+/)) {
            if (tok.startsWith("cmd:")) {
              const cmdName = tok.slice(4).split("=")[0].trim();
              if (cmdName && !cmdName.startsWith(".")) cmds.push(cmdName);
            }
          }
          break;
        }
      }
    }
    if (!name) continue;
    out.push({
      repo,
      name,
      origin: origin || name,
      version,
      desc,
      url,
      license,
      depends,
      cmds,
    });
  }
  return out;
}

export async function loadAllAlpineApk(force = false): Promise<{
  rawCount: number;
  records: LinuxDistroRecord[];
}> {
  const repos: Array<{
    repo: "main" | "community";
    file: string;
    url: string;
  }> = [
    {
      repo: "main",
      file: "alpine-main-APKINDEX.tar.gz",
      url: "https://dl-cdn.alpinelinux.org/alpine/latest-stable/main/x86_64/APKINDEX.tar.gz",
    },
    {
      repo: "community",
      file: "alpine-community-APKINDEX.tar.gz",
      url: "https://dl-cdn.alpinelinux.org/alpine/latest-stable/community/x86_64/APKINDEX.tar.gz",
    },
  ];

  const grouped = new Map<string, RawAlpinePkg[]>();
  let rawCount = 0;

  for (const r of repos) {
    const gzPath = await ensureBulkFile(r.file, r.url, force);
    const buf = await readFile(gzPath);
    const entries = readTarGzTextEntries(
      buf,
      (n) => n === "APKINDEX" || n.endsWith("/APKINDEX"),
    );
    for (const e of entries) {
      for (const pkg of parseAlpineIndex(r.repo, e.text)) {
        rawCount++;
        const list = grouped.get(pkg.origin);
        if (list) list.push(pkg);
        else grouped.set(pkg.origin, [pkg]);
      }
    }
  }

  const records: LinuxDistroRecord[] = [];
  for (const [origin, members] of grouped.entries()) {
    if (
      isInternalCompilerShimGroup(
        origin,
        members.map((m) => m.name),
      )
    ) {
      continue;
    }

    members.sort(
      (a, b) =>
        rankPrimaryCandidate(a.name, origin) -
        rankPrimaryCandidate(b.name, origin),
    );
    const primary = members[0];
    const subPackages = members
      .slice(1)
      .map((m) => m.name)
      .filter((n) => !DEBUG_ONLY_RE.test(n))
      .slice(0, 12);

    const cliSet = new Set<string>();
    for (const cmd of primary.cmds) cliSet.add(cmd);
    if (cliSet.size === 0) {
      for (const m of members) {
        if (!isAuxSubpackage(m.name, origin)) {
          for (const cmd of m.cmds) cliSet.add(cmd);
        }
      }
    }

    const isGui =
      /so:libgtk|so:libQt5Gui|so:libQt6Gui|so:libwx_gtk|so:libSDL2|electron/i.test(
        primary.depends,
      );

    records.push({
      sourceBase: origin,
      primaryPkg: primary.name,
      version: primary.version,
      description: primary.desc,
      homepage: primary.url,
      license: primary.license,
      section: primary.repo,
      isGui,
      isCli: cliSet.size > 0 || !isGui,
      cliCommands: Array.from(cliSet).slice(0, 8),
      tags: [],
      download: {
        platform: "linux",
        packageManager: "apk",
        packageId: primary.name,
        installCommand: `sudo apk add ${primary.name}`,
        version: primary.version,
        sourceRepo: `alpinelinux/${primary.repo}`,
        sourceBucket: primary.repo,
        sourceManifestUrl: `https://pkgs.alpinelinux.org/package/edge/${primary.repo}/x86_64/${primary.name}`,
        subPackages,
        installers: [],
      },
    });
  }

  return { rawCount, records };
}

/* ============================================================================
   3. DEBIAN / UBUNTU (APT: Debian stable/main amd64 Packages.gz)
   ============================================================================ */

interface RawDebianPkg {
  name: string;
  source: string;
  version: string;
  section: string;
  homepage?: string;
  desc: string;
  depends: string;
  tagLine: string;
}

export async function loadAllDebianApt(force = false): Promise<{
  rawCount: number;
  records: LinuxDistroRecord[];
}> {
  const gzPath = await ensureBulkFile(
    "debian-main-Packages.gz",
    "https://deb.debian.org/debian/dists/stable/main/binary-amd64/Packages.gz",
    force,
  );
  const text = gunzipSync(await readFile(gzPath)).toString("utf8");

  const grouped = new Map<string, RawDebianPkg[]>();
  let rawCount = 0;

  const paragraphs = text.split("\n\n");
  for (const para of paragraphs) {
    if (!para.trim()) continue;
    let name = "";
    let source = "";
    let version = "";
    let section = "";
    let homepage: string | undefined;
    let desc = "";
    let depends = "";
    let tagLine = "";
    let currentField = "";

    for (const line of para.split("\n")) {
      if (!line) continue;
      if (line[0] === " " || line[0] === "\t") {
        if (currentField === "Tag") {
          tagLine += " " + line.trim();
        }
        continue;
      }
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      currentField = line.slice(0, colon);
      const val = line.slice(colon + 1).trim();
      switch (currentField) {
        case "Package":
          name = val;
          break;
        case "Source":
          source = val.split(/\s+/)[0].trim();
          break;
        case "Version":
          version = val;
          break;
        case "Section":
          section = val;
          break;
        case "Homepage":
          homepage = val;
          break;
        case "Description":
          desc = val;
          break;
        case "Depends":
          depends = val;
          break;
        case "Tag":
          tagLine = val;
          break;
      }
    }

    if (!name) continue;
    rawCount++;
    const sourceBase = source || name;
    const list = grouped.get(sourceBase);
    const rec: RawDebianPkg = {
      name,
      source: sourceBase,
      version,
      section,
      homepage,
      desc,
      depends,
      tagLine,
    };
    if (list) list.push(rec);
    else grouped.set(sourceBase, [rec]);
  }

  const records: LinuxDistroRecord[] = [];
  const GUI_SECTIONS = new Set(["games", "gnome", "kde", "xfce", "x11"]);

  for (const [sourceBase, members] of grouped.entries()) {
    const pkgNames = members.map((m) => m.name);
    if (isInternalCompilerShimGroup(sourceBase, pkgNames)) continue;

    // Skip pure TeXLive / localization meta bundles without standalone apps
    if (
      sourceBase.startsWith("texlive-") &&
      pkgNames.every((n) => n.endsWith("-doc"))
    ) {
      continue;
    }

    members.sort(
      (a, b) =>
        rankPrimaryCandidate(a.name, sourceBase) -
        rankPrimaryCandidate(b.name, sourceBase),
    );
    const primary = members[0];
    const subPackages = members
      .slice(1)
      .map((m) => m.name)
      .filter((n) => !DEBUG_ONLY_RE.test(n))
      .slice(0, 12);

    const hasGraphicalTag =
      primary.tagLine.includes("interface::graphical") ||
      primary.tagLine.includes("interface::x11") ||
      primary.tagLine.includes("interface::wayland") ||
      primary.tagLine.includes("x11::application");
    const hasCliTag =
      primary.tagLine.includes("interface::commandline") ||
      primary.tagLine.includes("interface::text-mode");

    const isGui =
      hasGraphicalTag ||
      GUI_SECTIONS.has(primary.section) ||
      GUI_DEP_RE.test(primary.depends);
    const isCli = hasCliTag || !isGui;

    const tags: string[] = [];
    if (primary.section) tags.push(primary.section);

    records.push({
      sourceBase,
      primaryPkg: primary.name,
      version: primary.version,
      description: primary.desc,
      homepage: primary.homepage,
      section: primary.section,
      isGui,
      isCli,
      cliCommands: [],
      tags,
      download: {
        platform: "linux",
        packageManager: "apt",
        packageId: primary.name,
        installCommand: `sudo apt install ${primary.name}`,
        version: primary.version,
        sourceRepo: "debian/main",
        sourceBucket: primary.section || "main",
        sourceManifestUrl: `https://packages.debian.org/stable/${primary.name}`,
        subPackages,
        installers: [],
      },
    });
  }

  return { rawCount, records };
}

/* ============================================================================
   4. FEDORA / RHEL (DNF: Fedora Everything primary.sqlite.zst)
   ============================================================================ */

async function ensureFedoraSqlite(force = false): Promise<string> {
  const sqlitePath = path.join(BULK_DIR, "fedora-primary.sqlite");
  const zstPath = path.join(BULK_DIR, "fedora-primary.sqlite.zst");

  if (!force && existsSync(sqlitePath)) {
    return sqlitePath;
  }

  await mkdir(BULK_DIR, { recursive: true });

  if (force || !existsSync(zstPath)) {
    const baseUrls = [
      "https://dl.fedoraproject.org/pub/fedora/linux/releases/45/Everything/x86_64/os",
      "https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Everything/x86_64/os",
      "https://dl.fedoraproject.org/pub/fedora/linux/development/rawhide/Everything/x86_64/os",
    ];
    let downloaded = false;
    for (const base of baseUrls) {
      try {
        const repomdRes = await fetch(`${base}/repodata/repomd.xml`, {
          headers: { "User-Agent": "app-atlas-full-sync/1.0" },
        });
        if (!repomdRes.ok) continue;
        const xml = await repomdRes.text();
        const match = xml.match(
          /href="(repodata\/[^"]+-primary\.sqlite\.zst)"/,
        );
        if (!match?.[1]) continue;
        await ensureBulkFile(
          "fedora-primary.sqlite.zst",
          `${base}/${match[1]}`,
          true,
        );
        downloaded = true;
        break;
      } catch {
        // try next Fedora mirror release
      }
    }
    if (!downloaded && !existsSync(zstPath)) {
      throw new Error("Unable to locate Fedora primary.sqlite.zst from repomd.xml");
    }
  }

  console.log("[linux-bulk] Decompressing fedora-primary.sqlite.zst via node:zlib zstd...");
  const compressed = await readFile(zstPath);
  const decompressed = zstdDecompressSync(compressed);
  await writeFile(sqlitePath, decompressed);
  return sqlitePath;
}

interface RawFedoraRow {
  name: string;
  version: string;
  release: string;
  summary: string;
  url: string | null;
  rpm_license: string | null;
  rpm_sourcerpm: string | null;
}

function extractSrpmBase(sourcerpm: string | null, fallbackName: string): string {
  if (!sourcerpm) return fallbackName;
  const stripped = sourcerpm.replace(/-[^-]+-[^-]+\.src\.rpm$/i, "");
  return stripped || fallbackName;
}

export async function loadAllFedoraDnf(force = false): Promise<{
  rawCount: number;
  records: LinuxDistroRecord[];
}> {
  const sqlitePath = await ensureFedoraSqlite(force);
  const db = new DatabaseSync(sqlitePath, { open: true });

  const rows = db
    .prepare(
      `SELECT name, version, release, summary, url, rpm_license, rpm_sourcerpm
       FROM packages
       WHERE arch IN ('x86_64', 'noarch')`,
    )
    .all() as unknown as RawFedoraRow[];
  db.close();

  const grouped = new Map<string, RawFedoraRow[]>();
  for (const r of rows) {
    if (!r.name) continue;
    const base = extractSrpmBase(r.rpm_sourcerpm, r.name);
    const list = grouped.get(base);
    if (list) list.push(r);
    else grouped.set(base, [r]);
  }

  const records: LinuxDistroRecord[] = [];
  for (const [sourceBase, members] of grouped.entries()) {
    const pkgNames = members.map((m) => m.name);
    if (isInternalCompilerShimGroup(sourceBase, pkgNames)) continue;

    // Skip texlive font/doc splits of 4,000+ individual LaTeX style files
    if (
      sourceBase.startsWith("texlive-") &&
      sourceBase !== "texlive" &&
      sourceBase !== "texlive-base"
    ) {
      continue;
    }

    members.sort(
      (a, b) =>
        rankPrimaryCandidate(a.name, sourceBase) -
        rankPrimaryCandidate(b.name, sourceBase),
    );
    const primary = members[0];
    const subPackages = members
      .slice(1)
      .map((m) => m.name)
      .filter((n) => !DEBUG_ONLY_RE.test(n))
      .slice(0, 12);

    const verStr = primary.release
      ? `${primary.version}-${primary.release.replace(/\.fc\d+.*$/, "")}`
      : primary.version;

    records.push({
      sourceBase,
      primaryPkg: primary.name,
      version: verStr,
      description: primary.summary || "",
      homepage: primary.url || undefined,
      license: primary.rpm_license || undefined,
      isGui: false,
      isCli: true,
      cliCommands: [],
      tags: [],
      download: {
        platform: "linux",
        packageManager: "dnf",
        packageId: primary.name,
        installCommand: `sudo dnf install ${primary.name}`,
        version: verStr,
        sourceRepo: "fedora/everything",
        sourceBucket: "fedora",
        sourceManifestUrl: `https://packages.fedoraproject.org/pkgs/${sourceBase}/${primary.name}/`,
        subPackages,
        installers: [],
      },
    });
  }

  return { rawCount: rows.length, records };
}

/* ============================================================================
   5. ARCH USER REPOSITORY (AUR: packages-meta-ext-v1.json.gz with Vote Threshold)
   ============================================================================ */

export const AUR_MIN_VOTES = 5;
export const AUR_MIN_POPULARITY = 0.05;

interface RawAurEntry {
  Name: string;
  PackageBase?: string;
  Version: string;
  Description?: string | null;
  URL?: string | null;
  NumVotes: number;
  Popularity: number;
  OutOfDate?: number | null;
  License?: string[];
  Depends?: string[];
  Keywords?: string[];
}

export interface AurFoldedRecord {
  canonicalKey: string;
  primaryPkg: string;
  version: string;
  description: string;
  homepage?: string;
  license?: string;
  votes: number;
  popularity: number;
  isGui: boolean;
  keywords: string[];
  qualified: boolean;
  download: PlatformDownload;
}

const AUR_VARIANT_SUFFIX_RE = /-(?:bin|git|appimage|nightly|beta|alpha|devel)$/i;

export function stripAurVariantSuffix(name: string): string {
  const stripped = name.replace(AUR_VARIANT_SUFFIX_RE, "");
  return stripped.length >= 2 ? stripped : name;
}

export async function loadAllAurPackages(force = false): Promise<{
  rawCount: number;
  qualifiedCount: number;
  qualifiedRecords: AurFoldedRecord[];
  byCanonicalKey: Map<string, AurFoldedRecord>;
}> {
  const gzPath = await ensureBulkFile(
    "aur-packages.json.gz",
    "https://aur.archlinux.org/packages-meta-ext-v1.json.gz",
    force,
  );
  const rawList = JSON.parse(
    gunzipSync(await readFile(gzPath)).toString("utf8"),
  ) as RawAurEntry[];

  // Group AUR variants (e.g. zen-browser-bin + zen-browser-git, yay + yay-bin + yay-git) by canonical base
  const grouped = new Map<string, RawAurEntry[]>();
  for (const item of rawList) {
    if (!item.Name) continue;
    const base = stripAurVariantSuffix(item.PackageBase || item.Name).toLowerCase();
    const list = grouped.get(base);
    if (list) list.push(item);
    else grouped.set(base, [item]);
  }

  const qualifiedRecords: AurFoldedRecord[] = [];
  const byCanonicalKey = new Map<string, AurFoldedRecord>();

  for (const [canonicalKey, members] of grouped.entries()) {
    // Pick highest-voted variant (preferring exact non-git release or -bin when votes are close)
    members.sort((a, b) => {
      const aGitPenalty = a.Name.endsWith("-git") ? 0.35 : 1;
      const bGitPenalty = b.Name.endsWith("-git") ? 0.35 : 1;
      return (
        b.NumVotes * bGitPenalty - a.NumVotes * aGitPenalty ||
        b.Popularity - a.Popularity ||
        a.Name.length - b.Name.length
      );
    });

    const primary = members[0];
    const maxVotes = Math.max(...members.map((m) => m.NumVotes || 0));
    const maxPop = Math.max(...members.map((m) => m.Popularity || 0));
    const qualified =
      maxVotes >= AUR_MIN_VOTES || maxPop >= AUR_MIN_POPULARITY;

    // Even for unqualified (<5 votes) packages, keep >=1 vote in lookup map so existing cross-platform apps can bind their AUR package!
    if (!qualified && maxVotes < 1) continue;

    const subPackages = members
      .slice(1)
      .filter((m) => m.NumVotes >= 2 || m.Name === `${canonicalKey}-bin`)
      .map((m) => m.Name)
      .slice(0, 8);

    const depsText = (primary.Depends ?? []).join(" ");
    const isGui =
      GUI_DEP_RE.test(depsText) ||
      primary.Name.endsWith("-appimage") ||
      depsText.includes("desktop-file-utils");

    const rec: AurFoldedRecord = {
      canonicalKey,
      primaryPkg: primary.Name,
      version: primary.Version,
      description: primary.Description ?? "",
      homepage: primary.URL || undefined,
      license: primary.License?.join(" AND ") || undefined,
      votes: maxVotes,
      popularity: maxPop,
      isGui,
      keywords: (primary.Keywords ?? []).slice(0, 5),
      qualified,
      download: {
        platform: "linux",
        packageManager: "aur",
        packageId: primary.Name,
        installCommand: `yay -S ${primary.Name}`,
        version: primary.Version,
        sourceRepo: "aur.archlinux.org",
        sourceBucket: "aur",
        sourceManifestUrl: `https://aur.archlinux.org/packages/${primary.Name}`,
        subPackages,
        votes: primary.NumVotes,
        installers: [],
      },
    };

    byCanonicalKey.set(canonicalKey, rec);
    if (qualified) {
      qualifiedRecords.push(rec);
    }
  }

  const rawQualifiedPkgCount = rawList.filter(
    (p) =>
      (p.NumVotes ?? 0) >= AUR_MIN_VOTES ||
      (p.Popularity ?? 0) >= AUR_MIN_POPULARITY,
  ).length;

  return {
    rawCount: rawList.length,
    qualifiedCount: rawQualifiedPkgCount,
    qualifiedRecords,
    byCanonicalKey,
  };
}
