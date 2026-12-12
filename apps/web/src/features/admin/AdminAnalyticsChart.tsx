import { useState } from "react";
import type { AdminAnalyticsPointDto } from "@xzy/shared-types";
import styles from "./AdminAnalyticsChart.module.scss";

type MetricKey = "jobsTotal" | "newUsers" | "creditsConsumed" | "netRevenueInMinorUnits";

interface MetricOption {
  key: MetricKey;
  label: string;
  format: (v: number) => string;
}

const METRICS: MetricOption[] = [
  { key: "jobsTotal", label: "AI Jobs", format: (v) => v.toLocaleString() },
  { key: "newUsers", label: "New Users", format: (v) => v.toLocaleString() },
  { key: "creditsConsumed", label: "Credits", format: (v) => `${v.toLocaleString()} cr` },
  {
    key: "netRevenueInMinorUnits",
    label: "Net Revenue",
    format: (v) => `₹${(v / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
  }
];

export interface AdminAnalyticsChartProps {
  series: AdminAnalyticsPointDto[];
}

export function AdminAnalyticsChart({ series }: AdminAnalyticsChartProps) {
  const [metric, setMetric] = useState<MetricKey>("jobsTotal");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  if (series.length === 0) return null;

  const currentMetric = METRICS.find((m) => m.key === metric) ?? METRICS[0]!;
  const values = series.map((pt) => pt[metric]);
  const total = values.reduce((acc, v) => acc + v, 0);
  const maxVal = Math.max(1, ...values);

  const width = 760;
  const height = 220;
  const padLeft = 56;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const yTicks = [0, 0.5, 1].map((ratio) => ({
    value: Math.round(maxVal * ratio),
    y: padTop + innerH * (1 - ratio)
  }));

  const selectedIdx = activeIndex !== null && activeIndex < series.length ? activeIndex : series.length - 1;
  const selectedPoint = series[selectedIdx]!;

  const points = series.map((pt, idx) => {
    const x =
      series.length === 1
        ? padLeft + innerW / 2
        : padLeft + (idx / (series.length - 1)) * innerW;
    const y = padTop + innerH - (pt[metric] / maxVal) * innerH;
    return { x, y, pt, idx };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    points.length > 1
      ? `M ${points[0]!.x.toFixed(1)},${(padTop + innerH).toFixed(1)} ` +
        points.map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") +
        ` L ${points[points.length - 1]!.x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
      : "";

  const labelStep = Math.max(1, Math.ceil(series.length / 6));

  return (
    <div className={styles.chartWrap}>
      <div className={styles.chartTop}>
        <div className={styles.metricTabs} role="tablist" aria-label="Analytics chart metric">
          {METRICS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              role="tab"
              aria-selected={metric === opt.key}
              className={`${styles.metricTab} ${metric === opt.key ? styles.metricTabActive : ""}`}
              onClick={() => setMetric(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className={styles.summaryStat}>
          <span>
            Range total:{" "}
            <span className={styles.summaryValue}>{currentMetric.format(total)}</span>
          </span>
          <span>·</span>
          <span>
            {selectedPoint.period}:{" "}
            <span className={styles.summaryValue}>
              {currentMetric.format(selectedPoint[metric])}
            </span>
          </span>
        </div>
      </div>

      <div className={styles.svgFrame}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${currentMetric.label} time-series chart across ${series.length} periods`}
        >
          {yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={tick.y}
                y2={tick.y}
                className={styles.gridLine}
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                className={styles.axisText}
              >
                {tick.value.toLocaleString()}
              </text>
            </g>
          ))}

          {series.length <= 2 ? (
            points.map((p) => {
              const barW = 44;
              const barH = Math.max(2, padTop + innerH - p.y);
              return (
                <rect
                  key={p.pt.period}
                  x={p.x - barW / 2}
                  y={p.y}
                  width={barW}
                  height={barH}
                  rx={3}
                  className={styles.barRect}
                  onMouseEnter={() => setActiveIndex(p.idx)}
                >
                  <title>
                    {p.pt.period}: {currentMetric.format(p.pt[metric])}
                  </title>
                </rect>
              );
            })
          ) : (
            <>
              {areaPath && <path d={areaPath} className={styles.areaFill} />}
              <polyline points={polyline} className={styles.seriesLine} />
              {points.map((p) => (
                <circle
                  key={p.pt.period}
                  cx={p.x}
                  cy={p.y}
                  r={selectedIdx === p.idx ? 4.5 : 3}
                  className={selectedIdx === p.idx ? styles.pointDotActive : styles.pointDot}
                  onMouseEnter={() => setActiveIndex(p.idx)}
                >
                  <title>
                    {p.pt.period}: {currentMetric.format(p.pt[metric])}
                  </title>
                </circle>
              ))}
            </>
          )}

          {points.map((p) => {
            if (p.idx % labelStep !== 0 && p.idx !== points.length - 1) return null;
            return (
              <text
                key={`lbl-${p.pt.period}`}
                x={p.x}
                y={height - 10}
                textAnchor="middle"
                className={styles.axisText}
              >
                {p.pt.period}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
