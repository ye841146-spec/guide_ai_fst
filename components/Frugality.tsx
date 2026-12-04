"use client";

import { useEffect, useState } from "react";
import type { Strings } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

/** Median mobile web page weight (HTTP Archive, Web Almanac 2024), used as the comparison point. */
const AVERAGE_PAGE_BYTES = 2_300_000;

interface FrugalityProps {
  s: Strings;
  lang: Lang;
  open: boolean;
  online: boolean;
  lastResponseMs: number | null;
  saver: boolean;
  onToggleSaver: () => void;
}

/** Sizes of everything this page loaded, from the browser's own Performance API. */
function measureLoad() {
  const entries = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ] as PerformanceResourceTiming[];
  let appBytes = 0;
  let transferred = 0;
  for (const e of entries) {
    if (e.name.includes("/api/")) continue;
    appBytes += e.encodedBodySize || 0;
    transferred += e.transferSize || 0; // 0 when served from cache or the service worker
  }
  return { appBytes, transferred };
}

export default function Frugality({ s, lang, open, online, lastResponseMs, saver, onToggleSaver }: FrugalityProps) {
  const [load, setLoad] = useState({ appBytes: 0, transferred: 0 });

  // Re-measure each time the panel opens (on-demand files may have loaded since).
  useEffect(() => {
    if (open) setLoad(measureLoad());
  }, [open]);

  const locale = lang === "fr" ? "fr" : "ar";
  const kb = (bytes: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: bytes < 10_240 ? 1 : 0 }).format(bytes / 1024) + " KB";
  const mb = (bytes: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1_000_000) + " MB";
  const ms = (v: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: v < 10 ? 1 : 0 }).format(v) + " ms";

  const rows: [string, string][] = [
    [s.appSize, load.appBytes ? kb(load.appBytes) : "…"],
    [s.downloaded, kb(load.transferred)],
    [s.responseTime, lastResponseMs === null ? "—" : ms(lastResponseMs)],
    [s.connection, online ? s.online : s.offline],
    [s.saved, load.appBytes ? mb(Math.max(0, AVERAGE_PAGE_BYTES - load.transferred)) : "…"],  ];

  return (
    <section className="frugal" aria-label={s.frugality}>
      <h3 className="frugal-title">{s.frugality}</h3>
      <dl className="frugal-grid">
        {rows.map(([label, value]) => (
          <div key={label} className="frugal-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <button type="button" role="switch" aria-checked={saver} onClick={onToggleSaver} className="saver">
        <span className="saver-text">
          <span className="saver-label">{s.dataSaver}</span>
          <span className="saver-hint">{s.dataSaverHint}</span>
        </span>
        <span className="saver-track" aria-hidden="true">
          <span className="saver-thumb" />
        </span>
      </button>
    </section>
  );
}
