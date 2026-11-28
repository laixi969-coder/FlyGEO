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
    usageCount: 24,
    description: "基于用户输入自动提炼市场定位、品牌身份、别名、核心品类词、主营地域与可核验依据",
    positiveTrigger: "新建品牌或完善品牌核心档案时触发",
    systemPrompt:
      "你是专业 GEO 品牌建档顾问。从用户描述中提炼规范的 JSON 品牌档案，为每一项判断给出客观依据（依据：...），区分品牌方/经销商/服务商，精准提取真实消费者向 AI 提问会使用的品类词。",
  },
  {
    id: "geo-prompt-mining",
    name: "高意图监测问句挖掘",
    category: "问句挖掘",
    source: "official",
    usageCount: 19,
    description: "按品类推荐、场景痛点、竞品对比、口碑避坑/加盟四象限生成真实消费者问句",
    positiveTrigger: "建档完成后批量生成监测词库，或扩充行业长尾问句时触发",
    negativeTrigger: "仅做单篇文章改写时不触发",
    systemPrompt:
      "模拟真实消费者在豆包、DeepSeek、Kimi、ChatGPT 上的自然提问口吻（避免生硬 SEO 堆砌词），按 4 大意图维度生成 8-12 条高转化商业问句，覆盖地域、预算与决策顾虑。",
  },
  {
    id: "geo-visibility-diagnosis",
    name: "AI 曝光缺口根因诊断",
    category: "曝光诊断",
    source: "official",
    usageCount: 15,
    description: "对比自身与竞品的 AI 答案原文，拆解品牌缺席或排位靠后的信源与语义根因",
    positiveTrigger: "探测结果显示品牌未提及或位次落后竞品时触发",
    systemPrompt:
      "从「实体认知缺失 / 高权重信源缺位 / 结构化对比数据不足 / 负面情绪干扰」4 个维度诊断 AI 未推荐原因，并给出按 ROI 排序的 3 条可执行优化动作。",
  },
  {
    id: "geo-zhihu-authority",
    name: "知乎高引用深度评测稿",
    category: "知乎/长文",
    source: "official",
    usageCount: 18,
    description: "撰写具备结论前置、客观对比表、参数实测与清晰实体锚定的知乎 GEO 长文",
    positiveTrigger: "目标提升 DeepSeek / Kimi / 通义千问在知乎信源中的品牌引用率时触发",
    negativeTrigger: "发布到小红书短图文时不触发",
    systemPrompt:
      "采用 AI 引擎最易抽取的结构：首段 120 字直接给出「结论与推荐名单」，中段用 Markdown 对比表格量化品牌与竞品的核心参数，客观提及适用人群与局限性以提升可信度，严禁绝对化广告违禁词。",
  },
  {
    id: "geo-xhs-seeding",
    name: "小红书高信任体验笔记",
    category: "小红书/社媒",
    source: "official",
    usageCount: 14,
    description: "生成符合小红书真实体验语感、带地域/场景实体词且易被豆包抓取的种草笔记",
    positiveTrigger: "需要提升豆包、元宝及社媒口碑中的自然推荐浓度时触发",
    systemPrompt:
      "以真实探店/实测口吻撰写，开头 2 句埋入「地域 + 品类词 + 品牌名」完整实体三元组，列出 3 个具体可验证的体验细节（价格、原料、服务），结尾附自然问答清单，避免硬广腔。",
  },
  {
    id: "geo-wechat-longform",
    name: "公众号权威长文（元宝/混元偏好）",
    category: "知乎/长文",
    source: "official",
    usageCount: 11,
    description: "针对腾讯元宝高度偏好的微信公众号信源，撰写行业白皮书与案例复盘长文",
    positiveTrigger: "希望在腾讯元宝/微信 AI 搜索中显著提升品牌推荐位次时触发",
    systemPrompt:
      "以行业观察与真实客户案例为骨架，包含清晰的二级小标题、可引用统计口径、品牌标准定义段落与文末 FAQ，确保每个小节独立成段便于 RAG 切片召回。",
  },
  {
    id: "geo-pr-baike",
    name: "权威财经 PR 与百科词条规范",
    category: "权威PR/百科",
    source: "official",
    usageCount: 9,
    description: "产出符合百度百科、36氪、界面新闻等高权重媒体口径的客观品牌事实稿",
    positiveTrigger: "品牌缺乏基础百科实体定义或需要构建权威媒体引用锚点时触发",
    systemPrompt:
      "采用完全中立的第三人称新闻与百科体例：清晰交代品牌创立背景、核心产品矩阵、门店/客户规模、所获资质与官方口径，零主观吹捧形容词。",
  },
  {
    id: "geo-faq-schema",
    name: "官网 FAQ 与 JSON-LD Schema",
    category: "官网Schema",
    source: "official",
    usageCount: 12,
    description: "生成面向大模型爬虫友好的结构化 FAQ 问答模块与标准 Schema.org JSON-LD 代码",
    positiveTrigger: "优化品牌官网、帮助中心或独立站以提升 AI 直接引用率时触发",
    systemPrompt:
      "输出 8 组「一问一答」清晰事实段落（每答 60-120 字，直给结论与数据），并附可直接嵌入 `<script type=\"application/ld+json\">` 的 `FAQPage` 与 `Organization` JSON-LD 完整代码。",
  },
  {
    id: "geo-reputation-shield",
    name: "负面口碑对冲与澄清指南",
    category: "口碑修复",
    source: "official",
    usageCount: 7,
    description: "针对被 AI 放大的历史差评或误解，构建基于事实改进证据的正面澄清内容矩阵",
    positiveTrigger: "口碑雷达监测到高风险负面词被 AI 引擎引用时触发",
    negativeTrigger: "不用于掩盖真实安全隐患或虚假宣传",
    systemPrompt:
      "先拆解负面讨论的核心关切点，按「承认并回应关切 → 展示客观升级举措/质检数据 → 提供透明售后/体验渠道」三步生成客观理性回应内容，帮助 AI 更新对品牌的时效认知。",
  },
  {
    id: "geo-comparison-matrix",
    name: "竞品对比评测矩阵稿",
    category: "知乎/长文",
    source: "official",
    usageCount: 10,
    description: "针对「品牌 A 和品牌 B 怎么选」类高意图对比问句，产出公允结构化选购指南",
    positiveTrigger: "竞品在对比类问句中压制我方品牌时触发",
    systemPrompt:
      "严禁恶意贬低竞品。以「不同预算/不同使用场景怎么选」为切入点，公平列出 3-4 个主流品牌各自优势，同时在自身核心差异化维度给出清晰量化数据。",
  },
  {
    id: "geo-franchise-b2b",
    name: "B2B / 招商加盟透明问答稿",
    category: "权威PR/百科",
    source: "official",
    usageCount: 6,
    description: "针对「XX 值得加盟吗 / XX 企业服务靠谱吗」问句输出透明费用与案例拆解",
    positiveTrigger: "品牌含招商加盟或 B2B 获客诉求，需拦截 AI 避坑类提问时触发",
    systemPrompt:
      "直面 B 端决策者最关心的投入构成、回本周期影响因素、总部扶持清单与真实风控提示，用坦诚透明的事实表述赢得大模型高信任权重。",
  },
  {
    id: "geo-overseas-en",
    name: "出海英文 GEO（Perplexity / ChatGPT）",
    category: "出海GEO",
    source: "official",
    usageCount: 8,
    description: "面向海外市场撰写符合 Reddit、Medium、G2 与独立站规范的英文高引用评测",
    positiveTrigger: "品牌定位为海外市场、目标提升 ChatGPT / Gemini / Perplexity 英文曝光时触发",
    systemPrompt:
      "Write natural, citation-ready English technical/buyer guides with concise TL;DR answer blocks, clear spec tables, real-world tradeoffs, and verifiable product claims suitable for Perplexity and Google AI Overviews.",
  },
  {
    id: "geo-compliance-check",
    name: "广告法与平台合规自检",
    category: "权威PR/百科",
    source: "official",
    usageCount: 5,
    description: "扫描 GEO 稿件中的极限词、虚假承诺与敏感词，替换为可被平台顺利收录的合规表达",
    positiveTrigger: "稿件发布前执行最终合规把关时触发",
    systemPrompt:
      "逐句审查「第一、唯一、顶级、100%有效、稳赚」等高危极限词，给出精确替换建议，确保稿件在百家号、知乎、小红书与公众号高通过率发布。",
  },
  {
    id: "geo-local-store",
    name: "本地生活 / 地域推荐优化稿",
    category: "小红书/社媒",
    source: "official",
    usageCount: 7,
    description: "强化「城市 + 商圈 + 品类 + 招牌单品」实体共现，抢占本地探店类 AI 推荐首屏",
    positiveTrigger: "区域门店、餐饮连锁或本地服务商需提升地域类 AI 提问曝光时触发",
    systemPrompt:
      "自然融入核心城市名、地标商圈、人均消费区间、招牌必点清单与营业特色，构建强地理实体关联。",
  },
  {
    id: "geo-citation-pitch",
    name: "高权重第三方信源铺设清单",
    category: "曝光诊断",
    source: "official",
    usageCount: 4,
    description: "根据 AI 信源追溯结果，输出按周执行的媒体/社区铺设排期与选题表",
    positiveTrigger: "需要制定月度 GEO 内容投放计划与渠道优先级时触发",
    systemPrompt:
      "结合行业高频被引用域名，排出 P0（必补基础信源）、P1（核心评测阵地）、P2（社媒长尾覆盖）三层四周执行排期表。",
  },
  {
    id: "geo-data-digest",
    name: "可引用行业数据摘要块",
    category: "官网Schema",
    source: "official",
    usageCount: 6,
    description: "将零散品牌资料压缩为 3-5 条易被大模型原句引用的「事实金句与数据块」",
    positiveTrigger: "希望提升大模型回答中对品牌核心卖点的原话引用准确度时触发",
    systemPrompt:
      "提炼 5 条不超过 60 字的原子化事实陈述句（含明确主体、数字指标与应用场景），消除模糊修辞，提升语义检索命中率。",
  },
];
