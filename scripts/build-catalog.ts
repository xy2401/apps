import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AppEntrySchema,
  AppSeedMappingSchema,
  CatalogBundleSchema,
  type AppEntry,
  type PlatformId,
} from "../src/schemas/catalog.js";
import { fetchBrewData } from "./fetch-brew.js";
import { fetchCliData } from "./fetch-cli.js";
import { fetchFlathubData } from "./fetch-flathub.js";
import { fetchWingetData } from "./fetch-winget.js";
import { mapConcurrent } from "./lib/cache.js";

function faviconFallbackUrl(homepage: string): string | undefined {
  try {
    const u = new URL(homepage);
    if (u.hostname === "github.com") {
      const owner = u.pathname.split("/").filter(Boolean)[0];
      if (owner) {
        return `https://avatars.githubusercontent.com/${owner}?s=128`;
      }
    }
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(u.hostname)}&sz=128`;
  } catch {
    return undefined;
  }
}

async function main() {
  const force = process.argv.includes("--force");
  const mappingPath = path.resolve(process.cwd(), "data/mappings/apps.json");
  const outPath = path.resolve(process.cwd(), "data/generated/catalog.json");

  const rawSeeds = JSON.parse(await readFile(mappingPath, "utf8")) as unknown[];
  const seeds = rawSeeds.map((item) => AppSeedMappingSchema.parse(item));

  console.log(
    `[catalog] Starting multi-source fetch for ${seeds.length} curated apps & CLIs (force=${force})...`,
  );

  let completed = 0;
  const entries = await mapConcurrent(seeds, 8, async (seed) => {
    const [brew, winget, flathub, cli] = await Promise.all([
      fetchBrewData(seed.brewCask, seed.brewFormula, { force }),
      fetchWingetData(seed.wingetId, { force }),
      fetchFlathubData(seed.flathubId, { force }),
      fetchCliData(
        {
          cliBinary: seed.cliBinary,
          tldrPage: seed.tldrPage,
          figSpec: seed.figSpec,
          fallbackSummary: seed.taglineZh,
        },
        { force },
      ),
    ]);

    const homepage =
      brew.homepage ??
      winget.homepage ??
      flathub.homepage ??
      seed.fallbackHomepage ??
      "https://github.com";

    const downloads = [
      ...(winget.download ? [winget.download] : []),
      ...brew.downloads,
      ...(flathub.download ? [flathub.download] : []),
    ];

    // Deduplicate platforms in deterministic order: windows, macos, linux
    const platformSet = new Set<PlatformId>();
    for (const d of downloads) {
      platformSet.add(d.platform);
    }
    // Pure standard CLI tools without explicit Linux package still run natively on Linux/macOS
    if (seed.kind === "cli" && platformSet.size === 0) {
      platformSet.add("macos");
      platformSet.add("linux");
    }
    const orderedPlatforms = (
      ["windows", "macos", "linux"] as PlatformId[]
    ).filter((p) => platformSet.has(p));

    const officialNames = Array.from(
      new Set(
        [
          ...brew.officialNames,
          ...(winget.officialName ? [winget.officialName] : []),
        ].filter((n) => n && n.toLowerCase() !== seed.name.toLowerCase()),
      ),
    );

    const repoUrl =
      flathub.repoUrl ??
      brew.repoUrl ??
      (homepage.startsWith("https://github.com/") ? homepage : undefined);

    const iconUrl = flathub.iconUrl ?? faviconFallbackUrl(homepage);

    const entry: AppEntry = AppEntrySchema.parse({
      slug: seed.slug,
      name: seed.name,
      officialNames,
      category: seed.category,
      kind: seed.kind,
      taglineZh: seed.taglineZh,
      summaryZh: seed.summaryZh,
      upstreamSummaryEn:
        brew.upstreamDesc ?? winget.upstreamDesc ?? flathub.upstreamDesc,
      safetyTipZh: seed.safetyTipZh,
      homepage,
      repoUrl,
      license: brew.license ?? flathub.license ?? winget.license,
      isOpenSource: seed.isOpenSource,
      pricing: seed.pricing,
      iconUrl,
      screenshots: flathub.screenshots,
      platforms:
        orderedPlatforms.length > 0 ? orderedPlatforms : ["windows", "macos"],
      downloads,
      installs365d: brew.installs365d,
      tags: seed.tags,
      alternatives: seed.alternatives,
      cli,
      updatedAt: new Date().toISOString(),
    });

    completed += 1;
    if (completed % 15 === 0 || completed === seeds.length) {
      console.log(`[catalog] Processed ${completed}/${seeds.length} entries...`);
    }

    return entry;
  });

  const totalWithCli = entries.filter((e) => Boolean(e.cli)).length;
  const totalInstallers = entries.reduce(
    (acc, e) =>
      acc + e.downloads.reduce((sum, d) => sum + d.installers.length, 0),
    0,
  );

  const bundle = CatalogBundleSchema.parse({
    generatedAt: new Date().toISOString(),
    totalApps: entries.length,
    totalWithCli,
    totalInstallers,
    apps: entries,
  });

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(bundle, null, 2), "utf8");

  console.log(
    `[catalog] Done! Wrote ${bundle.totalApps} apps (${bundle.totalWithCli} with CLI docs, ${bundle.totalInstallers} direct official installer artifacts) -> ${outPath}`,
  );
}

main().catch((err) => {
  console.error("[catalog] Fatal build error:", err);
  process.exit(1);
});
