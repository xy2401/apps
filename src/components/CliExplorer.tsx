import React, { useMemo, useState } from "react";
import type { CliSpec } from "../schemas/catalog";

interface CliExplorerProps {
  cli: CliSpec;
}

function renderCommandWithPlaceholders(cmd: string) {
  const parts = cmd.split(/(\{\{[^}]+\}\})/g);
  return parts.map((part, idx) => {
    if (part.startsWith("{{") && part.endsWith("}}")) {
      const inner = part.slice(2, -2);
      return (
        <span
          key={idx}
          className="cmd-placeholder"
          title="使用时替换为你的实际文件名、路径或参数"
        >
          {`<${inner}>`}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function cleanCopyableCommand(cmd: string): string {
  return cmd.replace(/\{\{([^}]+)\}\}/g, "$1");
}

export default function CliExplorer({ cli }: CliExplorerProps) {
  const hasExamples = cli.examples.length > 0;
  const hasSubs = cli.subcommands.length > 0;
  const hasOpts = cli.options.length > 0;

  const defaultTab = hasExamples
    ? "examples"
    : hasSubs
      ? "subcommands"
      : "options";

  const [tab, setTab] = useState<"examples" | "subcommands" | "options">(
    defaultTab,
  );
  const [filter, setFilter] = useState("");
  const [copiedIdx, setCopiedIdx] = useState<string | null>(null);

  const q = filter.trim().toLowerCase();

  const filteredExamples = useMemo(() => {
    if (!q) return cli.examples;
    return cli.examples.filter(
      (ex) =>
        ex.description.toLowerCase().includes(q) ||
        ex.command.toLowerCase().includes(q),
    );
  }, [cli.examples, q]);

  const filteredSubs = useMemo(() => {
    if (!q) return cli.subcommands;
    return cli.subcommands.filter(
      (sub) =>
        sub.name.toLowerCase().includes(q) ||
        sub.description.toLowerCase().includes(q) ||
        sub.subcommands.some(
          (n) =>
            n.name.toLowerCase().includes(q) ||
            n.description.toLowerCase().includes(q),
        ),
    );
  }, [cli.subcommands, q]);

  const filteredOpts = useMemo(() => {
    if (!q) return cli.options;
    return cli.options.filter(
      (opt) =>
        opt.flags.some((f) => f.toLowerCase().includes(q)) ||
        opt.description.toLowerCase().includes(q),
    );
  }, [cli.options, q]);

  async function handleCopy(key: string, rawCmd: string) {
    try {
      await navigator.clipboard.writeText(cleanCopyableCommand(rawCmd));
      setCopiedIdx(key);
      setTimeout(() => {
        setCopiedIdx((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // noop
    }
  }

  return (
    <div className="cli-panel">
      <div className="cli-panel-header">
        <div>
          <div className="cli-binary-title">
            <span style={{ color: "var(--ink-terminal-flag)" }}>$</span>
            <span>{cli.binary}</span>
            <span
              style={{
                fontSize: "0.75rem",
                fontWeight: 500,
                color: "var(--ink-terminal-muted)",
                fontFamily: "var(--font-sans)",
              }}
            >
              命令行速查手册 · 数据源: {cli.sources.join(" + ")}
            </span>
          </div>
        </div>

        <input
          id="cli-internal-filter"
          type="search"
          className="cli-filter-input"
          placeholder={`在 ${cli.binary} 示例、子命令和 --参数 中搜索...`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="cli-tabs" role="tablist" aria-label="CLI 说明视图切换">
        {hasExamples && (
          <button
            id="cli-tab-examples"
            type="button"
            role="tab"
            className="cli-tab-btn"
            aria-selected={tab === "examples"}
            onClick={() => setTab("examples")}
          >
            高频实战示例 ({filteredExamples.length})
          </button>
        )}
        {hasSubs && (
          <button
            id="cli-tab-subcommands"
            type="button"
            role="tab"
            className="cli-tab-btn"
            aria-selected={tab === "subcommands"}
            onClick={() => setTab("subcommands")}
          >
            子命令大全 ({filteredSubs.length})
          </button>
        )}
        {hasOpts && (
          <button
            id="cli-tab-options"
            type="button"
            role="tab"
            className="cli-tab-btn"
            aria-selected={tab === "options"}
            onClick={() => setTab("options")}
          >
            参数与选项字典 ({filteredOpts.length})
          </button>
        )}
      </div>

      <div className="cli-body">
        {tab === "examples" && (
          <>
            <div
              style={{
                fontSize: "0.78rem",
                color: "var(--ink-terminal-muted)",
              }}
            >
              提示：黄色高亮的{" "}
              <span className="cmd-placeholder">{"<占位内容>"}</span>{" "}
              代表使用时替换为你自己的文件名、目录或网址。
            </div>
            {filteredExamples.length === 0 ? (
              <div style={{ color: "var(--ink-terminal-muted)" }}>
                没有匹配“{filter}”的示例，可切换到参数或子命令标签查看。
              </div>
            ) : (
              filteredExamples.map((ex, i) => {
                const key = `ex-${i}`;
                return (
                  <div key={key} className="cli-example-item">
                    <div className="cli-example-desc">{ex.description}</div>
                    <div className="cli-example-cmd-row">
                      <code>{renderCommandWithPlaceholders(ex.command)}</code>
                      <button
                        id={`copy-cli-ex-${i}`}
                        type="button"
                        className="copy-btn"
                        onClick={() => handleCopy(key, ex.command)}
                      >
                        {copiedIdx === key ? "✓ 已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {tab === "subcommands" &&
          (filteredSubs.length === 0 ? (
            <div style={{ color: "var(--ink-terminal-muted)" }}>
              没有匹配“{filter}”的子命令。
            </div>
          ) : (
            filteredSubs.map((sub, i) => (
              <div key={`${sub.name}-${i}`} className="cli-dict-row">
                <div className="cli-flag-token">
                  {cli.binary} {sub.name}
                </div>
                <div className="cli-dict-desc">
                  <div>{sub.description || "执行该子命令操作"}</div>
                  {sub.subcommands.length > 0 && (
                    <div className="cli-nested-subs">
                      {sub.subcommands.map((n, j) => (
                        <span
                          key={`${n.name}-${j}`}
                          className="cli-nested-chip"
                          title={n.description}
                        >
                          {sub.name} {n.name}
                          {n.description ? ` · ${n.description}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))
          ))}

        {tab === "options" &&
          (filteredOpts.length === 0 ? (
            <div style={{ color: "var(--ink-terminal-muted)" }}>
              没有匹配“{filter}”的参数选项。
            </div>
          ) : (
            filteredOpts.map((opt, i) => (
              <div key={`${opt.flags.join(",")}-${i}`} className="cli-dict-row">
                <div className="cli-flag-token">
                  {opt.flags.join(", ")}
                  {opt.argName && (
                    <span className="cli-arg-token"> {`<${opt.argName}>`}</span>
                  )}
                </div>
                <div className="cli-dict-desc">{opt.description}</div>
              </div>
            ))
          ))}
      </div>
    </div>
  );
}
