import React, { useMemo, useState } from "react";
import {
  CATEGORIES,
  type AppEntry,
  type CategoryId,
  type PlatformId,
} from "../schemas/catalog";

interface CatalogExplorerProps {
  apps: AppEntry[];
  initialCategory?: string;
}

const PLATFORM_LABELS: Record<PlatformId, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function AppIcon({ name, iconUrl }: { name: string; iconUrl?: string }) {
  const [failed, setFailed] = useState(false);
  const monogram = name.trim().slice(0, 2).toUpperCase();

  if (!iconUrl || failed) {
    return <div className="app-icon-box">{monogram}</div>;
  }

  return (
    <div className="app-icon-box">
      <img
        src={iconUrl}
        alt={`${name} 图标`}
        className="app-icon-img"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export default function CatalogExplorer({
  apps,
  initialCategory = "all",
}: CatalogExplorerProps) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<"all" | PlatformId>("all");
  const [mode, setMode] = useState<"all" | "gui" | "cli" | "oss">("all");
  const [category, setCategory] = useState<"all" | CategoryId>(
    (CATEGORIES.some((c) => c.id === initialCategory)
      ? initialCategory
      : "all") as "all" | CategoryId,
  );

  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (platform !== "all" && !app.platforms.includes(platform)) {
        return false;
      }
      if (mode === "gui" && app.kind === "cli") return false;
      if (mode === "cli" && !app.cli && app.kind === "gui") return false;
      if (mode === "oss" && !app.isOpenSource) return false;

      if (q) {
        const haystack = [
          app.name,
          ...app.officialNames,
          app.slug,
          app.taglineZh,
          app.summaryZh,
          ...app.tags,
          app.cli?.binary ?? "",
          ...app.downloads.map((d) => d.packageId),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [apps, query, platform, mode]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: baseFiltered.length };
    for (const c of CATEGORIES) counts[c.id] = 0;
    for (const app of baseFiltered) {
      counts[app.category] = (counts[app.category] ?? 0) + 1;
    }
    return counts;
  }, [baseFiltered]);

  const visibleApps = useMemo(() => {
    if (category === "all") return baseFiltered;
    return baseFiltered.filter((a) => a.category === category);
  }, [baseFiltered, category]);

  return (
    <div>
      <div className="filter-toolbar" role="region" aria-label="软件筛选与搜索">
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
              placeholder="搜软件名、用途（如 解压、录屏、PDF、C盘清理）或命令（如 rg、ffmpeg、git）..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                id="catalog-search-clear"
                type="button"
                className="clear-input-btn"
                onClick={() => setQuery("")}
                aria-label="清空搜索词"
              >
                ✕
              </button>
            )}
          </div>

          <div className="segmented-group" role="group" aria-label="按操作系统筛选">
            {(
              [
                { id: "all", label: "全部系统" },
                { id: "windows", label: "Windows" },
                { id: "macos", label: "macOS" },
                { id: "linux", label: "Linux" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                id={`filter-os-${item.id}`}
                type="button"
                className="segment-btn"
                aria-pressed={platform === item.id}
                onClick={() => setPlatform(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="segmented-group" role="group" aria-label="按软件形态筛选">
            {(
              [
                { id: "all", label: "全部形态" },
                { id: "gui", label: "桌面软件" },
                { id: "cli", label: "带 CLI 命令" },
                { id: "oss", label: "开源软件" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                id={`filter-mode-${item.id}`}
                type="button"
                className="segment-btn"
                aria-pressed={mode === item.id}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="category-strip" role="group" aria-label="按用途场景分类">
          <button
            id="filter-cat-all"
            type="button"
            className="cat-chip"
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            <span>全部场景</span>
            <span className="cat-count">{categoryCounts.all}</span>
          </button>
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              id={`filter-cat-${cat.id}`}
              type="button"
              className="cat-chip"
              aria-pressed={category === cat.id}
              onClick={() => setCategory(cat.id)}
            >
              <span>{cat.shortName}</span>
              <span className="cat-count">{categoryCounts[cat.id] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="results-bar">
        <span>
          共找到 <strong>{visibleApps.length}</strong> 款符合条件的软件与工具
          {category !== "all"
            ? ` · ${CATEGORIES.find((c) => c.id === category)?.description ?? ""}`
            : ""}
        </span>
        {(query || platform !== "all" || mode !== "all" || category !== "all") && (
          <button
            id="filter-reset-all"
            type="button"
            className="segment-btn"
            onClick={() => {
              setQuery("");
              setPlatform("all");
              setMode("all");
              setCategory("all");
            }}
          >
            重置全部筛选
          </button>
        )}
      </div>

      {visibleApps.length === 0 ? (
        <div
          className="filter-toolbar"
          style={{ textAlign: "center", padding: "3rem 1.5rem" }}
        >
          <p style={{ margin: "0 0 0.75rem", fontWeight: 600 }}>
            没有找到匹配的软件或命令
          </p>
          <p style={{ margin: 0, color: "var(--ink-muted)", fontSize: "0.9rem" }}>
            试试换个常见用途词（例如“播放器”、“笔记”、“解压”、“JSON”）或清空系统筛选条件。
          </p>
        </div>
      ) : (
        <div className="apps-grid">
          {visibleApps.map((app) => (
            <a
              key={app.slug}
              id={`app-card-${app.slug}`}
              href={`/app/${app.slug}`}
              className="app-card"
            >
              <div>
                <div className="app-card-head">
                  <AppIcon name={app.name} iconUrl={app.iconUrl} />
                  <div className="app-head-meta">
                    <div className="app-title-row">
                      <h2 className="app-name">{app.name}</h2>
                      {app.isOpenSource && (
                        <span className="badge badge-oss">开源</span>
                      )}
                      {app.cli && (
                        <span className="badge badge-cli">
                          $ {app.cli.binary}
                        </span>
                      )}
                    </div>
                    <div className="app-domain">{getDomain(app.homepage)}</div>
                  </div>
                </div>
                <p className="app-tagline">{app.taglineZh}</p>
              </div>

              <div className="app-card-foot">
                <div className="platform-list">
                  {app.platforms.map((p) => (
                    <span key={p} className="platform-tag">
                      {PLATFORM_LABELS[p]}
                    </span>
                  ))}
                </div>
                <span className="card-action-hint">
                  下载与说明书 →
                </span>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
