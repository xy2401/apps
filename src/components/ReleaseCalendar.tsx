import React, { useMemo, useState } from "react";
import type { ReleaseEvent, ReleaseHistory } from "../schemas/catalog";
import { ExternalIcon, GitHubIcon } from "./PlatformIcon";

interface ReleaseCalendarProps {
  appName: string;
  history: ReleaseHistory;
}

interface DayCell {
  date: string; // YYYY-MM-DD
  count: number;
  events: ReleaseEvent[];
  inRange: boolean;
}

const MONTH_NAMES = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
];

function formatYmd(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLevel(count: number): 0 | 1 | 2 | 3 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  return 3;
}

export default function ReleaseCalendar({
  appName,
  history,
}: ReleaseCalendarProps) {
  const [selectedCell, setSelectedCell] = useState<DayCell | null>(null);

  const { weeks, monthHeaders, activeDaysCount } = useMemo(() => {
    // Anchor calendar end to today (UTC) or the latest commit date if newer
    const now = new Date();
    const todayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const latestCommitUtc = history.lastUpdatedDate
      ? new Date(`${history.lastUpdatedDate}T00:00:00Z`)
      : todayUtc;
    const endDate =
      latestCommitUtc > todayUtc ? latestCommitUtc : todayUtc;

    // Group events by YYYY-MM-DD
    const byDate = new Map<string, ReleaseEvent[]>();
    for (const ev of history.events) {
      const list = byDate.get(ev.date) ?? [];
      list.push(ev);
      byDate.set(ev.date, list);
    }

    // Start 52 weeks ago, aligned back to Sunday (day 0)
    const rawStart = new Date(endDate);
    rawStart.setUTCDate(rawStart.getUTCDate() - 364);
    const startSunday = new Date(rawStart);
    startSunday.setUTCDate(startSunday.getUTCDate() - startSunday.getUTCDay());

    const builtWeeks: DayCell[][] = [];
    const headers: Array<{ weekIdx: number; label: string }> = [];
    let lastMonth = -1;
    let activeDays = 0;

    const cursor = new Date(startSunday);
    let weekIdx = 0;

    while (cursor <= endDate || cursor.getUTCDay() !== 0) {
      const week: DayCell[] = [];
      for (let dow = 0; dow < 7; dow++) {
        const ymd = formatYmd(cursor);
        const inRange = cursor >= rawStart && cursor <= endDate;
        const evs = inRange ? (byDate.get(ymd) ?? []) : [];
        if (evs.length > 0) activeDays++;

        if (dow === 0 && inRange) {
          const m = cursor.getUTCMonth();
          if (m !== lastMonth) {
            const prevHeader = headers[headers.length - 1];
            if (
              (!prevHeader || weekIdx - prevHeader.weekIdx >= 3) &&
              weekIdx <= 50
            ) {
              headers.push({ weekIdx, label: MONTH_NAMES[m] });
            }
            lastMonth = m;
          }
        }

        week.push({
          date: ymd,
          count: evs.length,
          events: evs,
          inRange,
        });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      builtWeeks.push(week);
      weekIdx++;
      if (weekIdx > 54) break;
    }

    return {
      weeks: builtWeeks,
      monthHeaders: headers,
      activeDaysCount: activeDays,
    };
  }, [history]);

  // Recent distinct version releases for timeline
  const recentReleases = useMemo(() => {
    const seenVer = new Set<string>();
    const out: ReleaseEvent[] = [];
    for (const ev of history.events) {
      const key = ev.version ?? ev.commitSha;
      if (seenVer.has(key)) continue;
      seenVer.add(key);
      out.push(ev);
      if (out.length >= 10) break;
    }
    return out;
  }, [history.events]);

  return (
    <div className="release-cal-card">
      <div className="release-cal-header">
        <div>
          <div className="release-cal-stats">
            <span>
              过去一年更新 <strong>{history.commits365d}</strong> 次（分布在{" "}
              {activeDaysCount} 天）
            </span>
            <span className="release-stat-dot">·</span>
            <span>
              累计追踪 <strong>{history.totalCommits}</strong> 次版本提交
            </span>
            <span className="release-stat-dot">·</span>
            <span>
              最近更新：<code>{history.lastUpdatedDate}</code>
            </span>
          </div>
        </div>

        <a
          href={`https://github.com/${history.sourceRepo}/commits/HEAD/${history.manifestPath}`}
          target="_blank"
          rel="noopener noreferrer"
          className="release-repo-badge"
        >
          <GitHubIcon size={13} />
          <span>{history.sourceRepo}</span>
          <ExternalIcon size={12} />
        </a>
      </div>

      {/* GitHub-style 53x7 Contribution Heatmap Grid */}
      <div className="heatmap-scroll-wrap">
        <div className="heatmap-board">
          <div
            className="heatmap-months"
            style={{
              gridTemplateColumns: `24px repeat(${weeks.length}, 11px)`,
            }}
          >
            <span />
            {weeks.map((_, wIdx) => {
              const found = monthHeaders.find((h) => h.weekIdx === wIdx);
              return (
                <span key={wIdx} className="heatmap-month-label">
                  {found ? found.label : ""}
                </span>
              );
            })}
          </div>

          <div className="heatmap-body">
            <div className="heatmap-weekdays" aria-hidden="true">
              <span></span>
              <span>一</span>
              <span></span>
              <span>三</span>
              <span></span>
              <span>五</span>
              <span></span>
            </div>

            <div className="heatmap-columns" role="grid" aria-label={`${appName} 过去一年版本发布日历`}>
              {weeks.map((week, wIdx) => (
                <div key={wIdx} className="heatmap-col" role="row">
                  {week.map((cell) => {
                    const level = getLevel(cell.count);
                    const verSummary = cell.events
                      .map((e) => (e.version ? `v${e.version}` : e.subject))
                      .join(", ");
                    const tooltip = cell.inRange
                      ? cell.count > 0
                        ? `${cell.date}：更新 ${cell.count} 次 (${verSummary})`
                        : `${cell.date}：无版本更新`
                      : "";

                    return (
                      <button
                        key={cell.date}
                        type="button"
                        className="heatmap-cell"
                        data-level={cell.inRange ? level : "out"}
                        data-selected={selectedCell?.date === cell.date}
                        disabled={!cell.inRange}
                        title={tooltip}
                        aria-label={tooltip || cell.date}
                        onClick={() =>
                          cell.inRange &&
                          setSelectedCell((prev) =>
                            prev?.date === cell.date ? null : cell,
                          )
                        }
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="heatmap-footer-bar">
        <div className="heatmap-selected-info">
          {selectedCell ? (
            selectedCell.count > 0 ? (
              <span>
                <strong>{selectedCell.date}</strong>：
                {selectedCell.events
                  .map((e) =>
                    e.version ? `发布 v${e.version}` : e.subject,
                  )
                  .join("；")}
              </span>
            ) : (
              <span>
                <strong>{selectedCell.date}</strong>：当日无版本变更记录
              </span>
            )
          ) : (
            <span>点击日历中的绿色方格可查看当日具体更新版本</span>
          )}
        </div>

        <div className="heatmap-legend" aria-label="热力图图例">
          <span>少</span>
          <span className="heatmap-cell" data-level="0" />
          <span className="heatmap-cell" data-level="1" />
          <span className="heatmap-cell" data-level="2" />
          <span className="heatmap-cell" data-level="3" />
          <span>多</span>
        </div>
      </div>

      {/* Recent Version Timeline */}
      {recentReleases.length > 0 && (
        <div className="version-timeline-block">
          <div className="version-timeline-title">近期版本迭代记录</div>
          <div className="version-timeline-list">
            {recentReleases.map((ev) => (
              <a
                key={ev.commitSha}
                href={
                  ev.commitUrl ??
                  `https://github.com/${history.sourceRepo}/commit/${ev.commitSha}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="version-chip"
                title={ev.subject}
              >
                <span className="version-chip-ver">
                  {ev.version ? `v${ev.version}` : ev.subject.slice(0, 18)}
                </span>
                <span className="version-chip-date">{ev.date}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="release-cal-footnote">
        注：版本与日期提取自本地 Git 子模块（<code>{history.submodulePath}</code>）清单提交日志；包仓库机器人通常在软件官方发版后数小时内自动跟进合并，可用于直观衡量软件的维护活跃度与发版节奏。
      </div>
    </div>
  );
}
