const { resolveLanguage, translate } = globalThis.requestEditorI18n;
const captureForm = document.querySelector("#capture-form");
const endpoints = document.querySelector("#endpoints");
const interceptResponses = document.querySelector("#intercept-responses");
const startCapture = document.querySelector("#start-capture");
const stopCapture = document.querySelector("#stop-capture");
const captureStatus = document.querySelector("#capture-status");
const pendingRequests = document.querySelector("#pending-requests");
const pendingLabel = document.querySelector("#pending-label");
const pendingList = document.querySelector("#request-list");
const requestEditor = document.querySelector("#request-editor");
const queryEditor = document.querySelector("#query-editor");
const bodyEditor = document.querySelector("#body-editor");
const bodyUnavailable = document.querySelector("#body-unavailable");
const requestFields = {
  headers: document.querySelector("#request-headers"),
  query: document.querySelector("#request-query"),
  body: document.querySelector("#request-body"),
};
const sendOriginal = document.querySelector("#send-original");
const sendEdited = document.querySelector("#send-edited");
const responseEditor = document.querySelector("#response-editor");
const responseLabel = document.querySelector("#response-label");
const responseHeaders = document.querySelector("#response-headers");
const responseBodyEditor = document.querySelector("#response-body-editor");
const responseBody = document.querySelector("#response-body");
const responseBodyUnavailable = document.querySelector("#response-body-unavailable");
const releaseResponse = document.querySelector("#release-response");
const releaseEditedResponse = document.querySelector("#release-edited-response");
const errorResponseActions = document.querySelector("#error-response-actions");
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
const responseMessageChunkSize = 256 * 1024;
const pendingItems = new Map();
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

function renderPendingActions() {
  const item = pendingItems.get(pendingList.value);
  const canResume = phase === "active" && item && !item.sending && !item.reading;
  const canSendRequest = canResume && !item.response;
  const canReleaseResponse = canResume && item.response;
  const hasEdits = canResume && Object.keys(item.draft).some((field) => item.draft[field] !== item.original[field]);
  for (const input of Object.values(requestFields)) {
    input.readOnly = !canSendRequest;
  }
  responseHeaders.readOnly = !canReleaseResponse;
  responseBody.readOnly = !canReleaseResponse;
  sendOriginal.disabled = !canSendRequest;
  sendEdited.disabled = !canSendRequest || !hasEdits;
  releaseResponse.disabled = !canReleaseResponse;
  releaseEditedResponse.disabled = !canReleaseResponse || !hasEdits;
  errorResponseActions.disabled = !canReleaseResponse;
}

function updatePendingCount() {
  setMessage(pendingLabel, "pendingCount", pendingItems.size);
  pendingList.disabled = pendingItems.size < 2;
}

function renderPendingStatus(item) {
  if (item?.sending) {
    showStatus(requestStatus, item.response ? "responseResuming" : "requestResuming");
  } else if (item?.reading) {
    showStatus(requestStatus, "responseReading");
  } else {
    showStatus(requestStatus, item?.errorKey, true, item?.errorValue);
  }
}

function renderPendingItem() {
  const item = pendingItems.get(pendingList.value);
  const requestDraft = item?.response ? null : item?.draft;
  const responseDraft = item?.response ? item.draft : null;
  pendingRequests.hidden = !item;
  updatePendingCount();
  requestEditor.hidden = !requestDraft;
  queryEditor.hidden = !requestDraft || requestDraft.query === null;
  bodyEditor.hidden = !requestDraft || requestDraft.body === null;
  bodyUnavailable.hidden = !requestDraft || requestDraft.query !== null || requestDraft.body !== null;
  for (const [field, input] of Object.entries(requestFields)) {
    input.value = requestDraft?.[field] ?? "";
  }
  responseEditor.hidden = !responseDraft;
  if (responseDraft) {
    setMessage(responseLabel, "responseHeaders", item.statusCode);
  }
  responseHeaders.value = responseDraft?.headers ?? "";
  responseBodyEditor.hidden = !responseDraft || responseDraft.body === null;
  responseBodyUnavailable.hidden = !responseDraft || item.reading || responseDraft.body !== null;
  responseBody.value = responseDraft?.body ?? "";
  renderPendingStatus(item);
  renderPendingActions();
}

function setPhase(value, messageKey, error = false, messageValue) {
  phase = value;
  endpoints.disabled = !settingsLoaded || phase !== "idle";
  interceptResponses.disabled = endpoints.disabled;
  startCapture.hidden = phase === "active" || phase === "stopping" || phase === "stop-failed";
  startCapture.disabled = endpoints.disabled;
  stopCapture.hidden = !startCapture.hidden;
  stopCapture.disabled = phase === "stopping";
  showStatus(captureStatus, messageKey, error, messageValue);
  renderPendingActions();
}

function clearPendingItems() {
  pendingItems.clear();
  pendingList.replaceChildren();
  renderPendingItem();
}

function endCapture(messageKey, error = false, messageValue) {
  const connection = port;
  port = null;
  connection?.disconnect();
  clearPendingItems();
  setPhase("idle", messageKey, error, messageValue);
}

function sendToBackground(message) {
  try {
    port.postMessage(message);
    return true;
  } catch {
    endCapture("backgroundDisconnected", true);
    return false;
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
      const { itemId, endpoint, method, headers, query, body, responseStatusCode, reading } = message;
      const response = responseStatusCode !== undefined;
      const requestLabel = method + " " + endpoint;
      const label = response ? "HTTP " + responseStatusCode + " · " + requestLabel : requestLabel;
      const option = new Option(label, itemId);
      const original = { headers, body: typeof body === "string" ? body.replace(/\r\n?/g, "\n") : null };
      if (!response) {
        original.query = query;
      }
      const item = { option, response, original, draft: { ...original }, sending: false, errorKey: "" };
      if (response) {
        item.statusCode = responseStatusCode;
        item.reading = reading;
        if (reading) {
          item.bodyChunks = [];
        }
      }
      pendingItems.set(itemId, item);
      pendingList.append(option);
      if (pendingItems.size === 1) {
        renderPendingItem();
      } else {
        updatePendingCount();
      }
      break;
    }
    case "response-body-chunk": {
      const item = pendingItems.get(message.itemId);
      if (item?.reading) {
        item.bodyChunks.push(message.chunk);
      }
      break;
    }
    case "response-body": {
      const item = pendingItems.get(message.itemId);
      if (item?.reading) {
        let body = null;
        if (message.available) {
          try {
            body = item.bodyChunks.join("").replace(/\r\n?/g, "\n");
          } catch {
            // The original response is still available when a body exceeds the panel's capacity.
          }
        }
        item.original.body = body;
        item.draft.body = body;
        delete item.bodyChunks;
        item.reading = false;
        if (pendingList.value === message.itemId) {
          renderPendingItem();
        }
      }
      break;
    }
    case "finished": {
      const item = pendingItems.get(message.itemId);
      if (!item) {
        break;
      }
      const wasSelected = pendingList.value === message.itemId;
      pendingItems.delete(message.itemId);
      item.option.remove();
      if (wasSelected) {
        renderPendingItem();
      } else {
        updatePendingCount();
      }
      let successKey = item.response ? "responseContinued" : "requestContinued";
      if (message.errorResponseCode !== undefined) {
        successKey = "errorResponseSent";
      }
      showStatus(captureStatus, message.expired ? "requestExpired" : successKey, message.expired, message.errorResponseCode);
      break;
    }
    case "send-failed": {
      const item = pendingItems.get(message.itemId);
      if (item) {
        item.sending = false;
        item.errorKey = message.messageKey;
        item.errorValue = message.messageValue;
        if (pendingList.value === message.itemId) {
          renderPendingStatus(item);
          renderPendingActions();
        }
      }
      break;
    }
    case "stop-failed":
      if (message.released) {
        clearPendingItems();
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
    sendToBackground({ type: "start", tabId: tab.id, rules, interceptResponses: interceptResponses.checked });
  } catch {
    endCapture("openCaptureFailed", true);
  }
});

stopCapture.addEventListener("click", () => {
  setPhase("stopping", "captureStopping");
  sendToBackground({ type: "stop" });
});

pendingList.addEventListener("change", renderPendingItem);
for (const [field, input] of [...Object.entries(requestFields), ["headers", responseHeaders], ["body", responseBody]]) {
  input.addEventListener("input", () => {
    const item = pendingItems.get(pendingList.value);
    if (!item?.draft) {
      return;
    }
    item.draft[field] = input.value;
    item.errorKey = "";
    renderPendingStatus(item);
    renderPendingActions();
  });
}

function resumeItem(edited, errorResponseCode) {
  const itemId = pendingList.value;
  const item = pendingItems.get(itemId);
  if (!item || item.sending || item.reading || phase !== "active") {
    return;
  }
  let edits = null;
  if (edited && item.draft) {
    edits = Object.fromEntries(Object.entries(item.draft).filter(([field, value]) => value !== item.original[field]));
  }
  item.sending = true;
  item.errorKey = "";
  renderPendingStatus(item);
  renderPendingActions();
  if (item.response && typeof edits?.body === "string") {
    const body = edits.body;
    delete edits.body;
    edits.bodyChanged = true;
    for (let offset = 0; offset < body.length; offset += responseMessageChunkSize) {
      const chunk = body.slice(offset, offset + responseMessageChunkSize);
      if (!sendToBackground({ type: "response-edit-chunk", itemId, chunk })) {
        return;
      }
    }
  }
  sendToBackground({ type: "resume", itemId, edits, errorResponseCode });
}

sendOriginal.addEventListener("click", () => resumeItem(false));
sendEdited.addEventListener("click", () => resumeItem(true));
releaseResponse.addEventListener("click", () => resumeItem(false));
releaseEditedResponse.addEventListener("click", () => resumeItem(true));
for (const button of errorResponseActions.querySelectorAll("[data-error-response-code]")) {
  button.addEventListener("click", () => resumeItem(false, Number(button.dataset.errorResponseCode)));
}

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
    interceptResponses.disabled = false;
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
