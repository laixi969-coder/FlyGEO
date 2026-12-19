"use client";
import { useMemo } from "react";
import { retention } from "@/lib/geo/retention";
import { useGeoStore } from "@/store/useGeoStore";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";

const ratio = (n: number, total: number) =>
  total ? n + " / " + total + " · " + Math.round((n * 100) / total) + "%" : "待观察";
export function RetentionPanel({ now }: { now: number }) {
  const { brands, activeBrandId, articles, actionItems, probes, updateBrand } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId);
  const rows = useMemo(
    () => retention(brands, probes, actionItems, articles, now),
    [brands, probes, actionItems, articles, now],
  );
  return (
    <details className="fg-card space-y-3 p-5 text-sm">
      <summary className="cursor-pointer font-semibold">本机工作区 · 7 天首答与 30 天复测</summary>
      <p>
        建档 7 天内取得实测回答　<b>{ratio(rows.activated, rows.eligible)}</b> · 另有 {rows.pending}{" "}
        个品牌未满 7 天
      </p>
      <p>首次完整基线后 30 天内完成可比复测 · {rows.waiting} 个品牌观察中</p>
      {rows.weeks.length ? (
        <ul>
          {rows.weeks.map(([week, c]) => (
            <li key={week}>
              {week} 当周　{ratio(c.completed, c.eligible)}
            </li>
          ))}
        </ul>
      ) : (
        <p>待观察 · 暂无完成基线且满 30 天的品牌</p>
      )}
      <p className="text-xs leading-5 text-[var(--ink-2)]">
        仅统计当前浏览器和账户内的品牌。按首次完整 API
        基线所在周（北京时间周一开始）分组。需能追溯同题行动、发布页及完整的前后原文，结果无提升也算完成。演示品牌和标记为内部测试的品牌均排除。
      </p>
      {brand && brand.id !== DEMO_BRAND_ID && (
        <label>
          <input
            type="checkbox"
            checked={!!brand.excludeFromMetrics}
            onChange={(e) => updateBrand(brand.id, { excludeFromMetrics: e.target.checked })}
          />{" "}
          将「{brand.name}」标为内部测试
        </label>
      )}
    </details>
  );
}
