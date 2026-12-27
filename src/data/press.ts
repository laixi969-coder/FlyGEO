export const creatorSites = {
  baijiahao: {
    name: "百家号",
    url: "https://baijiahao.baidu.com/builder/rc/edit?type=news",
    note: "登录百家号后选择图文，核对封面及原创声明。",
  },
  toutiao: {
    name: "头条号",
    url: "https://mp.toutiao.com/profile_v4/graphic/publish",
    note: "普通账号使用图文编辑器。已获网站内容源资格的新闻媒体、国家机构可用全文 RSS。",
  },
  sohu: {
    name: "搜狐号",
    url: "https://mp.sohu.com/mpfe/v4/contentManagement/news/addarticle",
    note: "访客可能回到首页，登录后进入发布文章。请核对分类与封面。",
  },
  zhihu: {
    name: "知乎专栏",
    url: "https://zhuanlan.zhihu.com/write",
    note: "登录后进入写文章，核对话题与专栏。数据开放权限不等于发文权限。",
  },
  csdn: {
    name: "CSDN",
    url: "https://editor.csdn.net/md/",
    note: "登录后发布技术实践、教程或横向评测，核对代码、引用和分类。",
  },
  douyin: {
    name: "抖音图文",
    url: "https://creator.douyin.com/creator-micro/content/upload",
    note: "按账号可用的图文入口上传素材，核对音乐、话题及商业声明后发布。",
  },
  wechat: {
    name: "微信公众号",
    url: "https://mp.weixin.qq.com/",
    note: "用已有图文发布权限的公众号。可在下方发文接口连接自己的账号并保存草稿。",
  },
  smzdm: {
    name: "什么值得买",
    url: "https://post.smzdm.com/tougao/",
    note: "限符合社区规则的真实消费体验及评测，核对利益关系和商业内容要求。",
  },
  cnblogs: {
    name: "博客园",
    url: "https://i.cnblogs.com/posts/edit",
    note: "使用有写作权限的博客，发布原创技术随笔，遵守审核和 AI 标注要求。",
  },
  juejin: {
    name: "稀土掘金",
    url: "https://juejin.cn/editor/drafts/new",
    note: "从自己的账号发技术实践，核对代码、标签和引用。",
  },
  jianshu: {
    name: "简书",
    url: "https://www.jianshu.com/writer",
    note: "选择文集和新建文章，通过自己的账号提交。",
  },
  cto: {
    name: "51CTO 博客",
    url: "https://blog.51cto.com/blogger/publish",
    note: "发布技术实践，核对分类、署名及转载权限。",
  },
  bilibili: {
    name: "哔哩哔哩专栏",
    url: "https://member.bilibili.com/platform/upload/text/edit",
    note: "限图文专栏，登录后核对账号权限。视频来源不作为专栏证据。",
  },
  netease: {
    name: "网易号",
    url: "https://mp.163.com/",
    note: "在已开通的网易号中选择发文。仅匹配网易号文章，不含新闻编辑部。",
  },
  yidian: {
    name: "一点号",
    url: "https://mp.yidianzixun.com/",
    note: "在一点号后台核对账号资质和可发分类，发文不保证推荐。",
  },
  rednote: {
    name: "小红书",
    url: "https://creator.xiaohongshu.com/publish/publish?target=image",
    note: "用图文包上传笔记图片。由本人确认文字、话题及商业声明，不自动代填或发布。",
  },
} as const;
export const pressSites = {
  hezi: {
    name: "媒介盒子",
    catalog: "https://www.meijiehezi.com/m_price.html",
    url: "https://vip.meijiehezi.com/index/login/login.html",
    guide: "https://vip.meijiehezi.com/index/index/member.html",
    note: "API 列为会员权益，需确认开通及协议。支持后台上传文档。",
  },
  kol: {
    name: "软文街",
    catalog: "https://www.kol.cn/media/resource",
    url: "https://i.kol.cn/resource/news",
    guide: "https://www.kol.cn/news/16.html",
    note: "登录广告主后台选媒体、提交稿件，价格按账号查询。",
  },
  jishi: {
    name: "媒介集市",
    catalog: "https://www.meijiejishi.com/search/xwtg.html",
    url: "https://www.meijiejishi.com/login",
    guide: "https://www.meijiejishi.com/api.html",
    note: "官网提供企业 API 申请，需向供应商取得非公开协议。",
  },
  rw178: {
    name: "178软文网",
    catalog: "https://www.178rw.com/search/xwtg.html",
    url: "https://account.178rw.com/login",
    guide: "https://www.178rw.com/api.html",
    note: "官网提供企业 API 申请，需向供应商取得非公开协议。",
  },
  jumei: {
    name: "聚媒网",
    catalog: "https://www.jumeinet.com/media-price.html",
    url: "https://meiti.jumeinet.com/user",
    guide: "https://meiti.jumeinet.com/agreement.html",
    note: "官网可选媒体并提交稿件，页面会员价仅供参考。",
  },
  prfabu: {
    name: "媒体管家",
    catalog: "https://www.prfabu.com/web/k2019/media.html",
    url: "https://www.prfabu.com/",
    guide: "https://www.prfabu.com/web/login/register.html",
    note: "从自助发布平台首页登录，在媒体询价中确认报价。",
  },
  matrix: {
    name: "媒体矩阵",
    catalog: "https://meitijuzhen.com/media/news/",
    url: "https://meitijuzhen.com/login",
    guide: "https://meitijuzhen.com/docs/api",
    note: "可从媒体详情页保留所选媒体登录，或使用发稿 API 实时复价。",
  },
} as const;
export type Portal = keyof typeof pressSites;
export type Creator = keyof typeof creatorSites;
export type Listing = {
  site: Portal;
  name: string;
  detail?: string;
  price?: number;
  sample?: string;
  readable?: boolean;
};
