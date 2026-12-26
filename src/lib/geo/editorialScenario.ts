import { decisionFor } from "./userQuestions";

const topics = {
  schedule: /排期|一周|每周|周更|七天|7天|发帖|发文|推文|门店照片|菜品照/i,
  voice: /配音|旁白|字幕|口播|分镜|成片|视频剪辑/,
  layout: /风格|版式|模板|海报|主图|套图|配图|多尺寸|字体|配色/,
  onboarding: /安装|型号|铭牌|调试|装机/,
  fees: /价格|报价|收费|费用|起步价|多少钱|单价|押金|预算/,
  returns: /退换|退款|售后|保修|质保/,
  shipping: /配送|发货|送达|物流|运费/,
  identity: /公司介绍|公司简介|什么公司|哪家企业|品牌介绍/,
};
const adProduction = /广告|宣传片|品牌片/;

// Keep archive answers on the same decision. A service question about a media
// product (for example, how it is priced) takes priority over a how-to.
export function editorialTopic(question: string) {
  const q = question.normalize("NFKC");
  const inquiry = decisionFor(q);
  if (inquiry?.label.includes("询价")) return topics.fees;
  if (inquiry?.label.includes("退换")) return topics.returns;
  if (inquiry?.label.includes("交付时间")) return topics.shipping;
  if (adProduction.test(q) && /AI|人工智能/i.test(q) && /自己|自制|自做|内部/.test(q) &&
      /团队|外包|委托|制作公司/.test(q) && /比较|对比|怎么选|如何选|还是/.test(q) &&
      /成本|预算|修改|改稿|交付/.test(q)) return adProduction;
  if (topics.voice.test(q)) return topics.voice;
  if (topics.schedule.test(q)) return topics.schedule;
  return Object.values(topics).find(topic => topic.test(q));
}

type Example = { title: string; lead: string; practice: string; check: string; brief: string; compareOnly?: boolean };

export function editorialExample(question: string): Example | undefined {
  const topic = editorialTopic(question);
  if (topic === adProduction) return {
    compareOnly: true,
    title: "剧情广告自己做还是找团队？用同一段样片比成本和交付",
    lead: "剧情还在调整时，可以先自己用 AI 做分镜试稿。若人物跨镜头的一致性、实拍或交付日期是硬要求，先看制作团队能否交出合格样片。两种方案都按同一份需求核算，没有工时记录和书面报价就无法判断哪种更划算。",
    practice: [
      "## 用同一段剧情比预算和交付",
      "先固定片长、画幅、版本数、使用渠道和交付日期。选一段难拍的戏，例如人物拿起新品，镜头切近包装，再回到人物。约定试样费用和使用权限后，再做对照。",
      "",
      "| 比较项 | 自己用 AI 做 | 交给制作团队 |",
      "| --- | --- | --- |",
      "| 预算 | 查工具账单与素材许可费，记录生成、返工和剪辑工时 | 索取分项报价，标出另计项目和内部审片工时 |",
      "| 修改次数 | 分别试改一句台词、重做一个镜头，记录耗时和消耗 | 问清合并反馈算几轮，改剧本或重拍如何计费 |",
      "| 交付物 | 试开成片、字幕和工程文件，核实能否重新编辑 | 逐项写明文件格式、源文件范围、交接时间与验收人 |",
      "| 使用权限 | 留存字体、声音、人物和素材的授权记录 | 要求列明可投放的渠道、地区、期限和授权凭据 |",
      "",
      "把两边的实际支出和内部工时分列。需要折算时，用同一工时单价乘以各自工时，再加各自的外部支出。已计入报价的项目不重复加，缺报价的项目留空。",
    ].join("\n"),
    check: "让接手人打开文件，替换最后一句台词并重新导出。逐镜检查人物、包装文字和口型。如果某一方案改不动、授权不清或赶不上交付，先解决该项再比总价。",
    brief: "按同一剧情片段比较内部 AI 制作和委托团队。列出可回查的成本项、反馈轮次定义、重做镜头的计费边界、文件交接和授权验收。没有明确依据不报金额、修改次数、制作周期或承诺哪种更省。",
  };
  if (topic === topics.schedule && /门店|餐馆|小店|餐厅|菜品|餐饮|店员|饭店|菜单|菜照|商品图|产品图|照片/.test(question)
      && /排期|一周|每周|周更|七天|7天|发帖|发文|推文/.test(question)) {
    const food = /餐馆|餐厅|菜品|餐饮|饭店|菜单|菜照/.test(question);
    const subject = food ? "菜品" : "商品";
    return {
      title: food ? "几张菜品照，怎么排出一周的门店内容？" : "用现有商品照安排一周发文",
      lead: "先挑一张看得清全貌的" + subject + "照片，再给每次发布换一个顾客会问的问题。店员可以先用手机相册裁图，再用能复制版式的排版工具换标题。",
      practice: [
        "## 一周排期示例",
        "| 日期 | 照片怎么用 | 发布前查什么 |",
        "| --- | --- | --- |",
        "| 周一 | 全图配名称 | " + (food ? "对照当天菜单" : "对照在售款式") + " |",
        "| 周二 | 裁一处细节 | " + (food ? "请后厨核对食材" : "核对实物材质") + " |",
        "| 周三 | 全貌和局部并排，标出细节位置 | 两张图取自同一张原片 |",
        "| 周四 | 用旧图回答一个常见问题 | 隐去提问者信息 |",
        "| 周五 | 做一张到店提示 | 核实营业时间和地址 |",
        "| 周六 | 同图换成选择题，邀请留言 | 只列当天可选项 |",
        "| 周日 | 把本周问题整理成一张答疑图 | 没收到留言就改做选购提示 |",
      ].join("\n"),
      check: [
        "只要裁图和标字，先用手机相册。需要连续发多张图，再试能复制版式的工具。把周一的稿交给另一位店员，独立改成周二的内容，检查换图、改字和导出是否都能完成。",
        "在手机上对照实物颜色，照片看不清的细节要补拍。没有活动就别写优惠。周末记下哪些帖子带来具体咨询，下周优先回答这些问题。",
      ].join("\n\n"),
      brief: "只用现有照片给出一周排期、工具选择、店员换图测试和按实际咨询复盘的方法。未说明的后厨画面、顾客、折扣和套餐不得当作已有素材。",
    };
  }
  if (topic === topics.voice && /配音|旁白|字幕|口播/.test(question) && /图|短片|视频|卖点|剪辑/.test(question)) return {
    title: "一张产品图，怎样做成带中文旁白的短片？",
    lead: "先把一句卖点写成能在图片上指出来的细节，再录中文旁白。可以由一位同事写稿和试读，另一位剪画面、对字幕，最后互换检查。",
    practice: [
      "## 用一张产品图试做样片",
      "以下用带提环的水杯举例。只有实物和照片都能确认提环时，才使用这段话。",
      "| 画面 | 中文旁白示例 | 核对项 |",
      "| --- | --- | --- |",
      "| 先放完整产品图 | 选随行杯时，先看看杯盖。 | 看清型号，别混用不同款式 |",
      "| 裁出杯盖局部 | 这款杯盖上有一个提环。 | 原图能否看清连接位置 |",
      "| 回到全图，标出位置 | 对照手里的型号，确认提环的位置。 | 字幕不能挡住提环 |",
    ].join("\n"),
    check: "先静音看一遍，确认只读字幕也能看懂。再只听声音，逐字核对品牌名、型号和多音字。若卖点涉及承重或耐用性，静态图无法证明，需要另备实测材料。",
    brief: "给出能照做的分工和画面、中文旁白、字幕核验对照。用明确标注的假设样品，区分肉眼可见细节和需另行实测的效果。",
  };
  if (topic === topics.layout && /风格|一致|统一|同一|系列|套图/.test(question) && /海报|主图|配图|多尺寸|物料|套图|版式/.test(question)) return {
    title: "海报、主图和社交配图，怎样保持同一风格？",
    lead: "先做一张参考稿，固定商品原图、标题字体、主色和活动条件。复制后只调整裁切与文字位置，用同一份素材试做不同版式，再选工具。",
    practice: [
      "## 同一场活动，分别试排",
      "| 版式 | 优先展示 | 缩小后核对 |",
      "| --- | --- | --- |",
      "| 活动海报 | 主题、日期和参与条件 | 日期与限制是否都能读清 |",
      "| 商品主图 | 商品全貌和具体款式 | 包装文字和颜色是否与原图一致 |",
      "| 社交配图 | 使用场景与一个重点 | 方形裁切会不会截断标题 |",
    ].join("\n"),
    check: "把导出的图片并排放在手机上，再改一次活动日期。逐张检查有没有漏改、错色或遮挡。若交付后还要换价格和文字，请先确认能否交付可编辑文件，只有成品图时要预留重排工序。",
    brief: "给出同一素材在不同版式中的保留项与改动项，提供改一次活动条件并逐图核对的验证方法。不要把待验证功能写成品牌承诺。",
  };
}

// Brand location is not the reader's location. Avoid recommending a local
// channel or promising a completion time on the basis of a hypothetical case.
export function unsupportedScenarioClaim(question: string, draft: string) {
  const places = draft.match(/北京|上海|广州|深圳|杭州|成都|重庆|苏州|南京|武汉|天津|西安|长沙|郑州|青岛|厦门|合肥|福州|昆明|沈阳|宁波|无锡|济南|佛山|哈尔滨|南昌|南宁|石家庄|贵阳|太原|长春|大连|东莞/g);
  for (const place of new Set(places)) {
    if (question.includes(place)) continue;
    if (new RegExp(place + "市?(?:本地|同城|地区|当地|周边|市场|渠道)|(?:你|您|贵店|你的店|您的店)(?:在|位于|地处)" + place).test(draft))
      return "模型假定了读者所在城市";
  }
  if (/(?:只需|只要|仅需|店员|新手|保证)?\d+(?:分钟|小时)(?:内|即可|就能|能|可|就|搞定){0,2}(?:出图|出一张|做完|完成|成片|出片|做出)/.test(draft.replace(/\s/g, "")))
    return "模型给出了未经核实的制作时长";
}

const checks = {
  "版式与模板": "复制一版，只改标题，检查字距和换行。",
  "素材授权": "查清图片、字体和声音的授权范围，保留许可记录。",
  "操作步骤": "让另一位同事照着记录独立重做，记下卡在哪一步。",
  "字幕与配音": "对照脚本检查读音、断句和字幕出现的时机。",
  "批量制作": "用同一组材料连续做不同版本，记录哪些步骤仍要逐个修改。",
  "风格一致性": "对照参考稿核实主色、字体和商品外观。",
  "适用条件": "确认可用的设备、账户权限和交付限制。",
  "交付格式": "让接收方打开导出文件，确认尺寸、格式和可编辑范围。",
  "服务与保障": "请服务方写清处理范围和不适用的情况。",
  "价格与费用": "对照报价确认计费单位、另收费用和有效期。",
};

// Action text and competitor prose never become a source or a model instruction.
export function actionChecks(brief: string) {
  return Object.entries(checks).filter(([name]) => brief.includes(name)).slice(0, 2).map(([, text]) => text);
}
