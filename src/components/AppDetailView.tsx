import React, { useEffect, useState } from "react";
import {
  CATEGORIES,
  slugToShardHex,
  type AppEntry,
  type PlatformId,
} from "../schemas/catalog";
import CliExplorer from "./CliExplorer";
import DownloadMatrix from "./DownloadMatrix";
import { ExternalIcon, GitHubIcon, PlatformIcon } from "./PlatformIcon";
import ReleaseCalendar from "./ReleaseCalendar";

const PLATFORM_LABELS: Record<PlatformId, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

const PRICING_LABELS: Record<AppEntry["pricing"], string> = {
  free: "免费",
  freemium: "免费增值",
  paid: "付费",
};

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatInstalls(count?: number): string | null {
  if (!count || count <= 0) return null;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

export default function AppDetailView() {
  const [slug, setSlug] = useState<string | null>(null);
  const [app, setApp] = useState<AppEntry | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "notfound">(
    "loading",
  );
  const [iconFailed, setIconFailed] = useState(false);

  useEffect(() => {
    function loadFromUrl() {
      const params = new URLSearchParams(window.location.search);
      const id = params.get("id")?.trim() ?? "";
      setSlug(id);
      setIconFailed(false);

      if (!id) {
        setStatus("notfound");
        return;
      }

      setStatus("loading");
      const shardHex = slugToShardHex(id);
      fetch(`/data/shards/${shardHex}.json`)
        .then((r) => (r.ok ? r.json() : null))
        .then((mapObj: Record<string, AppEntry> | null) => {
          const found = mapObj?.[id];
          if (found) {
            setApp(found);
            setStatus("ready");
            document.title = `${found.name} — 下载${found.cli ? `与 ${found.cli.binary} 命令速查` : "与介绍"} | 软件与命令行图鉴`;
          } else {
            setApp(null);
            setStatus("notfound");
          }
        })
        .catch(() => {
          setApp(null);
          setStatus("notfound");
        });
    }

    loadFromUrl();
    window.addEventListener("popstate", loadFromUrl);
    return () => window.removeEventListener("popstate", loadFromUrl);
  }, []);

  if (status === "loading") {
    return (
      <div className="container" style={{ padding: "4rem 1.5rem" }}>
        <div
          className="filter-toolbar"
          style={{ textAlign: "center", padding: "3rem 1.5rem" }}
        >
          正在加载软件与命令档案...
        </div>
      </div>
    );
  }

  if (status === "notfound" || !app) {
    return (
      <div className="container" style={{ padding: "4rem 1.5rem" }}>
        <div
          className="filter-toolbar"
          style={{ textAlign: "center", padding: "3rem 1.5rem" }}
        >
          <h1 style={{ margin: "0 0 0.75rem", fontSize: "1.35rem" }}>
            未找到软件词条 {slug ? `“${slug}”` : ""}
          </h1>
          <p style={{ margin: "0 0 1.25rem", color: "var(--ink-muted)" }}>
            你可以返回全量软件库检索其他软件或 CLI 工具。
          </p>
          <a href="/" className="btn-primary">
            返回软件库
          </a>
        </div>
      </div>
    );
  }

  const categoryMeta =
    CATEGORIES.find((c) => c.id === app.category) ?? CATEGORIES[0];
  const domain = getDomain(app.homepage);
  const installsFormatted = formatInstalls(app.installs365d);
  const isGitHubRepo = app.repoUrl?.includes("github.com") ?? false;
  const isGitLabRepo = app.repoUrl?.includes("gitlab") ?? false;
  const repoLabel = isGitHubRepo ? "GitHub" : isGitLabRepo ? "GitLab" : "源码";

  return (
    <article>
      <div className="container">
        <nav className="breadcrumb-bar" aria-label="面包屑导航">
          <a href="/">软件库</a>
          <span>/</span>
          <span>{categoryMeta.name}</span>
          <span>/</span>
          <strong style={{ color: "var(--ink-primary)" }}>{app.name}</strong>
        </nav>
      </div>

      <header className="detail-header">
        <div className="container detail-hero-row">
          <div className="detail-identity">
            <div className="detail-icon-box">
              {app.iconUrl && !iconFailed ? (
                <img
                  src={app.iconUrl}
                  alt={`${app.name} 图标`}
                  onError={() => setIconFailed(true)}
                />
              ) : (
                app.name.slice(0, 2).toUpperCase()
              )}
            </div>

            <div>
              <h1 className="detail-title">{app.name}</h1>
              <p className="detail-tagline">{app.taglineZh}</p>

              <div className="detail-badges">
                <span className="badge badge-neutral">
                  {categoryMeta.shortName}
                </span>
                <span
                  className={
                    app.openState === "oss"
                      ? "badge badge-oss"
                      : "badge badge-neutral"
                  }
                >
                  {app.license}
                </span>
                <span className="badge badge-neutral">
                  {PRICING_LABELS[app.pricing]}
                </span>
                {app.cli && (
                  <span className="badge badge-cli">$ {app.cli.binary}</span>
                )}
                {app.tags.map((tag) => (
                  <span key={tag} className="badge badge-neutral">
                    #{tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="detail-cta-group">
            <a
              id="detail-official-site-btn"
              href={app.homepage}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary"
            >
              <span>官网</span>
              <ExternalIcon size={14} />
            </a>
            {app.repoUrl && (
              <a
                id="detail-repo-btn"
                href={app.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary"
              >
                {isGitHubRepo && <GitHubIcon size={15} />}
                <span>{repoLabel}</span>
                {!isGitHubRepo && <ExternalIcon size={13} />}
              </a>
            )}
          </div>
        </div>
      </header>

      <div className="container detail-body">
        <div className="detail-main">
          <section aria-labelledby="heading-overview">
            <h2 id="heading-overview" className="section-heading">
              简介
            </h2>
            <p className="prose-summary">{app.summaryZh}</p>
            {app.upstreamSummaryEn &&
              app.upstreamSummaryEn !== app.summaryZh &&
              app.upstreamSummaryEn !== app.taglineZh && (
                <p
                  style={{
                    margin: "0.65rem 0 0",
                    fontSize: "0.88rem",
                    color: "var(--ink-muted)",
                  }}
                >
                  Upstream: {app.upstreamSummaryEn}
                </p>
              )}

            {app.safetyTipZh && (
              <div className="safety-banner" role="note">
                <div>
                  <strong>下载提示</strong>
                  {app.safetyTipZh}
                </div>
              </div>
            )}
          </section>

          <section aria-labelledby="heading-downloads">
            <h2 id="heading-downloads" className="section-heading">
              下载与安装
            </h2>
            <DownloadMatrix
              appName={app.name}
              homepage={app.homepage}
              platforms={app.platforms}
              downloads={app.downloads}
            />
          </section>

          {app.releaseHistory && (
            <section aria-labelledby="heading-releases">
              <h2 id="heading-releases" className="section-heading">
                版本更新日历与历史
              </h2>
              <ReleaseCalendar
                appName={app.name}
                history={app.releaseHistory}
              />
            </section>
          )}

          {app.cli && (
            <section aria-labelledby="heading-cli">
              <h2 id="heading-cli" className="section-heading">
                {app.cli.binary} 命令速查
              </h2>
              <CliExplorer cli={app.cli} />
            </section>
          )}

          {app.screenshots.length > 0 && (
            <section aria-labelledby="heading-screenshots">
              <h2 id="heading-screenshots" className="section-heading">
                界面截图
              </h2>
              <div className="screenshot-grid">
                {app.screenshots.map((src, idx) => (
                  <figure
                    key={src}
                    className="screenshot-frame"
                    style={{ margin: 0 }}
                  >
                    <img
                      src={src}
                      alt={`${app.name} 截图 ${idx + 1}`}
                      loading="lazy"
                    />
                  </figure>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
          <div className="meta-aside">
            <h3 className="meta-aside-title">基本信息</h3>
            <dl className="meta-dl">
              <div className="meta-pair">
                <dt className="meta-dt">官网</dt>
                <dd
                  className="meta-dd"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  <a
                    href={app.homepage}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--accent-primary)" }}
                  >
                    {domain}
                  </a>
                </dd>
              </div>
              {app.repoUrl && (
                <div className="meta-pair">
                  <dt className="meta-dt">{repoLabel}</dt>
                  <dd
                    className="meta-dd"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    <a
                      href={app.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--accent-primary)" }}
                    >
                      {app.repoUrl.replace(
                        /^https?:\/\/(www\.)?github\.com\//,
                        "",
                      )}
                    </a>
                  </dd>
                </div>
              )}
              <div className="meta-pair" style={{ alignItems: "center" }}>
                <dt className="meta-dt">支持系统</dt>
                <dd className="meta-dd">
                  <div
                    className="platform-list"
                    style={{ justifyContent: "flex-end" }}
                  >
                    {app.platforms.map((p) => (
                      <span key={p} className="platform-tag">
                        <PlatformIcon platform={p} size={12} />
                        <span>{PLATFORM_LABELS[p]}</span>
                      </span>
                    ))}
                  </div>
                </dd>
              </div>
              <div className="meta-pair">
                <dt className="meta-dt">形态</dt>
                <dd className="meta-dd">
                  {app.kind === "gui"
                    ? "桌面软件"
                    : app.kind === "cli"
                      ? "CLI 工具"
                      : "桌面 + CLI"}
                </dd>
              </div>
              <div className="meta-pair">
                <dt className="meta-dt">协议</dt>
                <dd className="meta-dd">{app.license}</dd>
              </div>
              {installsFormatted && (
                <div className="meta-pair">
                  <dt className="meta-dt">Brew 年安装量</dt>
                  <dd className="meta-dd">{installsFormatted}</dd>
                </div>
              )}
              {typeof app.aurVotes === "number" && app.aurVotes > 0 && (
                <div className="meta-pair">
                  <dt className="meta-dt">AUR 社区投票</dt>
                  <dd className="meta-dd">{app.aurVotes.toLocaleString()} 票</dd>
                </div>
              )}
              {app.releaseHistory && (
                <div className="meta-pair">
                  <dt className="meta-dt">近一年更新</dt>
                  <dd className="meta-dd">
                    {app.releaseHistory.commits365d} 次
                  </dd>
                </div>
              )}
              {app.officialNames.length > 0 && (
                <div className="meta-pair">
                  <dt className="meta-dt">别名</dt>
                  <dd className="meta-dd">
                    {app.officialNames.slice(0, 2).join("、")}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {app.alternatives.length > 0 && (
            <div className="meta-aside">
              <h3 className="meta-aside-title">同类软件</h3>
              <div className="alt-links">
                {app.alternatives.map((altSlug) => (
                  <a
                    key={altSlug}
                    id={`alt-link-${altSlug}`}
                    href={`/app?id=${encodeURIComponent(altSlug)}`}
                    className="alt-link-item"
                  >
                    <span>{altSlug}</span>
                    <span>→</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </article>
  );
}
