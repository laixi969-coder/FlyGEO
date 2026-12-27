// Runs only in the selected tab after a user gesture. Keep this function self-contained.
async function fillArticle({ title, body, hosts, site }) {
  if (location.protocol !== "https:" || location.port || !hosts.includes(location.hostname))
    return "页面域名不匹配，未填稿。";
  if (
    /\/(?:login|signin|register|auth|verify|captcha)(?:[/.]|$)/i.test(location.pathname) ||
    Array.from(document.querySelectorAll('input[type=password],iframe[title*="验证"]')).some((e) => e.offsetWidth)
  )
    return "请本人完成登录和验证，打开空白图文编辑器。";
  const visible = (e) =>
    e.offsetWidth > 0 &&
    e.offsetHeight > 0 &&
    getComputedStyle(e).visibility !== "hidden" &&
    !e.closest("[inert],[aria-hidden=true]") &&
    !e.disabled &&
    !e.readOnly;
  const unique = (arr) => (arr.length === 1 ? arr[0] : null);
  const heading = unique(
    [...document.querySelectorAll("input:not([type]),input[type=text],textarea,[contenteditable=true]")].filter(
      (e) =>
        visible(e) &&
        /标题|稿件名称|文章名称/.test(
          [
            e.getAttribute("placeholder"),
            e.getAttribute("data-placeholder"),
            e.getAttribute("aria-label"),
            e.name === "title" ? "标题" : "",
          ].join(" "),
        ),
    ),
  );
  const content = [...document.querySelectorAll("[contenteditable=true],textarea")].filter(
    (e) =>
      visible(e) &&
      e !== heading &&
      !e.closest("[role=search]") &&
      (e.isContentEditable
        ? e.offsetHeight >= 80 ||
          e.matches(
            ".ProseMirror,.public-DraftEditor-content,.ql-editor,.w-e-text,.edui-body-container,[data-slate-editor]",
          )
        : /正文|文章内容|稿件内容|content/i.test(e.placeholder + " " + e.name)),
  );
  for (const frame of document.querySelectorAll("iframe")) {
    if (
      !visible(frame) ||
      !frame.matches('iframe[id*="ueditor"],iframe[id*="content"],iframe[id*="editor"],iframe[title*="编辑"]')
    )
      continue;
    try {
      const b = frame.contentDocument?.body;
      if (b?.isContentEditable) content.push(b);
    } catch {}
  }
  const editor = unique(content);
  if (!heading || !editor || heading.contains(editor) || editor.contains(heading))
    return "没有唯一的标题和正文编辑器。请打开写文章页面，或使用 DOCX。";
  const value = (e) => (e.isContentEditable ? e.innerText : e.value);
  const empty = (e) =>
    !value(e).replace(/[\s\u200b]/g, "") && !e.querySelector("img,video,iframe,figure,table,audio");
  if (!empty(heading) || !empty(editor)) return "检测到现有内容，未覆盖草稿。";
  if (
    (heading.maxLength >= 0 && title.length > heading.maxLength) ||
    (editor.maxLength >= 0 && body.length > editor.maxLength)
  )
    return "稿件超过页面字数限制，未填入。";
  function insert(e, text) {
    if (!empty(e) || !e.isConnected) return false;
    e.focus();
    const doc = e.ownerDocument;
    if (e.isContentEditable) {
      const r = doc.createRange();
      r.selectNodeContents(e);
      const sel = doc.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      if (!doc.execCommand("insertText", false, text)) return false;
    } else {
      const proto = e.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(e, text);
      e.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  }
  const same = (e, s) => e.isConnected && value(e).replace(/\s/g, "") === s.replace(/\s/g, "");
  if (!insert(heading, title) || !same(heading, title) || !insert(editor, body))
    return "未能完整填稿，请核对标题和正文。";
  await new Promise((r) => setTimeout(r, 450));
  return same(heading, title) && same(editor, body)
    ? site + " · 标题和正文已填入。请核对排版、封面、声明和账号后自行确认。"
    : "编辑器改变了内容，请复核，未发布。";
}
