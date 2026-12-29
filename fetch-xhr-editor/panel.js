const { resolveLanguage, translate } = globalThis.requestEditorI18n;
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
const language = document.querySelector("#language");
const languageStatus = document.querySelector("#language-status");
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
let savedLanguage = "browser";
let locale = "en";

document.querySelector("#installed-version").dataset.i18nValue = installedVersion;

function renderMessage(element) {
  const { i18n: key, i18nValue: value } = element.dataset;
  element.textContent = key ? translate(locale, key, value) : "";
}

function setMessage(element, key, value = "") {
  element.dataset.i18n = key;
  element.dataset.i18nValue = value;
  renderMessage(element);
}

function showStatus(element, key = "", error = false, value) {
  setMessage(element, key, value);
  element.hidden = !key;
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
  setMessage(pendingLabel, "pendingCount", requests.size);
  requestList.disabled = requests.size < 2;
}

function renderRequest() {
  const request = requests.get(requestList.value);
  pendingRequests.hidden = !request;
  updateRequestCount();
  requestBody.value = request?.draft ?? "";
  showStatus(requestStatus, request?.errorKey, true);
  renderRequestActions();
}

function setPhase(value, messageKey, error = false, messageValue) {
  phase = value;
  endpoints.disabled = !settingsLoaded || phase !== "idle";
  startCapture.hidden = phase === "active" || phase === "stopping" || phase === "stop-failed";
  startCapture.disabled = endpoints.disabled;
  stopCapture.hidden = !startCapture.hidden;
  stopCapture.disabled = phase === "stopping";
  showStatus(captureStatus, messageKey, error, messageValue);
  renderRequestActions();
}

function clearRequests() {
  requests.clear();
  requestList.replaceChildren();
  renderRequest();
}

function endCapture(messageKey, error = false, messageValue) {
  const connection = port;
  port = null;
  connection?.disconnect();
  clearRequests();
  setPhase("idle", messageKey, error, messageValue);
}

function sendToBackground(message) {
  try {
    port.postMessage(message);
  } catch {
    endCapture("backgroundDisconnected", true);
  }
}

function receiveMessage(message) {
  switch (message.type) {
    case "idle":
      endCapture(message.messageKey, message.error, message.messageValue);
      break;
    case "active": {
      const connection = port;
      const rules = message.endpoints.join("\n");
      endpoints.value = rules;
      setPhase("active", "captureActive");
      chrome.storage.local.set({ endpointRules: rules }).catch(() => {
        if (phase === "active" && port === connection) {
          showStatus(captureStatus, "endpointsSaveFailed", true);
        }
      });
      break;
    }
    case "paused": {
      const { requestId, endpoint, method, body } = message;
      const original = body.replace(/\r\n?/g, "\n");
      const option = new Option(method + " " + endpoint, requestId);
      requests.set(requestId, { original, draft: original, option, sending: false, errorKey: "" });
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
      showStatus(captureStatus, message.expired ? "requestExpired" : "requestContinued", message.expired);
      break;
    }
    case "send-failed": {
      const request = requests.get(message.requestId);
      if (request) {
        request.sending = false;
        request.errorKey = message.messageKey;
        if (requestList.value === message.requestId) {
          showStatus(requestStatus, request.errorKey, true);
          renderRequestActions();
        }
      }
      break;
    }
    case "stop-failed":
      if (message.released) {
        clearRequests();
      }
      setPhase("stop-failed", message.messageKey, true);
      break;
  }
}

captureForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (phase !== "idle" || !settingsLoaded) {
    return;
  }
  const rules = endpoints.value;
  setPhase("starting", "captureStarting");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id) || tab.id < 0) {
      endCapture("noTab", true);
      return;
    }
    const connection = chrome.runtime.connect({ name: "request-editor" });
    port = connection;
    connection.onMessage.addListener(receiveMessage);
    connection.onDisconnect.addListener(() => {
      if (port === connection) {
        port = null;
        endCapture("backgroundDisconnected", true);
      }
    });
    sendToBackground({ type: "start", tabId: tab.id, rules });
  } catch {
    endCapture("openCaptureFailed", true);
  }
});

stopCapture.addEventListener("click", () => {
  setPhase("stopping", "captureStopping");
  sendToBackground({ type: "stop" });
});

requestList.addEventListener("change", renderRequest);
requestBody.addEventListener("input", () => {
  const request = requests.get(requestList.value);
  request.draft = requestBody.value;
  request.errorKey = "";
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
  request.errorKey = "";
  showStatus(requestStatus, "requestResuming");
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

function applyLanguage(preference) {
  language.value = preference === "zh-CN" || preference === "en" ? preference : "browser";
  locale = resolveLanguage(language.value);
  document.documentElement.lang = locale;
  document.querySelectorAll("[data-i18n]").forEach(renderMessage);
  for (const element of document.querySelectorAll("[data-i18n-title]")) {
    element.title = translate(locale, element.dataset.i18nTitle);
  }
  for (const element of document.querySelectorAll("[data-i18n-label]")) {
    element.setAttribute("aria-label", translate(locale, element.dataset.i18nLabel));
  }
}

async function loadSettings() {
  applyTheme(savedTheme);
  applyLanguage(savedLanguage);
  try {
    const config = await chrome.storage.local.get(["endpointRules", "panelTheme", "panelLanguage"]);
    if (typeof config.endpointRules === "string") {
      endpoints.value = config.endpointRules;
    }
    if (["system", "light", "dark"].includes(config.panelTheme)) {
      savedTheme = config.panelTheme;
    }
    applyTheme(savedTheme);
    applyLanguage(config.panelLanguage);
    savedLanguage = language.value;
  } catch {
    showStatus(captureStatus, "endpointsReadFailed", true);
    showStatus(themeStatus, "themeReadFailed", true);
    showStatus(languageStatus, "languageReadFailed", true);
  } finally {
    settingsLoaded = true;
    theme.disabled = false;
    language.disabled = false;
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
    showStatus(themeStatus, "themeSaveFailed", true);
  } finally {
    theme.disabled = false;
  }
});

language.addEventListener("change", async () => {
  const value = language.value;
  language.disabled = true;
  showStatus(languageStatus);
  applyLanguage(value);
  try {
    await chrome.storage.local.set({ panelLanguage: value });
    savedLanguage = value;
  } catch {
    applyLanguage(savedLanguage);
    showStatus(languageStatus, "languageSaveFailed", true);
  } finally {
    language.disabled = false;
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
  showStatus(updateStatus, "updateChecking");
  try {
    const response = await fetch(remoteManifest, {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404) {
      showStatus(updateStatus, "updateMissing");
      return;
    }
    if (!response.ok) {
      throw new Error("Unable to retrieve the remote manifest");
    }
    const { version } = await response.json();
    const comparison = compareVersions(version, installedVersion);
    if (comparison > 0) {
      showStatus(updateStatus, "updateFound", false, version);
    } else if (comparison < 0) {
      showStatus(updateStatus, "updateLocalNewer", false, version);
    } else {
      showStatus(updateStatus, "updateCurrent");
    }
  } catch {
    showStatus(updateStatus, "updateFailed", true);
  } finally {
    checkUpdate.disabled = false;
  }
});

void loadSettings();
