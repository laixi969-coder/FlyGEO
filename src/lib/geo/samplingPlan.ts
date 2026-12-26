import { consumerPlatforms } from "./consumerEvidence";
import type { ConsumerPlatformId } from "@/types/geo";

export type SamplingTask = { platform: ConsumerPlatformId; question: string };

export function questionIssue(text: string, privateNames: string[] = []) {
  const normalized = text.normalize("NFKC");
  if (text !== text.trim() || text.length < 4 || text.length > 320 || /[\p{Cc}\p{Cf}]/u.test(normalized))
    return "请选择 4 至 320 字的单行原题。";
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
