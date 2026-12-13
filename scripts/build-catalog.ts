import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CATEGORIES,
  LICENSE_FAMILIES,
  PLAT_MASK,
  SHARD_COUNT,
  SRC_MASK,
  getTupleCliBinary,
  slugToShardHex,
  type AppEntry,
  type CatalogSummary,
  type CategoryId,
  type CliSpec,
  type CompactAppTuple,
  type PlatformDownload,
  type PlatformId,
  type ReleaseHistory,
} from "../src/schemas/catalog.js";
import {
  collectSubmoduleStatuses,
  loadAllFigSubmodule,
  loadAllFlathubXml,
  loadAllHomebrewBulk,
  loadAllScoopSubmodules,
  loadAllTldrSubmodule,
  loadAllWingetSqlite,
} from "./lib/bulk-sources.js";
import { classifyAnyLicense } from "./lib/license.js";
import {
  loadAllAlpineApk,
  loadAllArchPacman,
  loadAllAurPackages,
  loadAllDebianApt,
  loadAllFedoraDnf,
  stripAurVariantSuffix,
  type LinuxDistroRecord,
} from "./lib/linux-sources.js";

/* ============================================================================
   URL / Repo / Cross-Distro Token Normalization & Category Inference
   ============================================================================ */

const MULTI_PROJECT_HOSTS = new Set([
  "github.com",
  "gitlab.com",
  "bitbucket.org",
  "codeberg.org",
  "sourceforge.net",
  "sr.ht",
  "git.sr.ht",
  "gnu.org",
  "nongnu.org",
  "savannah.gnu.org",
  "savannah.nongnu.org",
  "kde.org",
  "apps.kde.org",
  "gnome.org",
  "apps.gnome.org",
  "gitlab.gnome.org",
  "invent.kde.org",
  "freedesktop.org",
  "gitlab.freedesktop.org",
  "x.org",
  "gitlab.xfce.org",
  "docs.xfce.org",
  "apache.org",
  "eclipse.org",
  "mozilla.org",
  "microsoft.com",
  "learn.microsoft.com",
  "apps.microsoft.com",
  "google.com",
  "apple.com",
  "developer.apple.com",
  "pypi.org",
  "python.org",
  "crates.io",
  "docs.rs",
  "npmjs.com",
  "rubygems.org",
  "metacpan.org",
  "cpan.org",
  "hackage.haskell.org",
  "pkg.go.dev",
  "cran.r-project.org",
  "bioconductor.org",
  "pecl.php.net",
  "pear.php.net",
  "launchpad.net",
  "debian.org",
  "packages.debian.org",
  "salsa.debian.org",
  "archlinux.org",
  "aur.archlinux.org",
  "fedoraproject.org",
  "pagure.io",
  "alpinelinux.org",
  "wikipedia.org",
]);

const MULTI_PACKAGE_GH_REPOS = new Set([
  "microsoft/sysinternals",
  "microsoft/winget-pkgs",
  "homebrew/homebrew-core",
  "homebrew/homebrew-cask",
  "scoopinstaller/main",
  "scoopinstaller/extras",
  "llvm/llvm-project",
  "freedesktop/mesa",
  "systemd/systemd",
  "util-linux/util-linux",
]);

function sanitizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9+._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Normalizes distro-specific ecosystem prefixes so equivalent libraries/tools
 * across Arch, Debian, Fedora, Alpine, and Homebrew bind to one unified entity:
 * - py3-foo / python3-foo -> python-foo
 * - libfoo-perl -> perl-foo
 * - rubygem-foo -> ruby-foo
 * - ghc-foo -> haskell-foo
 */
function canonicalCrossDistroToken(raw: string): string {
  const s = sanitizeSlug(raw.replace(/-app$|-np$/i, ""));
  if (s.startsWith("py3-")) return `python-${s.slice(4)}`;
  if (s.startsWith("python3-")) return `python-${s.slice(8)}`;
  if (s.startsWith("lib") && s.endsWith("-perl") && s.length > 9) {
    return `perl-${s.slice(3, -5)}`;
  }
  if (s.startsWith("rubygem-")) return `ruby-${s.slice(8)}`;
  if (s.startsWith("ghc-") && s !== "ghc-filesystem") {
    return `haskell-${s.slice(4)}`;
  }
  return s;
}

function normDisplayKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function extractGithubRepoKey(url?: string): string | null {
  if (!url) return null;
  const m = url.match(
    /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/|$|\?|#)/i,
  );
  if (!m) return null;
  const key = m[1].replace(/\.git$/i, "").toLowerCase();
  if (
    key.split("/")[1] === "releases" ||
    MULTI_PACKAGE_GH_REPOS.has(key)
  ) {
    return null;
  }
  return key;
}

function extractDedicatedSiteKey(url?: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || MULTI_PROJECT_HOSTS.has(host)) return null;
    if (
      host.endsWith(".sourceforge.io") ||
      host.endsWith(".sourceforge.net")
    ) {
      return `${host}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
    }
    if (
      host.endsWith(".github.io") ||
      host.endsWith(".gitlab.io") ||
      host.endsWith(".readthedocs.io")
    ) {
      const seg = u.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
      return seg && seg !== "en" && seg !== "latest" ? `${host}/${seg}` : host;
    }
    const cleanPath = u.pathname
      .replace(/\/+(index\.html?|en|zh|zh-cn)?\/?$/i, "")
      .toLowerCase();
    if (cleanPath.split("/").filter(Boolean).length > 2) return null;
    return `${host}${cleanPath}`;
  } catch {
    return null;
  }
}

function extractDomain(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function inferCategory(params: {
  kind: "gui" | "cli" | "hybrid";
  name: string;
  desc: string;
  flathubCats: string[];
  scoopBuckets: string[];
  debianSection?: string;
  tags: string[];
}): CategoryId {
  const fCats = new Set(params.flathubCats.map((c) => c.toLowerCase()));
  const buckets = new Set(params.scoopBuckets);
  const sec = params.debianSection?.toLowerCase() ?? "";

  if (buckets.has("games") || fCats.has("game") || sec === "games") {
    return "games-entertainment";
  }
  if (buckets.has("java")) {
    return "dev-editor";
  }
  if (buckets.has("sysinternals")) {
    return "archive-system";
  }

  if (
    fCats.has("instantmessaging") ||
    fCats.has("chat") ||
    fCats.has("videoconference") ||
    fCats.has("email") ||
    sec === "mail" ||
    sec === "comm"
  ) {
    return "communication-collab";
  }
  if (
    fCats.has("audiovideo") ||
    fCats.has("audio") ||
    fCats.has("video") ||
    fCats.has("graphics") ||
    fCats.has("photography") ||
    sec === "sound" ||
    sec === "video" ||
    sec === "graphics"
  ) {
    return "media-creative";
  }
  if (fCats.has("development") || fCats.has("ide")) {
    return params.kind === "cli" ? "cli-essentials" : "dev-editor";
  }
  if (
    fCats.has("office") ||
    fCats.has("education") ||
    fCats.has("science") ||
    sec === "doc" ||
    sec === "tex" ||
    sec === "fonts"
  ) {
    return "office-knowledge";
  }
  if (
    fCats.has("webbrowser") ||
    fCats.has("network") ||
    fCats.has("p2p") ||
    sec === "web" ||
    sec === "net"
  ) {
    return "browser-network";
  }
  if (sec === "shells") {
    return "cli-essentials";
  }
  if (
    sec === "devel" ||
    sec === "libdevel" ||
    sec === "libs" ||
    sec === "python" ||
    sec === "perl" ||
    sec === "ruby" ||
    sec === "rust" ||
    sec === "haskell" ||
    sec === "ocaml" ||
    sec === "java" ||
    sec === "javascript" ||
    sec === "php" ||
    sec === "lisp" ||
    sec === "vcs" ||
    sec === "database"
  ) {
    return "dev-editor";
  }

  const text = `${params.name} ${params.desc} ${params.tags.join(" ")}`.toLowerCase();

  if (
    /\b(game|emulator|minecraft|steam|rpg|arcade|chess|puzzle|retroarch|wine|proton)\b/.test(
      text,
    )
  ) {
    return "games-entertainment";
  }
  if (
    /\b(browser|vpn|proxy|dns|http|nginx|caddy|packet|wireshark|torrent|ftp|sftp|download|curl|wget|network|firewall|ping|wifi)\b/.test(
      text,
    )
  ) {
    return "browser-network";
  }
  if (
    /\b(video|audio|music|media|player|codec|ffmpeg|image|photo|draw|paint|3d|render|svg|record|stream|podcast|camera|screenshot|font)\b/.test(
      text,
    )
  ) {
    return "media-creative";
  }
  if (
    /\b(chat|messenger|telegram|slack|discord|matrix|email|mail|meeting|voip|sync|remote desktop|vnc|rdp|ssh|transfer|share)\b/.test(
      text,
    )
  ) {
    return "communication-collab";
  }
  if (
    /\b(markdown|note|pdf|ebook|epub|office|spreadsheet|document|calendar|todo|flashcard|anki|dictionary|translate|launcher|clipboard|window manager)\b/.test(
      text,
    )
  ) {
    return "office-knowledge";
  }
  if (
    /\b(archive|zip|7z|rar|compress|backup|disk|filesystem|btrfs|zfs|partition|usb|iso|boot|systemd|daemon|kernel|clean|uninstall|password|keychain|hardware|cpu|gpu|battery|driver|registry|antivirus)\b/.test(
      text,
    )
  ) {
    return "archive-system";
  }
  if (
    /\b(ide|editor|compiler|sdk|jdk|library|module|bindings|python|node|perl|ruby|haskell|ocaml|lua|rust|golang|docker|podman|kubernetes|k8s|database|sql|postgres|mysql|redis|api|graphql|git|terminal|shell|debugger|linter)\b/.test(
      text,
    )
  ) {
    return params.kind === "cli" &&
      !/\b(library|module|bindings)\b/.test(text) &&
      !/^(python|py3|perl|ruby|haskell|ocaml|lua|node|r-cran|php)-/i.test(
        params.name,
      )
      ? "cli-essentials"
      : "dev-editor";
  }

  return params.kind === "cli" ? "cli-essentials" : "archive-system";
}

/* ============================================================================
   Mutable Unified Entity Builder
   ============================================================================ */

interface MutableEntity {
  slug: string;
  name: string;
  officialNames: Set<string>;
  taglineZh?: string;
  summaryZh?: string;
  summaryEn?: string;
  safetyTipZh?: string;
  explicitCategory?: CategoryId;
  explicitIsOpenSource?: boolean;
  explicitPricing?: "free" | "freemium" | "paid";
  homepage?: string;
  repoUrl?: string;
  rawLicense?: string;
  iconUrl?: string;
  screenshots: string[];
  hasGui: boolean;
  hasCli: boolean;
  cliBinaries: Set<string>;
  flathubCats: string[];
  scoopBuckets: string[];
  debianSection?: string;
  tags: Set<string>;
  alternatives: string[];
  downloads: PlatformDownload[];
  seenDownloadKeys: Set<string>;
  installs365d: number;
  aurVotes: number;
  releaseHistory?: ReleaseHistory;
  cli?: CliSpec;
}

interface ZhHintSeed {
  slug: string;
  name: string;
  category?: CategoryId;
  kind?: "gui" | "cli" | "hybrid";
  taglineZh?: string;
  summaryZh?: string;
  safetyTipZh?: string;
  tags?: string[];
  alternatives?: string[];
  isOpenSource?: boolean;
  pricing?: "free" | "freemium" | "paid";
  fallbackLicense?: string;
  fallbackHomepage?: string;
  wingetId?: string;
  scoopId?: string;
  brewCask?: string;
  brewFormula?: string;
  flathubId?: string;
  cliBinary?: string;
  figSpec?: string;
  tldrPage?: string;
}

async function main() {
  const t0 = Date.now();
  const force = process.argv.includes("--force");

  console.log(
    "[full-sync] Loading all 11 bulk upstream ecosystems (Windows, macOS, 5 Linux distros/AUR, Flathub, tldr, Fig)...",
  );
  const [
    scoopData,
    brewData,
    wingetRecords,
    flathubRecords,
    archData,
    alpineData,
    debianData,
    fedoraData,
    aurData,
    tldrData,
    figMap,
  ] = await Promise.all([
    loadAllScoopSubmodules(),
    loadAllHomebrewBulk(force),
    loadAllWingetSqlite(force),
    loadAllFlathubXml(force),
    loadAllArchPacman(force),
    loadAllAlpineApk(force),
    loadAllDebianApt(force),
    loadAllFedoraDnf(force),
    loadAllAurPackages(force),
    loadAllTldrSubmodule(),
    loadAllFigSubmodule(),
  ]);

  console.log(
    [
      `[full-sync] Raw / Folded counts:`,
      `  Windows  -> Winget: ${wingetRecords.length} | Scoop (7 submodules): ${scoopData.records.length}`,
      `  macOS    -> Brew Cask: ${brewData.casks.length} | Brew Formula: ${brewData.formulas.length}`,
      `  Linux    -> Pacman: ${archData.rawCount} (${archData.records.length} base) | APK: ${alpineData.rawCount} (${alpineData.records.length} origin) | APT: ${debianData.rawCount} (${debianData.records.length} src) | DNF: ${fedoraData.rawCount} (${fedoraData.records.length} srpm) | AUR: ${aurData.rawCount} (${aurData.qualifiedRecords.length} qualified>=5v) | Flathub: ${flathubRecords.length}`,
      `  CLI Docs -> tldr: ${tldrData.byCommand.size} cmds (zh=${tldrData.zhCount}, en=${tldrData.enCount}) | Fig: ${figMap.size}`,
    ].join("\n"),
  );

  const hintPath = path.resolve(process.cwd(), "data/mappings/apps.json");
  const hints: ZhHintSeed[] = existsSync(hintPath)
    ? (JSON.parse(await readFile(hintPath, "utf8")) as ZhHintSeed[])
    : [];

  const entities = new Map<string, MutableEntity>();
  const byGhRepo = new Map<string, MutableEntity>();
  const bySiteKey = new Map<string, MutableEntity>();
  const byNormName = new Map<string, MutableEntity>();
  const byToken = new Map<string, MutableEntity>();
  const byCliCmd = new Map<string, MutableEntity>();

  const hintByBrewCask = new Map<string, MutableEntity>();
  const hintByBrewFormula = new Map<string, MutableEntity>();
  const hintByFlathub = new Map<string, MutableEntity>();
  const hintByWinget = new Map<string, MutableEntity>();
  const hintByScoop = new Map<string, MutableEntity>();

  function registerTokenAliases(ent: MutableEntity, ...tokens: (string | undefined)[]) {
    for (const raw of tokens) {
      if (!raw) continue;
      const clean = sanitizeSlug(raw);
      if (clean.length >= 2 && !byToken.has(clean)) {
        byToken.set(clean, ent);
      }
      const cross = canonicalCrossDistroToken(raw);
      if (cross.length >= 2 && !byToken.has(cross)) {
        byToken.set(cross, ent);
      }
    }
  }

  function registerKeys(ent: MutableEntity, extraUrl?: string) {
    const gh1 = extractGithubRepoKey(ent.repoUrl);
    if (gh1 && !byGhRepo.has(gh1)) byGhRepo.set(gh1, ent);
    const gh2 = extractGithubRepoKey(ent.homepage);
    if (gh2 && !byGhRepo.has(gh2)) byGhRepo.set(gh2, ent);
    const gh3 = extractGithubRepoKey(extraUrl);
    if (gh3 && !byGhRepo.has(gh3)) byGhRepo.set(gh3, ent);

    const sk = extractDedicatedSiteKey(ent.homepage);
    if (sk && !bySiteKey.has(sk)) bySiteKey.set(sk, ent);

    const nk = normDisplayKey(ent.name);
    if (nk.length >= 3 && !byNormName.has(nk)) byNormName.set(nk, ent);

    for (const cmd of ent.cliBinaries) {
      const lc = cmd.toLowerCase();
      if (lc && !byCliCmd.has(lc)) byCliCmd.set(lc, ent);
    }
  }

  function createEntity(preferredSlug: string, name: string): MutableEntity {
    let slug = sanitizeSlug(preferredSlug) || "app";
    if (entities.has(slug)) {
      let suffix = 2;
      while (entities.has(`${slug}-${suffix}`)) suffix++;
      slug = `${slug}-${suffix}`;
    }
    const ent: MutableEntity = {
      slug,
      name,
      officialNames: new Set(),
      screenshots: [],
      hasGui: false,
      hasCli: false,
      cliBinaries: new Set(),
      flathubCats: [],
      scoopBuckets: [],
      tags: new Set(),
      alternatives: [],
      downloads: [],
      seenDownloadKeys: new Set(),
      installs365d: 0,
      aurVotes: 0,
    };
    entities.set(slug, ent);
    registerTokenAliases(ent, slug, preferredSlug);
    return ent;
  }

  function addDownload(ent: MutableEntity, dl: PlatformDownload) {
    const key = `${dl.platform}:${dl.packageManager}:${dl.packageId}`;
    if (ent.seenDownloadKeys.has(key)) return;
    ent.seenDownloadKeys.add(key);
    ent.downloads.push(dl);
  }

  // Seed optional zh hints
  for (const h of hints) {
    const ent = createEntity(h.slug, h.name);
    ent.taglineZh = h.taglineZh;
    ent.summaryZh = h.summaryZh;
    ent.safetyTipZh = h.safetyTipZh;
    ent.explicitCategory = h.category;
    ent.explicitIsOpenSource = h.isOpenSource;
    ent.explicitPricing = h.pricing;
    ent.rawLicense = h.fallbackLicense;
    ent.homepage = h.fallbackHomepage;
    if (h.kind === "gui" || h.kind === "hybrid") ent.hasGui = true;
    if (h.kind === "cli" || h.kind === "hybrid") ent.hasCli = true;
    if (h.cliBinary) ent.cliBinaries.add(h.cliBinary);
    if (h.tldrPage) ent.cliBinaries.add(h.tldrPage);
    if (h.figSpec) ent.cliBinaries.add(h.figSpec);
    for (const t of h.tags ?? []) ent.tags.add(t);
    ent.alternatives = h.alternatives ?? [];

    if (h.brewCask) {
      hintByBrewCask.set(h.brewCask.toLowerCase(), ent);
      registerTokenAliases(ent, h.brewCask);
    }
    if (h.brewFormula) {
      hintByBrewFormula.set(h.brewFormula.toLowerCase(), ent);
      registerTokenAliases(ent, h.brewFormula);
    }
    if (h.flathubId) hintByFlathub.set(h.flathubId.toLowerCase(), ent);
    if (h.wingetId) hintByWinget.set(h.wingetId.toLowerCase(), ent);
    if (h.scoopId) {
      hintByScoop.set(h.scoopId.toLowerCase(), ent);
      registerTokenAliases(ent, h.scoopId.split("/").pop());
    }
    hintByScoop.set(h.slug.toLowerCase(), ent);

    registerKeys(ent);
  }

  function matchExisting(params: {
    tokens?: (string | undefined)[];
    name?: string;
    homepage?: string;
    repoUrl?: string;
    extraUrl?: string;
  }): MutableEntity | undefined {
    for (const u of [params.repoUrl, params.homepage, params.extraUrl]) {
      const gh = extractGithubRepoKey(u);
      if (gh && byGhRepo.has(gh)) return byGhRepo.get(gh);
    }
    const sk = extractDedicatedSiteKey(params.homepage);
    if (sk && bySiteKey.has(sk)) return bySiteKey.get(sk);

    for (const tok of params.tokens ?? []) {
      if (!tok) continue;
      const cleanTok = sanitizeSlug(tok.replace(/-app$|-np$/i, ""));
      if (cleanTok.length >= 2 && byToken.has(cleanTok)) {
        return byToken.get(cleanTok);
      }
      const crossTok = canonicalCrossDistroToken(tok);
      if (crossTok.length >= 2 && byToken.has(crossTok)) {
        return byToken.get(crossTok);
      }
    }

    if (params.name) {
      const nk = normDisplayKey(params.name);
      if (nk.length >= 4 && byNormName.has(nk)) {
        return byNormName.get(nk);
      }
    }
    return undefined;
  }

  // 1. Ingest Homebrew Casks (7,909)
  for (const c of brewData.casks) {
    const primaryName = c.names[0] || c.token;
    let ent =
      hintByBrewCask.get(c.token.toLowerCase()) ??
      matchExisting({
        tokens: [c.token],
        name: primaryName,
        homepage: c.homepage,
        extraUrl: c.download.installers[0]?.url,
      });

    if (!ent) {
      ent = createEntity(c.token, primaryName);
    } else {
      registerTokenAliases(ent, c.token);
    }

    ent.hasGui = true;
    for (const n of c.names) {
      if (n.toLowerCase() !== ent.name.toLowerCase()) ent.officialNames.add(n);
    }
    if (!ent.homepage && c.homepage) ent.homepage = c.homepage;
    if (!ent.summaryEn && c.desc) ent.summaryEn = c.desc;
    const gh =
      extractGithubRepoKey(c.homepage) ??
      extractGithubRepoKey(c.download.installers[0]?.url);
    if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;

    for (const b of c.binaries) {
      ent.cliBinaries.add(b);
      ent.hasCli = true;
    }
    ent.installs365d += c.installs365d;
    addDownload(ent, c.download);
    registerKeys(ent, c.download.installers[0]?.url);
  }

  // 2. Ingest Homebrew Formulas (8,772)
  for (const f of brewData.formulas) {
    let ent =
      hintByBrewFormula.get(f.name.toLowerCase()) ??
      matchExisting({
        tokens: [f.name],
        name: f.name,
        homepage: f.homepage,
        extraUrl: f.sourceUrl,
      });

    if (!ent) {
      ent = createEntity(f.name, f.name);
    } else {
      registerTokenAliases(ent, f.name);
    }

    ent.hasCli = true;
    ent.cliBinaries.add(f.name.split("@")[0]);
    if (!ent.homepage && f.homepage) ent.homepage = f.homepage;
    if (!ent.summaryEn && f.desc) ent.summaryEn = f.desc;
    if (!ent.rawLicense && f.license) ent.rawLicense = f.license;
    const gh =
      extractGithubRepoKey(f.homepage) ?? extractGithubRepoKey(f.sourceUrl);
    if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;

    ent.installs365d += f.installs365d;
    for (const dl of f.downloads) addDownload(ent, dl);
    registerKeys(ent, f.sourceUrl);
  }

  // 3. Ingest Flathub Desktop/Console Apps (3,462 — native zh summaries & high-res icons)
  for (const fh of flathubRecords) {
    const tailId = fh.id.split(".").pop() ?? fh.id;
    let ent =
      hintByFlathub.get(fh.id.toLowerCase()) ??
      matchExisting({
        tokens: [tailId.length >= 4 ? tailId : undefined],
        name: fh.name,
        homepage: fh.homepage,
        repoUrl: fh.repoUrl,
      });

    if (!ent) {
      ent = createEntity(
        tailId.length >= 3 ? tailId : fh.id.replace(/\./g, "-"),
        fh.name,
      );
    } else if (tailId.length >= 4) {
      registerTokenAliases(ent, tailId);
    }

    if (fh.isConsole) ent.hasCli = true;
    else ent.hasGui = true;

    if (fh.nameZh && fh.nameZh.toLowerCase() !== ent.name.toLowerCase()) {
      ent.officialNames.add(fh.nameZh);
    }
    if (!ent.taglineZh && fh.summaryZh) ent.taglineZh = fh.summaryZh;
    if (!ent.summaryEn && fh.summaryEn) ent.summaryEn = fh.summaryEn;
    if (!ent.homepage && fh.homepage) ent.homepage = fh.homepage;
    if (!ent.repoUrl && fh.repoUrl) ent.repoUrl = fh.repoUrl;
    if (!ent.rawLicense && fh.license) ent.rawLicense = fh.license;
    if (!ent.iconUrl && fh.iconUrl) ent.iconUrl = fh.iconUrl;
    if (ent.screenshots.length === 0 && fh.screenshots.length > 0) {
      ent.screenshots = fh.screenshots;
    }
    ent.flathubCats.push(...fh.categories);
    addDownload(ent, fh.download);
    registerKeys(ent);
  }

  // 4. Ingest Scoop 7 Git Submodules (5,858 + full Git release heatmaps)
  for (const sc of scoopData.records) {
    const pkgKey = sc.needsBucketAdd
      ? `${sc.bucketAlias}/${sc.name}`.toLowerCase()
      : sc.name.toLowerCase();

    let ent =
      hintByScoop.get(pkgKey) ??
      hintByScoop.get(sc.name.toLowerCase()) ??
      matchExisting({
        tokens: [sc.name],
        name: sc.name,
        homepage: sc.homepage,
        extraUrl: sc.download.installers[0]?.url,
      });

    if (!ent) {
      ent = createEntity(sc.name, sc.name);
    } else {
      registerTokenAliases(ent, sc.name);
    }

    if (
      sc.hasShortcuts ||
      sc.bucketAlias === "extras" ||
      sc.bucketAlias === "games" ||
      sc.bucketAlias === "nonportable"
    ) {
      ent.hasGui = true;
    }
    if (sc.binCommands.length > 0 || sc.bucketAlias === "main") {
      if (!sc.hasShortcuts) ent.hasCli = true;
      for (const cmd of sc.binCommands) {
        ent.cliBinaries.add(cmd);
      }
    }

    if (!ent.homepage && sc.homepage) ent.homepage = sc.homepage;
    if (!ent.summaryEn && sc.description) ent.summaryEn = sc.description;
    if (!ent.rawLicense && sc.license) ent.rawLicense = sc.license;
    const gh =
      extractGithubRepoKey(sc.homepage) ??
      extractGithubRepoKey(sc.download.installers[0]?.url);
    if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;

    ent.scoopBuckets.push(sc.bucketAlias);
    if (
      sc.releaseHistory &&
      (!ent.releaseHistory ||
        sc.releaseHistory.totalCommits > ent.releaseHistory.totalCommits)
    ) {
      ent.releaseHistory = sc.releaseHistory;
    }

    addDownload(ent, sc.download);
    registerKeys(ent, sc.download.installers[0]?.url);
  }

  // Shared helper for native Linux distro records (Pacman, APK, APT, DNF)
  function ingestLinuxDistroRecords(records: LinuxDistroRecord[]) {
    for (const rec of records) {
      let ent = matchExisting({
        tokens: [rec.primaryPkg, rec.sourceBase],
        name: rec.primaryPkg,
        homepage: rec.homepage,
      });

      if (!ent) {
        const preferredSlug = canonicalCrossDistroToken(rec.primaryPkg);
        ent = createEntity(preferredSlug, rec.primaryPkg);
      } else {
        registerTokenAliases(ent, rec.primaryPkg, rec.sourceBase);
      }

      if (rec.isGui) ent.hasGui = true;
      if (rec.isCli || rec.cliCommands.length > 0) ent.hasCli = true;
      for (const cmd of rec.cliCommands) {
        ent.cliBinaries.add(cmd);
      }

      if (!ent.homepage && rec.homepage) ent.homepage = rec.homepage;
      if (!ent.summaryEn && rec.description) ent.summaryEn = rec.description;
      if (!ent.rawLicense && rec.license) ent.rawLicense = rec.license;
      if (
        !ent.debianSection &&
        rec.download.packageManager === "apt" &&
        rec.section
      ) {
        ent.debianSection = rec.section;
      }

      const gh = extractGithubRepoKey(rec.homepage);
      if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;

      for (const t of rec.tags) ent.tags.add(t);
      addDownload(ent, rec.download);
      registerKeys(ent);
    }
  }

  // 5. Ingest Arch Linux Official Pacman (core + extra + multilib)
  ingestLinuxDistroRecords(archData.records);

  // 6. Ingest Alpine Linux APK (main + community — SPDX licenses & exact cmd: binaries!)
  ingestLinuxDistroRecords(alpineData.records);

  // 7. Ingest Debian / Ubuntu APT (stable/main — folded by Source)
  ingestLinuxDistroRecords(debianData.records);

  // 8. Ingest Fedora / RHEL DNF (Fedora Everything — folded by srpm)
  ingestLinuxDistroRecords(fedoraData.records);

  // 9. Attach AUR packages to existing cross-platform entities + ingest all qualified (NumVotes >= 5 || Popularity >= 0.05) AUR packages
  const consumedAurKeys = new Set<string>();

  for (const ent of entities.values()) {
    const candidateKeys = [
      ent.slug,
      stripAurVariantSuffix(ent.slug),
      ...Array.from(ent.cliBinaries),
    ];
    for (const rawKey of candidateKeys) {
      const k = rawKey.toLowerCase();
      const aurRec = aurData.byCanonicalKey.get(k);
      if (!aurRec) continue;
      consumedAurKeys.add(aurRec.canonicalKey);
      if (aurRec.isGui) ent.hasGui = true;
      if (!ent.homepage && aurRec.homepage) ent.homepage = aurRec.homepage;
      if (!ent.summaryEn && aurRec.description) ent.summaryEn = aurRec.description;
      if (!ent.rawLicense && aurRec.license) ent.rawLicense = aurRec.license;
      const gh = extractGithubRepoKey(aurRec.homepage);
      if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;
      ent.aurVotes = Math.max(ent.aurVotes, aurRec.votes);
      addDownload(ent, aurRec.download);
      break;
    }
  }

  for (const aurRec of aurData.qualifiedRecords) {
    if (consumedAurKeys.has(aurRec.canonicalKey)) continue;

    let ent = matchExisting({
      tokens: [aurRec.canonicalKey, aurRec.primaryPkg],
      name: aurRec.canonicalKey,
      homepage: aurRec.homepage,
    });

    if (!ent) {
      ent = createEntity(aurRec.canonicalKey, aurRec.canonicalKey);
    } else {
      registerTokenAliases(ent, aurRec.canonicalKey, aurRec.primaryPkg);
    }

    if (aurRec.isGui) ent.hasGui = true;
    else ent.hasCli = true;

    if (!ent.homepage && aurRec.homepage) ent.homepage = aurRec.homepage;
    if (!ent.summaryEn && aurRec.description) ent.summaryEn = aurRec.description;
    if (!ent.rawLicense && aurRec.license) ent.rawLicense = aurRec.license;
    const gh = extractGithubRepoKey(aurRec.homepage);
    if (!ent.repoUrl && gh) ent.repoUrl = `https://github.com/${gh}`;
    for (const kw of aurRec.keywords) ent.tags.add(kw);

    ent.aurVotes = Math.max(ent.aurVotes, aurRec.votes);
    addDownload(ent, aurRec.download);
    registerKeys(ent);
  }

  // 10. Ingest Winget Official SQLite Index (16,885 Windows packages)
  for (const wg of wingetRecords) {
    const idParts = wg.id.split(".");
    const pkgTail = idParts.slice(1).join("-");
    let ent =
      hintByWinget.get(wg.id.toLowerCase()) ??
      (wg.moniker ? byToken.get(sanitizeSlug(wg.moniker)) : undefined) ??
      matchExisting({
        tokens: [pkgTail.length >= 4 ? pkgTail : undefined],
        name: wg.name,
      });

    if (!ent) {
      ent = createEntity(wg.id.replace(/\./g, "-"), wg.name);
    }

    if (wg.commands.length > 0 && !ent.hasGui) {
      ent.hasCli = true;
    } else {
      ent.hasGui = true;
    }
    for (const cmd of wg.commands) {
      ent.cliBinaries.add(cmd);
    }
    for (const t of wg.tags.slice(0, 5)) {
      ent.tags.add(t);
    }
    if (wg.name && wg.name.toLowerCase() !== ent.name.toLowerCase()) {
      ent.officialNames.add(wg.name);
    }
    addDownload(ent, wg.download);
    registerKeys(ent);
  }

  // 11. Attach ALL tldr commands & Fig Autocomplete CLI Specs
  const allCliCommands = new Set<string>([
    ...tldrData.byCommand.keys(),
    ...figMap.keys(),
  ]);

  for (const cmd of allCliCommands) {
    const tldr = tldrData.byCommand.get(cmd);
    const fig = figMap.get(cmd);
    if (!tldr && !fig) continue;

    const sources: string[] = [];
    if (tldr) {
      sources.push(
        tldr.lang === "zh" ? "tldr-pages (pages.zh)" : "tldr-pages (pages)",
      );
    }
    if (fig) {
      sources.push("withfig/autocomplete");
    }

    const cliSpec: CliSpec = {
      binary: cmd,
      summary:
        tldr?.summary ||
        fig?.description ||
        `${cmd} 命令行工具用法与参数说明`,
      tldrPlatform: tldr?.platform,
      tldrSourcePath: tldr?.sourcePath,
      tldrSourceUrl: tldr?.sourceUrl,
      figSourcePath: fig?.sourcePath,
      figSourceUrl: fig?.sourceUrl,
      examples: tldr?.examples ?? [],
      options: fig?.options ?? [],
      subcommands: fig?.subcommands ?? [],
      sources,
    };

    let ent = byCliCmd.get(cmd) ?? byToken.get(sanitizeSlug(cmd));

    if (!ent) {
      ent = createEntity(cmd, cmd);
      ent.hasCli = true;
      ent.cliBinaries.add(cmd);
      ent.homepage =
        tldr?.sourceUrl ??
        fig?.sourceUrl ??
        "https://github.com/tldr-pages/tldr";
      if (tldr?.lang === "zh" && tldr.summary) {
        ent.taglineZh = tldr.summary;
      } else {
        ent.summaryEn = cliSpec.summary;
      }
      ent.cli = cliSpec;
      continue;
    }

    if (
      !ent.cli ||
      ent.cli.examples.length + ent.cli.subcommands.length <
        cliSpec.examples.length + cliSpec.subcommands.length
    ) {
      ent.cli = cliSpec;
      ent.hasCli = true;
      if (!ent.taglineZh && tldr?.lang === "zh" && tldr.summary) {
        ent.taglineZh = tldr.summary;
      }
    }
  }

  console.log(
    `[full-sync] Unified ${entities.size.toLocaleString()} cross-platform software & CLI entities! Scoring & sharding across ${SHARD_COUNT} buckets...`,
  );

  const nowIso = new Date().toISOString();
  const finalized: AppEntry[] = [];

  for (const ent of entities.values()) {
    const platSet = new Set<PlatformId>();
    for (const d of ent.downloads) platSet.add(d.platform);

    if (platSet.size === 0 && ent.cli) {
      const tp = ent.cli.tldrPlatform;
      if (tp === "windows") platSet.add("windows");
      else if (tp === "osx") platSet.add("macos");
      else if (tp === "linux") platSet.add("linux");
      else {
        platSet.add("windows");
        platSet.add("macos");
        platSet.add("linux");
      }
    }
    const platforms = (["windows", "macos", "linux"] as PlatformId[]).filter(
      (p) => platSet.has(p),
    );
    if (platforms.length === 0) platforms.push("linux");

    const kind: "gui" | "cli" | "hybrid" =
      ent.hasGui && (ent.hasCli || Boolean(ent.cli))
        ? "hybrid"
        : ent.hasCli || Boolean(ent.cli)
          ? "cli"
          : "gui";

    const licInfo = classifyAnyLicense({
      rawLicense: ent.rawLicense,
      explicitIsOpenSource: ent.explicitIsOpenSource,
      explicitPricing: ent.explicitPricing,
      slug: ent.slug,
    });

    const homepage =
      ent.homepage ??
      ent.repoUrl ??
      ent.downloads[0]?.sourceManifestUrl ??
      "https://github.com";

    const tagline =
      ent.taglineZh ||
      ent.summaryEn ||
      `${ent.name} (${platforms.join(" / ")})`;
    const summary =
      ent.summaryZh ||
      ent.taglineZh ||
      ent.summaryEn ||
      `${ent.name}，支持通过 ${Array.from(new Set(ent.downloads.map((d) => d.packageManager))).join(" / ") || "系统终端"} 安装与使用。`;

    const category =
      ent.explicitCategory ??
      inferCategory({
        kind,
        name: ent.name,
        desc: `${tagline} ${summary}`,
        flathubCats: ent.flathubCats,
        scoopBuckets: ent.scoopBuckets,
        debianSection: ent.debianSection,
        tags: Array.from(ent.tags),
      });

    const hasGithubRelease =
      Boolean(ent.repoUrl?.includes("github.com/")) ||
      homepage.includes("github.com/") ||
      ent.downloads.some((d) =>
        d.installers.some(
          (i) =>
            i.url.includes("github.com/") && i.url.includes("/releases/"),
        ),
      );

    // Distinct ecosystem count for objective ranking
    const ecoSet = new Set<string>();
    for (const d of ent.downloads) {
      if (d.packageManager.startsWith("brew")) ecoSet.add("brew");
      else ecoSet.add(d.packageManager);
    }
    if (ent.cli?.tldrSourcePath) ecoSet.add("tldr");
    if (ent.cli?.figSourcePath) ecoSet.add("fig");

    const commits365d = ent.releaseHistory?.commits365d ?? 0;
    const score =
      Math.log10((ent.installs365d || 0) + 1) * 26 +
      Math.log10((ent.aurVotes || 0) + 1) * 11 +
      ecoSet.size * 12 +
      platforms.length * 10 +
      Math.min(commits365d, 40) * 1.2 +
      (ent.cli ? 8 : 0) +
      (ent.iconUrl ? 4 : 0);

    let iconUrl = ent.iconUrl;
    if (!iconUrl) {
      const gh = extractGithubRepoKey(ent.repoUrl ?? homepage);
      if (gh) {
        const owner = gh.split("/")[0];
        iconUrl = `https://avatars.githubusercontent.com/${owner}?s=128`;
      } else {
        const dom = extractDomain(homepage);
        if (dom && dom !== "github.com") {
          iconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=128`;
        }
      }
    }

    finalized.push({
      slug: ent.slug,
      name: ent.name,
      officialNames: Array.from(ent.officialNames).slice(0, 5),
      category,
      kind,
      taglineZh: tagline,
      summaryZh: summary,
      upstreamSummaryEn: ent.summaryEn,
      safetyTipZh: ent.safetyTipZh,
      homepage,
      repoUrl: ent.repoUrl,
      license: licInfo.license,
      licenseFamily: licInfo.licenseFamily,
      isOpenSource: licInfo.isOpenSource,
      openState: licInfo.openState,
      pricing:
        ent.explicitPricing ??
        (licInfo.licenseFamily === "Proprietary" ? "paid" : "free"),
      iconUrl,
      screenshots: ent.screenshots,
      platforms,
      downloads: ent.downloads,
      hasGithubRelease,
      installs365d: ent.installs365d > 0 ? ent.installs365d : undefined,
      aurVotes: ent.aurVotes > 0 ? ent.aurVotes : undefined,
      releaseHistory: ent.releaseHistory,
      tags: Array.from(ent.tags).slice(0, 8),
      alternatives: ent.alternatives,
      cli: ent.cli,
      score: Math.round(score * 100) / 100,
      updatedAt: nowIso,
    });
  }

  // Sort objectively by score DESC, then installs365d DESC, then aurVotes DESC, then name ASC
  finalized.sort(
    (a, b) =>
      b.score - a.score ||
      (b.installs365d ?? 0) - (a.installs365d ?? 0) ||
      (b.aurVotes ?? 0) - (a.aurVotes ?? 0) ||
      a.name.localeCompare(b.name),
  );

  // Build compact tuples & 512 hash shards (000..1ff)
  const licIdxMap = new Map(LICENSE_FAMILIES.map((f, i) => [f.id, i]));
  const catIdxMap = new Map(CATEGORIES.map((c, i) => [c.id, i]));

  const compactTuples: CompactAppTuple[] = [];
  const shards = new Map<string, Record<string, AppEntry>>();
  for (let b = 0; b < SHARD_COUNT; b++) {
    shards.set(b.toString(16).padStart(3, "0"), {});
  }

  let totalWithCli = 0;
  let totalInstallers = 0;
  let totalReleaseHistories = 0;

  for (const app of finalized) {
    if (app.cli) totalWithCli++;
    if (app.releaseHistory) totalReleaseHistories++;
    for (const d of app.downloads) totalInstallers += d.installers.length;

    let platMask = 0;
    if (app.platforms.includes("windows")) platMask |= PLAT_MASK.windows;
    if (app.platforms.includes("macos")) platMask |= PLAT_MASK.macos;
    if (app.platforms.includes("linux")) platMask |= PLAT_MASK.linux;

    const kindCode = app.kind === "gui" ? 0 : app.kind === "cli" ? 1 : 2;

    let srcMask = 0;
    for (const d of app.downloads) {
      switch (d.packageManager) {
        case "winget":
          srcMask |= SRC_MASK.winget;
          break;
        case "scoop":
          srcMask |= SRC_MASK.scoop;
          break;
        case "brew-formula":
          srcMask |= SRC_MASK.brewFormula;
          break;
        case "brew-cask":
          srcMask |= SRC_MASK.brewCask;
          break;
        case "flathub":
          srcMask |= SRC_MASK.flathub;
          break;
        case "apt":
          srcMask |= SRC_MASK.apt;
          break;
        case "dnf":
          srcMask |= SRC_MASK.dnf;
          break;
        case "pacman":
          srcMask |= SRC_MASK.pacman;
          break;
        case "aur":
          srcMask |= SRC_MASK.aur;
          break;
        case "apk":
          srcMask |= SRC_MASK.apk;
          break;
      }
    }
    if (app.hasGithubRelease) srcMask |= SRC_MASK.github;
    if (app.cli?.tldrSourcePath) srcMask |= SRC_MASK.tldr;
    if (app.cli?.figSourcePath) srcMask |= SRC_MASK.fig;

    const domain = extractDomain(app.homepage);
    let iconHint = "";
    if (app.iconUrl?.startsWith("https://dl.flathub.org/media/")) {
      iconHint = `@fh:${app.iconUrl.slice("https://dl.flathub.org/media/".length)}`;
    } else if (
      app.iconUrl?.startsWith("https://avatars.githubusercontent.com/")
    ) {
      const owner = app.iconUrl
        .slice("https://avatars.githubusercontent.com/".length)
        .split("?")[0];
      iconHint = `@gh:${owner}`;
    }

    const licFamIdx = licIdxMap.get(app.licenseFamily) ?? 11;
    const defaultLicLabel = LICENSE_FAMILIES[licFamIdx]?.label ?? "";
    const cliField = app.cli?.binary
      ? app.cli.binary === app.slug
        ? "="
        : app.cli.binary
      : "";
    const licField =
      app.license === defaultLicLabel ||
      (licFamIdx === 11 && app.license === "未标注")
        ? ""
        : app.license;

    compactTuples.push([
      app.slug,
      app.name,
      app.taglineZh.slice(0, 88),
      platMask,
      kindCode,
      srcMask,
      licFamIdx,
      catIdxMap.get(app.category) ?? 0,
      cliField,
      licField,
      domain,
      app.installs365d ?? 0,
      app.releaseHistory?.commits365d ?? 0,
      iconHint,
    ]);

    const hex = slugToShardHex(app.slug);
    shards.get(hex)![app.slug] = app;
  }

  // Write 512 detail shards + compact catalog index + SSR summary
  const publicDataDir = path.resolve(process.cwd(), "public/data");
  const shardsDir = path.join(publicDataDir, "shards");
  await mkdir(shardsDir, { recursive: true });
  const existingShardFiles = await readdir(shardsDir);
  await Promise.all(
    existingShardFiles
      .filter((f) => f.endsWith(".json") && !shards.has(f.slice(0, -5)))
      .map((f) => rm(path.join(shardsDir, f), { force: true })),
  );

  await Promise.all(
    Array.from(shards.entries()).map(([hex, mapObj]) =>
      writeFile(
        path.join(shardsDir, `${hex}.json`),
        JSON.stringify(mapObj),
        "utf8",
      ),
    ),
  );

  await writeFile(
    path.join(publicDataDir, "catalog-compact.json"),
    JSON.stringify(compactTuples),
    "utf8",
  );

  const submodules = await collectSubmoduleStatuses();
  const totalRawRecords =
    wingetRecords.length +
    scoopData.records.length +
    brewData.formulas.length +
    brewData.casks.length +
    flathubRecords.length +
    archData.rawCount +
    alpineData.rawCount +
    debianData.rawCount +
    fedoraData.rawCount +
    aurData.rawCount +
    tldrData.zhCount +
    tldrData.enCount +
    figMap.size;

  const summary: CatalogSummary = {
    generatedAt: nowIso,
    shardCount: SHARD_COUNT,
    totalRawRecords,
    totalApps: finalized.length,
    totalWithCli,
    totalInstallers,
    totalReleaseHistories,
    sourceTotals: {
      winget: wingetRecords.length,
      scoopTotal: scoopData.records.length,
      scoopByBucket: scoopData.countsByBucket,
      brewFormula: brewData.formulas.length,
      brewCask: brewData.casks.length,
      aptBinaryRaw: debianData.rawCount,
      aptSourceFolded: debianData.records.length,
      dnfBinaryRaw: fedoraData.rawCount,
      dnfSourceFolded: fedoraData.records.length,
      pacmanRaw: archData.rawCount,
      pacmanBaseFolded: archData.records.length,
      aurRaw: aurData.rawCount,
      aurQualified: aurData.qualifiedRecords.length,
      apkBinaryRaw: alpineData.rawCount,
      apkOriginFolded: alpineData.records.length,
      flathub: flathubRecords.length,
      tldrZh: tldrData.zhCount,
      tldrEn: tldrData.enCount,
      tldrUniqueCommands: tldrData.byCommand.size,
      figSpecs: figMap.size,
    },
    submodules,
    initialTopTuples: compactTuples.slice(0, 60),
    initialTopCliTuples: compactTuples
      .filter((t) => getTupleCliBinary(t).length > 0 || t[4] === 1)
      .slice(0, 60),
  };

  const summaryOut = path.resolve(process.cwd(), "data/generated/summary.json");
  await mkdir(path.dirname(summaryOut), { recursive: true });
  await writeFile(summaryOut, JSON.stringify(summary, null, 2), "utf8");

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `[full-sync] Completed in ${elapsed}s! Scanned ${totalRawRecords.toLocaleString()} raw upstream records -> Unified ${summary.totalApps.toLocaleString()} entries (${summary.totalWithCli.toLocaleString()} with CLI docs, ${summary.totalReleaseHistories.toLocaleString()} with Git release heatmaps, ${summary.totalInstallers.toLocaleString()} direct installer URLs) across ${SHARD_COUNT} shards!`,
  );
}

main().catch((err) => {
  console.error("[full-sync] Fatal error:", err);
  process.exit(1);
});
