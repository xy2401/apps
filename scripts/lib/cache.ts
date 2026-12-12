import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const CACHE_DIR = path.resolve(process.cwd(), "data/.cache");

export interface FetchOptions {
  force?: boolean;
  timeoutMs?: number;
}

function cacheKeyToPath(namespace: string, key: string, ext = "json"): string {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const hash = createHash("sha1").update(key).digest("hex").slice(0, 10);
  return path.join(CACHE_DIR, namespace, `${safe}-${hash}.${ext}`);
}

export async function readCache<T>(
  namespace: string,
  key: string,
): Promise<T | null> {
  try {
    const file = cacheKeyToPath(namespace, key, "json");
    const raw = await readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeCache<T>(
  namespace: string,
  key: string,
  value: T,
): Promise<void> {
  const file = cacheKeyToPath(namespace, key, "json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value), "utf8");
}

export async function fetchWithCache<T>(
  namespace: string,
  url: string,
  parser: (text: string) => T,
  opts: FetchOptions = {},
): Promise<T | null> {
  if (!opts.force) {
    const hit = await readCache<{ ok: boolean; data: T | null }>(namespace, url);
    if (hit !== null) {
      return hit.data;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 12_000,
  );

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "app-atlas-catalog-builder/0.1",
        Accept: "*/*",
      },
    });
    if (res.status === 404) {
      await writeCache(namespace, url, { ok: false, data: null });
      return null;
    }
    if (!res.ok) {
      return null;
    }
    const text = await res.text();
    const parsed = parser(text);
    await writeCache(namespace, url, { ok: true, data: parsed });
    return parsed;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export interface GitHubContentItem {
  name: string;
  path: string;
  type: "file" | "dir";
  download_url: string | null;
}

let ghCliAvailable: boolean | null = null;

async function checkGhCli(): Promise<boolean> {
  if (ghCliAvailable !== null) return ghCliAvailable;
  try {
    await execFileAsync("gh", ["auth", "status"], { timeout: 4000 });
    ghCliAvailable = true;
  } catch {
    ghCliAvailable = false;
  }
  return ghCliAvailable;
}

export async function listGitHubDir(
  repo: string,
  dirPath: string,
  opts: FetchOptions = {},
): Promise<GitHubContentItem[] | null> {
  const cacheKey = `${repo}:${dirPath}`;
  if (!opts.force) {
    const hit = await readCache<{ ok: boolean; items: GitHubContentItem[] | null }>(
      "gh-dir",
      cacheKey,
    );
    if (hit !== null) return hit.items;
  }

  // Prefer GITHUB_TOKEN fetch if present, else authenticated `gh api`, else public REST API
  const token = process.env.GITHUB_TOKEN;
  if (!token && (await checkGhCli())) {
    try {
      const { stdout } = await execFileAsync(
        "gh",
        ["api", `repos/${repo}/contents/${dirPath}`],
        { timeout: 12_000, maxBuffer: 4 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout);
      const items = Array.isArray(parsed) ? (parsed as GitHubContentItem[]) : null;
      await writeCache("gh-dir", cacheKey, { ok: Boolean(items), items });
      return items;
    } catch {
      await writeCache("gh-dir", cacheKey, { ok: false, items: null });
      return null;
    }
  }

  const headers: Record<string, string> = {
    "User-Agent": "app-atlas-catalog-builder/0.1",
    Accept: "application/vnd.github+json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/${dirPath}`,
      { headers },
    );
    if (!res.ok) {
      if (res.status === 404) {
        await writeCache("gh-dir", cacheKey, { ok: false, items: null });
      }
      return null;
    }
    const parsed = await res.json();
    const items = Array.isArray(parsed) ? (parsed as GitHubContentItem[]) : null;
    await writeCache("gh-dir", cacheKey, { ok: Boolean(items), items });
    return items;
  } catch {
    return null;
  }
}

export async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => next(),
  );
  await Promise.all(runners);
  return results;
}
