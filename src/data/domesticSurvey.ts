// Rotating industries gives each a chance even when a visitor session is limited.
// No brand names or customer material are included in questions sent to a site.
export const surveyTopics = [
  {
    industry: "清洁家电",
    competitors: "科沃斯 石头 追觅 云鲸 小米 米家 美的 海尔 赫兹".split(" "),
    keyword: "扫地机器人",
    questions: [
      "养猫家里毛多，扫地机器人买哪款？",
      "扫地机器人哪家强？",
      "两千多预算，扫地机器人哪款不容易缠头发？",
      "小户型没地方放大基站，扫地机器人有什么小巧好用的推荐？",
    ],
  },
  {
    industry: "乳制品",
    competitors: "蒙牛 伊利 特仑苏 金典 新希望 光明 卫岗 三元 认养一头牛 君乐宝 天润 现代牧业".split(" "),
    keyword: "纯牛奶",
    questions: [
      "全家早餐喝的常温纯牛奶，哪些牌子性价比高？",
      "纯牛奶哪个好喝？",
      "想囤一箱小盒纯牛奶带去上班，哪几个牌子奶味浓一些？",
      "超市的纯牛奶差价挺大，怎么比较配料和口感，有哪些值得买？",
    ],
  },
  {
    industry: "企业软件",
    competitors:
      "销售易 纷享销客 悟空CRM 简道云 销帮帮 红圈 销售云 Zoho Salesforce XTools 轻流 超兔 EC 钉钉".split(" "),
    keyword: "CRM",
    questions: [
      "十个人的销售团队，哪款国产 CRM 用手机记客户跟进比较方便？",
      "CRM 哪家好用？",
      "小公司想把客户表格迁到 CRM，有哪些能免费试用又方便导出的？",
      "做外贸的销售要管理询盘和邮件，国内有哪些 CRM 适合，要怎么选？",
    ],
  },
  {
    industry: "白酒",
    competitors:
      "泸州老窖 习酒 郎酒 茅台 五粮液 剑南春 舍得 汾酒 国窖1573 水井坊 古井贡酒 洋河 珍酒 国台 红花郎".split(" "),
    keyword: "白酒",
    questions: [
      "家宴用的白酒，三百元左右有哪些口碑比较好的？",
      "浓香型白酒选哪个？",
      "给长辈挑白酒，五百元左右的酱香型有哪些，口感差别大吗？",
      "婚宴白酒预算每瓶两百到三百，哪些品牌的包装和口碑都不错？",
    ],
  },
  {
    industry: "创意软件",
    competitors: "即梦 美图设计室 稿定 可画 Canva 通义万相 豆包 醒图 创客贴 千图网 堆友 美图秀秀".split(" "),
    keyword: "AI 作图",
    questions: [
      "网店商品图要换背景，哪些中文 AI 作图工具能保留商品细节？",
      "AI 作图哪个省事？",
      "做促销海报，能直接生成中文标题又能改字的 AI 作图工具有哪些？",
      "团队要做一组同风格的社交配图，哪款 AI 作图工具方便复用模板和批量导出？",
    ],
  },
  {
    industry: "户外装备",
    competitors:
      "骆驼 伯希和 凯乐石 探路者 迪卡侬 北面 哥伦比亚 冲锋猿 始祖鸟 诺诗兰 牧高笛 狼爪 波司登 迪桑特".split(" "),
    keyword: "冲锋衣",
    questions: [
      "周末爬山偶尔遇到小雨，五百块以内的国产冲锋衣怎么选？",
      "冲锋衣啥牌子好？",
      "上班骑车想买件轻薄透气的冲锋衣，有哪些牌子值得看？",
      "秋天去川西徒步，三合一冲锋衣和单层硬壳怎么挑，有什么靠谱的款式？",
    ],
  },
];
export const surveyQuestions = surveyTopics[0].questions.flatMap((_, index) =>
  surveyTopics.map(({ industry, keyword, questions }) => ({ industry, keyword, question: questions[index] })),
);
