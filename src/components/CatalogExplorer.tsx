import React, { useEffect, useMemo, useState } from "react";
import {
  CATEGORIES,
  LICENSE_FAMILIES,
  PLAT_MASK,
  SRC_MASK,
  getTupleCliBinary,
  getTupleLicenseLabel,
  resolveIconFromTuple,
  type CompactAppTuple,
  type PlatformId,
} from "../schemas/catalog";
import { GitHubIcon, PlatformIcon } from "./PlatformIcon";

declare global {
  interface Window {
    __APP_ATLAS_TUPLES__?: CompactAppTuple[];
    __APP_ATLAS_PROMISE__?: Promise<CompactAppTuple[]>;
  }
}

export function fetchGlobalCompactCatalog(): Promise<CompactAppTuple[]> {
  if (typeof window === "undefined") return Promise.resolve([]);
  if (window.__APP_ATLAS_TUPLES__) {
    return Promise.resolve(window.__APP_ATLAS_TUPLES__);
  }
  if (!window.__APP_ATLAS_PROMISE__) {
    window.__APP_ATLAS_PROMISE__ = fetch("/data/catalog-compact.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((arr: CompactAppTuple[]) => {
        window.__APP_ATLAS_TUPLES__ = arr;
        return arr;
      })
      .catch(() => []);
  }
  return window.__APP_ATLAS_PROMISE__;
}

interface CatalogExplorerProps {
  initialTuples: CompactAppTuple[];
  totalCount: number;
  cliOnly?: boolean;
}

type KindFilter = "all" | "gui" | "cli" | "hybrid";
type SourceFilter =
  | "all"
  | "winget"
  | "scoop"
  | "homebrew"
  | "brew-cask"
  | "apt"
  | "dnf"
  | "pacman"
  | "aur"
  | "apk"
  | "flathub"
  | "github"
  | "tldr-fig";
type LicenseFilter = "all" | "oss" | "closed" | number;
type SortMode = "score" | "installs" | "commits" | "name";

const SOURCE_OPTIONS: Array<{
  id: Exclude<SourceFilter, "all">;
  label: string;
}> = [
  { id: "winget", label: "Winget" },
  { id: "scoop", label: "Scoop" },
  { id: "homebrew", label: "Homebrew" },
  { id: "brew-cask", label: "Homebrew Cask" },
  { id: "apt", label: "APT" },
  { id: "dnf", label: "DNF" },
  { id: "pacman", label: "Pacman" },
  { id: "aur", label: "AUR" },
  { id: "apk", label: "APK" },
  { id: "flathub", label: "Flathub" },
  { id: "github", label: "GitHub" },
  { id: "tldr-fig", label: "tldr / Fig" },
];

function tupleMatchesPlat(
  t: CompactAppTuple,
  plat: "all" | PlatformId,
): boolean {
  if (plat === "all") return true;
  if (plat === "windows") return (t[3] & PLAT_MASK.windows) !== 0;
  if (plat === "macos") return (t[3] & PLAT_MASK.macos) !== 0;
  return (t[3] & PLAT_MASK.linux) !== 0;
}

function tupleMatchesKind(t: CompactAppTuple, kind: KindFilter): boolean {
  if (kind === "all") return true;
  if (kind === "gui") return t[4] === 0 || t[4] === 2;
  if (kind === "cli") return t[4] === 1 || t[4] === 2 || t[8].length > 0;
  return t[4] === 2;
}

function tupleMatchesSource(t: CompactAppTuple, src: SourceFilter): boolean {
  if (src === "all") return true;
  const m = t[5];
  switch (src) {
    case "winget":
      return (m & SRC_MASK.winget) !== 0;
    case "scoop":
      return (m & SRC_MASK.scoop) !== 0;
    case "homebrew":
      return (m & (SRC_MASK.brewFormula | SRC_MASK.brewCask)) !== 0;
    case "brew-cask":
      return (m & SRC_MASK.brewCask) !== 0;
    case "apt":
      return (m & SRC_MASK.apt) !== 0;
    case "dnf":
      return (m & SRC_MASK.dnf) !== 0;
    case "pacman":
      return (m & SRC_MASK.pacman) !== 0;
    case "aur":
      return (m & SRC_MASK.aur) !== 0;
    case "apk":
      return (m & SRC_MASK.apk) !== 0;
    case "flathub":
      return (m & SRC_MASK.flathub) !== 0;
    case "github":
      return (m & SRC_MASK.github) !== 0;
    case "tldr-fig":
      return (m & (SRC_MASK.tldr | SRC_MASK.fig)) !== 0;
  }
}

function tupleMatchesLicense(t: CompactAppTuple, lic: LicenseFilter): boolean {
  if (lic === "all") return true;
  const fam = LICENSE_FAMILIES[t[6]];
  if (lic === "oss") return fam?.openState === "oss";
  if (lic === "closed") return fam?.openState === "closed";
  return t[6] === lic;
}

function formatShortMetric(n: number): string | null {
  if (n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function getSourceBadgesFromMask(m: number): string[] {
  const out: string[] = [];
  if (m & SRC_MASK.winget) out.push("winget");
  if (m & SRC_MASK.scoop) out.push("scoop");
  if (m & (SRC_MASK.brewFormula | SRC_MASK.brewCask)) out.push("brew");
  if (m & SRC_MASK.apt) out.push("apt");
  if (m & SRC_MASK.dnf) out.push("dnf");
  if (m & SRC_MASK.pacman) out.push("pacman");
  if (m & SRC_MASK.aur) out.push("aur");
  if (m & SRC_MASK.apk) out.push("apk");
  if (m & SRC_MASK.flathub) out.push("flathub");
  if (out.length === 0 && m & (SRC_MASK.tldr | SRC_MASK.fig)) {
    out.push("cli-doc");
  }
  if (out.length > 5) {
    return [...out.slice(0, 4), `+${out.length - 4}`];
  }
  return out;
}

function AppIcon({ tuple }: { tuple: CompactAppTuple }) {
  const [failed, setFailed] = useState(false);
  const url = resolveIconFromTuple(tuple);
  const monogram = tuple[1].trim().slice(0, 2).toUpperCase();

  if (!url || failed) {
    return <div className="app-icon-box">{monogram}</div>;
  }

  return (
    <div className="app-icon-box">
      <img
        src={url}
        alt={`${tuple[1]} 图标`}
        className="app-icon-img"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export default function CatalogExplorer({
  initialTuples,
  totalCount,
  cliOnly = false,
}: CatalogExplorerProps) {
  const [allTuples, setAllTuples] = useState<CompactAppTuple[] | null>(null);
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<"all" | PlatformId>("all");
  const [kind, setKind] = useState<KindFilter>(cliOnly ? "cli" : "all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [licenseFilter, setLicenseFilter] = useState<LicenseFilter>("all");
  const [catIdx, setCatIdx] = useState<"all" | number>("all");
  const [sortMode, setSortMode] = useState<SortMode>("score");
  const [pageSize, setPageSize] = useState(60);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const srcParam = params.get("src") as SourceFilter | null;
    if (srcParam && SOURCE_OPTIONS.some((s) => s.id === srcParam)) {
      setSource(srcParam);
    }
    const osParam = params.get("os") as PlatformId | null;
    if (osParam && ["windows", "macos", "linux"].includes(osParam)) {
      setPlatform(osParam);
    }
    const qParam = params.get("q");
    if (qParam) setQuery(qParam);

    let cancelled = false;
    fetchGlobalCompactCatalog().then((loaded) => {
      if (!cancelled && loaded.length > 0) {
        setAllTuples(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activePoolBase = useMemo(() => {
    const raw = allTuples ?? initialTuples;
    if (!cliOnly) return raw;
    return raw.filter((t) => t[8].length > 0 || t[4] === 1 || t[4] === 2);
  }, [allTuples, initialTuples, cliOnly]);

  const q = query.trim().toLowerCase();

  const queryMatched = useMemo(() => {
    if (!q) return activePoolBase;
    return activePoolBase.filter((t) => {
      if (t[1].toLowerCase().includes(q) || t[0].toLowerCase().includes(q)) {
        return true;
      }
      const cli = getTupleCliBinary(t);
      if (cli && cli.toLowerCase().includes(q)) return true;
      if (t[2].toLowerCase().includes(q) || t[10].toLowerCase().includes(q)) {
        return true;
      }
      const lic = getTupleLicenseLabel(t);
      return Boolean(lic && lic.toLowerCase().includes(q));
    });
  }, [activePoolBase, q]);

  // Single-pass cross-facet counting & filtering for 80,000+ tuples
  const computed = useMemo(() => {
    const platCounts = { all: 0, windows: 0, macos: 0, linux: 0 };
    const kindCounts = { all: 0, gui: 0, cli: 0, hybrid: 0 };
    const srcCounts: Record<string, number> = {
      all: 0,
      winget: 0,
      scoop: 0,
      homebrew: 0,
      "brew-cask": 0,
      apt: 0,
      dnf: 0,
      pacman: 0,
      aur: 0,
      apk: 0,
      flathub: 0,
      github: 0,
      "tldr-fig": 0,
    };
    const licGroupCounts = { all: 0, oss: 0, closed: 0 };
    const licFamCounts = new Int32Array(LICENSE_FAMILIES.length);
    const catCounts = new Int32Array(CATEGORIES.length);
    let catAll = 0;

    const matched: CompactAppTuple[] = [];

    for (let i = 0; i < queryMatched.length; i++) {
      const t = queryMatched[i];
      const mPlat = tupleMatchesPlat(t, platform);
      const mKind = tupleMatchesKind(t, kind);
      const mSrc = tupleMatchesSource(t, source);
      const mLic = tupleMatchesLicense(t, licenseFilter);
      const mCat = catIdx === "all" || t[7] === catIdx;

      if (mKind && mSrc && mLic && mCat) {
        platCounts.all++;
        if (t[3] & PLAT_MASK.windows) platCounts.windows++;
        if (t[3] & PLAT_MASK.macos) platCounts.macos++;
        if (t[3] & PLAT_MASK.linux) platCounts.linux++;
      }

      if (mPlat && mSrc && mLic && mCat) {
        kindCounts.all++;
        if (t[4] === 0 || t[4] === 2) kindCounts.gui++;
        if (t[4] === 1 || t[4] === 2 || t[8].length > 0) kindCounts.cli++;
        if (t[4] === 2) kindCounts.hybrid++;
      }

      if (mPlat && mKind && mLic && mCat) {
        srcCounts.all++;
        const sm = t[5];
        if (sm & SRC_MASK.winget) srcCounts.winget++;
        if (sm & SRC_MASK.scoop) srcCounts.scoop++;
        if (sm & (SRC_MASK.brewFormula | SRC_MASK.brewCask)) {
          srcCounts.homebrew++;
        }
        if (sm & SRC_MASK.brewCask) srcCounts["brew-cask"]++;
        if (sm & SRC_MASK.apt) srcCounts.apt++;
        if (sm & SRC_MASK.dnf) srcCounts.dnf++;
        if (sm & SRC_MASK.pacman) srcCounts.pacman++;
        if (sm & SRC_MASK.aur) srcCounts.aur++;
        if (sm & SRC_MASK.apk) srcCounts.apk++;
        if (sm & SRC_MASK.flathub) srcCounts.flathub++;
        if (sm & SRC_MASK.github) srcCounts.github++;
        if (sm & (SRC_MASK.tldr | SRC_MASK.fig)) srcCounts["tldr-fig"]++;
      }

      if (mPlat && mKind && mSrc && mCat) {
        licGroupCounts.all++;
        const lf = LICENSE_FAMILIES[t[6]];
        if (lf?.openState === "oss") licGroupCounts.oss++;
        else if (lf?.openState === "closed") licGroupCounts.closed++;
        if (t[6] >= 0 && t[6] < licFamCounts.length) licFamCounts[t[6]]++;
      }

      if (mPlat && mKind && mSrc && mLic) {
        catAll++;
        if (t[7] >= 0 && t[7] < catCounts.length) catCounts[t[7]]++;
      }

      if (mPlat && mKind && mSrc && mLic && mCat) {
        matched.push(t);
      }
    }

    if (sortMode === "installs") {
      matched.sort((a, b) => b[11] - a[11]);
    } else if (sortMode === "commits") {
      matched.sort((a, b) => b[12] - a[12]);
    } else if (sortMode === "name") {
      matched.sort((a, b) => a[1].localeCompare(b[1]));
    }

    return {
      matched,
      platCounts,
      kindCounts,
      srcCounts,
      licGroupCounts,
      licFamCounts,
      catCounts,
      catAll,
    };
  }, [
    queryMatched,
    platform,
    kind,
    source,
    licenseFilter,
    catIdx,
    sortMode,
  ]);

  const isFullReady = allTuples !== null;
  const visibleSlice = computed.matched.slice(0, pageSize);

  const hasActiveFilters =
    Boolean(q) ||
    platform !== "all" ||
    (!cliOnly && kind !== "all") ||
    source !== "all" ||
    licenseFilter !== "all" ||
    catIdx !== "all";

  function resetAll() {
    setQuery("");
    setPlatform("all");
    setKind(cliOnly ? "cli" : "all");
    setSource("all");
    setLicenseFilter("all");
    setCatIdx("all");
    setPageSize(60);
  }

  return (
    <div>
      <div
        className="filter-toolbar"
        role="region"
        aria-label="全量多维软件筛选面板"
      >
        <div className="toolbar-top">
          <div className="search-input-wrap">
            <svg
              className="search-input-icon"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              id="catalog-search-input"
              type="search"
              className="search-input"
              placeholder={`在全部 ${totalCount.toLocaleString()} 款软件与命令中搜索名称、CLI 命令、协议或描述...`}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPageSize(60);
              }}
            />
            {query && (
              <button
                id="catalog-search-clear"
                type="button"
                className="clear-input-btn"
                onClick={() => {
                  setQuery("");
                  setPageSize(60);
                }}
                aria-label="清空搜索词"
              >
                ✕
              </button>
            )}
          </div>

          <div className="segmented-group" role="group" aria-label="排序方式">
            {(
              [
                { id: "score", label: "综合热度" },
                { id: "installs", label: "年安装量" },
                { id: "commits", label: "更新频次" },
                { id: "name", label: "A → Z" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                id={`sort-mode-${s.id}`}
                type="button"
                className="segment-btn"
                aria-pressed={sortMode === s.id}
                onClick={() => {
                  setSortMode(s.id);
                  setPageSize(60);
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="facet-table">
          {/* 1. 平台 */}
          <div className="facet-row" role="group" aria-label="按平台筛选">
            <span className="facet-label">平台</span>
            <div className="facet-options">
              <button
                id="filter-os-all"
                type="button"
                className="facet-chip"
                aria-pressed={platform === "all"}
                onClick={() => {
                  setPlatform("all");
                  setPageSize(60);
                }}
              >
                <span>全部</span>
                {isFullReady && (
                  <span className="cat-count">
                    {computed.platCounts.all.toLocaleString()}
                  </span>
                )}
              </button>
              {(
                [
                  { id: "windows", label: "Windows" },
                  { id: "macos", label: "macOS" },
                  { id: "linux", label: "Linux" },
                ] as const
              ).map((os) => {
                const cnt = computed.platCounts[os.id];
                return (
                  <button
                    key={os.id}
                    id={`filter-os-${os.id}`}
                    type="button"
                    className="facet-chip"
                    data-zero={isFullReady && cnt === 0}
                    aria-pressed={platform === os.id}
                    onClick={() => {
                      setPlatform(platform === os.id ? "all" : os.id);
                      setPageSize(60);
                    }}
                  >
                    <PlatformIcon platform={os.id} size={13} />
                    <span>{os.label}</span>
                    {isFullReady && (
                      <span className="cat-count">{cnt.toLocaleString()}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. 形态 */}
          {!cliOnly && (
            <div className="facet-row" role="group" aria-label="按软件形态筛选">
              <span className="facet-label">形态</span>
              <div className="facet-options">
                {(
                  [
                    { id: "all", label: "全部" },
                    { id: "gui", label: "桌面软件 (GUI)" },
                    { id: "cli", label: "命令行 (CLI)" },
                    { id: "hybrid", label: "桌面 + CLI" },
                  ] as const
                ).map((item) => {
                  const cnt = computed.kindCounts[item.id];
                  return (
                    <button
                      key={item.id}
                      id={`filter-kind-${item.id}`}
                      type="button"
                      className="facet-chip"
                      data-zero={isFullReady && cnt === 0}
                      aria-pressed={kind === item.id}
                      onClick={() => {
                        setKind(
                          item.id !== "all" && kind === item.id
                            ? "all"
                            : item.id,
                        );
                        setPageSize(60);
                      }}
                    >
                      <span>{item.label}</span>
                      {isFullReady && (
                        <span className="cat-count">
                          {cnt.toLocaleString()}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. 下载来源 */}
          <div className="facet-row" role="group" aria-label="按下载来源筛选">
            <span className="facet-label">下载来源</span>
            <div className="facet-options">
              <button
                id="filter-src-all"
                type="button"
                className="facet-chip"
                aria-pressed={source === "all"}
                onClick={() => {
                  setSource("all");
                  setPageSize(60);
                }}
              >
                <span>全部</span>
                {isFullReady && (
                  <span className="cat-count">
                    {computed.srcCounts.all.toLocaleString()}
                  </span>
                )}
              </button>
              {SOURCE_OPTIONS.map((src) => {
                const cnt = computed.srcCounts[src.id] ?? 0;
                return (
                  <button
                    key={src.id}
                    id={`filter-src-${src.id}`}
                    type="button"
                    className="facet-chip"
                    data-zero={isFullReady && cnt === 0}
                    aria-pressed={source === src.id}
                    onClick={() => {
                      setSource(source === src.id ? "all" : src.id);
                      setPageSize(60);
                    }}
                  >
                    {src.id === "github" && <GitHubIcon size={12} />}
                    <span>{src.label}</span>
                    {isFullReady && (
                      <span className="cat-count">{cnt.toLocaleString()}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. 软件协议 */}
          <div className="facet-row" role="group" aria-label="按软件协议筛选">
            <span className="facet-label">软件协议</span>
            <div className="facet-options">
              <button
                id="filter-lic-all"
                type="button"
                className="facet-chip"
                aria-pressed={licenseFilter === "all"}
                onClick={() => {
                  setLicenseFilter("all");
                  setPageSize(60);
                }}
              >
                <span>全部</span>
                {isFullReady && (
                  <span className="cat-count">
                    {computed.licGroupCounts.all.toLocaleString()}
                  </span>
                )}
              </button>

              {(
                [
                  { id: "oss", label: "开源" },
                  { id: "closed", label: "闭源" },
                ] as const
              ).map((grp) => {
                const cnt = computed.licGroupCounts[grp.id];
                return (
                  <button
                    key={grp.id}
                    id={`filter-lic-${grp.id}`}
                    type="button"
                    className="facet-chip"
                    data-zero={isFullReady && cnt === 0}
                    aria-pressed={licenseFilter === grp.id}
                    onClick={() => {
                      setLicenseFilter(
                        licenseFilter === grp.id ? "all" : grp.id,
                      );
                      setPageSize(60);
                    }}
                  >
                    <span>{grp.label}</span>
                    {isFullReady && (
                      <span className="cat-count">{cnt.toLocaleString()}</span>
                    )}
                  </button>
                );
              })}

              <span className="facet-divider" aria-hidden="true" />

              {LICENSE_FAMILIES.map((fam, idx) => {
                const cnt = computed.licFamCounts[idx] ?? 0;
                return (
                  <button
                    key={fam.id}
                    id={`filter-lic-${fam.id}`}
                    type="button"
                    className="facet-chip"
                    data-zero={isFullReady && cnt === 0}
                    aria-pressed={licenseFilter === idx}
                    onClick={() => {
                      setLicenseFilter(licenseFilter === idx ? "all" : idx);
                      setPageSize(60);
                    }}
                  >
                    <span>{fam.label}</span>
                    {isFullReady && (
                      <span className="cat-count">{cnt.toLocaleString()}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. 功能分类 */}
          <div className="facet-row" role="group" aria-label="按功能分类筛选">
            <span className="facet-label">功能分类</span>
            <div className="facet-options">
              <button
                id="filter-cat-all"
                type="button"
                className="facet-chip"
                aria-pressed={catIdx === "all"}
                onClick={() => {
                  setCatIdx("all");
                  setPageSize(60);
                }}
              >
                <span>全部</span>
                {isFullReady && (
                  <span className="cat-count">
                    {computed.catAll.toLocaleString()}
                  </span>
                )}
              </button>
              {CATEGORIES.map((cat, idx) => {
                const cnt = computed.catCounts[idx] ?? 0;
                return (
                  <button
                    key={cat.id}
                    id={`filter-cat-${cat.id}`}
                    type="button"
                    className="facet-chip"
                    data-zero={isFullReady && cnt === 0}
                    aria-pressed={catIdx === idx}
                    onClick={() => {
                      setCatIdx(catIdx === idx ? "all" : idx);
                      setPageSize(60);
                    }}
                  >
                    <span>{cat.shortName}</span>
                    {isFullReady && (
                      <span className="cat-count">{cnt.toLocaleString()}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="results-bar">
        <span>
          {isFullReady ? (
            <>
              匹配 <strong>{computed.matched.length.toLocaleString()}</strong> /{" "}
              {activePoolBase.length.toLocaleString()} 款软件与命令（展示前{" "}
              {visibleSlice.length.toLocaleString()} 款）
            </>
          ) : (
            <>
              全量收录 <strong>{totalCount.toLocaleString()}</strong>{" "}
              款（正在载入全量筛选索引...）
            </>
          )}
        </span>
        {hasActiveFilters && (
          <button
            id="filter-reset-all"
            type="button"
            className="segment-btn"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
            }}
            onClick={resetAll}
          >
            重置筛选条件
          </button>
        )}
      </div>

      {visibleSlice.length === 0 ? (
        <div
          className="filter-toolbar"
          style={{ textAlign: "center", padding: "3rem 1.5rem" }}
        >
          <p style={{ margin: "0 0 0.75rem", fontWeight: 600 }}>
            当前筛选组合下没有匹配的软件或命令
          </p>
          <div>
            <button
              type="button"
              className="btn-secondary"
              onClick={resetAll}
              style={{ cursor: "pointer", fontFamily: "inherit" }}
            >
              清空筛选条件
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="apps-grid">
            {visibleSlice.map((t) => {
              const slug = t[0];
              const name = t[1];
              const tagline = t[2];
              const pMask = t[3];
              const sMask = t[5];
              const licFam = LICENSE_FAMILIES[t[6]];
              const cliBin = getTupleCliBinary(t);
              const licLabel = getTupleLicenseLabel(t);
              const domain = t[10];
              const installsStr = formatShortMetric(t[11]);
              const sources = getSourceBadgesFromMask(sMask);

              return (
                <a
                  key={slug}
                  id={`app-card-${slug}`}
                  href={`/app?id=${encodeURIComponent(slug)}`}
                  className="app-card"
                >
                  <div>
                    <div className="app-card-head">
                      <AppIcon tuple={t} />
                      <div className="app-head-meta">
                        <div className="app-title-row">
                          <h2 className="app-name">{name}</h2>
                          {licLabel &&
                            licLabel !== "未标注" &&
                            licLabel !== "未标注协议" && (
                              <span
                                className={
                                  licFam?.openState === "oss"
                                    ? "badge badge-oss"
                                    : "badge badge-neutral"
                                }
                              >
                                {licLabel}
                              </span>
                            )}
                          {cliBin && (
                            <span className="badge badge-cli">$ {cliBin}</span>
                          )}
                        </div>
                        <div className="app-domain">
                          {domain}
                          {installsStr ? ` · ${installsStr} 安装/年` : ""}
                        </div>
                      </div>
                    </div>
                    <p className="app-tagline">{tagline}</p>
                  </div>

                  <div className="app-card-foot">
                    <div className="platform-list">
                      {(pMask & PLAT_MASK.windows) !== 0 && (
                        <span className="platform-tag">
                          <PlatformIcon platform="windows" size={12} />
                          <span>Windows</span>
                        </span>
                      )}
                      {(pMask & PLAT_MASK.macos) !== 0 && (
                        <span className="platform-tag">
                          <PlatformIcon platform="macos" size={12} />
                          <span>macOS</span>
                        </span>
                      )}
                      {(pMask & PLAT_MASK.linux) !== 0 && (
                        <span className="platform-tag">
                          <PlatformIcon platform="linux" size={12} />
                          <span>Linux</span>
                        </span>
                      )}
                    </div>

                    <div className="source-mini-list">
                      {sources.map((s) => (
                        <span key={s} className="source-mini-tag">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </a>
              );
            })}
          </div>

          {isFullReady && computed.matched.length > pageSize && (
            <div style={{ textAlign: "center", marginTop: "1.75rem" }}>
              <button
                id="catalog-load-more"
                type="button"
                className="btn-secondary"
                style={{ cursor: "pointer", fontFamily: "inherit" }}
                onClick={() => setPageSize((prev) => prev + 60)}
              >
                加载更多（剩余{" "}
                {(computed.matched.length - pageSize).toLocaleString()} 款）
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
