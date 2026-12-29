"use strict";

let settingsOperations = Promise.resolve();

function enqueueSettings(operation) {
  const task = settingsOperations.then(operation);
  settingsOperations = task.catch(() => {});
  return task;
}

async function pageKey(tabId, url) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `page:${tabId}:${hash}`;
}

async function currentTask(tabId) {
  const { activeTask } = await chrome.storage.session.get("activeTask");
  if (!activeTask || (tabId !== undefined && activeTask.tabId !== tabId)) {
    return null;
  }

  const tab = await chrome.tabs.get(activeTask.tabId).catch(() => null);
  if (tab?.url && await pageKey(activeTask.tabId, tab.url) === activeTask.pageKey) {
    return activeTask;
  }

  await chrome.storage.session.remove("activeTask");
  return null;
}

async function pageSettings(tabId, message) {
  const key = await pageKey(tabId, message.url);
  const { activeTask, [key]: settings } = await chrome.storage.session.get(["activeTask", key]);

  if (message.type === "load-page-settings") {
    return { ok: true, settings: settings ?? null, taskId: activeTask?.pageKey === key ? activeTask.id : null };
  }
  if (message.type === "save-page-settings") {
    if (activeTask?.pageKey === key) {
      return { ok: false, error: "stopCurrentTask" };
    }
    await chrome.storage.session.set({ [key]: message.settings });
    return { ok: true };
  }

  if (await currentTask()) {
    return { ok: false, error: "taskAlreadyRunning" };
  }
  const tab = await chrome.tabs.get(tabId);
  if (tab.url !== message.url) {
    return { ok: false, error: "pageChanged" };
  }

  const task = { id: crypto.randomUUID(), tabId, pageKey: key };
  await chrome.storage.session.set({ activeTask: task, [key]: message.settings });
  return { ok: true, taskId: task.id };
}

async function reloadPage(tabId, message) {
  const key = await pageKey(tabId, message.url);
  const getTask = async () => {
    const task = await currentTask(tabId);
    return task?.pageKey === key && task.id === message.taskId ? task : null;
  };
  const settings = await enqueueSettings(async () => {
    if (!(await getTask())) {
      return null;
    }
    return (await chrome.storage.session.get(key))[key];
  });

  if (settings?.mode !== "refresh") {
    return { ok: false };
  }
  if (settings.hardRefresh) {
    const url = new URL(message.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, error: "hardRefreshUnsupported" };
    }
    await chrome.browsingData.removeCache({ origins: [url.origin] });
  }

  return enqueueSettings(async () => {
    if (!(await getTask())) {
      return { ok: false };
    }
    await chrome.tabs.reload(tabId, { bypassCache: settings.hardRefresh === true });
    return { ok: true };
  });
}

async function stopTask(tabId, taskId) {
  return enqueueSettings(async () => {
    const { activeTask } = await chrome.storage.session.get("activeTask");
    if (activeTask?.id === taskId && activeTask.tabId === tabId) {
      await chrome.tabs.sendMessage(tabId, { type: "task-stopped", taskId }, { frameId: 0 }).catch(() => {});
      await chrome.storage.session.remove("activeTask");
      setBadge(tabId, null);
    }
    return { ok: true };
  });
}

function badgeText(remainingMs) {
  if (remainingMs === null) {
    return "";
  }
  if (remainingMs > 0 && remainingMs < 100) {
    return `${remainingMs}ms`;
  }
  if (remainingMs <= 1000) {
    return String(Math.ceil(remainingMs / 10) / 100);
  }
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  if (remainingSeconds <= 9999) {
    return String(remainingSeconds);
  }
  const minutes = Math.ceil(remainingSeconds / 60);
  return minutes <= 999 ? `${minutes}m` : `${Math.ceil(remainingSeconds / 3600)}h`;
}

function setBadge(tabId, remainingMs) {
  chrome.action.setBadgeText({ tabId, text: badgeText(remainingMs) }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: "#2358b8" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) {
    return;
  }
  if (message.type === "stop-task" && sender.url === chrome.runtime.getURL("popup.html")) {
    if (!Number.isInteger(message.tabId) || typeof message.taskId !== "string") {
      reply({ ok: false });
      return;
    }
    stopTask(message.tabId, message.taskId).then(reply, () => reply({ ok: false }));
    return true;
  }

  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0) {
    return;
  }

  if (message.type === "state-changed" || message.type === "countdown-changed") {
    const { remainingMs } = message.type === "state-changed" ? message.state : message;
    if (remainingMs === null || (Number.isInteger(remainingMs) && remainingMs >= 0)) {
      setBadge(tabId, remainingMs);
    }
    return;
  }

  if (message.type === "reload-page") {
    reloadPage(tabId, message).then(reply, () => reply({ ok: false, error: "refreshFailed" }));
    return true;
  }
  if (!["load-page-settings", "save-page-settings", "start-page-task"].includes(message.type)) {
    return;
  }

  enqueueSettings(() => pageSettings(tabId, message)).then(reply, () => reply({ ok: false }));
  return true;
});

async function restoreRunningPage(tabId) {
  const task = await enqueueSettings(() => currentTask(tabId));
  if (!task) {
    return;
  }

  const response = await chrome.tabs.sendMessage(tabId, { type: "status" }, { frameId: 0 }).catch(() => null);
  if (response?.state) {
    setBadge(tabId, response.state.remainingMs);
  } else {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["localization.js", "content.js"] });
  }
}

chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status === "loading" || changes.discarded || changes.url) {
    setBadge(tabId, null);
  }
  if (changes.status === "complete") {
    restoreRunningPage(tabId).catch(() => {});
  } else if (changes.url) {
    enqueueSettings(() => currentTask(tabId)).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueueSettings(async () => {
    const { activeTask } = await chrome.storage.session.get("activeTask");
    if (activeTask?.tabId === tabId) {
      await chrome.storage.session.remove("activeTask");
    }
    const keys = Object.keys(await chrome.storage.session.get(null));
    const tabKeys = keys.filter((key) => key.startsWith(`page:${tabId}:`));
    if (tabKeys.length > 0) {
      await chrome.storage.session.remove(tabKeys);
    }
  }).catch(() => {});
});
