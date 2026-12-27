const statusText = document.getElementById("status"),
  go = document.getElementById("go");
function action(label, fn) {
  go.hidden = false;
  go.textContent = label;
  go.onclick = async () => {
    go.disabled = true;
    try {
      await fn();
    } catch {
      failure();
    }
  };
}
function failure() {
  go.hidden = true;
  statusText.textContent = "页面或稿件已变更，请回到 FlyGEO 重新准备。";
}
async function run(tabId, func, ...args) {
  const [out] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return out.result;
}
async function source(tabId) {
  return run(
    tabId,
    (origin) => {
      if (location.origin !== origin || location.pathname.replace(/\/$/, "") !== "/media") return;
      const el = document.getElementById("flygeo-press-ready");
      return el ? JSON.parse(el.textContent) : null;
    },
    config.origin,
  );
}
async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const key = String(tab.id);
  if (new URL(tab.url).origin === config.origin) {
    const item = await source(tab.id);
    const target = item && Object.hasOwn(config.targets, item.site) && config.targets[item.site];
    if (!target) {
      statusText.textContent = "请在「媒体发稿」选择渠道和已审校稿件，点击「准备自动填稿」。";
      return;
    }
    statusText.textContent = target.name + " · " + item.title;
    action("打开官网，等待我登录", async () => {
      const to = await chrome.tabs.create({ url: target.url, active: false });
      await chrome.storage.session.set({
        [to.id]: { sourceId: tab.id, ticket: item.ticket, expires: Date.now() + 15 * 60000 },
      });
      await chrome.tabs.update(to.id, { active: true });
    });
    return;
  }
  const job = (await chrome.storage.session.get(key))[key];
  if (!job || job.expires < Date.now()) return failure();
  const item = await source(job.sourceId);
  if (!item || item.ticket !== job.ticket) return failure();
  const info = config.targets[item.site];
  if (!info.hosts.includes(new URL(tab.url).hostname)) {
    statusText.textContent = "请完成登录后在原标签页打开编辑器。";
    return;
  }
  statusText.textContent = info.name + " · " + item.title;
  action("确认填入空白编辑器", async () => {
    const current = await source(job.sourceId);
    if (
      job.expires < Date.now() ||
      !current ||
      current.ticket !== item.ticket ||
      current.title !== item.title ||
      current.body !== item.body ||
      current.site !== item.site
    )
      return failure();
    const result = await run(tab.id, fillArticle, {
      title: item.title,
      body: item.body,
      site: info.name,
      hosts: info.hosts,
    });
    statusText.textContent = result;
    go.hidden = true;
    if (result.includes("已填入")) await chrome.storage.session.remove(key);
  });
}
start().catch(failure);
