import React, { useState } from "react";
import type { PlatformDownload, PlatformId } from "../schemas/catalog";
import { ExternalIcon, GitHubIcon, PlatformIcon } from "./PlatformIcon";

interface DownloadMatrixProps {
  appName: string;
  homepage: string;
  platforms: PlatformId[];
  downloads: PlatformDownload[];
}

const OS_NAMES: Record<PlatformId, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

const PM_LABELS: Record<PlatformDownload["packageManager"], string> = {
  winget: "Winget",
  scoop: "Scoop",
  "brew-cask": "Homebrew Cask",
  "brew-formula": "Homebrew",
  apt: "APT · Debian / Ubuntu",
  dnf: "DNF · Fedora / RHEL",
  pacman: "Pacman · Arch Linux",
  aur: "AUR · Arch 社区源",
  apk: "APK · Alpine Linux",
  flathub: "Flathub",
};

const PM_SOURCE_LABELS: Record<PlatformDownload["packageManager"], string> = {
  winget: "GitHub",
  scoop: "GitHub",
  "brew-cask": "Homebrew",
  "brew-formula": "Homebrew",
  apt: "Debian",
  dnf: "Fedora",
  pacman: "Arch",
  aur: "AUR",
  apk: "Alpine",
  flathub: "Flathub",
};

export default function DownloadMatrix({
  appName,
  homepage,
  platforms,
  downloads,
}: DownloadMatrixProps) {
  const availablePlatforms: PlatformId[] =
    platforms.length > 0 ? platforms : ["windows", "macos", "linux"];
  const [activeOs, setActiveOs] = useState<PlatformId>(availablePlatforms[0]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const osDownloads = downloads.filter((d) => d.platform === activeOs);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // noop
    }
  }

  return (
    <div className="download-panel">
      <div className="os-tabs" role="tablist" aria-label="选择操作系统">
        {availablePlatforms.map((os) => {
          const osCount = downloads.filter((d) => d.platform === os).length;
          return (
            <button
              key={os}
              id={`dl-tab-${os}`}
              type="button"
              role="tab"
              aria-selected={activeOs === os}
              className="os-tab-btn"
              onClick={() => setActiveOs(os)}
            >
              <PlatformIcon platform={os} size={15} />
              <span>{OS_NAMES[os]}</span>
              {osCount > 0 && (
                <span className="cat-count" style={{ marginLeft: "0.15rem" }}>
                  {osCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="download-tab-body">
        {osDownloads.length === 0 ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "1rem",
              flexWrap: "wrap",
            }}
          >
            <span style={{ color: "var(--ink-secondary)", fontSize: "0.92rem" }}>
              该系统未收录包管理器命令，可直接前往 {appName} 官网下载。
            </span>
            <a
              id="dl-fallback-homepage"
              href={homepage}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary"
            >
              <span>官网</span>
              <ExternalIcon size={14} />
            </a>
          </div>
        ) : (
          osDownloads.map((dl) => {
            const cmdKey = `${dl.platform}-${dl.packageManager}-${dl.packageId}`;
            const isGithubManifest =
              dl.sourceManifestUrl?.includes("github.com");
            const subPkgs = dl.subPackages ?? [];
            return (
              <div key={cmdKey} className="pm-block">
                <div className="pm-header">
                  <div className="pm-title">
                    <span>{PM_LABELS[dl.packageManager]}</span>
                    {dl.version && (
                      <span className="badge badge-neutral">v{dl.version}</span>
                    )}
                    {typeof dl.votes === "number" && dl.votes > 0 && (
                      <span className="badge badge-oss">
                        ★ {dl.votes.toLocaleString()} 票
                      </span>
                    )}
                  </div>
                  {dl.sourceManifestUrl && (
                    <a
                      href={dl.sourceManifestUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.3rem",
                        fontSize: "0.8rem",
                        color: "var(--ink-muted)",
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      {isGithubManifest ? <GitHubIcon size={13} /> : null}
                      <span>
                        {dl.sourceRepo ?? PM_SOURCE_LABELS[dl.packageManager]}
                      </span>
                      <ExternalIcon size={12} />
                    </a>
                  )}
                </div>

                <div className="cmd-copy-box">
                  <code>{dl.installCommand}</code>
                  <button
                    id={`copy-cmd-${cmdKey}`}
                    type="button"
                    className="copy-btn"
                    onClick={() => copyText(cmdKey, dl.installCommand)}
                  >
                    {copiedKey === cmdKey ? "✓ 已复制" : "复制"}
                  </button>
                </div>

                {subPkgs.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: "0.35rem",
                      marginTop: "0.5rem",
                      fontSize: "0.78rem",
                      color: "var(--ink-muted)",
                    }}
                  >
                    <span>同源关联子包 ({subPkgs.length})：</span>
                    {subPkgs.map((sp) => (
                      <code
                        key={sp}
                        style={{
                          padding: "0.1rem 0.4rem",
                          borderRadius: "4px",
                          background: "var(--bg-subtle)",
                          border: "1px solid var(--border-subtle)",
                          fontFamily: "var(--font-mono)",
                          fontSize: "0.75rem",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        {sp}
                      </code>
                    ))}
                  </div>
                )}

                {dl.installers.length > 0 && (
                  <div className="installer-list">
                    {dl.installers.map((inst, idx) => {
                      const shaKey = `${cmdKey}-sha-${idx}`;
                      return (
                        <div key={`${inst.arch}-${idx}`} className="installer-row">
                          <div className="installer-meta">
                            <span className="badge badge-neutral">
                              {inst.arch.toUpperCase()}
                            </span>
                            {inst.installerType && (
                              <span className="badge badge-neutral">
                                {inst.installerType}
                              </span>
                            )}
                            {inst.sha256 && (
                              <button
                                id={`copy-sha-${shaKey}`}
                                type="button"
                                onClick={() => copyText(shaKey, inst.sha256!)}
                                title={`点击复制 SHA256: ${inst.sha256}`}
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  padding: 0,
                                  cursor: "pointer",
                                }}
                                className="sha-pill"
                              >
                                {copiedKey === shaKey
                                  ? "✓ 已复制 SHA256"
                                  : `SHA256: ${inst.sha256.slice(0, 12)}...`}
                              </button>
                            )}
                          </div>

                          <a
                            id={`direct-dl-${dl.packageManager}-${inst.arch}-${idx}`}
                            href={inst.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="installer-dl-link"
                          >
                            <span>下载安装包</span>
                            <span>↓</span>
                          </a>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
