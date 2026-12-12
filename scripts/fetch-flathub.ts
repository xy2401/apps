import type { PlatformDownload } from "../src/schemas/catalog.js";
import { fetchWithCache, type FetchOptions } from "./lib/cache.js";

interface FlathubScreenshotSize {
  src: string;
  width: string;
  height: string;
}

interface FlathubScreenshot {
  default?: boolean;
  sizes?: FlathubScreenshotSize[];
}

interface FlathubAppstream {
  id: string;
  name?: string;
  summary?: string;
  project_license?: string;
  developer_name?: string;
  icon?: string;
  urls?: {
    homepage?: string | null;
    vcs_browser?: string | null;
  };
  screenshots?: FlathubScreenshot[];
}

export interface FlathubEnrichment {
  homepage?: string;
  repoUrl?: string;
  license?: string;
  iconUrl?: string;
  screenshots: string[];
  upstreamDesc?: string;
  download?: PlatformDownload;
  version?: string;
}

export async function fetchFlathubData(
  flathubId?: string,
  opts: FetchOptions = {},
): Promise<FlathubEnrichment> {
  if (!flathubId) {
    return { screenshots: [] };
  }

  const url = `https://flathub.org/api/v2/appstream/${encodeURIComponent(flathubId)}`;
  const app = await fetchWithCache<FlathubAppstream>(
    "flathub",
    url,
    (t) => JSON.parse(t) as FlathubAppstream,
    opts,
  );

  if (!app || !app.id) {
    return { screenshots: [] };
  }

  const screenshots: string[] = [];
  for (const shot of (app.screenshots ?? []).slice(0, 3)) {
    const sizes = shot.sizes ?? [];
    // Prefer medium-high resolution (~752px or ~1000px) for fast crisp page loads
    const picked =
      sizes.find((s) => Number(s.width) >= 700 && Number(s.width) <= 1200) ??
      sizes[0];
    if (picked?.src?.startsWith("http")) {
      screenshots.push(picked.src);
    }
  }

  return {
    homepage: app.urls?.homepage ?? undefined,
    repoUrl: app.urls?.vcs_browser ?? undefined,
    license: app.project_license ?? undefined,
    iconUrl: app.icon?.startsWith("http") ? app.icon : undefined,
    upstreamDesc: app.summary ?? undefined,
    screenshots,
    download: {
      platform: "linux",
      packageManager: "flathub",
      packageId: app.id,
      installCommand: `flatpak install flathub ${app.id}`,
      publisher: app.developer_name ?? undefined,
      sourceManifestUrl: `https://flathub.org/apps/${app.id}`,
      installers: [],
    },
  };
}
