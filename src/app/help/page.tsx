"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, CheckCircle2, Search } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";

interface ManualChapter {
  id: string;
  track: "core" | "advanced";
  code: string;
  title: string;
  estMinutes: string;
  href: string;
  pageName: string;
  goal: string;
  steps: string[];
  pitfall: string;
  doneCriteria: string;
}

const CHAPTERS: ManualChapter[] = [
  {
    id: "flow-01",
    track: "core",
    code: "01",
    title: "用对话建立品牌档案",
    estMinutes: "3 分钟",
    href: "/new-brand",
    pageName: "品牌建档顾问",
    goal: "明确目标市场、品牌身份、地域与消费者真实提问品类词。",
    steps: [
      "打开「账户与设置」下的「API 设置」，在对应服务商下粘贴 API Key。系统会自动匹配模型，可点「测试连通」验证。",
      "在建档顾问中输入品牌名与一句话业务说明，或切到「表单直接填写」。",
      "核对档案预览中的公开资料来源，在确认卡中修改别名、品类词与官网后确认建档。",
    ],
    pitfall: "品类词切忌填内部行业黑话，要写用户不知道品牌名时会问 AI 的大白话。",
    doneCriteria: "品牌档案确认完成，预览中的 5 项均显示绿色完成标。",
  },
  {
    id: "flow-02",
    track: "core",
    code: "02",
    title: "补齐品牌事实卡与竞品名单",
    estMinutes: "5 分钟",
    href: "/library",
    pageName: "品牌事实卡",
    goal: "沉淀 AI 可直接引用的权威口径与禁用词红线，确定声量份额（SOV）分母。",
    steps: [
      "填写 5 项事实卡：一句话定义、差异化优势、适合/不适合边界、带出处时间的关键数字、禁用表达。",
      "在「竞品声量格局」维护 3–8 个核心同行，并用「竞对同一性识别」合并重复别名。",
      "一键导出官网「AI 数据单元」JSON-LD 代码。",
    ],
    pitfall: "关键数字必须附带出处与时间口径，否则高权重平台审核与核对台会拦截。",
    doneCriteria: "事实卡完整度达 5/5，核心竞品名单确认完毕。",
  },
  {
    id: "flow-03",
    track: "core",
    code: "03",
    title: "起草监测题库并跑通首轮实测",
    estMinutes: "3 分钟",
    href: "/probes",
    pageName: "探测与监测题库",
    goal: "覆盖头部/中部/长尾/品牌词四层问句，跑出全引擎基线数据。",
    steps: [
      "在「探测与监测题库」批量导入或勾选 10–20 条高意图消费者问句。",
      "在「API 设置」中分别勾选联网引擎和不联网引擎参与探测，即可比较两侧的回答。",
      "点击「执行一轮多引擎探测」生成 API 基线。启用原生搜索前确认使用自有密钥和可能的服务商费用。",
      "在「消费者实测」选择官网或应用，复制原题到新会话。等回答结束，录入原文、会话凭据与实际条件。未测题可按入口导出。",
    ],
    pitfall: "同题可选择 1、3、5 份样本。官网、应用和 API 分开取样，未核实的模型与地区留空。",
    doneCriteria: "总览页出现首轮 4 维综合分与各引擎雷达点位。",
  },
  {
    id: "flow-04",
    track: "core",
    code: "04",
    title: "看懂首轮结果：可见度、答案席位与问题排名",
    estMinutes: "4 分钟",
    href: "/competitors",
    pageName: "诊断 / 竞品声量格局",
    goal: "读懂 4 维综合分（曝光/排名/口碑/信源）与每个引擎、每道题的真实占位。",
    steps: [
      "在总览页查看综合分 4 维拆分、提及率、Top-3 率、首位率 (#1) 与声量份额 (SOV)。",
      "核对竞品获荐原话和引用页。两位编辑可在竞品页分别盲标，仲裁分歧后按入口和语言查误判及漏判。",
      "进入「竞品声量格局」查看答案席位逐引擎明细表与问题排名分布表。",
    ],
    pitfall: "单轮绝对分参考意义有限，重点看多轮之间的趋势变化以及弱势题的排名缺口。",
    doneCriteria: "明确 2–3 个最急需补位的弱势引擎与低排名问句。",
  },
  {
    id: "flow-05",
    track: "core",
    code: "05",
    title: "追溯竞品与回答链接",
    estMinutes: "3 分钟",
    href: "/sources",
    pageName: "AI 信源图谱",
    goal: "看清 AI 都在引用哪些域名，找出品牌覆盖率为 0% 的空白阵地。",
    steps: [
      "按竞品、模型和问句筛选，展开具体页面，区分服务商引用和普通回答链接。",
      "核查权威媒体、百科、垂直社区、社媒种草与官网五类信源的结构缺口。",
    ],
    pitfall: "竞品和页面链接同现只能提供线索，请查看原文和网页核对。",
    doneCriteria: "锁定本月重点补齐的 2–3 个目标发布阵地。",
  },
  {
    id: "flow-06",
    track: "core",
    code: "06",
    title: "确定本月的 GEO 行动排期",
    estMinutes: "3 分钟",
    href: "/actions",
    pageName: "GEO 行动中心",
    goal: "每月聚焦推进 3–5 项最高性价比的曝光缺口修复行动。",
    steps: [
      "查看最新批次的未提及、排名靠后和事实纠偏清单，按决策阶段查看竞品原句和档案线索。",
      "优先核对人工标错或数字不一致的问句。确认本周建议，加入排期后从行动进入稿件工坊。",
    ],
    pitfall: "一次铺开 20 项任务往往难以落地，每月稳定闭环 3–5 篇高质量内容最有效。",
    doneCriteria: "本月 3–5 项 P0/P1 行动项状态明确并分配至撰稿队列。",
  },
  {
    id: "flow-07",
    track: "core",
    code: "07",
    title: "撰写、五维核对与 12 平台直跳发布",
    estMinutes: "8 分钟",
    href: "/content",
    pageName: "稿件工坊与核对台",
    goal: "生成高引用结构化稿件，通过合规与事实卡审校后发布并回填链接。",
    steps: [
      "选择目标问句与发布渠道，挂载对应 GEO Skill 生成稿件。",
      "在右侧改稿，逐项核对事实、禁用词和主张出处。保存新版本会归档旧稿及链接，需重新完成五项审校。",
      "切换成稿预览和原稿。为价格、效果、比较、评价等主张登记原文位置、日期、权限和限制，稿件修改后再核。",
      "确认当前版本的主张依据和五项审校，检查原稿中没有内部说明，再选择是否发布并回填链接。",
    ],
    pitfall: "外发前检查稿件版本和公开范围。已有自动复测计划的稿件，改稿或换链接前先停止旧计划。",
    doneCriteria: "稿件完成发布并成功回填真实可访问的文章链接。",
  },
  {
    id: "flow-08",
    track: "core",
    code: "08",
    title: "媒体发稿补位与出稿收录验证",
    estMinutes: "5 分钟",
    href: "/media",
    pageName: "媒体发稿 / 效果验证",
    goal: "借高权新闻/自媒体渠道快速补齐弱势引擎，并定向复测验证是否被 AI 引用。",
    steps: [
      "在「媒体发稿」按自动置顶的弱势引擎筛选高收录渠道，提交发稿单或推送至外部发稿 API。",
      "登记发布链接后，按第 3、7、14、30 天的提示复测。默认沿用基线模型和抽样数，可先核对用量。仅观察结果不算可比验收，当前窗口可补测。",
    ],
    pitfall: "同域和排名提升不能证明同页引用。基线或计划样本数缺失时，结果不可直接比较。",
    doneCriteria: "已登记稿件链接并留下复测证据，未匹配或无法比较时记录原因。",
  },
  {
    id: "flow-09",
    track: "core",
    code: "09",
    title: "建立月度固定节奏与报告导出",
    estMinutes: "5 分钟",
    href: "/effect",
    pageName: "效果验证与月报",
    goal: "形成「月初复盘导出报告 → 月中行动发稿 → 季度体检更新事实卡」的长效闭环。",
    steps: [
      "在「客户监测报表」选择要分享的平台，核对是否包含官方应用及海外官网，按入口看不点名提问下的推荐。来源不明的回答不计覆盖。",
      "需要分享复测验收单时，选齐该轮涉及的平台，核对原文、会话和备注的可见范围，预览后再创建链接。",
      "查看同题多轮变化、未改动题对照和不可比原因。消费者会话另看采样条件是否完整。",
      "经授权后，用访问编号关联脱敏的有效咨询和订单，无法匹配的单列。可导出 Markdown 营销报告或打印。",
      "按季度重新执行官网体检、口碑扫描，并更新事实卡中的过期数字与新案例。",
    ],
    pitfall: "品牌新品上线或价格调整后若未同步事实卡，AI 会长期复述旧参数。",
    doneCriteria: "成功导出首份月度/即时营销效果报告。",
  },
  {
    id: "adv-01",
    track: "advanced",
    code: "进阶 A",
    title: "提升官网的 AI 可读性（robots / llms.txt / JSON-LD）",
    estMinutes: "6 分钟",
    href: "/audit",
    pageName: "官网与抖音体检",
    goal: "找出官网可能阻碍搜索抓取、索引和理解品牌信息的问题。",
    steps: [
      "输入真实官网 URL 执行体检，核查 robots.txt 是否误拦 OAI-SearchBot / PerplexityBot 等搜索爬虫。",
      "检查返回的 HTML 中能否读到品牌、服务和事实来源。结构化数据须与公开可见的正文一致，llms.txt 按需使用。",
      "读取失败时先排查重定向、访问限制和服务器状态。修复后重测，并查阅站点访问日志。",
    ],
    pitfall: "防训练可只限制 GPTBot/ClaudeBot，切勿用 Disallow: / 把搜索爬虫一并拦死。",
    doneCriteria: "目标页可访问，抓取与索引设置符合发布意图，关键事实能在正文核对。体检分只反映静态检查结果。",
  },
  {
    id: "adv-02",
    track: "advanced",
    code: "进阶 B",
    title: "关键词雷达与热帖评论区舆情下钻",
    estMinutes: "4 分钟",
    href: "/keywords",
    pageName: "关键词雷达 / 全网口碑雷达",
    goal: "跟踪讨论，分清用户期待、购买顾虑和需要核实的售后问题。",
    steps: [
      "在「关键词雷达」维护中性池、负向池、事件池，点击「实时扫描」捕捉全网新讨论。",
      "在「全网口碑雷达」展开「评论区舆情分析」，粘贴脱敏原文，核对逐条建议和本轮占比。可绑定企微/钉钉/飞书告警。",
    ],
    pitfall: "问能否退款并不说明已申请退款。确认订单和处理进度后再回应。",
    doneCriteria: "三词池配置完成，且风险告警 Webhook 试发成功。",
  },
  {
    id: "adv-03",
    track: "advanced",
    code: "进阶 C",
    title: "达人合作与垂直口碑种草寻访",
    estMinutes: "4 分钟",
    href: "/creators",
    pageName: "达人合作",
    goal: "借助抖音、小红书、知乎与 B 站高互动达人扩大真实体验信源。",
    steps: [
      "按平台、预算档位与类目筛选高 AI 引用结构达人，发起合作建联或定制寻访。",
      "在合作 Brief 中明确嵌入品牌事实卡的关键数字与客观对比维度。",
    ],
    pitfall: "纯硬广口播容易被平台限流且不被 AI 采信，应强调真实对比与适用边界。",
    doneCriteria: "建立达人寻访/建联排期单并持续追踪发布链接。",
  },
  {
    id: "adv-04",
    track: "advanced",
    code: "进阶 D",
    title: "衡量 AI 引擎带来的真实官网访客",
    estMinutes: "3 分钟",
    href: "/effect",
    pageName: "效果验证与月报",
    goal: "用官网脚本记录 ChatGPT、豆包、Kimi、DeepSeek 等来源的访问事件。",
    steps: [
      "在「效果验证与月报」底部复制 1 行「AI 引流归因代码」。",
      "粘贴至官网公共页头或与现有统计工具并行上报来源字段。",
    ],
    pitfall: "测试上报不会计入统计。重复访问按多条事件记录，独立访客和成交需另查网站分析及订单。",
    doneCriteria: "官网已部署归因脚本并能识别主流 AI 引擎引流来源。",
  },
  {
    id: "adv-05",
    track: "advanced",
    code: "进阶 E",
    title: "用一个问题免费检查品牌",
    estMinutes: "2 分钟",
    href: "/check",
    pageName: "访客免费检测",
    goal: "先看模型会不会主动提及品牌，再决定需要核对哪些场景。",
    steps: [
      "填写品牌名、主营业务和目标地区。检查建议问法，删掉自己的品牌名或别名。",
      "确认模型后开始实测。查看原文和来源，核对候选名称是否为同行。未开放实测时可查看示例。",
      "可打印实测报告或自愿预约解读。正式套餐和充值申请可从「账户与设置」下的「价格与套餐」提交。",
    ],
    pitfall: "单题结果不能代表全行业推荐率。未取得回答的模型不计入结论。",
    doneCriteria: "能区分明确推荐、仅提及和未提及，并找到对应的原文。",
  },
];

export default function HelpManualPage() {
  const [query, setQuery] = useState("");
  const [trackFilter, setTrackFilter] = useState<"all" | "core" | "advanced">("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHAPTERS.filter((ch) => {
      if (trackFilter !== "all" && ch.track !== trackFilter) return false;
      if (!q) return true;
      return (
        ch.title.toLowerCase().includes(q) ||
        ch.goal.toLowerCase().includes(q) ||
        ch.pageName.toLowerCase().includes(q) ||
        ch.steps.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [query, trackFilter]);

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[var(--accent)]">
              <BookOpen className="h-4 w-4" strokeWidth={1.7} />
              <span className="font-medium">FlyGEO Studio 完整使用手册（14 章）</span>
            </div>
            <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              9 步核心操作流程 + 5 项进阶实战指南
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              每章均含明确目标、直达入口、操作步骤、常见误区与完成判据，按顺序即可跑通完整 GEO 闭环
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--ink-3)]"
              strokeWidth={1.6}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜手册（如：事实卡、发稿、改价）..."
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] pl-9 pr-3 text-xs text-[var(--ink-1)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {(
            [
              { id: "all", label: "全部 14 章" },
              { id: "core", label: "第一部分：9 步核心工作流" },
              { id: "advanced", label: "第二部分：5 项进阶手段" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTrackFilter(t.id)}
              className={`h-8 rounded-lg px-3.5 font-medium transition-colors ${
                trackFilter === t.id
                  ? "bg-[var(--accent)] text-white"
                  : "border border-[var(--border)] bg-[var(--bg)] text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((ch) => (
            <article key={ch.id} className="fg-card flex flex-col p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--accent)]">
                    {ch.code}
                  </span>
                  <span className="text-[11px] text-[var(--ink-3)]">约 {ch.estMinutes}</span>
                </div>
                <Link
                  href={ch.href}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  <span>{ch.pageName}</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                </Link>
              </div>

              <h2 className="mt-3 text-base font-semibold text-[var(--ink-1)]">{ch.title}</h2>
              <p className="mt-1.5 text-xs leading-5 text-[var(--ink-2)]">
                <strong className="text-[var(--ink-1)]">本章目标：</strong>
                {ch.goal}
              </p>

              <ol className="mt-3.5 flex-1 space-y-2 border-t border-[var(--border)] pt-3.5 text-xs text-[var(--ink-2)]">
                {ch.steps.map((st, idx) => (
                  <li key={st} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--panel-2)] font-mono text-[10px] font-semibold text-[var(--ink-2)]">
                      {idx + 1}
                    </span>
                    <span className="leading-5">{st}</span>
                  </li>
                ))}
              </ol>

              <div className="mt-4 space-y-1.5 rounded-lg bg-[var(--panel-2)] p-3 text-[11.5px]">
                <div className="text-[var(--warn)]">
                  <strong>常见误区：</strong>
                  {ch.pitfall}
                </div>
                <div className="flex items-start gap-1.5 text-[var(--up)]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                  <span>
                    <strong>完成判据：</strong>
                    {ch.doneCriteria}
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </GeoShell>
  );
}
