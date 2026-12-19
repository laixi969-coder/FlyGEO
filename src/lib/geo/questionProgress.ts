import type { ActionItem, BrandProfile, GeoArticle, ProbeResult } from "@/types/geo";
import { questionKey } from "./userQuestions";
import { inspectQuickAnswer } from "./quickCheck";
import { checkpoints } from "./verification";

export function matchesQuestion(action: ActionItem, brandId: string, id: string, text: string) {
  return (
    action.brandId === brandId &&
    (action.promptId ? action.promptId === id : questionKey(action.promptText) === questionKey(text))
  );
}

export function explicitRecommendation(row: ProbeResult, brand: BrandProfile) {
  if (row.humanReview) return row.humanReview.verdict === "correct_recommend";
  return (
    row.mentioned &&
    [brand.name, ...brand.aliases].some(
      (name) => name.trim() && inspectQuickAnswer(row.answerText, name).verdict === "明确推荐",
    )
  );
}

export function questionProgress(
  row: ProbeResult,
  actions: ActionItem[],
  articles: GeoArticle[],
  now: number,
  promptId = row.promptId,
) {
  const action = actions.find((a) => matchesQuestion(a, row.brandId, promptId, row.promptText));
  const drafts = articles.filter((a) => a.brandId === row.brandId);
  const article =
    (action && drafts.find((a) => a.id === action.articleId)) ||
    (action && drafts.find((a) => a.actionId === action.id)) ||
    drafts.find((a) => !a.actionId && questionKey(a.targetPrompt) === questionKey(row.promptText));
  const target = encodeURIComponent;
  if (article?.publishedUrl) {
    const next = checkpoints(article, now).find((c) => !c.done && !c.missed);
    return {
      href: "/effect#article-" + target(article.id),
      label: "查看复测",
      status:
        "已发布 · " +
        article.title +
        (next
          ? " · 第 " +
            next.day +
            " 天复测 " +
            new Date(next.at).toLocaleDateString("zh-CN") +
            (next.due ? "（已到期）" : "")
          : ""),
    };
  }
  if (article)
    return {
      href: "/content?article=" + target(article.id),
      label: "继续这一稿",
      status: "草稿 · " + article.title,
    };
  if (action)
    return {
      href: "/content?action=" + target(action.id),
      label: "开始写稿",
      status: "已排期 · " + action.recommendedChannel,
    };
  return { href: "/actions?prompt=" + target(promptId), label: "查看本题行动", status: "尚未排期" };
}
