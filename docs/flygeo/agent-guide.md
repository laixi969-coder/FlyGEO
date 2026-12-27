# FlyGEO · Agent 接手指南

与 [产品需求文档](../../PRD.md) 配套。初始基线 `3ca5f39`，本轮变更见 [专项验收](../../PRD.md#geo)。从仓库根目录执行下面的命令。使用 [合成样例](acceptance.json) 即可核对核心统计，无需客户数据、密钥或外部请求。

## 1. 接到任务后

1. 读用户任务、当前仓库指令与 [对应 FG 编号](../../PRD.md#requirements)。如果是升级，找到 [UP 条目](../../PRD.md#roadmap) 的验收和依赖。没有被选中的建议不随手实施。
2. 用 `git status --short` 和 `git log -1 --oneline` 了解工作区。基线之后有变化时对照实现与测试，记录差异。区分现有行为、这次期望和仍待产品决定的政策。
3. 先写出能区分新旧结果的输入和预期，找出页面、API、持久化、公开报表和账务中会受到影响的部分。用合成数据复现，避免发送真实发稿、机器人消息或计费请求。
4. 改动后验证正常、空数据、部分失败、旧数据和账户隔离。交付时引用验收编号、测试结果、未验证项和回退方式。产品行为变化时同步修订 PRD。

**可直接给 Agent 的任务示例**

> 回归 PRD 的 UP-02 和 UP-03。用合成问句跑一轮三次抽样，模拟两个失败，刷新后只补两次。另做一次单样本复测，核对不可比原因、节点状态和点数回执。不要调用真实服务。

## 2. 从需求找到代码

| 范围 | 起点 | 继续追踪 |
| --- | --- | --- |
| FG-01、20、21 登录与客户资料 | [导航与工作区](../../src/components/shell/GeoShell.tsx) · [客户账单](../../src/components/shell/CustomerStatement.tsx) | [访问与账户复核](../../src/lib/business/access.ts) · [客户 API](../../src/app/api/v1/customer/%5Baction%5D/route.ts) · [请求封装](../../src/lib/business/client.ts) |
| FG-02、03、25 品牌及备份 | [建档](../../src/app/new-brand/page.tsx) · [事实卡](../../src/app/library/page.tsx) · [模板](../../templates/FlyGEO-企业品牌GEO建档资料采集表.md) | [资料导入](../../src/app/api/geo/brand-intake/route.ts) · [状态与备份](../../src/store/useGeoStore.ts) · [备份按钮](../../src/components/modals/LlmHubModal.tsx) |
| FG-04、07 模型和探测 | [引擎定义](../../src/data/engines.ts) · [监测页](../../src/app/probes/page.tsx) | [探测调度](../../src/app/api/geo/probe/route.ts) · [模型适配](../../src/lib/llm/adapter.ts) · [回执](../../src/lib/server/usageReceipt.ts) |
| FG-05、06 关键词和问句 | [关键词雷达](../../src/app/keywords/page.tsx) · [用户原话](../../src/lib/geo/userQuestions.ts) | [拆词](../../src/lib/geo/keywordDecomposer.ts) · [批量导入与诊断](../../src/lib/geo/diagnostics.ts) |
| FG-08 至 11 证据与分析 | [官网采样](../../src/lib/geo/webObservations.ts) · [七家覆盖](../../src/lib/geo/domesticCoverage.ts) · [原文分析](../../src/lib/geo/analyzeAnswer.ts) | [样本选择](../../src/lib/geo/measurements.ts) · [首页计算](../../src/app/page.tsx) · [竞品](../../src/app/competitors/page.tsx) · [信源](../../src/app/sources/page.tsx) |
| FG-12 至 16 运营行动 | [口碑](../../src/app/reputation/page.tsx) · [行动](../../src/app/actions/page.tsx) · [工坊](../../src/app/content/page.tsx) · [技能](../../src/data/skills.ts) | [评论分析](../../src/app/api/geo/comment-audit/route.ts) · [媒体发稿](../../src/app/api/geo/publish-media/route.ts) · [达人](../../src/app/api/geo/dispatch-creator/route.ts) · [体检](../../src/app/api/geo/site-audit/route.ts) |
| FG-17 至 19 复测与交付 | [效果页](../../src/app/effect/page.tsx) · [报告汇总](../../src/components/effect/MarketingReportCenter.tsx) · [引流](../../src/app/api/geo/referral/route.ts) | [公开字段](../../src/lib/geo/clientReport.ts) · [同步](../../src/lib/geo/syncClientReport.ts) · [版本](../../src/lib/geo/clientReportStore.ts) · [管理](../../src/app/api/client-reports/manage/route.ts) |
| FG-22 至 25 商业后台 | [运营入口](../../apps/admin/app/admin/page.tsx) · [代理](../../apps/admin/lib/proxy.ts) · [业务 API](../../src/app/api/v1/office/%5Baction%5D/route.ts) | [数据库](../../src/lib/business/database.ts) · [权益](../../src/lib/business/entitlements.ts) · [账务](../../src/lib/geo/customerBilling.ts) · [迁移](../../src/lib/business/migration.ts) |

**跨模块修改前**　先读 [数据类型](../../src/types/geo.ts)。同名术语可能有不同对象。行动状态为 `todo / writing / published / verified`，稿件状态为 `draft / published / rechecking / indexed`，媒体单为 `pending / submitted / published / cited`。这些是允许值，不能假设状态严格顺序或自动联动。当前工坊用 actionId 关联行动，用 articleId 打开指定稿件。不能仅用问句文字当作稿件唯一键。

### GEO 优化改动入口

- [推荐判定](../../src/lib/geo/quickCheck.ts) 与 [人工覆盖](../../src/lib/geo/analyzeAnswer.ts) 分开。保留机器原判，统计使用 `effectiveProbe`。列表序号只表示位置，明确推荐才计推荐位次。题型与词表层级分开，渠道未知的记录不能归到 API。
- [探测清单](../../src/lib/geo/probeRuns.ts) 保存原计划和每个样本的状态。补测前核对发布边界、请求配置和点数。跨发布重测不并入旧轮次。
- [品牌快照](../../src/lib/geo/brandSnapshot.ts) 处理单品牌的数据范围。[授权接口](../../src/app/api/geo/brand-sync/route.ts) 区分恢复与协作。只有主动同步的快照进入[运营汇总](../../src/lib/business/portfolio.ts)。
- [诊断与信源聚合](../../src/lib/geo/opportunities.ts) → [行动中心](../../src/components/actions/RecommendationGaps.tsx) 和 [来源明细](../../src/components/actions/SourceTrail.tsx)。新增决策阶段或主题后检查来源去重与待测分流。
- [复测判定](../../src/lib/geo/verification.ts) → [证据展示](../../src/components/effect/VerificationEvidence.tsx) 、[服务器计划](../../src/components/effect/ServerRetests.tsx) 和 [前台回退](../../src/components/effect/CheckpointWatch.tsx)。改变 URL 规则要升级证据版本，保留旧记录的解释。
- [调度入口](../../src/instrumentation.ts) → [领取与执行](../../src/lib/server/retestWorker.ts) → [共享探测逻辑](../../src/lib/server/probe.ts)。只在产品 Node 进程启动。空闲每 30 秒检查，有积压时完成一轮再取下一轮。相同 SQLite 文件上的进程通过事务互斥领取。不要用多份数据库副本同时执行同一计划。
- [计划 API](../../src/app/api/geo/retests/route.ts) 从会话确定账户。[计划校验](../../src/lib/business/retests.ts) 只接受预设目标，按登记版本幂等。[客户端](../../src/lib/geo/retestClient.ts) 轮询元数据，缺失的轮次再取原文。保留 `retest_plans`、`retest_runs`、`strategy_settings` 三表。回退前停用调度并备份数据库，禁止将运行中或待核节点直接改回待执行。
- [学习规则](../../src/lib/geo/strategy.ts) → [策略面板](../../src/components/actions/StrategyPanel.tsx)。服务端保存复测反馈，本地计算渠道选择与排序。改变单页评分公式时同步考虑已存 `signal`，避免混用新旧权重。手动复测只从当前工作区读取。
- [专项用例](../../tests/geo-optimization.test.ts) 可用 `./node_modules/.bin/tsx --test tests/geo-optimization.test.ts` 单独执行。路由测试使用模拟响应，不能用实际 API 密钥替换。

## 3. 合成回归样例

`acceptance.json` 是测试向量，不能作为客户备份导入。全部名称、回答和链接均为虚构。样例中的 live 仅模拟不同分支。下列命令在已安装依赖的仓库根目录运行，直接调用当前解析、筛选和客户报表代码。

```bash
./node_modules/.bin/tsx -e '
const assert = require("node:assert/strict")
const f = require("./docs/flygeo/acceptance.json")
const { analyzeProbeAnswer } = require("./src/lib/geo/analyzeAnswer")
const { getBrandMeasurements, latestModelBatches } = require("./src/lib/geo/measurements")
const { makeClientReport, coverageTotals } = require("./src/lib/geo/clientReport")
const { brand, probes, prompts, expected } = f
for (const row of probes) {
  const actual = analyzeProbeAnswer(row.answerText, brand, row.providerCitations)
  for (const key of Object.keys(actual)) assert.deepEqual(actual[key], row[key], row.id + "/" + key)
}
const ids = rows => rows.map(r => r.id).sort()
const rows = getBrandMeasurements(probes, brand.id)
assert.deepEqual(ids(rows), expected.measuredIds)
const latest = latestModelBatches(rows)
assert.deepEqual(ids(latest), expected.instant.ids)
assert.equal(Math.round(100 * latest.filter(r => r.mentioned).length / latest.length), expected.instant.mentionRate)
const report = makeClientReport(brand, prompts, probes)
assert.deepEqual(coverageTotals(report.questions), expected.coverage)
for (const field of ["total", "hits"]) {
  assert.equal(report.activity.reduce((n, day) => n + day[field], 0), expected.monthly[field])
}
console.log(f.caseId, "PASS")
'
```

该命令检查原文分析、样本筛选、最新批次、同月历史计数与覆盖。首页公式目前内嵌在页面，另按 [指标字典](../../PRD.md#metrics) 和 `expected.home` 核对。此例所有实测时间处于同一月内，不能替代跨月边界测试。

## 4. 需要覆盖的场景

下表为合成回归设计。单项通过只说明所列输入与预期一致。

| 用例 | 输入与操作 | 期望 |
| --- | --- | --- |
| GEO-01 · FG-07 至 11、18、19 | 运行上方样例。a1 的网址含别名，a3 仅为普通提及，a5 为演示 | a1 未提及，a3 无位次，a5 不计。首页 57 分，即时 3/3，客户覆盖 3/14 |
| GEO-02 · FG-08 | 同一平台同题重复录入仅跟踪参数不同的官网会话。再提供另一个会话，另有 1 条 API 样本，要求每题 3 次 | 官网只有 2 个独立会话，补测面板仍缺该题，客户报表按 1 个组合计 |
| GEO-03 · FG-07、20 | 两次上游实际响应各有回执项，一次正文为空。另有一个调度前失败的任务 | 1 条有效回答，2 个调用项。失败不充当未提及。核对平台用量的预扣与退回，自带密钥扣 0 点 |
| GEO-04 · FG-01、19 | 同浏览器 A 切到 B，品牌 ID 相同。旧标签发请求，在不同账户创建同名报表 | 旧页面请求被拒绝并刷新，B 不能接管 A 的报表。持有公开链接仍可按只读权限访问 |
| GEO-05 · FG-23 | 总赠额 1，两端同时生成即时报告，再模拟失败和过期预留 | 最多成功计 1 次。预留时争用与已耗尽有不同反馈，旧任务不能消费新预留 |
| GEO-06 · FG-24 | 同客户收款 10,000 分、退款 2,000 分、直接成本 1,000 分，API 成本 5 元，续约关联该收款 | 净收入 80 元，毛利 65 元，续约计入。若另一个调用缺价则毛利待核。全额退完后期末不计续约 |
| GEO-07 · UP-01 | 合成品牌内填虚构机器人 URL，导出并恢复旧版备份 | 按 UP-01 断言敏感字段未导出、未恢复、未触发任何发送 |
| GEO-08 · UP-02 | 两品牌 50 + 2,000 条，刷新并重复导入同轮次 | 原样本可回读，无跨品牌挤占，无重复计数。2,001 条的单轮 API 请求仍应在调度前拒绝 |
| GEO-09 · UP-03 | 目标页、同域异页、正文链接、仅排名提升、两轮同数量但缺不同题 | 只有服务商确切引用同页可标同页引用。缺失集合不同不能宣布可比提升 |
| GEO-10 · FG-17 / UP-08 | [调度单测](../../tests/retest-scheduler.test.ts) 同账户并发领取、换日、部分失败。另用 [产品集成测试](../../tests/business.integration.cjs) 在进程停止后准备中断、错过和密钥移除场景 | 单轮仅一份回执，跨账户读写失败。无网页驱动也能在重启后标记待核、错过和暂停 |
| GEO-11 · FG-13 | [策略单测](../../tests/strategy.test.ts) 同阶段同渠道两个不同页面获得明确推荐和同页引用，再重复导入、关闭或重置学习 | 得分 0.50，可替换零分渠道。重复不增权，纠偏不降级，关闭后恢复原顺序 |
| GEO-12 · FG-09、17 | [判定反例](../../tests/retest-delivery.test.ts) 负面、仅提及、反问或人工否决，另附目标页引用 | 保留引用，不加推荐分。旧判定版本不参与学习 |
| GEO-13 · FG-07 | [全失败与补测](../../tests/probe-runs.test.ts) 重载后按原样本序号补测 | 只补失败项，同轮有序，跨发布不回填 |
| GEO-14 · FG-18、19 | [跨月与版本](../../tests/report-delivery.test.ts) 和 [报表接口](../../tests/workspace.integration.cjs) | 隐藏原文时复测样本也需脱敏。验收凭据不能公开，浏览不能代替验收 |
| GEO-15 · FG-20、25 | [点数与引流](../../tests/credits-referrals.test.ts)、[同步与审阅](../../tests/brand-sync.test.ts)、[交付统计](../../tests/portfolio.test.ts) | 相同操作不重扣。测试访问不入账。旧版本不能覆盖，审阅权限可撤销，指标按账户和品牌去重 |
| GEO-16 · FG-08、18、19 | [平台范围与补测](../../tests/platform-report.test.ts)、[接口](../../tests/workspace.integration.cjs) | 未知渠道不填覆盖，聚合连接不重复归入模型厂商，停用题和点名题不计自然推荐。旧链接不增权，混合范围复测不外泄 |
| GEO-17 · FG-07、09 | [推荐](../../tests/answer-accuracy.test.ts)、[模型引用](../../tests/provider-evidence.test.ts) | 不借用其他品牌序号。尾注不遮挡推荐，普通网址不算平台引用，Claude 截断不入账为有效样本 |
| GEO-18 · FG-14 | [稿件](../../tests/editorial-quality.test.ts) | 同金额不同项目、新单位、错误出处或月份不能命中，否定条款和 FAQ 问句不能授权承诺 |
| GEO-19 · FG-16 | [静态体检](../../tests/site-audit-quality.test.ts) | 页面和 robots 临时不可判时不打分。llms.txt 不计分，按最终落地页判断路径规则 |
| GEO-20 · FG-04、07、08 | [消费者入口](../../tests/consumer-sampling.test.ts)、[原生搜索](../../tests/native-search.test.ts) | 登录拦截与截断排除，链接和截图排重。API、网页与应用分开。搜索、普通链接和平台引用分开 |
| GEO-21 · FG-14、15 | [凭据](../../tests/article-evidence.test.ts)、[预标注挑战集](../../tests/article-evidence-challenge.test.ts)、[成稿](../../tests/article-reader.test.ts) | 过期、错出处、改稿、漏条件不能通过媒体校验。核对合法改写、问答冲突、窄屏预览和公开范围 |
| GEO-22 · FG-09、10、19 | [判定和复核](../../tests/review-evaluation.test.ts)、[授权与优先顺序](../../tests/platform-report.test.ts) | 双人分歧未裁定不计对错。摘要只显示授权样本。优先级从人工误答开始，明细与分入口自然推荐一致 |
| GEO-23 · FG-18 | [消费者条件](../../tests/consumer-stability.test.ts)、[API 连续轮次](../../tests/stability-outcomes.test.ts) | 未知条件逐条呈现。失败和条件变化断开趋势，未改题只作对照 |
| GEO-24 · FG-18、19 | [业务证据与排重](../../tests/stability-outcomes.test.ts)、[生产 HTTP](../../tests/workspace.integration.cjs)、[浏览器旅程](../../tests/e2e/customer-journey.cjs) | 自测、错来源、未授权和重复记录不计。新表有记录时禁止降表，客户链接不能扩大分享范围 |
| GEO-25 · FG-07、08 | [计划与恢复](../../tests/sampling-plan.test.ts) · [离线站点](../../tests/e2e/consumer-browser.cjs) · [界面](../../tests/e2e/consumer-plan.cjs) | 同题原文、访客隔离、会话来源、验证阻断和提交前排重。见[现场记录](consumer-automation.md) |
| GEO-26 · FG-10、14 | [候选语境](../../tests/rival-editorial.test.ts) · [场景稿](../../tests/editorial-scenarios.test.ts) | 来源和候选分开。外部推荐不为自身能力背书，选用核查维度后生成可执行示例 |
| GEO-27 · FG-14、15 | [稿件阅读](../../tests/article-reader.test.ts) | 标题只出现一次，表格在手机可读，导出与原稿证据隔离 |
| GEO-28 · FG-07 至 10 | [会话](../../tests/consumer-sampling.test.ts) · [采集](../../tests/e2e/consumer-browser.cjs) · [原生检索](../../tests/native-search.test.ts) · [推荐边界](../../tests/recommendation-boundaries.test.ts) | 编码别名、冲突原文、跨轮完成信号、复述、无效时间和错位引用均不可放大结果。真实讨论登录问题时不触发重发 |
| GEO-29 · FG-14、15、18、19 | [成稿与发布](../../tests/article-publication-consistency.test.ts) · [客户报表](../../tests/platform-report.test.ts) · [稳定性](../../tests/consumer-stability.test.ts) · [样本与授权](../../tests/measurement-integrity.test.ts) | 反向主张、错版、非公开材料和错误计价单位不能作为发布依据。按授权过滤客户可见内容，冲突样本不计入推荐率 |
| GEO-30 · FG-06 至 10、17 至 19 | [成果与授权口径](../../tests/impact.test.ts) · [浏览器验收](../../tests/e2e/customer-journey.cjs) | 触发新获荐和下降，改变模型、题型或设备，验证不可比时没有增幅。核对金额补录、重复登记和授权分享。导出长图，检查窄屏和原答入口 |
| GEO-31 · FG-06、07、17 至 19 | [短问与场景词](../../tests/impact.test.ts) · [客户交付](../../tests/e2e/customer-journey.cjs) | 验证原话与拟写问法分离，手动纠正追问，另存候选。对照工作台、即时与月报、完整 PDF 和客户清单，确认未授权附录及私有来源编号不泄露 |
| GEO-32 · UP-15 | [采购要求](enterprise-acceptance.md) · [企业复盘](../../tests/enterprise.test.ts) · [日采](../../tests/daily.test.ts) · [写作隔离](../../tests/editorial-scenarios.test.ts) | 验证跨月、并列、竞品、域名标签、缺采、同点恢复、未授权事实、官网与 API 隔离。浏览器下载并解包，检查不含私密会话。合成点位与真实多地部署分开验收 |
| GEO-33 | [官网托管](../../tests/guest-monitor.test.ts) · [真实浏览器](../../tests/e2e/customer-journey.cjs) · [知识权限](../../tests/brand-sync.test.ts) | 北京日历到期量、离线不补造、暂停与重启、鉴权、回执乱序与重放、客户停用、恢复后自动入库，知识撤回和交接包脱敏 |

[升级验收与回退](geo-upgrade-acceptance.md)记录合成数据、官网原话与未验证项。不得将私有会话地址、客户资料或含原文的产物纳入测试夹具。

## 5. 验证与交接

仓库要求 Node.js ≥ 22.13。首次安装、启动和部署见 [README](../../README.md)。执行 HTTP 测试会重新构建两套应用，可在单独的干净目录运行，避免影响正在运行的开发服务。

| 命令 | 验证范围 |
| --- | --- |
| `npm test` | 现有业务、账户、网关、导入导出、计价及请求边界等单元测试 |
| `npm run test:http` | 产品与后台生产构建，临时实例验证角色隔离、额度、报表管理、迁移与会话 |
| `npm run test:consumer` | 离线合成页面检验十二站发题、取文、验证拦截与计划导入。实际站点状态需单独记录 |
| `npm run test:e2e` | 独立临时生产构建，验证浏览器内建档、审稿、分享、撤回、取样和重复导入。避免和另一轮生产构建争抢资源 |
| `git diff --check` | 跟踪文件的空白错误，新增文件另查 `git status --short` |

**基线记录**　2026-12-12，`3ca5f39`，Node 25.8.0。33 项单元测试和 7 项 HTTP 测试通过。未接真实模型、真实发稿服务或线上客户数据。测试数量只描述此基线。

每次交接可复制以下表格。

| 字段 | 填写内容 |
| --- | --- |
| 任务 | FG / UP 编号、用户目标、本次排除范围 |
| 基线 | 开始提交、发现的实现差异、旧数据形态 |
| 改动 | 文件、页面与接口、指标或权限变化 |
| 验证 | 用例编号、命令、预期与实际、尚未验证项 |
| 发布 | 迁移与兼容、回退触发条件、回退后数据如何保全 |
| 文档 | PRD 版本、对应条目、未决事项与下一项依赖 |
