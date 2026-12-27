"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ExternalLink } from "lucide-react";
import { SourceTrail } from "@/components/actions/SourceTrail";
import { answerLinks } from "@/lib/geo/verification";
import { GeoShell } from "@/components/shell/GeoShell";
import { getBrandMeasurements } from "@/lib/geo/measurements";
import { useGeoStore } from "@/store/useGeoStore";
import type { GeoContentPlatform } from "@/types/geo";

function classifyDomain(domain: string): {
  platformName: string;
  category: string;
  recommendedPlatform: GeoContentPlatform;
} {
  if (domain.includes("zhihu.com")) {
    return { platformName: "知乎", category: "垂直问答社区", recommendedPlatform: "知乎深度评测" };
  }
  if (domain.includes("xiaohongshu.com")) {
    return { platformName: "小红书", category: "社媒种草平台", recommendedPlatform: "小红书种草笔记" };
  }
  if (domain.includes("mp.weixin.qq.com")) {
    return { platformName: "微信公众号", category: "公众号文章", recommendedPlatform: "微信公众号长文" };
  }
  if (domain.includes("baike.baidu.com") || domain.includes("36kr.com") || domain.includes("jiemian.com")) {
    return { platformName: domain, category: "权威媒体 / 百科", recommendedPlatform: "权威新闻稿 / 百家号" };
  }
  if (domain.includes("reddit.com") || domain.includes("medium.com") || domain.includes("g2.com")) {
    return { platformName: domain, category: "海外评测信源", recommendedPlatform: "Reddit / Medium 出海评测" };
  }
  return { platformName: domain, category: "行业与官网信源", recommendedPlatform: "官网 FAQ + JSON-LD Schema" };
}

export default function SourcesPage() {
  const router = useRouter();
  const { brands, activeBrandId, probes, prompts } = useGeoStore();
  const brand = brands.find((b) => b.id === activeBrandId) || brands[0];
  const brandProbes = useMemo(() => getBrandMeasurements(probes, brand?.id, brand), [probes, brand]);

  const domainStats = useMemo(() => {
    const map = new Map<
      string,
      { count: number; brandMentionedCount: number; urls: string[] }
    >();

    for (const p of brandProbes) {
      for (const {url:rawUrl} of answerLinks(p).values()) {
        let host = rawUrl;
        try {
          host = new URL(rawUrl).hostname.replace(/^www\./, "");
        } catch {
          // keep raw
        }
        const entry = map.get(host) || { count: 0, brandMentionedCount: 0, urls: [] };
        entry.count += 1;
        if (p.mentioned) entry.brandMentionedCount += 1;
        if (!entry.urls.includes(rawUrl)) entry.urls.push(rawUrl);
        map.set(host, entry);
      }
    }

    const totalCitations = [...map.values()].reduce((acc, v) => acc + v.count, 0) || 1;
    return [...map.entries()]
      .map(([domain, info]) => {
        const meta = classifyDomain(domain);
        return {
          domain,
          ...meta,
          count: info.count,
          share: Math.round((info.count / totalCitations) * 100),
          covered: info.brandMentionedCount > 0,
          sampleUrl: info.urls[0],
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [brandProbes]);

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
            AI 信源追溯与内容缺口
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            按竞品、模型和问题回查回答中的链接，确认哪些页面值得优先核对。
            <Link href="/media#publish" className="font-medium text-[var(--accent)]">接入可发文渠道 →</Link>
          </p>
        </div>

        <React.Suspense fallback={null}>
          <SourceTrail key={brand?.id} rows={brandProbes} prompts={prompts.filter(p=>p.brandId===brand?.id)} />
        </React.Suspense>
        <section className="overflow-hidden fg-card">
          <div className="border-b border-[var(--border)] px-6 py-4 text-base font-semibold text-[var(--ink-1)]">
            回答链接域名排行 · 全部样本（共识别 {domainStats.length} 个信源域）
          </div>
          {domainStats.length === 0 ? (
            <div className="py-16 text-center text-sm text-[var(--ink-3)]">
              暂无引文记录，接入 Perplexity 或执行带引用探测后将自动归类
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--panel-2)] text-[var(--ink-3)]">
                  <tr>
                    <th className="px-6 py-3 font-medium">引用域名 / 平台</th>
                    <th className="px-4 py-3 font-medium">信源类型</th>
                    <th className="px-4 py-3 font-medium">链接次数 / 占比</th>
                    <th className="px-4 py-3 font-medium">品牌覆盖状态</th>
                    <th className="px-6 py-3 text-right font-medium">优化动作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {domainStats.map((d) => (
                    <tr key={d.domain} className="hover:bg-[var(--panel-2)]">
                      <td className="px-6 py-3.5">
                        <div className="font-medium text-[var(--ink-1)]">{d.platformName}</div>
                        <div className="mt-0.5 flex items-center gap-1 font-mono text-xs text-[var(--ink-3)]">
                          <span>{d.domain}</span>
                          <Link href={"/media?outlet="+encodeURIComponent(d.platformName)+"#publish"} className="text-xs text-[var(--accent)] hover:underline">查可投媒体</Link>
                          <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-[var(--ink-2)]">{d.category}</td>
                      <td className="px-4 py-3.5 font-mono tabular-nums">
                        <span className="font-medium text-[var(--ink-1)]">{d.count}</span>
                        <span className="ml-2 text-[var(--ink-3)]">{d.share}%</span>
                      </td>
                      <td className="px-4 py-3.5">
                        {d.covered ? (
                          <span className="rounded bg-[var(--up-soft)] px-2 py-0.5 text-[11px] text-[var(--up)]">
                            已有关联提及
                          </span>
                        ) : (
                          <span className="rounded bg-[var(--down-soft)] px-2 py-0.5 text-[11px] text-[var(--down)]">
                            信源缺口
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          onClick={() =>
                            router.push(
                              `/content?platform=${encodeURIComponent(d.recommendedPlatform)}`
                            )
                          }
                          className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                        >
                          <span>按{d.recommendedPlatform}铺稿</span>
                          <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </GeoShell>
  );
}
