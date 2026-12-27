import { consumerPlatforms } from "./consumerEvidence";
import type { BrandProfile, ConsumerPlatformId } from "@/types/geo";

export type SamplingTask = { platform: ConsumerPlatformId; question: string };

export function questionIssue(text: string, privateNames: string[] = []) {
  const normalized = text.normalize("NFKC");
  if (
    text !== text.trim() ||
    (normalized.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2 ||
    text.length > 320 ||
    /[\p{Cc}\p{Cf}]/u.test(normalized)
  )
    return "请选择 至少含两个文字或数字且不超过 320 字的单行原题。";
  const plain = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{P}]+/gu, "");
  if (privateNames.some((name) => plain(name) && plain(normalized).includes(plain(name))))
    return "原题含品牌或客户信息，请选择不带名称的自然问题。";
  if (
    /@|https?:|www\.|\b[a-z\d-]+\.[a-z]{2,}\b|(?:\d[\s()-]*){7}|[密口]码|验证码|身份证|微信号|手机号|联系我|私钥|api[ _-]?key|token\s*[:=]|sk-\w{8}/i.test(
      normalized,
    )
  )
    return "原题可能含联系方式、网址或凭据，请换一道题。";
  return "";
}

// The local command only accepts one reviewed, identical question per group.
// No arbitrary URLs, headers, cookies, instructions or service credentials.
export function parsePlan(data: unknown): SamplingTask[] {
  if (
    !data ||
    typeof data !== "object" ||
    !("version" in data) ||
    data.version !== 1 ||
    !("tasks" in data) ||
    !Array.isArray(data.tasks) ||
    !data.tasks.length ||
    data.tasks.length > consumerPlatforms.length ||
    Object.keys(data).length !== 2
  )
    throw Error("请选择监测页导出的第 1 版官网计划。");
  const seen = new Set<string>();
  const tasks = data.tasks.map((row: unknown) => {
    if (
      !row ||
      typeof row !== "object" ||
      !("platform" in row) ||
      !("question" in row) ||
      typeof row.question !== "string" ||
      Object.keys(row).length !== 2
    )
      throw Error("计划只允许平台和原题。");
    const platform = consumerPlatforms.find((p) => p.id === row.platform)?.id;
    if (!platform || seen.has(platform)) throw Error("平台不支持或重复。");
    const issue = questionIssue(row.question);
    if (issue) throw Error(issue);
    seen.add(platform);
    return { platform, question: row.question };
  });
  if (tasks.some((t) => t.question !== tasks[0].question)) throw Error("同一计划只允许一道原题。");
  return tasks;
}

export function protectedNames(brand: BrandProfile, company?: string) {
  return [
    brand.name,
    ...brand.aliases,
    company,
    brand.archive?.legalEntity,
    ...(brand.archive?.people?.map((p) => p.name) ?? []),
    ...(brand.archive?.cases?.map((c) => c.client) ?? []),
    ...(brand.archive?.products?.map((p) => p.name) ?? []),
  ].filter((name): name is string => !!name?.trim());
}

export type DailyPlan = { version: 2; platforms: ConsumerPlatformId[]; questions: string[]; through: string };

// Daily plans share the same reviewed-question boundary as a one-off plan.
// The city and station belong to the operator's machine, never to the plan.
export function parseDailyPlan(input: unknown): DailyPlan {
  if (
    !input ||
    typeof input !== "object" ||
    !("version" in input) ||
    input.version !== 2 ||
    !("questions" in input) ||
    !Array.isArray(input.questions) ||
    !input.questions.length ||
    !("platforms" in input) ||
    !Array.isArray(input.platforms) ||
    !input.platforms.length ||
    input.platforms.length * input.questions.length > 2000 ||
    !("through" in input) ||
    typeof input.through !== "string" ||
    !/^20\d\d-\d\d-\d\d$/.test(input.through) ||
    !Number.isFinite(Date.parse(input.through)) ||
    new Date(input.through).toISOString().slice(0, 10) !== input.through ||
    Object.keys(input).length !== 4
  )
    throw Error("每日计划无效，请核对截止日、平台和题目，每日最多 2000 项。");
  const platforms = input.platforms;
  const questions = input.questions.map(
    (question) =>
      parsePlan({ version: 1, tasks: platforms.map((platform) => ({ platform, question })) })[0].question,
  );
  if (new Set(questions).size !== questions.length) throw Error("计划中有重复原题。");
  return { version: 2, platforms, questions, through: input.through };
}

export function validStation(station: unknown, city: unknown): station is string {
  return (
    typeof station === "string" &&
    /^[a-z][a-z0-9_-]{1,23}$/.test(station) &&
    typeof city === "string" &&
    /^[\p{L}· -]{2,32}$/u.test(city) &&
    city === city.trim() &&
    !/^(未|未知|不详|unknown|N.A|none|全国)/i.test(city)
  );
}
