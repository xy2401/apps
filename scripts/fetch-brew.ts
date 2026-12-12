import type { PlatformDownload } from "../src/schemas/catalog.js";
import { fetchWithCache, type FetchOptions } from "./lib/cache.js";

interface BrewCaskApi {
  token: string;
  name?: string[];
  desc?: string | null;
  homepage?: string;
  url?: string;
  version?: string;
  sha256?: string;
  analytics?: {
    install?: {
      "365d"?: Record<string, number>;
    };
  };
}

interface BrewFormulaApi {
  name: string;
  full_name?: string;
  desc?: string | null;
  license?: string | null;
  homepage?: string;
  versions?: {
    stable?: string;
  };
  urls?: {
    stable?: {
      url?: string;
    };
  };
  analytics?: {
    install_on_request?: {
      "365d"?: Record<string, number>;
    };
  };
}

export interface BrewEnrichment {
  homepage?: string;
  upstreamDesc?: string;
  license?: string;
  officialNames: string[];
  installs365d?: number;
  repoUrl?: string;
  downloads: PlatformDownload[];
}

function inferInstallerType(url: string): string | undefined {
  const clean = url.split("?")[0].toLowerCase();
  for (const ext of ["dmg", "pkg", "zip", "tar.gz", "tbz", "app.zip"]) {
    if (clean.endsWith(`.${ext}`)) return ext;
  }
  return undefined;
}

function extractRepoUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/^https?:\/\/github\.com\/([^/]+\/[^/#?]+)/i);
  if (match) {
    return `https://github.com/${match[1].replace(/\.git$/i, "")}`;
  }
  return undefined;
}

export async function fetchBrewData(
  caskToken?: string,
  formulaName?: string,
  opts: FetchOptions = {},
): Promise<BrewEnrichment> {
  const result: BrewEnrichment = {
    officialNames: [],
    downloads: [],
  };

  if (caskToken) {
    const url = `https://formulae.brew.sh/api/cask/${encodeURIComponent(caskToken)}.json`;
    const cask = await fetchWithCache<BrewCaskApi>(
      "brew-cask",
      url,
      (t) => JSON.parse(t) as BrewCaskApi,
      opts,
    );

    if (cask) {
      if (cask.homepage) result.homepage = cask.homepage;
      if (cask.desc) result.upstreamDesc = cask.desc;
      if (Array.isArray(cask.name)) {
        result.officialNames.push(...cask.name);
      }
      result.repoUrl = extractRepoUrl(cask.homepage) ?? extractRepoUrl(cask.url);

      const map365 = cask.analytics?.install?.["365d"];
      if (map365) {
        const sum = Object.values(map365).reduce((a, b) => a + b, 0);
        if (sum > 0) result.installs365d = (result.installs365d ?? 0) + sum;
      }

      const installers =
        cask.url && cask.url.startsWith("http")
          ? [
              {
                arch: cask.url.includes("arm64") || cask.url.includes("aarch64")
                  ? "arm64"
                  : "universal",
                url: cask.url,
                installerType: inferInstallerType(cask.url),
                sha256:
                  cask.sha256 && cask.sha256 !== "no_check"
                    ? cask.sha256
                    : undefined,
              },
            ]
          : [];

      result.downloads.push({
        platform: "macos",
        packageManager: "brew-cask",
        packageId: cask.token || caskToken,
        installCommand: `brew install --cask ${cask.token || caskToken}`,
        version: cask.version?.split(",")[0],
        sourceManifestUrl: `https://formulae.brew.sh/cask/${cask.token || caskToken}`,
        installers,
      });
    }
  }

  if (formulaName) {
    const url = `https://formulae.brew.sh/api/formula/${encodeURIComponent(formulaName)}.json`;
    const formula = await fetchWithCache<BrewFormulaApi>(
      "brew-formula",
      url,
      (t) => JSON.parse(t) as BrewFormulaApi,
      opts,
    );

    if (formula) {
      if (!result.homepage && formula.homepage) {
        result.homepage = formula.homepage;
      }
      if (!result.upstreamDesc && formula.desc) {
        result.upstreamDesc = formula.desc;
      }
      if (formula.license) {
        result.license = formula.license;
      }
      result.repoUrl =
        result.repoUrl ??
        extractRepoUrl(formula.homepage) ??
        extractRepoUrl(formula.urls?.stable?.url);

      const map365 = formula.analytics?.install_on_request?.["365d"];
      if (map365) {
        const sum = Object.values(map365).reduce((a, b) => a + b, 0);
        if (sum > 0) result.installs365d = (result.installs365d ?? 0) + sum;
      }

      const dl: PlatformDownload = {
        platform: "macos",
        packageManager: "brew-formula",
        packageId: formula.name || formulaName,
        installCommand: `brew install ${formula.name || formulaName}`,
        version: formula.versions?.stable,
        sourceManifestUrl: `https://formulae.brew.sh/formula/${formula.name || formulaName}`,
        installers: [],
      };
      result.downloads.push(dl);

      // Homebrew on Linux also supports formula CLI packages cleanly
      result.downloads.push({
        ...dl,
        platform: "linux",
      });
    }
  }

  return result;
}
