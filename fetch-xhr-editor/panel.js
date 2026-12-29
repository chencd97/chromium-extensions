const captureForm = document.querySelector("#capture-form");
const endpoints = document.querySelector("#endpoints");
const startCapture = document.querySelector("#start-capture");
const stopCapture = document.querySelector("#stop-capture");
const captureStatus = document.querySelector("#capture-status");
const pendingRequests = document.querySelector("#pending-requests");
const pendingLabel = document.querySelector("#pending-label");
const requestList = document.querySelector("#request-list");
const requestBody = document.querySelector("#request-body");
const sendOriginal = document.querySelector("#send-original");
const sendEdited = document.querySelector("#send-edited");
const requestStatus = document.querySelector("#request-status");
const settings = document.querySelector("#settings");
const theme = document.querySelector("#theme");
const themeStatus = document.querySelector("#theme-status");
const checkUpdate = document.querySelector("#check-update");
const updateStatus = document.querySelector("#update-status");

const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const installedVersion = chrome.runtime.getManifest().version;
const remoteManifest = "https://raw.githubusercontent.com/chencd97/chromium-extensions/main/fetch-xhr-editor/manifest.json";
const requests = new Map();
let port = null;
let phase = "idle";
let settingsLoaded = false;
let savedTheme = "system";

document.querySelector("#installed-version").textContent = "版本 " + installedVersion;

function showStatus(element, message = "", error = false) {
  element.textContent = message;
  element.hidden = !message;
  element.dataset.error = String(error);
}

function renderRequestActions() {
  const request = requests.get(requestList.value);
  const canSend = phase === "active" && request && !request.sending;
  requestBody.readOnly = !canSend;
  sendOriginal.disabled = !canSend;
  sendEdited.disabled = !canSend || request.draft === request.original;
}

function updateRequestCount() {
  pendingLabel.textContent = "待处理请求（" + requests.size + "）";
  requestList.disabled = requests.size < 2;
}

function renderRequest() {
  const request = requests.get(requestList.value);
  pendingRequests.hidden = !request;
  updateRequestCount();
  requestBody.value = request?.draft ?? "";
  showStatus(requestStatus, request?.error, true);
  renderRequestActions();
}

function setPhase(value, message, error = false) {
  phase = value;
  endpoints.disabled = !settingsLoaded || phase !== "idle";
  startCapture.hidden = phase === "active" || phase === "stopping" || phase === "stop-failed";
  startCapture.disabled = endpoints.disabled;
  stopCapture.hidden = !startCapture.hidden;
  stopCapture.disabled = phase === "stopping";
  showStatus(captureStatus, message, error);
  renderRequestActions();
}

function clearRequests() {
  requests.clear();
  requestList.replaceChildren();
  renderRequest();
}

function endCapture(message, error = false) {
  const connection = port;
  port = null;
  connection?.disconnect();
  clearRequests();
  setPhase("idle", message, error);
}

function sendToBackground(message) {
  try {
    port.postMessage(message);
  } catch {
    endCapture("与后台的连接已断开，请重新开始拦截。", true);
  }
}

function receiveMessage(message) {
  switch (message.type) {
    case "idle":
      endCapture(message.message, message.error);
      break;
    case "active": {
      const connection = port;
      const rules = message.endpoints.join("\n");
      endpoints.value = rules;
      setPhase("active", "正在拦截启动时选中的标签页。");
      chrome.storage.local.set({ endpointRules: rules }).catch(() => {
        if (phase === "active" && port === connection) {
          showStatus(captureStatus, "正在拦截。接口地址保存失败。", true);
        }
      });
      break;
    }
    case "paused": {
      const { requestId, endpoint, method, body } = message;
      const original = body.replace(/\r\n?/g, "\n");
      const option = new Option(method + " " + endpoint, requestId);
      requests.set(requestId, { original, draft: original, option, sending: false, error: "" });
      requestList.append(option);
      if (requests.size === 1) {
        renderRequest();
      } else {
        updateRequestCount();
      }
      break;
    }
    case "finished": {
      const request = requests.get(message.requestId);
      if (!request) {
        break;
      }
      const wasSelected = requestList.value === message.requestId;
      requests.delete(message.requestId);
      request.option.remove();
      if (wasSelected) {
        renderRequest();
      } else {
        updateRequestCount();
      }
      if (message.message) {
        showStatus(captureStatus, message.message, true);
      } else {
        showStatus(captureStatus, "请求已继续发送。");
      }
      break;
    }
    case "send-failed": {
      const request = requests.get(message.requestId);
      if (request) {
        request.sending = false;
        request.error = message.message;
        if (requestList.value === message.requestId) {
          showStatus(requestStatus, request.error, true);
          renderRequestActions();
        }
      }
      break;
    }
    case "stop-failed":
      if (message.released) {
        clearRequests();
      }
      setPhase("stop-failed", message.message, true);
      break;
  }
}

captureForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (phase !== "idle" || !settingsLoaded) {
    return;
  }
  const rules = endpoints.value;
  setPhase("starting", "正在连接当前标签页……");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id) || tab.id < 0) {
      endCapture("没有可拦截的标签页。", true);
      return;
    }
    const connection = chrome.runtime.connect({ name: "request-editor" });
    port = connection;
    connection.onMessage.addListener(receiveMessage);
    connection.onDisconnect.addListener(() => {
      if (port === connection) {
        port = null;
        endCapture("与后台的连接已断开，请重新开始拦截。", true);
      }
    });
    sendToBackground({ type: "start", tabId: tab.id, rules });
  } catch {
    endCapture("无法打开请求拦截会话，请重试。", true);
  }
});

stopCapture.addEventListener("click", () => {
  setPhase("stopping", "正在停止拦截……");
  sendToBackground({ type: "stop" });
});

requestList.addEventListener("change", renderRequest);
requestBody.addEventListener("input", () => {
  const request = requests.get(requestList.value);
  request.draft = requestBody.value;
  request.error = "";
  showStatus(requestStatus);
  renderRequestActions();
});

function resumeRequest(edited) {
  const requestId = requestList.value;
  const request = requests.get(requestId);
  if (!request || request.sending || phase !== "active") {
    return;
  }
  request.sending = true;
  request.error = "";
  showStatus(requestStatus, "正在继续请求……");
  renderRequestActions();
  sendToBackground({ type: "resume", requestId, body: edited ? request.draft : null });
}

sendOriginal.addEventListener("click", () => resumeRequest(false));
sendEdited.addEventListener("click", () => resumeRequest(true));

function applyTheme(value) {
  theme.value = value;
  const dark = value === "dark" || (value === "system" && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

async function loadSettings() {
  applyTheme(savedTheme);
  try {
    const config = await chrome.storage.local.get(["endpointRules", "panelTheme"]);
    if (typeof config.endpointRules === "string") {
      endpoints.value = config.endpointRules;
    }
    if (["system", "light", "dark"].includes(config.panelTheme)) {
      savedTheme = config.panelTheme;
    }
    applyTheme(savedTheme);
  } catch {
    showStatus(captureStatus, "无法读取已保存的接口地址。", true);
    showStatus(themeStatus, "无法读取已保存的主题。", true);
  } finally {
    settingsLoaded = true;
    theme.disabled = false;
    endpoints.disabled = false;
    startCapture.disabled = false;
  }
}

document.querySelector("#open-settings").addEventListener("click", () => settings.showModal());
systemTheme.addEventListener("change", () => applyTheme(theme.value));

theme.addEventListener("change", async () => {
  const value = theme.value;
  theme.disabled = true;
  showStatus(themeStatus);
  applyTheme(value);
  try {
    await chrome.storage.local.set({ panelTheme: value });
    savedTheme = value;
  } catch {
    applyTheme(savedTheme);
    showStatus(themeStatus, "主题保存失败，请重试。", true);
  } finally {
    theme.disabled = false;
  }
});

function versionParts(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(version)) {
    throw new Error("Invalid extension version");
  }
  const parts = version.split(".").map(Number);
  if (parts.some((part) => part > 65535) || parts.every((part) => part === 0)) {
    throw new Error("Invalid extension version");
  }
  return parts;
}

function compareVersions(first, second) {
  const a = versionParts(first);
  const b = versionParts(second);
  for (let index = 0; index < 4; index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) {
      return Math.sign(difference);
    }
  }
  return 0;
}

checkUpdate.addEventListener("click", async () => {
  checkUpdate.disabled = true;
  showStatus(updateStatus, "正在检查版本……");
  try {
    const response = await fetch(remoteManifest, {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404) {
      showStatus(updateStatus, "GitHub main 分支尚无该插件的版本文件。");
      return;
    }
    if (!response.ok) {
      throw new Error("Unable to retrieve the remote manifest");
    }
    const { version } = await response.json();
    const comparison = compareVersions(version, installedVersion);
    if (comparison > 0) {
      showStatus(updateStatus, "发现新版本 " + version + "。");
    } else if (comparison < 0) {
      showStatus(updateStatus, "本地版本较新，GitHub 上为 " + version + "。");
    } else {
      showStatus(updateStatus, "当前已是最新版本。");
    }
  } catch {
    showStatus(updateStatus, "无法获取 GitHub 版本，请检查网络后重试。", true);
  } finally {
    checkUpdate.disabled = false;
  }
});

void loadSettings();
