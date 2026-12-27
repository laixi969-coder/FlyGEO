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
