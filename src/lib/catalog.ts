import fs from "node:fs";
import path from "node:path";
import type { CatalogSummary, CategoryId, CategoryMeta } from "../schemas/catalog";
import { CATEGORIES } from "../schemas/catalog";

let cachedSummary: CatalogSummary | null = null;

export function loadSummary(): CatalogSummary {
  if (cachedSummary) return cachedSummary;
  const filePath = path.resolve(process.cwd(), "data/generated/summary.json");
  cachedSummary = JSON.parse(fs.readFileSync(filePath, "utf8")) as CatalogSummary;
  return cachedSummary;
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
