"use strict";

const form = document.querySelector("#settings");
const fields = document.querySelector("#fields");
const coordinates = document.querySelector("#coordinates");
const interval = document.querySelector("#interval");
const x = document.querySelector("#x");
const y = document.querySelector("#y");
const pick = document.querySelector("#pick");
const toggle = document.querySelector("#toggle");
const phase = document.querySelector("#phase");
const countdown = document.querySelector("#countdown");
const remaining = document.querySelector("#remaining");
const feedback = document.querySelector("#feedback");

let tabId;
let state = {};
let connected = false;
let pending = false;
let error = "";

function renderCountdown() {
  countdown.hidden = !connected || !state.running;
  if (!countdown.hidden) {
    remaining.textContent = `${state.remainingMs / 1000} 秒`;
  }
}

function render() {
  const mode = form.elements.mode.value;
  const useCoordinates = mode === "coordinate";
  const { running, picking, hasButton, seconds } = state;
  const ready = connected && !state.loading;
  const notice = state.mode === mode ? state.notice : "";

  fields.disabled = !ready || pending || running || picking;
  coordinates.hidden = !useCoordinates;
  coordinates.disabled = !useCoordinates;
  pick.textContent = useCoordinates ? "在网页上选取坐标" : "在网页上选取按钮";
  toggle.disabled = !ready || pending || (!running && !picking && !useCoordinates && !hasButton);
  toggle.textContent = running ? "停止点击" : picking ? "取消选取" : "开始点击";
  renderCountdown();

  phase.dataset.phase = running ? "running" : picking ? "picking" : "idle";
  if (!ready) {
    phase.textContent = error ? "无法连接" : "连接中";
  } else {
    phase.textContent = running ? "运行中" : picking ? "选取中" : "已停止";
  }

  feedback.dataset.error = String(Boolean(error));
  if (error || notice) {
    feedback.textContent = error || notice;
  } else if (running) {
    feedback.textContent = `每 ${seconds} 秒点击一次。`;
  } else if (picking) {
    feedback.textContent = "点击网页选取目标，按 Esc 取消。";
  } else if (ready && !useCoordinates) {
    feedback.textContent = hasButton ? "已选取按钮，可以开始点击。" : "请先在网页上选取一个按钮。";
  } else {
    feedback.textContent = "";
  }
}

function fillForm() {
  form.elements.mode.value = state.mode;
  interval.value = state.seconds;
  x.value = state.point?.x ?? "";
  y.value = state.point?.y ?? "";
}

function send(message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

async function connect() {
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
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      response = await send({ type: "status" });
    }

    state = response.state;
    fillForm();
    connected = true;
  } catch {
    error = "无法访问当前页面，请在普通网页上重新打开扩展。";
  }
  render();
}

async function command(type, settings = {}) {
  if (!connected || pending) {
    return;
  }

  error = "";
  pending = true;
  render();
  try {
    const previousPageId = state.pageId;
    const response = await send({ type, pageId: previousPageId, ...settings });
    state = response.state;
    error = response.error;
    if (!error || state.pageId !== previousPageId) {
      fillForm();
    }
    if (!error && type === "pick") {
      window.close();
    }
  } catch {
    connected = false;
    error = "已与网页断开连接，请重新打开扩展。";
  } finally {
    pending = false;
    render();
  }
}

form.addEventListener("input", () => {
  error = "";
  render();
});

pick.addEventListener("click", () => {
  if (interval.reportValidity()) {
    command("pick", { mode: form.elements.mode.value, seconds: interval.valueAsNumber });
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();

  if (state.running || state.picking) {
    command(state.running ? "stop" : "cancel-pick");
    return;
  }

  command("start", {
    mode: form.elements.mode.value,
    seconds: interval.valueAsNumber,
    x: x.valueAsNumber,
    y: y.valueAsNumber,
  });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== tabId || sender.frameId !== 0) {
    return;
  }
  if (message.type === "state-changed") {
    const formNeedsUpdate = state.pageId !== message.state.pageId || state.loading;
    state = message.state;
    if (!connected && !state.loading) {
      connected = true;
      error = "";
    }
    if (formNeedsUpdate) {
      fillForm();
    }
    render();
  } else if (message.type === "countdown-changed" && state.running && state.pageId === message.pageId) {
    state.remainingMs = message.remainingMs;
    renderCountdown();
  }
});

connect();
