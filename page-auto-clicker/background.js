"use strict";

const tabOperations = new Map();

function enqueueSettings(tabId, operation) {
  const task = (tabOperations.get(tabId) ?? Promise.resolve()).then(operation);
  const settled = task.catch(() => {});
  tabOperations.set(tabId, settled);
  settled.then(() => {
    if (tabOperations.get(tabId) === settled) {
      tabOperations.delete(tabId);
    }
  });
  return task;
}

async function pageKey(tabId, url) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `page:${tabId}:${hash}`;
}

async function loadSettings(tabId, url) {
  const key = await pageKey(tabId, url);
  return (await chrome.storage.session.get(key))[key] ?? null;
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
  const tabId = sender.tab?.id;
  if (sender.id !== chrome.runtime.id || tabId === undefined || sender.frameId !== 0) {
    return;
  }

  if (message.type === "state-changed" || message.type === "countdown-changed") {
    const { remainingMs } = message.type === "state-changed" ? message.state : message;
    if (remainingMs === null || (Number.isInteger(remainingMs) && remainingMs >= 0)) {
      setBadge(tabId, remainingMs);
    }
    return;
  }

  if (message.type !== "load-page-settings" && message.type !== "save-page-settings") {
    return;
  }

  enqueueSettings(tabId, async () => {
    if (message.type === "load-page-settings") {
      return { ok: true, settings: await loadSettings(tabId, message.url) };
    }
    const key = await pageKey(tabId, message.url);
    await chrome.storage.session.set({ [key]: message.settings });
    return { ok: true };
  }).then(reply, () => reply({ ok: false }));
  return true;
});

async function restoreRunningPage(tabId, url) {
  const settings = await enqueueSettings(tabId, () => loadSettings(tabId, url));
  if (!settings?.running) {
    return;
  }

  const response = await chrome.tabs.sendMessage(tabId, { type: "status" }, { frameId: 0 }).catch(() => null);
  if (response?.state) {
    setBadge(tabId, response.state.remainingMs);
  } else {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  }
}

chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.status === "loading" || changes.discarded) {
    setBadge(tabId, null);
  }
  if (changes.status === "complete" && tab.url) {
    restoreRunningPage(tabId, tab.url).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueueSettings(tabId, async () => {
    const keys = Object.keys(await chrome.storage.session.get(null));
    const tabKeys = keys.filter((key) => key.startsWith(`page:${tabId}:`));
    if (tabKeys.length > 0) {
      await chrome.storage.session.remove(tabKeys);
    }
  }).catch(() => {});
});
