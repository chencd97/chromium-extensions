"use strict";

const { resolveLanguage, translate } = globalThis.pageAutoClickerI18n;
const form = document.querySelector("#settings");
const fields = document.querySelector("#fields");
const coordinates = document.querySelector("#coordinates");
const refreshSettings = document.querySelector("#refresh-settings");
const clickSettings = document.querySelector("#click-settings");
const hardRefresh = document.querySelector("#hard-refresh");
const x = document.querySelector("#x");
const y = document.querySelector("#y");
const pick = document.querySelector("#pick");
const toggle = document.querySelector("#toggle");
const phase = document.querySelector("#phase");
const countdown = document.querySelector("#countdown");
const countdownLabel = document.querySelector("#countdown-label");
const remaining = document.querySelector("#remaining");
const feedback = document.querySelector("#feedback");
const sequence = document.querySelector("#sequence");
const targetsList = document.querySelector("#targets");
const repeatSettings = document.querySelector("#repeat-settings");
const repeatTitle = document.querySelector("#repeat-title");
const repeatTime = document.querySelector("#repeat-time");
const targetTemplate = document.querySelector("#target-template");
const durationTemplate = document.querySelector("#duration-template");
const presets = [1, 2, 5, 10, 15, 20, 30, 60];
const checkUpdate = document.querySelector("#check-update");
const updateStatus = document.querySelector("#update-status");
const settingsToggle = document.querySelector("#settings-toggle");
const settingsDialog = document.querySelector("#settings-dialog");
const themeFields = document.querySelector("#theme-fields");
const themeStatus = document.querySelector("#theme-status");
const languageFields = document.querySelector("#language-fields");
const languageStatus = document.querySelector("#language-status");
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const installedVersion = chrome.runtime.getManifest().version;
const remoteManifest = "https://raw.githubusercontent.com/chencd97/chromium-extensions/main/page-auto-clicker/manifest.json";

let tabId;
let state = {};
let draftTargets = { button: [], coordinate: [] };
let connected = false;
let connecting = false;
let pending = false;
let error = "";
let theme = "system";
let languagePreference = "browser";
let locale = resolveLanguage(languagePreference);

const refreshInput = mountDuration(document.querySelector("#refresh-interval"), "refresh-ms", "refreshInterval", 1000);
const repeatInput = mountDuration(document.querySelector("#repeat-interval"), "repeat-ms", "clickInterval", 1000);
document.querySelector("#installed-version").dataset.i18nValue = installedVersion;

function text(key, ...values) {
  return translate(locale, key, ...values);
}

function localize(root) {
  for (const element of root.querySelectorAll("[data-i18n], [data-i18n-label], [data-i18n-title]")) {
    const { i18n, i18nLabel, i18nTitle, i18nValue } = element.dataset;
    if (i18n) {
      element.textContent = text(i18n, i18nValue);
    }
    if (i18nLabel) {
      element.setAttribute("aria-label", text(i18nLabel, i18nValue));
    }
    if (i18nTitle) {
      element.title = text(i18nTitle, i18nValue);
    }
  }
}

function setMessage(element, key, value = "") {
  element.dataset.i18n = key;
  element.dataset.i18nValue = value;
  element.textContent = text(key, value);
}

function applyTheme() {
  const dark = theme === "dark" || (theme === "system" && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function selectTheme(value) {
  const choice = Array.from(themeFields.querySelectorAll("input")).find((input) => input.value === value)
    ?? themeFields.querySelector('[value="system"]');
  choice.checked = true;
  theme = choice.value;
  applyTheme();
}

function selectLanguage(value) {
  const choice = Array.from(languageFields.querySelectorAll("input")).find((input) => input.value === value)
    ?? languageFields.querySelector('[value="browser"]');
  choice.checked = true;
  languagePreference = choice.value;
  locale = resolveLanguage(languagePreference);
  document.documentElement.lang = locale;
  localize(document);

  for (const input of form.querySelectorAll(".interval-input input")) {
    showSeconds(input);
  }
  showWait(repeatTime, repeatInput);
  for (const row of targetsList.children) {
    const input = row.querySelector(".target-delay input");
    if (input) {
      showWait(row.querySelector(".step-wait"), input, "stepWaitSummary");
    }
  }
  render();
}

async function loadPreferences() {
  applyTheme();
  selectLanguage("browser");
  try {
    const { popupTheme, popupLanguage } = await chrome.storage.local.get(["popupTheme", "popupLanguage"]);
    selectTheme(popupTheme);
    selectLanguage(popupLanguage);
  } catch {
    setMessage(themeStatus, "themeReadFailed");
    setMessage(languageStatus, "languageReadFailed");
    themeStatus.hidden = false;
    languageStatus.hidden = false;
  } finally {
    themeFields.disabled = false;
    languageFields.disabled = false;
  }
}

function showSeconds(input) {
  const value = input.valueAsNumber;
  const equivalent = input.parentElement.querySelector("output");
  equivalent.value = Number.isFinite(value) ? text("seconds", value / 1000) : "";
}

function fillDuration(input, value) {
  input.value = value;
  input.setCustomValidity("");
  showSeconds(input);
}

function showWait(preview, input, message = "intervalSummary") {
  const ms = input.valueAsNumber;
  const formatted = Number.isFinite(ms) && input.validity.valid
    ? text(message, ms, ms / 1000)
    : text("invalidInterval");
  preview.textContent = formatted;
  preview.title = formatted;
}

function mountDuration(container, id, labelKey, value) {
  const fragment = durationTemplate.content.cloneNode(true);
  const input = fragment.querySelector("input");
  const labelElement = fragment.querySelector("label");
  const unit = fragment.querySelector(".interval-unit");
  const equivalent = fragment.querySelector("output");
  const buttons = fragment.querySelector(".presets");

  labelElement.dataset.i18n = labelKey;
  labelElement.htmlFor = id;
  labelElement.id = id + "-label";
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-labelledby", labelElement.id);
  input.id = id;
  unit.id = id + "-unit";
  equivalent.id = id + "-seconds";
  equivalent.htmlFor.add(id);
  input.setAttribute("aria-describedby", unit.id + " " + equivalent.id);
  input.addEventListener("input", () => showSeconds(input));

  for (const seconds of presets) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.dataset.i18n = "presetSeconds";
    button.dataset.i18nLabel = "setIntervalTo";
    button.dataset.i18nValue = seconds;
    button.addEventListener("click", () => {
      input.value = seconds * 1000;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    buttons.append(button);
  }

  localize(fragment);
  container.replaceChildren(fragment);
  fillDuration(input, value);
  return input;
}

function renderTargets() {
  const mode = form.elements.mode.value;
  const targets = draftTargets[mode] ?? [];
  const looping = targets.length > 1;
  sequence.hidden = targets.length === 0;
  if (state.taskId || looping !== (repeatSettings.dataset.loop === "true")) {
    repeatSettings.open = !state.taskId && !looping;
  }
  repeatSettings.dataset.loop = String(looping);
  setMessage(repeatTitle, looping ? "repeatFromFirst" : "clickInterval");
  setMessage(repeatInput.labels[0], looping ? "repeatDelay" : "clickInterval");
  showWait(repeatTime, repeatInput);

  const rows = document.createDocumentFragment();
  for (const [index, target] of targets.entries()) {
    const row = targetTemplate.content.cloneNode(true);
    const name = mode === "button" ? target.label : "X " + target.x + " · Y " + target.y;
    const nameElement = row.querySelector(".target-name");
    const position = index + 1;
    row.querySelector(".step-marker").textContent = position;
    nameElement.textContent = name;
    nameElement.title = name;
    if (mode === "button" && target.id === "saved-button") {
      nameElement.dataset.i18n = "savedButton";
      nameElement.dataset.i18nTitle = "savedButton";
    }
    const up = row.querySelector(".move-up");
    const down = row.querySelector(".move-down");
    const remove = row.querySelector(".remove-target");
    const last = index === targets.length - 1;

    up.disabled = index === 0;
    down.disabled = last;
    up.dataset.i18nValue = position;
    down.dataset.i18nValue = position;
    remove.dataset.i18nValue = position;
    up.addEventListener("click", () => editTargets(index, -1));
    down.addEventListener("click", () => editTargets(index, 1));
    remove.addEventListener("click", () => editTargets(index, 0));
    localize(row);

    if (last) {
      const details = row.querySelector("details");
      const item = document.createElement("div");
      item.className = "sequence-details sequence-summary";
      item.append(...details.querySelector("summary").children);
      details.replaceWith(item);
    } else {
      const input = mountDuration(row.querySelector(".target-delay"), "wait-" + index, "afterClickDelay", target.waitMs);
      const preview = row.querySelector(".step-wait");
      row.querySelector(".step-transition").hidden = false;
      showWait(preview, input, "stepWaitSummary");
      input.addEventListener("input", () => {
        target.waitMs = input.valueAsNumber;
        showWait(preview, input, "stepWaitSummary");
      });
    }
    rows.append(row);
  }
  targetsList.replaceChildren(rows);
}

function renderCountdown() {
  const previousRow = targetsList.querySelector(".clicked-step");
  const clickedRow = state.taskId ? (targetsList.children[state.clickedTargetIndex] ?? null) : null;
  const waitingToRepeat = targetsList.children.length > 1
    && clickedRow === targetsList.lastElementChild
    && state.nextTargetIndex === 0;
  repeatSettings.classList.toggle("waiting-to-repeat", waitingToRepeat);
  if (previousRow !== clickedRow) {
    previousRow?.classList.remove("clicked-step");
    clickedRow?.classList.add("clicked-step");
  }

  countdown.hidden = !state.taskId;
  if (countdown.hidden) {
    return;
  }
  const { mode, targets } = state.settings;
  if (mode === "refresh") {
    countdownLabel.textContent = text(state.remainingMs === null ? "waitingForPage" : "untilRefresh");
  } else {
    countdownLabel.textContent = targets[mode].length > 1
      ? text("untilStep", state.nextTargetIndex + 1)
      : text("untilClick");
  }
  remaining.textContent = state.remainingMs === null ? "" : text("seconds", state.remainingMs / 1000);
}

function render() {
  const mode = form.elements.mode.value;
  const useCoordinates = mode === "coordinate";
  const useRefresh = mode === "refresh";
  const { taskId, picking } = state;
  const ready = connected && !state.loading;
  const notice = state.settings?.mode === mode ? state.notice : "";

  fields.disabled = !ready || pending || Boolean(taskId) || picking;
  refreshSettings.hidden = refreshSettings.disabled = !useRefresh;
  clickSettings.hidden = clickSettings.disabled = useRefresh;
  coordinates.hidden = coordinates.disabled = !useCoordinates;
  pick.textContent = text(useCoordinates ? "pickCoordinates" : "pickButton");

  toggle.disabled = pending || (!taskId && (!ready || (!picking && mode === "button" && !draftTargets.button.length)));
  toggle.textContent = text(taskId ? "stopTask" : picking ? "cancelPick" : useRefresh ? "startRefresh" : "startClick");
  renderCountdown();

  phase.dataset.phase = taskId ? "running" : picking ? "picking" : "idle";
  if (!ready && !taskId) {
    phase.textContent = text(error ? "disconnected" : "connecting");
  } else {
    phase.textContent = text(taskId ? "running" : picking ? "picking" : "stopped");
  }

  feedback.dataset.error = String(Boolean(error));
  if (error || notice) {
    feedback.textContent = text(error || notice);
  } else if (picking) {
    feedback.textContent = text("pickInstruction");
  } else if (ready && mode === "button" && draftTargets.button.length === 0) {
    feedback.textContent = text("pickFirst");
  } else {
    feedback.textContent = "";
  }
}

function fillForm() {
  const settings = state.settings;
  form.elements.mode.value = settings.mode;
  fillDuration(repeatInput, settings.repeatMs);
  fillDuration(refreshInput, settings.refreshMs);
  hardRefresh.checked = settings.hardRefresh;
  draftTargets = structuredClone(settings.targets);
  renderTargets();
}

function applyState(nextState, fill = false) {
  const newPage = state.pageId !== nextState.pageId || state.loading;
  const finishedPicking = state.picking && !nextState.picking;
  state = nextState;
  if (!state.loading && state.settings && (fill || newPage || finishedPicking)) {
    if (newPage) {
      x.value = y.value = "";
    }
    fillForm();
  }
}

function send(message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

async function connect() {
  if (connecting) {
    return;
  }
  connecting = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) {
      throw new Error("No active tab");
    }

    tabId = tab.id;
    let response;
    try {
      response = await send({ type: "status" });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["localization.js", "content.js"] });
      response = await send({ type: "status" });
    }

    applyState(response.state);
    error = "";
    connected = true;
  } catch {
    connected = false;
    error = "pageUnavailable";
  } finally {
    connecting = false;
    render();
  }
}

async function command(type, settings = {}) {
  if (pending || (!connected && type !== "stop")) {
    return;
  }
  error = "";
  pending = true;
  render();
  try {
    if (type === "stop") {
      const taskId = state.taskId;
      const reply = await chrome.runtime.sendMessage({ type: "stop-task", tabId, taskId });
      if (!reply?.ok) {
        error = "stopFailed";
      } else if (state.taskId === taskId) {
        state.taskId = null;
        state.notice = "";
      }
      return;
    }

    const response = await send({ type, pageId: state.pageId, ...settings });
    error = response.error;
    applyState(response.state, !error);
    if (!error && settings.point) {
      x.value = y.value = "";
    }
    if (!error && type === "pick") {
      window.close();
    }
    return !error;
  } catch {
    connected = false;
    error = "pageDisconnected";
  } finally {
    pending = false;
    render();
  }
}

function reportInputValidity(input, key) {
  input.setCustomValidity("");
  if (!input.validity.valid) {
    input.setCustomValidity(text(key, input.min, input.max));
  }
  return input.reportValidity();
}

function readClickSettings(removingIndex = -1) {
  const mode = form.elements.mode.value;
  const removedInput = targetsList.children[removingIndex]?.querySelector("input");
  const invalid = [repeatInput, ...targetsList.querySelectorAll("input")]
    .find((input) => input !== removedInput && !input.validity.valid);
  if (invalid) {
    invalid.closest("details").open = true;
    reportInputValidity(invalid, "durationValidation");
    return null;
  }
  return {
    mode,
    repeatMs: repeatInput.valueAsNumber,
    targets: [...draftTargets[mode]],
  };
}

async function editTargets(index, offset) {
  const settings = readClickSettings(offset === 0 ? index : -1);
  if (!settings) {
    return;
  }
  const [target] = settings.targets.splice(index, 1);
  if (offset) {
    settings.targets.splice(index + offset, 0, target);
  }
  if (await command("save", settings)) {
    const nextIndex = offset ? index + offset : Math.min(index, settings.targets.length - 1);
    const row = targetsList.children[nextIndex];
    const selector = offset < 0 ? ".move-up" : offset > 0 ? ".move-down" : ".remove-target";
    const action = row?.querySelector(selector + ":enabled") ?? row?.querySelector("button:enabled");
    (action ?? pick).focus();
  }
}

function readPoint() {
  if (x.value === "" || y.value === "") {
    error = "missingCoordinates";
    render();
    return null;
  }
  if (!reportInputValidity(x, "coordinateValidation") || !reportInputValidity(y, "coordinateValidation")) {
    return null;
  }
  return { x: x.valueAsNumber, y: y.valueAsNumber };
}

form.addEventListener("input", (event) => {
  if (event.target.type === "number") {
    event.target.setCustomValidity("");
  }
}, true);

form.addEventListener("input", (event) => {
  error = "";
  if (event.target.name === "mode") {
    renderTargets();
  }
  render();
});

repeatInput.addEventListener("input", () => showWait(repeatTime, repeatInput));

pick.addEventListener("click", () => {
  const settings = readClickSettings();
  if (settings) {
    command("pick", { ...settings, pickerLanguage: locale });
  }
});

document.querySelector("#add-coordinate").addEventListener("click", () => {
  const settings = readClickSettings();
  const point = settings && readPoint();
  if (point) {
    command("save", { ...settings, point });
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();

  if (state.taskId || state.picking) {
    command(state.taskId ? "stop" : "cancel-pick");
    return;
  }

  if (form.elements.mode.value === "refresh") {
    if (reportInputValidity(refreshInput, "durationValidation")) {
      command("start", { mode: "refresh", refreshMs: refreshInput.valueAsNumber, hardRefresh: hardRefresh.checked });
    }
    return;
  }

  const settings = readClickSettings();
  if (settings) {
    if (settings.mode === "coordinate" && (x.value !== "" || y.value !== "")) {
      settings.point = readPoint();
      if (!settings.point) {
        return;
      }
    }
    command("start", settings);
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== tabId || sender.frameId !== 0) {
    return;
  }
  if (message.type === "state-changed") {
    applyState(message.state);
    if (!connected && !state.loading) {
      connected = true;
      error = "";
    }
    render();
  } else if (message.type === "countdown-changed" && state.taskId && state.pageId === message.pageId) {
    const noticeChanged = state.notice !== message.notice;
    state.remainingMs = message.remainingMs;
    state.nextTargetIndex = message.nextTargetIndex;
    state.clickedTargetIndex = message.clickedTargetIndex;
    state.notice = message.notice;
    if (noticeChanged) {
      render();
    } else {
      renderCountdown();
    }
  }
});

chrome.tabs.onUpdated.addListener((changedTabId, changes) => {
  if (changedTabId === tabId && changes.status === "complete" && !pending) {
    connect();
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
  updateStatus.hidden = false;
  setMessage(updateStatus, "updateChecking");
  try {
    const response = await fetch(remoteManifest, {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error("Unable to retrieve the remote manifest");
    }

    const { version } = await response.json();
    const comparison = compareVersions(version, installedVersion);
    if (comparison > 0) {
      setMessage(updateStatus, "updateFound", version);
    } else if (comparison === 0) {
      setMessage(updateStatus, "updateCurrent");
    } else {
      setMessage(updateStatus, "updateLocalNewer", version);
    }
  } catch {
    setMessage(updateStatus, "updateFailed");
  } finally {
    checkUpdate.disabled = false;
  }
});

settingsToggle.addEventListener("click", () => {
  settingsDialog.showModal();
});

themeFields.addEventListener("change", async (event) => {
  const previousTheme = theme;
  themeFields.disabled = true;
  themeStatus.hidden = true;
  selectTheme(event.target.value);
  try {
    await chrome.storage.local.set({ popupTheme: theme });
  } catch {
    selectTheme(previousTheme);
    setMessage(themeStatus, "themeSaveFailed");
    themeStatus.hidden = false;
  } finally {
    themeFields.disabled = false;
  }
});

languageFields.addEventListener("change", async (event) => {
  const previousPreference = languagePreference;
  languageFields.disabled = true;
  languageStatus.hidden = true;
  selectLanguage(event.target.value);
  try {
    await chrome.storage.local.set({ popupLanguage: languagePreference });
  } catch {
    selectLanguage(previousPreference);
    setMessage(languageStatus, "languageSaveFailed");
    languageStatus.hidden = false;
  } finally {
    languageFields.disabled = false;
  }
});

systemTheme.addEventListener("change", applyTheme);
loadPreferences();
connect();
