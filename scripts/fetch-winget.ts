import YAML from "yaml";
import type { PlatformDownload } from "../src/schemas/catalog.js";
import {
  fetchWithCache,
  listGitHubDir,
  type FetchOptions,
} from "./lib/cache.js";

interface WingetInstallerEntry {
  Architecture?: string;
  InstallerType?: string;
  InstallerUrl?: string;
  InstallerSha256?: string;
  Scope?: string;
}

interface WingetInstallerYaml {
  PackageIdentifier?: string;
  PackageVersion?: string;
  InstallerType?: string;
  Scope?: string;
  Installers?: WingetInstallerEntry[];
}

interface WingetLocaleYaml {
  Publisher?: string;
  PublisherUrl?: string;
  PackageName?: string;
  PackageUrl?: string;
  License?: string;
  ShortDescription?: string;
}

export interface WingetEnrichment {
  homepage?: string;
  license?: string;
  publisher?: string;
  upstreamDesc?: string;
  officialName?: string;
  download?: PlatformDownload;
}

function wingetIdToDir(wingetId: string): string {
  const parts = wingetId.split(".");
  const firstChar = wingetId[0].toLowerCase();
  return `manifests/${firstChar}/${parts.join("/")}`;
}

export async function fetchWingetData(
  wingetId?: string,
  opts: FetchOptions = {},
): Promise<WingetEnrichment> {
  if (!wingetId) return {};

  const baseDir = wingetIdToDir(wingetId);
  const entries = await listGitHubDir("microsoft/winget-pkgs", baseDir, opts);
  if (!entries || entries.length === 0) {
    return {};
  }

  // Filter strictly to version directories (start with digit or v+digit)
  const versionDirs = entries
    .filter((item) => item.type === "dir" && /^[vV]?\d/.test(item.name))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );

  if (versionDirs.length === 0) {
    return {};
  }

  // Inspect latest version directory (with fallback to previous version)
  const candidates = versionDirs.slice(-2).reverse();
  for (const verDir of candidates) {
    const files = await listGitHubDir(
      "microsoft/winget-pkgs",
      verDir.path,
      opts,
    );
    if (!files || files.length === 0) continue;

    const installerFile =
      files.find((f) => f.name === `${wingetId}.installer.yaml`) ??
      files.find((f) => f.name.endsWith(".installer.yaml")) ??
      files.find((f) => f.name === `${wingetId}.yaml`);

    if (!installerFile?.download_url) continue;

    const localeZhFile = files.find((f) =>
      f.name.toLowerCase().endsWith(".locale.zh-cn.yaml"),
    );
    const localeEnFile =
      files.find((f) => f.name === `${wingetId}.locale.en-US.yaml`) ??
      files.find((f) => f.name.includes(".locale.en-US.yaml")) ??
      files.find((f) => f.name.includes(".locale."));

    const installerDoc = await fetchWithCache<WingetInstallerYaml>(
      "winget-yaml",
      installerFile.download_url,
      (text) => YAML.parse(text) as WingetInstallerYaml,
      opts,
    );

    const localeUrl =
      localeEnFile?.download_url ?? localeZhFile?.download_url ?? null;
    const localeDoc = localeUrl
      ? await fetchWithCache<WingetLocaleYaml>(
          "winget-yaml",
          localeUrl,
          (text) => YAML.parse(text) as WingetLocaleYaml,
          opts,
        )
      : null;

    const seenArch = new Set<string>();
    const installers: PlatformDownload["installers"] = [];

    for (const inst of installerDoc?.Installers ?? []) {
      if (!inst.InstallerUrl || !inst.InstallerUrl.startsWith("http")) continue;
      const arch = (inst.Architecture || "x64").toLowerCase();
      // Keep primary installer per architecture (preferring x64, arm64, neutral, x86)
      if (seenArch.has(arch)) continue;
      seenArch.add(arch);

      installers.push({
        arch,
        url: inst.InstallerUrl,
        installerType: inst.InstallerType ?? installerDoc?.InstallerType,
        sha256: inst.InstallerSha256?.toLowerCase(),
        scope: inst.Scope ?? installerDoc?.Scope,
      });
    }

    // Sort x64 & arm64 ahead of x86
    const archOrder: Record<string, number> = {
      x64: 0,
      arm64: 1,
      neutral: 2,
      x86: 3,
    };
    installers.sort(
      (a, b) => (archOrder[a.arch] ?? 9) - (archOrder[b.arch] ?? 9),
    );

    const version = String(installerDoc?.PackageVersion ?? verDir.name);

    return {
      homepage:
        localeDoc?.PackageUrl && localeDoc.PackageUrl.startsWith("http")
          ? localeDoc.PackageUrl
          : localeDoc?.PublisherUrl && localeDoc.PublisherUrl.startsWith("http")
            ? localeDoc.PublisherUrl
            : undefined,
      license: localeDoc?.License,
      publisher: localeDoc?.Publisher,
      upstreamDesc: localeDoc?.ShortDescription,
      officialName: localeDoc?.PackageName,
      download: {
        platform: "windows",
        packageManager: "winget",
        packageId: wingetId,
        installCommand: `winget install --id ${wingetId} -e`,
        version,
        publisher: localeDoc?.Publisher,
        sourceManifestUrl: `https://github.com/microsoft/winget-pkgs/tree/master/${verDir.path}`,
        installers: installers.slice(0, 4),
      },
    };
  }

  return {};
}
