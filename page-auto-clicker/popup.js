"use strict";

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
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const installedVersion = chrome.runtime.getManifest().version;
const remoteManifest = "https://raw.githubusercontent.com/chencd97/chromium-extensions/main/page-auto-clicker/manifest.json";

const refreshInput = mountDuration(document.querySelector("#refresh-interval"), "refresh-ms", "刷新间隔", 1000);
const repeatInput = mountDuration(document.querySelector("#repeat-interval"), "repeat-ms", "点击间隔", 1000);
document.querySelector("#installed-version").textContent = "版本 " + installedVersion;

let tabId;
let state = {};
let draftTargets = { button: [], coordinate: [] };
let connected = false;
let connecting = false;
let pending = false;
let error = "";
let theme = "system";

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

async function loadTheme() {
  applyTheme();
  try {
    const { popupTheme } = await chrome.storage.local.get("popupTheme");
    selectTheme(popupTheme);
  } catch {
    themeStatus.textContent = "读取主题失败，当前跟随系统。";
    themeStatus.hidden = false;
  } finally {
    themeFields.disabled = false;
  }
}

function showSeconds(input) {
  const value = input.valueAsNumber;
  const equivalent = input.parentElement.querySelector("output");
  equivalent.value = Number.isFinite(value) ? value / 1000 + " 秒" : "";
}

function fillDuration(input, value) {
  input.value = value;
  showSeconds(input);
}

function showWait(preview, input, prefix = "") {
  const ms = input.valueAsNumber;
  const text = Number.isFinite(ms) && input.validity.valid
    ? prefix + ms + " ms · " + ms / 1000 + " 秒"
    : "待填写有效间隔";
  preview.textContent = text;
  preview.title = text;
}

function mountDuration(container, id, label, value) {
  const fragment = durationTemplate.content.cloneNode(true);
  const input = fragment.querySelector("input");
  const labelElement = fragment.querySelector("label");
  const unit = fragment.querySelector(".interval-unit");
  const equivalent = fragment.querySelector("output");
  const buttons = fragment.querySelector(".presets");

  labelElement.textContent = label;
  labelElement.htmlFor = id;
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
    button.textContent = seconds + "秒";
    button.setAttribute("aria-label", label + "设为 " + seconds + " 秒");
    button.addEventListener("click", () => {
      input.value = seconds * 1000;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    buttons.append(button);
  }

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
  repeatTitle.textContent = looping ? "回到第 1 项" : "点击间隔";
  repeatInput.labels[0].textContent = looping ? "每轮结束后等待" : "点击间隔";
  showWait(repeatTime, repeatInput);

  const rows = document.createDocumentFragment();
  for (const [index, target] of targets.entries()) {
    const row = targetTemplate.content.cloneNode(true);
    const name = mode === "button" ? target.label : "X " + target.x + " · Y " + target.y;
    const nameElement = row.querySelector(".target-name");
    row.querySelector(".step-marker").textContent = index + 1;
    nameElement.textContent = name;
    nameElement.title = name;
    const position = "第 " + (index + 1) + " 项";
    const up = row.querySelector(".move-up");
    const down = row.querySelector(".move-down");
    const remove = row.querySelector(".remove-target");
    const last = index === targets.length - 1;

    up.disabled = index === 0;
    down.disabled = last;
    up.setAttribute("aria-label", "上移" + position);
    down.setAttribute("aria-label", "下移" + position);
    remove.setAttribute("aria-label", "删除" + position);
    up.addEventListener("click", () => editTargets(index, -1));
    down.addEventListener("click", () => editTargets(index, 1));
    remove.addEventListener("click", () => editTargets(index, 0));

    if (last) {
      const details = row.querySelector("details");
      const item = document.createElement("div");
      item.className = "sequence-details sequence-summary";
      item.append(...details.querySelector("summary").children);
      details.replaceWith(item);
    } else {
      const input = mountDuration(row.querySelector(".target-delay"), "wait-" + index, "点击后等待", target.waitMs);
      const preview = row.querySelector(".step-wait");
      row.querySelector(".step-transition").hidden = false;
      showWait(preview, input, "等待 ");
      input.addEventListener("input", () => {
        target.waitMs = input.valueAsNumber;
        showWait(preview, input, "等待 ");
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
    countdownLabel.textContent = state.remainingMs === null ? "正在刷新或等待页面加载" : "距下次刷新";
  } else {
    countdownLabel.textContent = targets[mode].length > 1
      ? "距第 " + (state.nextTargetIndex + 1) + " 项点击"
      : "距下次点击";
  }
  remaining.textContent = state.remainingMs === null ? "" : state.remainingMs / 1000 + " 秒";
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
  pick.textContent = useCoordinates ? "在网页上选取坐标" : "在网页上选取按钮";

  toggle.disabled = pending || (!taskId && (!ready || (!picking && mode === "button" && !draftTargets.button.length)));
  toggle.textContent = taskId ? "停止任务" : picking ? "取消选取" : useRefresh ? "开始刷新" : "开始点击";
  renderCountdown();

  phase.dataset.phase = taskId ? "running" : picking ? "picking" : "idle";
  if (!ready && !taskId) {
    phase.textContent = error ? "无法连接" : "连接中";
  } else {
    phase.textContent = taskId ? "运行中" : picking ? "选取中" : "已停止";
  }

  feedback.dataset.error = String(Boolean(error));
  if (error || notice) {
    feedback.textContent = error || notice;
  } else if (picking) {
    feedback.textContent = "点击网页选取目标，按 Esc 取消。";
  } else if (ready && mode === "button" && draftTargets.button.length === 0) {
    feedback.textContent = "请先在网页上选取按钮。";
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
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      response = await send({ type: "status" });
    }

    applyState(response.state);
    error = "";
    connected = true;
  } catch {
    connected = false;
    error = "无法访问当前页面，请在普通网页上重新打开扩展。";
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
        error = "停止失败，请重试。";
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
    error = "已与网页断开连接，请重新打开扩展。";
  } finally {
    pending = false;
    render();
  }
}

function readClickSettings(removingIndex = -1) {
  const mode = form.elements.mode.value;
  const removedInput = targetsList.children[removingIndex]?.querySelector("input");
  const invalid = [repeatInput, ...targetsList.querySelectorAll("input")]
    .find((input) => input !== removedInput && !input.validity.valid);
  if (invalid) {
    invalid.closest("details").open = true;
    invalid.reportValidity();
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
    error = "请输入 X 和 Y 坐标。";
    render();
    return null;
  }
  if (!x.reportValidity() || !y.reportValidity()) {
    return null;
  }
  return { x: x.valueAsNumber, y: y.valueAsNumber };
}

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
    command("pick", settings);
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
    if (refreshInput.reportValidity()) {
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
  updateStatus.textContent = "正在检查更新…";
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
      updateStatus.textContent = "发现新版本 " + version + "。";
    } else if (comparison === 0) {
      updateStatus.textContent = "当前已是最新版本。";
    } else {
      updateStatus.textContent = "本地版本较新，GitHub 上为 " + version + "。";
    }
  } catch {
    updateStatus.textContent = "无法获取 GitHub 版本，请检查网络后重试。";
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
    themeStatus.textContent = "保存主题失败，请重试。";
    themeStatus.hidden = false;
  } finally {
    themeFields.disabled = false;
  }
});

systemTheme.addEventListener("change", applyTheme);
loadTheme();
connect();
