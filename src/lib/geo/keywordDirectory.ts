import type { QuestionKind, KeywordAssetItem, MonitorPrompt, UserQuestionSource } from "@/types/geo";
import { questionForm } from "./questionForm";
import { questionKey, referenceKey } from "./userQuestions";
import { csvCell } from "./exportText";

export type Terms = {
  core: string;
  longTail: string;
  text: string;
  questionKind?: QuestionKind;
  scene?: string;
  derived?: string;
};
export const extraKinds = ["关键词库", "常规词", "风险词", "事件词", "用户原话", "其他词义"] as const;
export type ExtraTerm = Pick<Terms, "core" | "longTail" | "text" | "scene"> & {
  raw: string;
  source: (typeof extraKinds)[number];
  originalCount: number;
};
export type DirectoryRow = Terms & {
  raw?: string;
  source: string;
  originalCount: number;
  status: string;
  observations: string;
  intent: string;
};
const origins = {
  manual: "人工录入",
  import: "词表导入",
  ai: "AI 拓展",
  template: "模板生成",
  voice: "原话录入",
  "quick-check": "访客快检",
};
export function questionOrigin(q: { origin?: MonitorPrompt["origin"]; originalCount?: number; seedCount?: number }) {
  if (q.originalCount) return "用户原话";
  if (q.seedCount) return "原话拓展 · 待验证";
  return q.origin ? origins[q.origin] : "来源未标注";
}

// Suggestions must occur verbatim in the question or its existing long-tail phrase.
// Never infer popularity or the user's location from brand-level settings.
const places =
  /北京|上海|天津|重庆|广州|深圳|杭州|南京|苏州|武汉|西安|成都|长沙|厦门|福州|济南|青岛|郑州|宁波|合肥|大连|海南|三亚|海口|香港|澳门|台湾|全国|海外|跨境/gu;
const work =
  /低成本|文字生成视频|动画|生成更长|三十秒|视频生成模型|产品功能|餐饮门店|线下门店|小餐馆|门店活动|电商(?:品牌)?|社交媒体|独立音乐人|个人创作者|内容团队|企业销售|销售团队|企业服务|B2B|产品图|商品主图|菜品照片|中文配音|授权人声|已获授权|翻唱样片|原创歌曲?|原创品牌歌|节拍|分镜|短视频|短剧|多集|角色一致性|宣传视频|剧情广告|委托制作|商业广告|促销物料|促销|海报|客户线索|潜在客户|线索来源|活动文案|内容运营|协作流程|更换供应商|服务范围|客户案例|产品归属|工具归属|开发团队|开发公司|合作伙伴|合作渠道|官方(?:网站|网址)|功能与来源|公开材料|公开资料|官网|核实|核验/gu;
const context =
  /(?:小型?|大型?|共享)?办公室|写字楼|工作室|会议室|小户型|出租屋|家用|商用|户外|通勤|自驾|出差|露营|开店|装修|搬家|婚宴|喜宴|商务宴请|商务接待|宴请|请客|聚餐|聚会|年夜饭|家宴|拜年|走亲戚|送长辈|酒席|口粮酒|光瓶酒|白酒送礼|过年|年货|早餐|睡前|健身|运动后|乳糖不耐受|低脂|低糖|无糖|高钙|常温奶|鲜奶|酸奶|婚礼|生日|送礼|送朋友|伴手礼|亲子|儿童|老人|新手|学生|小团队|中小企业|初创公司|企业采购|批量采购|本地|附近|上门|同城|异地|售后|保修|退换货?|退款|发货|到货|配送|安装|维修|保养|租赁|租还是买|更换|替换|加价|价格|多少钱|收费|报价|预算|性价比|避坑|对比|[0-9]+(?:[-~至到][0-9]+)?(?:人|平米|平方米|元|万|岁|天|小时|杯)(?:内|以内|左右|以上|以下)?/gu;
export function sceneWords(q: Terms) {
  if (q.scene !== undefined)
    return [
      ...new Set(
        q.scene
          .split(/[,，、；;\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
  const original = q.text + " " + q.longTail;
  const terms = [...new Set([places, context, work].flatMap((pattern) => original.match(pattern) ?? []))];
  return terms.filter((s) => !terms.some((longer) => longer !== s && longer.includes(s)));
}
export function promptTerms(p: MonitorPrompt, categories: string[] = []): Terms {
  const text = p.text.trim();
  const core =
    p.coreKeyword?.trim() ||
    categories
      .map((s) => s.trim())
      .filter((s) => s && s.length <= 80 && text.includes(s))
      .sort((a, b) => b.length - a.length)[0] ||
    "";
  const phrase =
    core &&
    text
      .split(/[，。？！、,?!\n]/)
      .find((part) => part.includes(core) && part.length > core.length && part.length <= 60);
  const longTail = p.longTailKeyword?.trim() || phrase?.trim() || "";
  const derived = [core && !p.coreKeyword?.trim() && "核心词", longTail && !p.longTailKeyword?.trim() && "长尾词"]
    .filter(Boolean)
    .join("、");
  return { text, core, longTail, scene: p.sceneKeywords, derived: derived || undefined };
}

type Inventory = {
  prompts: MonitorPrompt[];
  keywordAssets: KeywordAssetItem[];
  questionSources: UserQuestionSource[];
  keywordPools: Record<string, { neutral: string[]; negative: string[]; event: string[] }>;
};

// Only plain terms and counts can leave the inventory. References and internal IDs stay local.
export function extraTerms(brandId: string, state: Inventory) {
  const result = new Map<string, ExtraTerm>();
  const mapped = new Set<string>(),
    linked = new Set<string>();
  const termsKey = (text: string, core: string, longTail: string) =>
    JSON.stringify([text, core, longTail].map(questionKey));
  const seen = new Set<string>();
  const tagged = new Set<string>();
  const add = (q: ExtraTerm) =>
    result.set(JSON.stringify([q.source, questionKey(q.raw), termsKey(q.text, q.core, q.longTail), q.scene]), q);
  for (const p of state.prompts)
    if (p.brandId === brandId) {
      const key = termsKey(p.text, p.coreKeyword ?? "", p.longTailKeyword ?? "");
      if (seen.has(p.text.trim()) && !mapped.has(key))
        add({
          source: "其他词义",
          raw: "",
          core: p.coreKeyword ?? "",
          longTail: p.longTailKeyword ?? "",
          text: p.text,
          originalCount: 0,
        });
      seen.add(p.text.trim());
      mapped.add(key);
      tagged.add(JSON.stringify([key, p.sceneKeywords]));
      for (const id of p.originalSources ?? []) linked.add(JSON.stringify([questionKey(p.text), id]));
    }
  for (const a of state.keywordAssets)
    if (a.brandId === brandId) {
      const {
        coreKeyword: core,
        longTailKeyword: longTail,
        suggestedPrompt: text,
        rawTerm: raw,
        sceneKeywords: scene,
      } = a;
      if (
        tagged.has(JSON.stringify([termsKey(text, core, longTail), scene])) &&
        (!raw || raw === core || raw === longTail)
      )
        continue;
      add({ source: "关键词库", raw, core, longTail, scene, text, originalCount: 0 });
    }
  const pool = state.keywordPools[brandId];
  if (pool)
    for (const [key, source] of [
      ["neutral", "常规词"],
      ["negative", "风险词"],
      ["event", "事件词"],
    ] as const) {
      for (const raw of pool[key] ?? [])
        if (raw.trim()) add({ source, raw, core: "", longTail: "", text: "", originalCount: 0 });
    }
  const voices = new Map<string, { row: ExtraTerm; refs: Set<string> }>();
  for (const s of state.questionSources)
    if (s.brandId === brandId) {
      const key = termsKey(s.text, s.core, s.longTail ?? "");
      if (linked.has(JSON.stringify([questionKey(s.text), s.id])) && mapped.has(key)) continue;
      const group = voices.get(key) ?? {
        row: {
          source: "用户原话",
          raw: "",
          text: s.text,
          core: s.core,
          longTail: s.longTail ?? "",
          originalCount: 0,
        },
        refs: new Set<string>(),
      };
      group.refs.add(referenceKey(s));
      voices.set(key, group);
    }
  for (const { row, refs } of voices.values()) add({ ...row, originalCount: refs.size });
  return [...result.values()];
}
export function extraRows(items: ExtraTerm[] = []): DirectoryRow[] {
  return items.map((q) => ({ ...q, status: "词库补充", intent: "", observations: "未纳入本表统计" }));
}
export function directoryFields(r: DirectoryRow) {
  return [
    r.raw || "",
    r.core,
    r.longTail,
    sceneWords(r).join("、"),
    r.text,
    questionForm(r.text, r.questionKind).tags.join("、"),
    r.source,
    r.originalCount || "",
    r.intent,
    r.status,
    r.observations,
    r.derived || "",
    r.scene === undefined ? "原文提取" : "人工标注",
  ];
}
export function directoryCsv(rows: DirectoryRow[]) {
  return (
    "\uFEFF" +
    [
      [
        "关键词原词",
        "核心词",
        "长尾词",
        "场景词",
        "用户提问或题库问法",
        "问法特征",
        "来源",
        "关联原话记录数",
        "意图",
        "状态",
        "取样结果",
        "原题提取字段",
        "场景词依据",
      ],
      ...rows.map(directoryFields),
    ]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n")
  );
}

export function observationSummary(
  rows: ReadonlyArray<{ channel?: string; mentioned: boolean; recommendation?: string }>,
) {
  const labels = [
    ["official_web", "官网"],
    ["official_app", "应用"],
    ["api", "API"],
  ] as const;
  return (
    labels
      .flatMap(([channel, label]) => {
        const pool = rows.filter((r) => r.channel === channel);
        if (!pool.length) return [];
        const checked = pool.filter((r) => r.recommendation && r.recommendation !== "待判断");
        return [
          label +
            " 提及 " +
            pool.filter((r) => r.mentioned).length +
            "/" +
            pool.length +
            " · 推荐 " +
            (checked.length
              ? checked.filter((r) => r.recommendation === "明确推荐").length + "/" + checked.length
              : "待判"),
        ];
      })
      .join("；") || "暂无有效样本"
  );
}

export function directoryIndex(rows: DirectoryRow[]) {
  const facets = {
    keyword: new Set<string>(),
    tail: new Set<string>(),
    scene: new Set<string>(),
    voice: new Set<string>(),
    questions: new Set<string>(),
    short: new Set<string>(),
    casual: new Set<string>(),
    followUp: new Set<string>(),
  };
  const items = rows.map((row, index) => {
    const scenes = sceneWords(row);
    const keywords = [...new Set([row.core, row.raw].filter((s): s is string => !!s))];
    for (const k of keywords) facets.keyword.add(k);
    if (row.longTail) facets.tail.add(row.longTail);
    for (const k of scenes) facets.scene.add(k);
    if (row.text) facets.questions.add(row.text);
    if (row.originalCount > 0) facets.voice.add(row.text);
    const form = questionForm(row.text, row.questionKind);
    for (const key of ["short", "casual", "followUp"] as const) if (form[key]) facets[key].add(row.text);
    return {
      row,
      index,
      scenes,
      keywords,
      form,
      search: questionKey([row.raw, row.core, row.longTail, ...scenes, row.text, row.source, row.intent].join(" ")),
    };
  });
  return { items, facets };
}
