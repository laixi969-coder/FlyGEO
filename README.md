# FlyGEO — 本地可运行的多引擎 GEO 品牌曝光监测与优化平台

**FlyGEO** 是一套洁净室（Clean-room）原创实现的全栈 **GEO（Generative Engine Optimization，生成式引擎优化）** 工作台，围绕 **「雷达 → 解读 → 行动 → 效果 → 知识库」5 大闭环支柱** 与 **9 步标准 GEO 运营 SOP** 构建，支持本地开箱 Demo 预览，填入任意文字大模型 API Key 后即刻切换为真实在线多引擎探测与优化。

## 核心工作流与功能模块

### 1. 雷达（监测与题库）
- **品牌雷达总览（`/`）**：AI 可见度综合评分、品牌提及率、Top-3 推荐率与平均位次、正面口碑占比、各 AI 引擎横向对比与优先修复曝光缺口。
- **探测与监测题库（`/probes`）**：支持 **`头部 / 中部 / 长尾 / 品牌词`** 4 档分层题库与热度分、一键「AI 再起草一批」、**极速检测**（单主引擎快速摸底）与**全量并发探测**，支持点击查看 AI 原文、精准位次解析与引用源列表。

### 2. 解读（诊断与信源）
- **竞品声量格局（`/competitors`）**：实时计算我方与竞品在历史及最新实测中的推荐声量份额（SOV）及逐问句同屏攻防矩阵。
- **AI 信源图谱（`/sources`）**：自动归类各大 AI 引擎高频引用的域名（知乎/小红书/公众号/36氪/百科/Reddit/Medium 等），标出信源缺口并一键跳转铺稿。
- **全网口碑雷达（`/reputation`）**：监测 6 大社媒平台负面高风险讨论，一键生成口碑澄清对冲稿；内置 **企业微信 / 钉钉 / 飞书群机器人 Webhook** 风险告警推送。

### 3. 行动（优化排期与体检）
- **GEO 行动中心（`/actions`）**：自动诊断 AI 未提及或弱势引擎的问句，按引擎偏好信源推荐发布阵地，管理本月 3–5 项优先行动计划（`待处理 → 撰稿中 → 已发布 → 已验证收录`）。
- **稿件工坊与核对台（`/content`）**：强制派生自「品牌事实卡」与「品牌档案」，支持 6 大渠道格式、挂载 GEO Skill、核对台三栏自检（事实卡口径命中 / 品牌禁用表达拦截 / 广告法极限词提示）、自动生成 `FAQPage` JSON-LD Schema 与发布链接回填。
- **官网与抖音 AI 体检（`/audit`）**：支持真实抓取公网官网检测 `robots.txt` AI 爬虫放行、`/llms.txt`、JSON-LD、SSR 正文可读性与事实卡口径一致性，自动生成可部署的 `/llms.txt` 与 JSON-LD 修复代码；内置抖音主页 AI 可读性清零清单与简介模板。

### 4. 效果（闭环验证与月报）
- **效果验证与月度复盘（`/effect`）**：对每篇已回填链接的稿件**一键定向复测**目标问句，对比发稿前后排名并验证信源引用结论（`已被 AI 引用 / 排名提升 / 暂未收录`），内置 9 步 GEO 闭环导航。

### 5. 知识库（唯一权威口径与 Skill）
- **品牌事实卡 & 品牌档案 7 块（`/library`）**：管理 5 项权威事实卡（定义句、品牌优势、带出处与时间的关键数字、适合/不适合边界、禁用表达）+ 7 块结构化品牌档案（身份/产品服务/问答口径/核心人物/荣誉资质/客户案例/探测识别竞品），自动派生官网 **AI 数据单元**（JSON-LD & `llms.txt`）。
- **两步式品牌建档顾问（`/new-brand`）**：左侧深海蓝实时 `Brand profile` 预览 + 右侧「品牌资料顾问对话 / 表单直填」双模式，每项提供可核对依据。
- **GEO 技能库（`/skills`）**：内置 16 套专业 GEO Skill（9 大分类），支持新增与管理自定义 Skill。

## 14 家主流文字大模型与 AI 搜索引擎适配（同步 2026 模型）

- **国内 8 大引擎**：DeepSeek（`deepseek-chat` / `deepseek-reasoner`）、豆包火山方舟（`doubao-seed-2-0-pro`，支持手动输入 `ep-xxxx` Endpoint ID）、通义千问百炼（`qwen3-max`）、Kimi（`kimi-k2.5`）、腾讯元宝/混元（`hunyuan-turbos-latest`）、智谱 GLM（`glm-4.7`）、文心一言千帆（`ernie-4.5-turbo-128k`）、Ollama 本地模型
- **海外与聚合 6 大引擎**：ChatGPT（`gpt-5.4` / `gpt-5.4-mini` / `gpt-4o-search-preview`）、Google Gemini（`gemini-3.1-pro-preview` / `gemini-2.5-flash`）、Anthropic Claude（原生 `/v1/messages` · `claude-sonnet-4-6` / `claude-opus-4-6`）、Perplexity AI Search（`sonar-pro` 原生返回 `citations[]`）、xAI Grok（`grok-3`）、OpenRouter

## 本地运行与接入 API

```bash
npm install
npm run dev
```

访问 `http://localhost:3000`（默认本地 Demo 模式开箱即用）：
1. **界面配置**：点击右上角「文字大模型配置」，填入任意一家或多家的 API Key 并点击「测试连通」，即自动切换为真实在线模式（Key 仅存于本机浏览器）。
2. **环境变量配置**：复制 `.env.example` 为 `.env.local` 并填入对应 API Key，重启服务后界面会自动识别 `.env.local 已配置`。
