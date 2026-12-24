"use client";

import { useEffect, useState } from "react";
import { GeoShell } from "@/components/shell/GeoShell";
import { useGeoStore } from "@/store/useGeoStore";
import { savedLocally } from "@/store/workspaceStorage";
import { DEMO_BRAND_ID } from "@/lib/geo/measurements";
import { questionKey } from "@/lib/geo/userQuestions";
import { checkSnapshot, namesBrand, type CheckInput } from "@/lib/geo/quickCheck";
import type { BrandIdentity } from "@/types/geo";

type Draft = CheckInput & { models: number; repeats: 1 | 3 | 5; token: string };
function readDraft(): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem("flygeo-onboard") || "null");
    if (
      !d ||
      ![d.brand, d.service, d.region, d.question].every((t) => typeof t === "string" && t.trim()) ||
      d.brand.length > 48 ||
      d.brand.trim().length < 2 ||
      d.service.length > 48 ||
      d.region.length > 24 ||
      d.question.trim().length < 6 ||
      d.question.length > 180 ||
      namesBrand(d.question, d.brand) ||
      ![1, 3, 5].includes(d.repeats) ||
      !Number.isInteger(d.models) ||
      d.models < 1 ||
      d.models > 8 ||
      typeof d.token !== "string" ||
      !/^[0-9a-f]{64}$/.test(d.token)
    )
      return null;
    return d;
  } catch {
    return null;
  }
}
export default function OnboardPage() {
  const [draft, setDraft] = useState<Draft | null>();
  const [snapshot, setSnapshot] = useState<ReturnType<typeof checkSnapshot>>();
  const [keep, setKeep] = useState(false);
  const [selected, setSelected] = useState("");
  const [identity, setIdentity] = useState<BrandIdentity>("brand_owner");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const brands = useGeoStore((s) => s.brands);
  useEffect(() => {
    const d = readDraft();
    setDraft(d);
    const controller = new AbortController();
    if (d) void fetch("/api/check", {method:"POST", headers:{"content-type":"application/json"},
      signal:controller.signal,body:JSON.stringify({action:"read",token:d.token})})
      .then(r=>r.ok ? r.json() : null).then(result=>{
        if (!controller.signal.aborted) setSnapshot(checkSnapshot(d, result?.report));
      }).catch(()=>{ /* Expiry does not prevent saving the question. */ });
    const matches = useGeoStore
      .getState()
      .brands.filter((b) => b.id !== DEMO_BRAND_ID && b.market === "domestic" && b.name === d?.brand);
    if (matches.length === 1) setSelected(matches[0].id);
    return ()=>controller.abort();
  }, []);
  async function save() {
    if (!draft || busy) return;
    if (document.documentElement.dataset.view === "preview") {
      setError("客户视角仅供只读查看，请切换至可写工作台后再加入题库。");
      return;
    }
    setBusy(true);
    const { brand, service, region, question, token, models, repeats } = draft;
    try {
      const store = useGeoStore.getState();
      if (
        selected &&
        !store.brands.some((b) => b.id === selected && b.id !== DEMO_BRAND_ID && b.market === "domestic" && b.name === brand)
      )
        throw Error("品牌资料已变化，请重新选择。");
      const id =
        selected ||
        store.addBrand({
          name: brand,
          region,
          market: "domestic",
          identity,
          categories: [service],
          aliases: [],
          competitors: [],
          website: "",
          sources: [],
          summary: service,
        }).id;
      setSelected(id);
      store.setActiveBrandId(id);
      const previous = store.prompts.find(
        (p) => p.brandId === id && questionKey(p.text) === questionKey(question),
      );
      const prompt = previous ?? store.addPrompt(id, question, "品类推荐");
      useGeoStore.setState(s=>({ prompts:s.prompts.map(p=>p.id!==prompt.id || p.brandId!==id ? p : {
        ...p,enabled:true,origin:previous ? p.origin : "quick-check",quickCheck:keep && snapshot ? snapshot : p.quickCheck
      }) }));
      store.updateBrand(id, { monitorPlan: { models, repeats } });
      await savedLocally();
      sessionStorage.removeItem("flygeo-onboard");
      void fetch("/api/check", {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "imported", token }),
      }).catch(() => {});
      location.replace("/probes#question-bank");
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "未保存，请重试。");
    }
  }
  return (
    <GeoShell>
      <section className="mx-auto grid max-w-2xl gap-5 px-6 py-10">
        <h1 className="text-2xl font-bold">把这条问题加入监测题库</h1>
        {draft ? (
          <>
            <div className="fg-card grid gap-4 p-6">
              <p className="text-sm text-[var(--accent)]">
                {draft.brand} · {draft.region} · {draft.service}
              </p>
              <h2 className="text-xl font-semibold">{draft.question}</h2>
              <p>
                计划用 {draft.models} 个模型，每题抽样 {draft.repeats} 次。下一步选择具体模型，再确认运行。
              </p>
              <label>
                保存位置
                <select
                  className="fg-input mt-2 block w-full"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">新建国内品牌 · {draft.brand}</option>
                  {brands
                    .filter(
                      (b) => b.id !== DEMO_BRAND_ID && b.name === draft.brand && b.market === "domestic",
                    )
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        已有品牌 · {b.name} · {b.region} · {b.categories.join("、")}
                      </option>
                    ))}
                </select>
              </label>
              {!selected && (
                <label>
                  品牌身份
                  <select
                    className="fg-input mt-2 block w-full"
                    value={identity}
                    onChange={(e) => setIdentity(e.target.value as BrandIdentity)}
                  >
                    <option value="brand_owner">品牌方</option>
                    <option value="service_provider">服务商</option>
                    <option value="dealer">经销商</option>
                  </select>
                </label>
              )}
              <p className="text-sm text-[var(--ink-2)]">
                保存抽样设置。相同问句会重新启用，不自动调用模型。工作资料保存在当前浏览器，请定期备份。
              </p>
              {snapshot && <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={keep} onChange={e=>setKeep(e.target.checked)} className="mt-1" />
                在本机保留本次快检的 {snapshot.length} 条原文、模型和时间，替换同题旧快照。仅供参考，不进入基线、客户报表或备份。
              </label>}
              {error && <p role="alert">{error}</p>}
              <button className="fg-btn-primary min-h-12" disabled={busy} onClick={save}>
                {busy ? "正在保存…" : "确认加入题库"}
              </button>
            </div>
          </>
        ) : draft === null ? (
          <p>未找到可用的快检草稿，请在原标签页继续。</p>
        ) : null}
        <a className="text-sm text-[var(--accent)]" href="/check">
          返回品牌快检
        </a>
      </section>
    </GeoShell>
  );
}
