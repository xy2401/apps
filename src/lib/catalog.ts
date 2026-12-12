import fs from "node:fs";
import path from "node:path";
import {
  CATEGORIES,
  CatalogBundleSchema,
  type AppEntry,
  type CatalogBundle,
  type CategoryId,
  type CategoryMeta,
} from "../schemas/catalog";

let cachedBundle: CatalogBundle | null = null;

export function loadCatalog(): CatalogBundle {
  if (cachedBundle) return cachedBundle;
  const filePath = path.resolve(process.cwd(), "data/generated/catalog.json");
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  cachedBundle = CatalogBundleSchema.parse(raw);
  return cachedBundle;
}

export function getAllApps(): AppEntry[] {
  return loadCatalog().apps;
}

export function getAppBySlug(slug: string): AppEntry | undefined {
  return getAllApps().find((a) => a.slug === slug);
}

export function getCategoryMeta(id: CategoryId): CategoryMeta {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0];
}

export function formatInstallCount(count?: number): string | null {
  if (!count || count <= 0) return null;
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  return String(count);
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
