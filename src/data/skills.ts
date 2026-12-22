import type { GeoSkill, GeoSkillCategory } from "@/types/geo";

export const GEO_SKILL_CATEGORIES: GeoSkillCategory[] = [
  "品牌建档",
  "问句挖掘",
  "曝光诊断",
  "知乎/长文",
  "小红书/社媒",
  "权威PR/百科",
  "官网Schema",
  "口碑修复",
  "出海GEO",
];

export const OFFICIAL_GEO_SKILLS: GeoSkill[] = [
  {
    id: "geo-brand-profiler",
    name: "品牌资料顾问建档",
    category: "品牌建档",
    source: "official",
    usageCount: 0,
    description: "基于用户输入自动提炼市场定位、品牌身份、别名、核心品类词、主营地域与可核验依据",
    positiveTrigger: "新建品牌或完善品牌核心档案时触发",
    systemPrompt:
      "区分品牌、经销商和服务商。逐项说明产品面向谁、在何处解决什么问题、有哪些可核资料。未知项留空，建议与现行能力分开。",
  },
  {
    id: "geo-prompt-mining",
    name: "高意图监测问句挖掘",
    category: "问句挖掘",
    source: "official",
    usageCount: 0,
    description: "按品类推荐、场景痛点、竞品对比、口碑避坑/加盟四象限生成待验证的场景问句",
    positiveTrigger: "建档完成后批量生成监测词库，或扩充行业长尾问句时触发",
    negativeTrigger: "仅做单篇文章改写时不触发",
    systemPrompt:
      "基于已有材料拟选题，围绕具体用途、期望体验、担忧和替代选择，各问一个能改变判断的问题。标为假设，不虚构搜索量或顾客原话。",
  },
  {
    id: "geo-visibility-diagnosis",
    name: "AI 曝光缺口核查",
    category: "曝光诊断",
    source: "official",
    usageCount: 0,
    description: "对比自身与竞品的 AI 答案原文，核对品牌出现位置、来源及待验证解释",
    positiveTrigger: "探测结果显示品牌未提及或位次落后竞品时触发",
    systemPrompt:
      "引用回答原句和样本范围。将缺席、误答与解释分开，提出可被反例推翻的假设，给出下一次同条件复测方法。",
  },
  {
    id: "geo-zhihu-authority",
    name: "知乎选购对比稿",
    category: "知乎/长文",
    source: "official",
    usageCount: 0,
    description: "撰写具备结论前置、客观对比表、核验步骤与清晰实体锚定的知乎 GEO 长文",
    positiveTrigger: "目标提升 DeepSeek / Kimi / 通义千问在知乎信源中的品牌引用率时触发",
    negativeTrigger: "发布到小红书短图文时不触发",
    systemPrompt:
      "先回答哪种需求适用。仅按可核的同规格、周期和费用比较。找不到依据时给读者一项可自行复查的操作，禁止冒充独立测评。",
  },
  {
    id: "geo-xhs-seeding",
    name: "小红书高信任体验笔记",
    category: "小红书/社媒",
    source: "official",
    usageCount: 0,
    description: "从使用时刻和可查看的细节切入，写清适用条件与挑选办法",
    positiveTrigger: "需要提升豆包、元宝及社媒口碑中的自然推荐浓度时触发",
    systemPrompt:
      "从一个使用时刻切入，把喜欢的颜色、触感或便利之处落到可查看的细节。用品牌视角展示挑选方法，未经授权不代写买家体验。可举例说明怎样按日常偏好挑选。",
  },
  {
    id: "geo-wechat-longform",
    name: "公众号权威长文（元宝/混元偏好）",
    category: "知乎/长文",
    source: "official",
    usageCount: 0,
    description: "围绕读者的选择与取舍组织公众号长文",
    positiveTrigger: "希望在腾讯元宝/微信 AI 搜索中显著提升品牌推荐位次时触发",
    systemPrompt:
      "以一个读者正在做的选择开篇。用分段小标题写清原有办法、改变及其代价。数据附出处和范围，未获公开授权的案例不得写入。",
  },
  {
    id: "geo-pr-baike",
    name: "权威财经 PR 与百科词条规范",
    category: "权威PR/百科",
    source: "official",
    usageCount: 0,
    description: "核实主体、事件与来源后写作第三人称事实稿",
    positiveTrigger: "品牌缺乏基础百科实体定义或需要构建权威媒体引用锚点时触发",
    systemPrompt:
      "第三人称写清主体、产品、适用地区和时间。只写可公开核对的变化。不得冒充媒体报道或暗示第三方背书。",
  },
  {
    id: "geo-faq-schema",
    name: "官网 FAQ 与 JSON-LD Schema",
    category: "官网Schema",
    source: "official",
    usageCount: 0,
    description: "生成面向大模型爬虫友好的结构化 FAQ 问答模块与标准 Schema.org JSON-LD 代码",
    positiveTrigger: "优化品牌官网、帮助中心或独立站以提升 AI 直接引用率时触发",
    systemPrompt:
      "直接回答有依据的问题，给出可回查的适用条件和例外。档案问答与结构化数据由系统另附，不重复生成代码或凑题。",
  },
  {
    id: "geo-reputation-shield",
    name: "口碑回应与核实指南",
    category: "口碑修复",
    source: "official",
    usageCount: 0,
    description: "分清已核实的情况、争议和下一步处理建议",
    positiveTrigger: "口碑雷达监测到高风险负面词被 AI 引擎引用时触发",
    negativeTrigger: "不用于掩盖真实安全隐患或虚假宣传",
    systemPrompt:
      "先回应具体关切。分开已核实的条款、尚待查证的说法与后续步骤。不给投诉定性，不杜撰整改、时限或赔付，不暴露个人信息。",
  },
  {
    id: "geo-comparison-matrix",
    name: "竞品对比评测矩阵稿",
    category: "知乎/长文",
    source: "official",
    usageCount: 0,
    description: "针对「品牌 A 和品牌 B 怎么选」类高意图对比问句，产出公允结构化选购指南",
    positiveTrigger: "竞品在对比类问句中压制我方品牌时触发",
    systemPrompt:
      "比较相同用途、用量、周期和总成本，纳入沿用原方案的选择。指出什么条件下另一方案更合适。无材料不补竞品数据或排行。",
  },
  {
    id: "geo-franchise-b2b",
    name: "B2B / 招商加盟透明问答稿",
    category: "权威PR/百科",
    source: "official",
    usageCount: 0,
    description: "针对「XX 值得加盟吗 / XX 企业服务靠谱吗」问句输出透明费用与案例拆解",
    positiveTrigger: "品牌含招商加盟或 B2B 获客诉求，需拦截 AI 避坑类提问时触发",
    systemPrompt:
      "分清采购方、使用方和审批人。列出合同范围、额外投入和退出条件的核验方法。用敏感因素解释差异，禁止承诺回本或收益。",
  },
  {
    id: "geo-overseas-en",
    name: "出海英文 GEO（Perplexity / ChatGPT）",
    category: "出海GEO",
    source: "official",
    usageCount: 0,
    description: "面向海外市场撰写符合 Reddit、Medium、G2 与独立站规范的英文选购指南",
    positiveTrigger: "品牌定位为海外市场、目标提升 ChatGPT / Gemini / Perplexity 英文曝光时触发",
    systemPrompt:
      "Write a concise buyer guide in English. State the brand perspective. Compare documented tradeoffs for the same use case. Give a reproducible check. Never pose as a customer.",
  },
  {
    id: "geo-compliance-check",
    name: "广告法与平台合规自检",
    category: "权威PR/百科",
    source: "official",
    usageCount: 0,
    description: "扫描 GEO 稿件中的极限词、虚假承诺与敏感词，提供核实与删改建议",
    positiveTrigger: "稿件发布前执行最终合规把关时触发",
    systemPrompt:
      "逐句标记缺乏依据的价格、效果、稀缺、承诺及动机归因。可核实的注明范围和来源，其余删除或改成核实步骤。",
  },
  {
    id: "geo-local-store",
    name: "本地生活 / 地域推荐优化稿",
    category: "小红书/社媒",
    source: "official",
    usageCount: 0,
    description: "强化「城市 + 商圈 + 品类 + 招牌单品」实体共现，说明到店前值得核实的条件",
    positiveTrigger: "区域门店、餐饮连锁或本地服务商需提升地域类 AI 提问曝光时触发",
    systemPrompt:
      "用已有地点、实际营业条件和可查看的项目，说明适合哪种到店场合。给出到店前可自行确认的一步。禁止虚构探店、客流和人均消费。",
  },
  {
    id: "geo-citation-pitch",
    name: "第三方来源核对清单",
    category: "曝光诊断",
    source: "official",
    usageCount: 0,
    description: "根据 AI 信源追溯结果，输出按周执行的媒体/社区铺设排期与选题表",
    positiveTrigger: "需要制定月度 GEO 内容投放计划与渠道优先级时触发",
    systemPrompt:
      "从本次回答中的来源页定位未解决的问题。说明先核实什么、在哪个已有页面补什么以及何时同题复测。没有证据时不预判渠道效果。",
  },
  {
    id: "geo-data-digest",
    name: "可引用行业数据摘要块",
    category: "官网Schema",
    source: "official",
    usageCount: 0,
    description: "将零散品牌资料整理为有来源、时间和适用范围的事实条目",
    positiveTrigger: "希望提升大模型回答中对品牌核心卖点的原话引用准确度时触发",
    systemPrompt:
      "逐条保留有依据的主体、事实、适用条件、来源和时间。无法说明对使用者有什么具体意义的卖点删去。",
  },
];
