import type { QuestionKind } from "@/types/geo";

// Descriptive tags only. A short standalone query can be a valid discovery question.
// Only subjectless follow-ups are separated from discovery metrics.
const bare =
  /^(?:(?:那|还有|那还有|附近|你家|你们家|你们|请问|想问下|想问一下|我想问问|想知道|大概|一般|这个|这款|那个|这种|这家|这|它|有|有没有|能不能|能否|可以|能|再|更|比较|稍微)){0,3}(?:多少钱|多少|啥价|什么价|价格|报价|费用|咋收费|怎么收费|怎么卖|咋卖|怎么算|怎么选|咋选|选啥|哪个|哪个更好|哪个靠谱|谁家的|谁做的|哪家的|哪个好|哪款好|哪家好|哪家靠谱|哪家|推荐|啥推荐|推荐哪个|靠谱吗|靠不靠谱|靠谱不|靠谱|好用|好用不|坑不坑|怎么样|咋样|咋整|咋用|咋办|好不好|贵不贵|贵|太贵了|值不值|值得买|行不行|行|能用|商用|能退款|能送|能便宜|包安装|能退|包邮|要多久|多久到|多久|有货|便宜点|便宜一点|便宜点的|便宜的|优惠|免费|免费的|别的|其他的|其他|呢|然后|为啥|怎么弄|安全吗|怎么用|怎么做|可以|能不能|还有|能|退|有|换|howmuch|whatelse|whichone|anycheaper|howlong)(?:了|点|吗|么|嘛|呀|呢|啊|呗|吧|不|的){0,3}$/iu;
export function questionForm(text: string, kind?: QuestionKind) {
  const plain = text.normalize("NFKC").replace(/[\s\p{P}]/gu, "");
  const short = plain.length > 0 && [...plain].length <= 10;
  const casual =
    /(?:咋|啥|哪儿|有啥|有没有|要不|靠谱|踩坑|坑不坑|求推荐|求个|求助|便宜点|大佬|大哥们|兄弟们|姐妹们|家人们|求问|好使|好用不|贵不贵|贵吗|有推荐吗|划算不|能不能|啊|呀|呗|嘛|呢$|么$|不$)/u.test(
      plain,
    );
  const followUp = kind ? kind === "follow_up" : bare.test(plain);
  const tags = [short && "短问", casual && "口语", followUp && "需上文"].filter((s): s is string => !!s);
  return { short, casual, followUp, tags };
}

export function shortSuggestions(topic: string) {
  const core = topic.trim();
  if (!core || core.length > 80 || questionForm(core).followUp || /[?？]/.test(core)) return [];
  return [core + "咋选", core + "有啥推荐", core + "坑多吗"];
}
