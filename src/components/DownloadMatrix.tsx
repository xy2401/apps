import React, { useState } from "react";
import type { PlatformDownload, PlatformId } from "../schemas/catalog";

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
  winget: "Windows 官方包管理器 (Winget)",
  "brew-cask": "macOS 桌面应用包管理器 (Homebrew Cask)",
  "brew-formula": "Homebrew 命令行软件源 (Brew Formula)",
  flathub: "Linux 跨发行版应用商店 (Flathub)",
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
      // Fallback noop if clipboard blocked
    }
  }

  return (
    <div className="download-panel">
      <div className="os-tabs" role="tablist" aria-label="选择你的操作系统">
        {availablePlatforms.map((os) => (
          <button
            key={os}
            id={`dl-tab-${os}`}
            type="button"
            role="tab"
            aria-selected={activeOs === os}
            className="os-tab-btn"
            onClick={() => setActiveOs(os)}
          >
            {OS_NAMES[os]} 下载方式
          </button>
        ))}
      </div>

      <div className="download-tab-body">
        {osDownloads.length === 0 ? (
          <div>
            <p style={{ margin: "0 0 0.85rem", color: "var(--ink-secondary)" }}>
              当前系统通常已内置 {appName}，或建议直接前往唯一官方网站获取对应安装包：
            </p>
            <a
              id="dl-fallback-homepage"
              href={homepage}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary"
            >
              前往官方主页下载 ↗
            </a>
          </div>
        ) : (
          osDownloads.map((dl) => {
            const cmdKey = `${dl.platform}-${dl.packageManager}-${dl.packageId}`;
            return (
              <div key={cmdKey} className="pm-block">
                <div className="pm-header">
                  <div className="pm-title">
                    <span>{PM_LABELS[dl.packageManager]}</span>
                    {dl.version && (
                      <span className="badge badge-neutral">v{dl.version}</span>
                    )}
                  </div>
                  {dl.sourceManifestUrl && (
                    <a
                      href={dl.sourceManifestUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        fontSize: "0.8rem",
                        color: "var(--ink-muted)",
                        textDecoration: "underline",
                      }}
                    >
                      查看开源仓库清单验证 ↗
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
                    {copiedKey === cmdKey ? "✓ 已复制" : "复制安装命令"}
                  </button>
                </div>

                {dl.installers.length > 0 && (
                  <div className="installer-list">
                    <div
                      style={{
                        fontSize: "0.8rem",
                        color: "var(--ink-muted)",
                        marginTop: "0.2rem",
                      }}
                    >
                      不喜欢敲命令？以下是从官方包仓库提取的<strong>原厂安装包直链</strong>：
                    </div>
                    {dl.installers.map((inst, idx) => {
                      const shaKey = `${cmdKey}-sha-${idx}`;
                      return (
                        <div key={`${inst.arch}-${idx}`} className="installer-row">
                          <div className="installer-meta">
                            <span className="badge badge-neutral">
                              {inst.arch.toUpperCase()} 架构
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
                                title={`点击复制完整 SHA256: ${inst.sha256}`}
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  padding: 0,
                                  cursor: "pointer",
                                }}
                                className="sha-pill"
                              >
                                {copiedKey === shaKey
                                  ? "✓ 已复制完整 SHA256"
                                  : `SHA256: ${inst.sha256.slice(0, 12)}...`}
                              </button>
                            )}
                          </div>

                          <a
                            id={`direct-dl-${dl.platform}-${inst.arch}-${idx}`}
                            href={inst.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="installer-dl-link"
                          >
                            直接下载官方安装包 ↓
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
