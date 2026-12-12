import vm from "node:vm";
import { transform } from "esbuild";
import type { CliSpec } from "../src/schemas/catalog.js";
import { fetchWithCache, type FetchOptions } from "./lib/cache.js";

const TLDR_PLATFORMS = ["common", "linux", "osx", "windows"] as const;

interface ParsedTldr {
  summary: string;
  platform: string;
  lang: "zh" | "en";
  examples: CliSpec["examples"];
}

function parseTldrMarkdown(
  markdown: string,
  platform: string,
  lang: "zh" | "en",
): ParsedTldr {
  const lines = markdown.split(/\r?\n/);
  const summaryLines: string[] = [];
  const examples: CliSpec["examples"] = [];

  let pendingDesc: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("# ")) continue;

    if (line.startsWith(">")) {
      const clean = line
        .replace(/^>\s*/, "")
        .replace(/<https?:\/\/[^>]+>/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (
        clean &&
        !clean.toLowerCase().startsWith("more information") &&
        !clean.startsWith("更多信息")
      ) {
        summaryLines.push(clean);
      }
      continue;
    }

    if (line.startsWith("- ")) {
      pendingDesc = line
        .slice(2)
        .replace(/[:：]\s*$/, "")
        .trim();
      continue;
    }

    if (pendingDesc && line.startsWith("`") && line.endsWith("`")) {
      const cmd = line.slice(1, -1).trim();
      if (cmd) {
        examples.push({
          description: pendingDesc,
          command: cmd,
          lang,
        });
      }
      pendingDesc = null;
    }
  }

  return {
    summary: summaryLines.join(" "),
    platform,
    lang,
    examples,
  };
}

async function fetchTldrSpec(
  pageName: string,
  opts: FetchOptions,
): Promise<ParsedTldr | null> {
  for (const branchLang of [
    { dir: "pages.zh", lang: "zh" as const },
    { dir: "pages", lang: "en" as const },
  ]) {
    for (const platform of TLDR_PLATFORMS) {
      const url = `https://raw.githubusercontent.com/tldr-pages/tldr/main/${branchLang.dir}/${platform}/${encodeURIComponent(pageName)}.md`;
      const md = await fetchWithCache<string>(
        "tldr",
        url,
        (t) => t,
        opts,
      );
      if (md && md.includes("`")) {
        const parsed = parseTldrMarkdown(md, platform, branchLang.lang);
        if (parsed.examples.length > 0) {
          return parsed;
        }
      }
    }
  }
  return null;
}

function createSafeStubProxy(): unknown {
  const fn = () => createSafeStubProxy();
  return new Proxy(fn, {
    get(_target, prop) {
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === "default") return createSafeStubProxy();
      if (prop === "map" || prop === "filter" || prop === "slice") {
        return () => [];
      }
      return createSafeStubProxy();
    },
    apply() {
      return createSafeStubProxy();
    },
  });
}

interface RawFigOption {
  name?: string | string[];
  description?: string;
  isPersistent?: boolean;
  args?: { name?: string } | Array<{ name?: string }>;
}

interface RawFigSubcommand {
  name?: string | string[];
  description?: string;
  options?: RawFigOption[];
  subcommands?: RawFigSubcommand[];
}

interface RawFigSpec {
  name?: string | string[];
  description?: string;
  options?: RawFigOption[];
  subcommands?: RawFigSubcommand[];
}

function toStringArray(val: unknown): string[] {
  if (typeof val === "string" && val.trim()) return [val.trim()];
  if (Array.isArray(val)) {
    return val
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
  }
  return [];
}

function normalizeFigOptions(rawOpts: unknown, limit = 30): CliSpec["options"] {
  if (!Array.isArray(rawOpts)) return [];
  const out: CliSpec["options"] = [];
  for (const item of rawOpts as RawFigOption[]) {
    if (!item || typeof item !== "object") continue;
    const flags = toStringArray(item.name);
    if (flags.length === 0) continue;
    const desc =
      typeof item.description === "string" ? item.description.trim() : "";
    let argName: string | undefined;
    if (Array.isArray(item.args) && typeof item.args[0]?.name === "string") {
      argName = item.args[0].name;
    } else if (
      item.args &&
      !Array.isArray(item.args) &&
      typeof item.args.name === "string"
    ) {
      argName = item.args.name;
    }
    out.push({
      flags,
      description: desc || "命令行参数选项",
      argName,
      isPersistent:
        typeof item.isPersistent === "boolean" ? item.isPersistent : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeFigSubcommands(
  rawSubs: unknown,
  limit = 36,
): CliSpec["subcommands"] {
  if (!Array.isArray(rawSubs)) return [];
  const out: CliSpec["subcommands"] = [];
  for (const sub of rawSubs as RawFigSubcommand[]) {
    if (!sub || typeof sub !== "object") continue;
    const names = toStringArray(sub.name);
    if (names.length === 0) continue;
    const desc =
      typeof sub.description === "string" ? sub.description.trim() : "";

    const nestedSubs: Array<{ name: string; description: string }> = [];
    if (Array.isArray(sub.subcommands)) {
      for (const nested of sub.subcommands.slice(0, 12)) {
        const nestedNames = toStringArray(nested?.name);
        if (nestedNames.length === 0) continue;
        nestedSubs.push({
          name: nestedNames.join(", "),
          description:
            typeof nested?.description === "string"
              ? nested.description.trim()
              : "",
        });
      }
    }

    out.push({
      name: names.join(", "),
      description: desc,
      options: normalizeFigOptions(sub.options, 12),
      subcommands: nestedSubs,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function evaluateFigTsSource(tsCode: string): Promise<RawFigSpec | null> {
  try {
    const compiled = await transform(tsCode, {
      loader: "ts",
      format: "cjs",
      target: "es2022",
    });

    const moduleObj: { exports: Record<string, unknown> } = { exports: {} };
    const sandbox = {
      module: moduleObj,
      exports: moduleObj.exports,
      require: () => createSafeStubProxy(),
      console: { log() {}, warn() {}, error() {} },
    };

    vm.runInNewContext(compiled.code, sandbox, { timeout: 1000 });
    const exported =
      (moduleObj.exports.default as RawFigSpec | undefined) ??
      (moduleObj.exports as unknown as RawFigSpec);
    if (exported && typeof exported === "object") {
      return exported;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchFigSpec(
  figName: string,
  opts: FetchOptions,
): Promise<{
  description?: string;
  options: CliSpec["options"];
  subcommands: CliSpec["subcommands"];
} | null> {
  const candidateUrls = [
    `https://raw.githubusercontent.com/withfig/autocomplete/master/src/${encodeURIComponent(figName)}.ts`,
    `https://raw.githubusercontent.com/withfig/autocomplete/master/src/${encodeURIComponent(figName)}/index.ts`,
  ];

  for (const url of candidateUrls) {
    const tsCode = await fetchWithCache<string>("fig", url, (t) => t, opts);
    if (!tsCode) continue;

    const spec = await evaluateFigTsSource(tsCode);
    if (!spec) continue;

    let options = normalizeFigOptions(spec.options, 32);
    let subcommands = normalizeFigSubcommands(spec.subcommands, 36);

    // Some Fig specs (e.g. versioned specs like gh/docker) store subcommands in sub-files;
    // check if `tsCode` points to a latest version file in `src/<name>/<ver>.ts`
    if (options.length === 0 && subcommands.length === 0) {
      const versionMatch = tsCode.match(/["']\.\/([0-9][^"']+)["']/);
      if (versionMatch) {
        const verUrl = `https://raw.githubusercontent.com/withfig/autocomplete/master/src/${encodeURIComponent(figName)}/${versionMatch[1]}.ts`;
        const verTs = await fetchWithCache<string>("fig", verUrl, (t) => t, opts);
        if (verTs) {
          const verSpec = await evaluateFigTsSource(verTs);
          if (verSpec) {
            options = normalizeFigOptions(verSpec.options, 32);
            subcommands = normalizeFigSubcommands(verSpec.subcommands, 36);
          }
        }
      }
    }

    if (options.length > 0 || subcommands.length > 0) {
      return {
        description:
          typeof spec.description === "string" ? spec.description : undefined,
        options,
        subcommands,
      };
    }
  }

  return null;
}

export async function fetchCliData(
  params: {
    cliBinary?: string;
    tldrPage?: string;
    figSpec?: string;
    fallbackSummary: string;
  },
  opts: FetchOptions = {},
): Promise<CliSpec | undefined> {
  const binary = params.cliBinary ?? params.tldrPage ?? params.figSpec;
  if (!binary) return undefined;

  const [tldr, fig] = await Promise.all([
    params.tldrPage ? fetchTldrSpec(params.tldrPage, opts) : Promise.resolve(null),
    params.figSpec ? fetchFigSpec(params.figSpec, opts) : Promise.resolve(null),
  ]);

  if (!tldr && !fig) {
    return undefined;
  }

  const sources: string[] = [];
  if (tldr) {
    sources.push(
      tldr.lang === "zh" ? "tldr-pages (中文社区)" : "tldr-pages",
    );
  }
  if (fig) {
    sources.push("withfig/autocomplete");
  }

  return {
    binary,
    summary: tldr?.summary || fig?.description || params.fallbackSummary,
    tldrPlatform: tldr?.platform,
    examples: tldr?.examples ?? [],
    options: fig?.options ?? [],
    subcommands: fig?.subcommands ?? [],
    sources,
  };
}
