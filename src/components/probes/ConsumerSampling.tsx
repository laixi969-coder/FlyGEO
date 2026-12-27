"use client";

import { useMemo, useRef, useState } from "react";
import { Download, FileJson } from "lucide-react";
import type { BrandProfile, ConsumerPlatformId } from "@/types/geo";
import { useGeoStore } from "@/store/useGeoStore";
import { consumerCoverage, consumerTasks, importWebObservations } from "@/lib/geo/webObservations";
import { downloadBlob } from "@/lib/geo/exportText";
import { consumerPlatforms } from "@/lib/geo/consumerEvidence";
import { answerRisk } from "@/lib/geo/analyzeAnswer";
import { protectedNames, questionIssue } from "@/lib/geo/samplingPlan";
import { OfficialAccess } from "./OfficialAccess";

const preflight = "npm run sample:consumer -- --plan flygeo-plan.json";

function SampleCommand({ command }: { command: string }) {
  return <code className="my-1 block select-all rounded-lg bg-[var(--panel-2)] p-2 text-[var(--ink-1)]">
    {command.split(" ").map((part, i) => <span key={i}>{i > 0 && " "}<span className="inline-block max-w-full [overflow-wrap:anywhere]">{part}</span></span>)}
  </code>;
}

function LocalPlan({ question, selected, privateNames }: {
  question: string; selected: ConsumerPlatformId; privateNames: string[];
}) {
  const [sites, setSites] = useState<ConsumerPlatformId[]>([selected]);
  const [note, setNote] = useState("");
  const issue = questionIssue(question, privateNames);
  function download() {
    if (issue || !sites.length) return;
    const tasks = sites.map(platform => ({ platform, question }));
    try {
      downloadBlob(JSON.stringify({ version: 1, tasks }, null, 2), "flygeo-plan.json", "application/json;charset=utf-8");
      setNote("已请求下载 flygeo-plan.json。导出没有向平台发送问题。");
    } catch {
      setNote("下载失败，请检查浏览器下载权限后重试。");
    }
  }
  return <details className="min-w-0 border-y border-[var(--border)] py-1 leading-5">
    <summary className="cursor-pointer py-2.5 font-medium text-[var(--accent)]">同题测多个官网 · 导出本机采样计划</summary>
    {issue ? <p role="status" className="pb-3 text-[var(--warn)]">{issue}</p> :
      <div className="space-y-3 pb-3">
        <fieldset className="min-w-0">
          <legend className="mb-1">每个勾选的官网提问一次。切换当前平台或原题后需重新勾选。</legend>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 xl:grid-cols-4">
            {consumerPlatforms.map(site => <label key={site.id} className={"flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-[var(--panel-2)] " +
                (sites.includes(site.id) ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--ink-2)]")}>
              <input className="shrink-0 accent-[var(--accent)]" type="checkbox" checked={sites.includes(site.id)}
                onChange={e => {setSites(e.target.checked ? [...sites, site.id] : sites.filter(id => id !== site.id)); setNote("");}} />
              <span className="[overflow-wrap:anywhere]">{site.name}</span>
            </label>)}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--panel-2)] p-3">
          <div className="min-w-0 flex-auto basis-64">
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{question}</p>
            <p className="mt-1 text-[var(--ink-2)]">仅导出版本、平台编号和原题。请确认题目可以公开。</p>
          </div>
          <button type="button" onClick={download} disabled={!sites.length}
            className="fg-btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 font-medium disabled:cursor-not-allowed disabled:opacity-50">
            <Download size={14} aria-hidden />导出计划 · {sites.length} 项
          </button>
        </div>
        {!sites.length && <p role="status">请至少选择一家官网。</p>}
        {note && <p role="status">{note}</p>}
        <ol className="list-decimal space-y-2 pl-5 text-[var(--ink-2)] marker:font-semibold">
          <li>审阅下载的文件，放到本机 FlyGEO 项目目录。在该目录打开终端，先预检。
            <SampleCommand command={preflight} />
          </li>
          <li>核对原题和目标网站。确认后在命令末尾加 <code className="whitespace-nowrap">--run</code> 才会发送。国内 macOS 可按需加 <code className="whitespace-nowrap">--interface en0</code>。
            <details className="mt-1">
              <summary className="cursor-pointer py-1 text-[var(--accent)]">遇到登录提示时</summary>
              <p>在本机登录需要的官网，例如元宝、Kimi 和 DeepSeek。请按需调整平台列表和网卡。</p>
              <SampleCommand command="npm run sample:consumer -- --login hunyuan,kimi,deepseek --interface en0" />
              <p>登录完成后在采样命令末尾加 <code className="whitespace-nowrap">--run --profile</code> 续跑。请勿分享登录目录或凭据。</p>
            </details>
          </li>
          <li>展开下方的批量录入区，选择 <code className="whitespace-nowrap">observations.json</code>，核对内容后再导入。</li>
        </ol>
      </div>}
  </details>;
}

async function screenshotProof(file: File) {
  if (file.size > 12 * 1024 * 1024 || !file.type.startsWith("image/")) throw Error("请选取 12 MB 以内的原始截图。");
  const bitmap = await createImageBitmap(file);
  bitmap.close();
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return "sha256:" + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

export function ConsumerSampling({ brand, samples, selected, select }: {
  brand: BrandProfile; samples: number; selected: ConsumerPlatformId;
  select: (id: ConsumerPlatformId) => void;
}) {
  const { prompts, probes, addProbeResults, adminTenants, brandOwners } = useGeoStore();
  const [warnings, setWarnings] = useState<{brandId:string; id:string; label:string}[]>([]);
  const owner = adminTenants.find(t => t.id === brandOwners[brand.id]);
  const privateNames = protectedNames(brand, owner?.companyName);
  const rows = useMemo(() => consumerCoverage(brand.id, prompts, probes, samples), [brand.id, prompts, probes, samples]);
  const [entry, setEntry] = useState<"web" | "app">("web");
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [question, setQuestion] = useState("");
  const [bulk, setBulk] = useState("");
  const [fileError, setFileError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const current = rows.find(r => r.id === selected)!;
  const options = current.questions.filter(q => !onlyMissing || q[entry] < samples);
  const original = options.find(q => q.text === question) ?? options[0];
  // Keep the pasted evidence bound to the original selection, even when the queue advances.
  const [draft, setDraft] = useState<{platform: typeof current; entry: typeof entry; text: string}>();
  const moved = draft && (draft.platform.id !== selected || draft.entry !== entry || draft.text !== original?.text);
  const clearDraft = () => {
    form.current?.reset();
    setDraft(undefined);
  };
  const total = current.questions.length;
  const remaining = rows.reduce((sum, r) => sum + total - r[entry], 0);
  const readBatch = async (file: File) => {
    if (busy) return;
    setBusy(true);
    setFileError("");
    setFeedback("");
    try {
      if (file.size > 16 * 1024 * 1024) throw Error("文件超过 16 MB，请将回答拆分成较小的 JSON 数组。");
      const text = (await file.text()).replace(/^\uFEFF/, "").trim();
      const input: unknown = JSON.parse(text);
      if (!Array.isArray(input) || !input.length || input.length > 2000) throw Error("请选择含 1 至 2000 份回答的 observations.json 数组。");
      setBulk(text);
      setFeedback("已读取 " + input.length + " 条，尚未保存。请核对品牌、原题和回答，再点「导入实测原文」。");
    } catch (e) {
      setFileError(e instanceof SyntaxError ? "无法读取 JSON，请选择 observations.json。" :
        e instanceof Error ? e.message : "读取失败，请重新选择文件。");
    } finally { setBusy(false); }
  };
  const save = async (batch: boolean) => {
    if (busy || (batch ? fileError : moved)) return;
    setBusy(true);
    try {
      const fields = new FormData(form.current!);
      const proof = fields.get("proof");
      const date = String(fields.get("date") || "");
      const input = batch ? JSON.parse(bulk) : [{
        platform: current.id, question: original?.text, channel: entry === "app" ? "official_app" : "official_web",
        observedAt: date ? new Date(date).toISOString() : new Date().toISOString(),
        device: fields.get("device"), answer: fields.get("answer"), session: fields.get("session"),
        region: fields.get("region"), mode: fields.get("mode"), model: fields.get("model"),
        sourceUrl: String(fields.get("url") || "").trim(),
        proof: proof instanceof File && proof.size ? await screenshotProof(proof) : undefined,
      }];
      const latest = useGeoStore.getState();
      if (latest.activeBrandId && latest.activeBrandId !== brand.id) throw Error("品牌已切换，请重新选择本次实测。");
      const { items, duplicates } = importWebObservations(input, brand, latest.prompts, latest.probes);
      if (items.length) {
        await addProbeResults(items);
        if (batch) setBulk("");
        else clearDraft();
      }
      setWarnings(items.filter(answerRisk).map(p=>({brandId:p.brandId,id:p.id,label:p.engineName+" · "+answerRisk(p)+" · "+p.promptText})));
      setFeedback("已保存 " + items.length + " 份原文，跳过 " + duplicates + " 份重复会话。");
    } catch (e) {
      setFeedback(e instanceof SyntaxError ? "请粘贴有效的 JSON 数组。" : e instanceof Error ? e.message : "无法保存原文。");
    } finally { setBusy(false); }
  };
  return <section id="consumer-sampling" className="fg-card space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-semibold text-[var(--ink-1)]">消费者实测</h2>
        <p className="mt-1 text-xs leading-5 text-[var(--ink-2)]">12 家 · {total} 道启用原题 · 每题需 {samples} 个独立会话。官网、应用和 API 分开计数。</p>
      </div>
      <button type="button" className="fg-btn-secondary px-3 py-2 text-xs" disabled={!remaining}
        onClick={() => downloadBlob(consumerTasks(rows, samples, entry), "FlyGEO-" + (entry === "web" ? "官网" : "应用") + "-独立取样.csv", "text/csv;charset=utf-8")}>
        导出{entry === "web" ? "官网" : "应用"}缺口 · {remaining} 组</button>
    </div>
    <div className="flex gap-4 border-b border-[var(--border)]">
      {(["web","app"] as const).map(key => <button key={key} type="button" aria-pressed={key === entry}
        className={"min-h-11 border-b-2 text-sm " + (entry === key ? "border-[var(--accent)] font-semibold text-[var(--accent)]" : "border-transparent text-[var(--ink-2)]")}
        onClick={()=>{setEntry(key);setQuestion("");setFeedback("");}}>{key === "web" ? "官方网页" : "官方应用"}</button>)}
    </div>
    <div className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-3 xl:grid-cols-4">
      {rows.map(r => <button type="button" key={r.id} aria-pressed={r.id===selected} onClick={() => {select(r.id);setQuestion("");setFeedback("");}}
        className={"flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 text-left " + (r.id === selected ? "border-[var(--accent)] bg-[var(--panel-2)] font-semibold text-[var(--accent)]" : "border-transparent text-[var(--ink-2)] hover:bg-[var(--panel-2)]")}>
        <span>{r.name}</span><span className="tabular-nums">{r[entry]}/{total}</span>
      </button>)}
    </div>
    <form ref={form} onSubmit={e=>{e.preventDefault();void save(false);}} className="space-y-3 rounded-xl border border-[var(--border)] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">{current.name} · {entry === "app" ? "应用" : "官网"}原文</strong>
        <label><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)} /> 只看未达标原题</label>
      </div>
      {original ? <>
        <label className="block">实测原题 · 已有 {original[entry]} 份
          <select className="fg-input mt-1 w-full min-w-0 max-w-full" value={original.text} onChange={e=>setQuestion(e.target.value)}>
            {options.map(q=><option key={q.text} value={q.text}>{q.text}</option>)}
          </select>
        </label>
        <div className="rounded-lg bg-[var(--panel-2)] p-3">
          <p className="break-words text-sm leading-6">{original.text}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            <button type="button" className="min-h-9 font-semibold text-[var(--accent)]" onClick={async()=>{
              try { await navigator.clipboard.writeText(original.text); setFeedback("已复制原题，请在新会话提问，等待回答结束后再录入。"); }
              catch { setFeedback("浏览器未允许复制，请选中上方原题复制。"); }
            }}>复制原题</button>
            {entry === "web" && <OfficialAccess id={current.id} name={current.name} home={current.home}/>}
          </div>
        </div>
        {entry === "web" && <LocalPlan key={JSON.stringify([brand.id, selected, original.text])}
          question={original.text} selected={selected} privateNames={privateNames}/>}
      </> : <p className="text-[var(--ink-2)]">{total ? "当前入口全部达标，可取消勾选查看已测题。" : "先在题库启用一道真实问题。"}</p>}
      {moved && <div role="status" className="space-y-2 break-words leading-5">
        <p>有未保存的{draft.platform.name}{draft.entry === "web" ? "官网" : "应用"}原文，仍关联「{draft.text}」。</p>
        <button type="button" className="fg-btn-secondary px-3 py-2" onClick={()=>{
          select(draft.platform.id);setEntry(draft.entry);setQuestion(draft.text);setOnlyMissing(false);
        }}>返回继续录入</button>
        <button type="button" className="ml-3 py-2 text-[var(--down)]" onClick={clearDraft}>清空这份草稿</button>
      </div>}
      <fieldset disabled={busy || moved || !original} hidden={moved || !original} className="min-w-0 space-y-3" onChange={()=> {
        if (!original || !form.current) return;
        const fields = new FormData(form.current);
        const proof = fields.get("proof");
        const started = fields.get("answer") || fields.get("url") || (proof instanceof File && proof.size);
        if (!started) setDraft(undefined);
        else if (!draft) setDraft({ platform: current, entry, text: original.text });
      }}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label>设备<select name="device" className="fg-input mt-1 w-full" required defaultValue=""><option value="" disabled>选择实际设备</option><option value="desktop">电脑端</option><option value="mobile">移动端</option></select></label>
        <label>登录状态<select name="session" className="fg-input mt-1 w-full" defaultValue="unknown"><option value="unknown">未确认</option><option value="guest">访客</option><option value="signed_in">已登录</option></select></label>
        <label>采样地区<input name="region" className="fg-input mt-1 w-full" placeholder="仅填地区，未知留空" maxLength={100}/></label>
        <label>界面模式<input name="mode" className="fg-input mt-1 w-full" placeholder="例如自动、搜索" maxLength={100}/></label>
        <label>界面标明的模型<input name="model" className="fg-input mt-1 w-full" placeholder="平台未明示时留空" maxLength={100}/></label>
        <label>采样时间 · 本地时间，默认现在<input type="datetime-local" name="date" className="fg-input mt-1 w-full"/></label>
      </div>
      <label className="block">官方会话网址<input type="url" name="url" placeholder="请勿粘贴登录凭据或私人信息" required={entry==="web"} className="fg-input mt-1 w-full"/></label>
      {(draft?.entry ?? entry)==="app" && <label className="block">没有会话网址时，选取原始截图。只保存文件摘要用于查重，请在本机保留原件。
        <input type="file" accept="image/*" name="proof" className="mt-2 block w-full"/></label>}
      <label className="block">平台返回的完整原文<textarea name="answer" required maxLength={100000} className="fg-input mt-1 w-full" rows={5} placeholder="仅粘贴回答。登录提示、未完成生成与连接错误不计入样本。"/></label>
      <p className="text-[var(--ink-2)]">人工取样保留原文，无法自动核实网页身份或检索行为。只录入可用于该品牌的资料。</p>
      <button type="submit" className="fg-btn-primary px-4 py-2" disabled={busy || !original}>保存{entry === "app" ? "应用" : "官网"}实测</button>
      </fieldset>
    </form>
    <details className="text-xs"><summary className="cursor-pointer py-2 text-[var(--accent)]">批量录入官网与应用原文</summary>
      <div className="my-2 flex flex-wrap items-center gap-2">
        <label className="fg-btn-secondary inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 px-3 focus-within:ring-2 focus-within:ring-[var(--accent)]">
          <FileJson size={15} aria-hidden />选择 observations.json
          <input type="file" accept=".json,application/json" className="sr-only" disabled={busy}
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void readBatch(file); }}/>
        </label>
        <span className="text-[var(--ink-2)]">或粘贴 JSON 数组。选择文件只会替换下方文本，确认导入后才保存。</span>
      </div>
      <p className="mb-2 leading-5 text-[var(--ink-2)]">每条需包含 platform、question、answer、sourceUrl 和 observedAt。channel 可选 official_web 或 official_app。平台 ID 见缺口清单。整批校验通过才保存。</p>
      {fileError && <p role="alert" className="my-2 text-[var(--warn)]">{fileError}
        {bulk && <> 下方仍是先前的文本。<button type="button" className="underline" onClick={()=>setFileError("")}>继续使用先前文本</button></>}
      </p>}
      <textarea className="fg-input w-full" rows={5} disabled={busy} value={bulk} aria-label="官网实测 JSON" onChange={e=>{setBulk(e.target.value);setFeedback("");setFileError("");}}/>
      <button className="fg-btn-secondary mt-2 px-3 py-2" type="button" disabled={!bulk.trim()||busy||!!fileError} onClick={()=>save(true)}>导入实测原文</button>
    </details>
    <p role="status" className="text-xs text-[var(--ink-2)]">{feedback}</p>
    {warnings.length>0 && warnings[0].brandId===brand.id && <div role="alert" className="max-h-48 overflow-auto text-xs text-[var(--warn)]">
      本批有 {warnings.length} 份待复核，请先查看原文再判断。
      {warnings.map(w=><a className="block py-1 underline" key={w.id} href={"#answer-"+encodeURIComponent(w.id)}>{w.label}</a>)}
    </div>}
  </section>;
}
