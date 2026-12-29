(() => {
  "use strict";

  if (globalThis.pageAutoClickerAttached) {
    return;
  }
  globalThis.pageAutoClickerAttached = true;

  const { resolveLanguage, translate } = globalThis.pageAutoClickerI18n;
  const buttonSelector = 'button, a[href], input, summary, [role="button"], [role="link"], [onclick]';
  const unavailableSelector = ':disabled, [inert], [aria-disabled="true"]';
  const defaultWaitMs = 1000;
  const commands = new Set(["status", "start", "pick", "save", "cancel-pick"]);
  const selectedButtons = new Map();
  let page = null;
  let pageSequence = 0;
  let buttonSequence = 0;
  let timerId = null;
  let nextActionAt = null;
  let nextTargetIndex = 0;
  let clickedTargetIndex = null;
  let scheduledWaitMs = 0;
  let stoppedTaskId = null;
  let lastRemainingMs = null;
  let picker = null;
  let notice = "";
  let commandQueue = Promise.resolve();

  function validWait(ms) {
    return Number.isInteger(ms) && ms >= 100 && ms <= 2147483647;
  }

  function readSettings(saved = {}) {
    const oldWaitMs = Math.max(100, Math.round(saved.seconds * 1000));
    const repeatMs = saved.repeatMs ?? (validWait(oldWaitMs) ? oldWaitMs : defaultWaitMs);
    return {
      mode: saved.mode ?? "button",
      repeatMs,
      refreshMs: saved.refreshMs ?? defaultWaitMs,
      hardRefresh: saved.hardRefresh === true,
      targets: saved.targets ?? {
        button: saved.buttonPath
          ? [{ id: "saved-button", label: "已选按钮", path: saved.buttonPath, waitMs: repeatMs }]
          : [],
        coordinate: saved.point ? [{ ...saved.point, waitMs: repeatMs }] : [],
      },
    };
  }

  function countdownStep() {
    return scheduledWaitMs <= 1000 ? 100 : 1000;
  }

  function remainingTime() {
    if (nextActionAt === null) {
      return null;
    }
    const step = countdownStep();
    const remainingMs = Math.max(0, nextActionAt - performance.now());
    return Math.min(scheduledWaitMs, Math.ceil(remainingMs / step) * step);
  }

  function getState() {
    return {
      pageId: page?.id ?? null,
      loading: page?.loading ?? true,
      settings: page?.settings,
      taskId: page?.taskId ?? null,
      nextTargetIndex,
      clickedTargetIndex,
      remainingMs: remainingTime(),
      picking: picker !== null,
      notice,
    };
  }

  function publishState() {
    if (chrome.runtime?.id) {
      const state = getState();
      lastRemainingMs = state.remainingMs;
      chrome.runtime.sendMessage({ type: "state-changed", state }).catch(() => {});
    }
  }

  function publishCountdown(remainingMs) {
    lastRemainingMs = remainingMs;
    chrome.runtime.sendMessage({
      type: "countdown-changed",
      pageId: page.id,
      remainingMs,
      nextTargetIndex,
      clickedTargetIndex,
      notice,
    }).catch(() => {});
  }

  function setNotice(nextNotice) {
    if (notice !== nextNotice) {
      notice = nextNotice;
      publishState();
    }
  }

  function elementAtPoint(x, y) {
    let element = document.elementFromPoint(x, y);
    while (element?.shadowRoot) {
      const root = element.shadowRoot;
      const child = root.elementFromPoint?.(x, y);
      if (!child || child === element || (child.getRootNode() !== root && !element.contains(child))) {
        break;
      }
      element = child;
    }
    return element;
  }

  /** 统一悬停预览和点击选取时使用的目标元素。 */
  function selectableElement(target) {
    return target?.closest(buttonSelector) ?? target;
  }

  function elementUnderPicker(overlay, x, y) {
    overlay.hidden = true;
    const target = elementAtPoint(x, y);
    overlay.hidden = false;
    return target;
  }

  function describeButton(target) {
    const path = [];
    for (let element = target; element;) {
      const root = element.getRootNode();
      const parts = [];
      for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
        const tag = CSS.escape(ancestor.localName);
        if (ancestor.id) {
          const selector = `${tag}#${CSS.escape(ancestor.id)}`;
          if (root.querySelectorAll(selector).length === 1) {
            parts.unshift(selector);
            break;
          }
        }
        const siblings = Array.from(ancestor.parentNode.children).filter((sibling) =>
          sibling.localName === ancestor.localName && sibling.namespaceURI === ancestor.namespaceURI);
        parts.unshift(`${tag}:nth-of-type(${siblings.indexOf(ancestor) + 1})`);
      }
      path.unshift(parts.join(" > "));
      element = root.host;
    }
    return path;
  }

  function findButton(path) {
    let root = document;
    let button = null;
    for (const selector of path) {
      const candidates = root?.querySelectorAll(selector);
      if (candidates?.length !== 1) {
        return null;
      }
      button = candidates[0];
      root = button.shadowRoot;
    }
    return button;
  }

  function stopTimer() {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    nextActionAt = null;
    clickedTargetIndex = null;
  }

  function scheduleTick() {
    const untilAction = Math.max(0, nextActionAt - performance.now());
    const step = countdownStep();
    const untilCountdownChanges = untilAction % step || step;
    timerId = window.setTimeout(tick, Math.ceil(Math.min(untilAction, untilCountdownChanges)));
  }

  function scheduleAction(waitMs) {
    scheduledWaitMs = waitMs;
    nextActionAt = performance.now() + waitMs;
    scheduleTick();
  }

  function startTimer(current) {
    nextTargetIndex = 0;
    clickedTargetIndex = null;
    const { mode, refreshMs, repeatMs } = current.settings;
    if (mode === "refresh" && document.readyState !== "complete") {
      const taskId = current.taskId;
      window.addEventListener("load", () => {
        if (current === page && current.taskId === taskId) {
          scheduleAction(refreshMs);
          publishState();
        }
      }, { once: true });
      return;
    }
    scheduleAction(mode === "refresh" ? refreshMs : repeatMs);
  }

  async function refreshPage(current) {
    const taskId = current.taskId;
    const response = await chrome.runtime.sendMessage({
      type: "reload-page",
      url: current.url,
      taskId,
    }).catch(() => ({ ok: false, error: "refreshFailed" }));

    if (current !== page || current.url !== location.href || current.taskId !== taskId || response?.ok) {
      return;
    }
    if (response?.error) {
      notice = response.error;
      scheduleAction(current.settings.refreshMs);
    } else {
      current.taskId = null;
    }
    publishState();
  }

  function tick() {
    timerId = null;
    if (nextActionAt === null) {
      return;
    }
    if (!chrome.runtime?.id) {
      stopTimer();
      return;
    }
    if (page.url !== location.href) {
      syncPage();
      return;
    }

    if (performance.now() >= nextActionAt) {
      const current = page;
      if (current.settings.mode === "refresh") {
        stopTimer();
        notice = "";
        publishState();
        refreshPage(current);
        return;
      }

      const { mode, targets, repeatMs } = current.settings;
      const sequence = targets[mode];
      const step = sequence[nextTargetIndex];
      const last = nextTargetIndex === sequence.length - 1;
      const error = clickTarget(mode, step);
      if (current !== page || current.url !== location.href) {
        return;
      }
      notice = error;
      clickedTargetIndex = error ? null : nextTargetIndex;
      if (!error) {
        nextTargetIndex = last ? 0 : nextTargetIndex + 1;
      }
      scheduleAction(last ? repeatMs : step.waitMs);
      publishCountdown(remainingTime());
      return;
    }

    scheduleTick();
    const remainingMs = remainingTime();
    if (remainingMs !== lastRemainingMs) {
      publishCountdown(remainingMs);
    }
  }

  function clickTarget(mode, step) {
    const buttonMode = mode === "button";
    let target;
    if (buttonMode) {
      target = selectedButtons.get(step.id);
      if (!target?.isConnected || target.ownerDocument !== document) {
        target = findButton(step.path);
        if (target) {
          selectedButtons.set(step.id, target);
        }
      }
    } else {
      target = elementAtPoint(step.x, step.y);
    }

    if (buttonMode && !target) {
      return "buttonNotFound";
    }
    if (!target || target.matches("iframe, frame")) {
      return "noElementAtPoint";
    }
    if (target.closest(unavailableSelector) || (buttonMode && (
      target.getClientRects().length === 0 || getComputedStyle(target).visibility !== "visible"
    ))) {
      return "targetUnavailable";
    }

    if (buttonMode) {
      if (typeof target.click !== "function") {
        return "unsupportedClick";
      }
      target.click();
    } else {
      target.dispatchEvent(new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        detail: 1,
        clientX: step.x,
        clientY: step.y,
      }));
    }
    return "";
  }

  function closePicker() {
    if (picker) {
      picker.events.abort();
      picker.overlay.remove();
      picker = null;
    }
  }

  function openPicker(current, preference) {
    const { mode } = current.settings;
    const overlay = document.createElement("div");
    const shadow = overlay.attachShadow({ mode: "closed" });
    const stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(`
      :host {
        all: initial !important;
        display: block !important;
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        cursor: crosshair !important;
        pointer-events: auto !important;
      }
      :host([hidden]) { display: none !important; }
      span {
        position: absolute;
        z-index: 1;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        padding: 10px 14px;
        border-radius: 8px;
        background: #182338;
        color: white;
        box-shadow: 0 3px 15px #0004;
        font: 14px/1.4 system-ui, sans-serif;
        box-sizing: border-box;
        width: max-content;
        max-width: calc(100% - 24px);
        text-align: center;
        pointer-events: none;
      }
      .highlight {
        position: absolute;
        box-sizing: border-box;
        border: 2px solid #ff8a00;
        border-radius: 4px;
        background: rgb(255 166 0 / 16%);
        box-shadow: 0 0 0 2px rgb(255 255 255 / 88%), 0 2px 12px rgb(0 0 0 / 30%);
        pointer-events: none;
      }
    `);
    shadow.adoptedStyleSheets = [stylesheet];
    const hint = document.createElement("span");
    let locale = resolveLanguage(preference);
    let hintKey = mode === "button" ? "pickButtonHint" : "pickPointHint";
    function showHint() {
      hint.lang = locale;
      hint.textContent = translate(locale, hintKey);
    }
    showHint();
    const highlight = document.createElement("div");
    highlight.className = "highlight";
    highlight.hidden = true;
    shadow.append(hint, highlight);

    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    picker = { overlay, events };

    const updatePickerLanguage = (changes, area) => {
      if (area === "local" && changes.popupLanguage) {
        locale = resolveLanguage(changes.popupLanguage.newValue);
        showHint();
      }
    };
    chrome.storage.onChanged.addListener(updatePickerLanguage);
    events.signal.addEventListener("abort", () => {
      chrome.storage.onChanged.removeListener(updatePickerLanguage);
    }, { once: true });

    if (mode === "button") {
      overlay.addEventListener("pointermove", (event) => {
        if (!event.isTrusted || current !== page || current.url !== location.href) {
          highlight.hidden = true;
          return;
        }

        const target = elementUnderPicker(overlay, event.clientX, event.clientY);

        if (!target || target.matches("iframe, frame") || !target.isConnected) {
          highlight.hidden = true;
          return;
        }

        const bounds = selectableElement(target).getBoundingClientRect();
        if (bounds.width === 0 || bounds.height === 0) {
          highlight.hidden = true;
          return;
        }
        highlight.style.left = `${bounds.left}px`;
        highlight.style.top = `${bounds.top}px`;
        highlight.style.width = `${bounds.width}px`;
        highlight.style.height = `${bounds.height}px`;
        highlight.hidden = false;
      }, options);
      overlay.addEventListener("pointerleave", () => {
        highlight.hidden = true;
      }, options);
    }

    overlay.addEventListener("click", (event) => {
      if (!event.isTrusted) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();

      if (current !== page || current.url !== location.href) {
        syncPage();
        return;
      }

      const target = elementUnderPicker(overlay, event.clientX, event.clientY);
      if (!target || target.matches("iframe, frame")) {
        hintKey = "pickMainPageHint";
        showHint();
        return;
      }

      const entry = { waitMs: defaultWaitMs };
      if (mode === "button") {
        const button = selectableElement(target);
        const caption = button.matches(buttonSelector) ? button.textContent.trim() : "";
        entry.id = current.id + "-" + ++buttonSequence;
        entry.path = describeButton(button);
        entry.label = (button.getAttribute("aria-label") || caption || button.localName).replace(/\s+/g, " ").slice(0, 48);
        selectedButtons.set(entry.id, button);
      } else {
        entry.x = event.clientX;
        entry.y = event.clientY;
      }
      closePicker();
      commandQueue = commandQueue.then(async () => {
        if (current !== page || current.url !== location.href) {
          return;
        }
        const settings = withTargets(current.settings, mode, [...current.settings.targets[mode], entry]);
        const response = await writeSettings(current, settings);
        if (!response?.ok) {
          throw new Error("Unable to save picked target");
        }
        if (current === page && current.url === location.href) {
          current.settings = settings;
          publishState();
        }
      }).catch(() => {
        if (current === page && current.url === location.href) {
          setNotice("savePickedFailed");
        }
      });
    }, options);

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closePicker();
        publishState();
      }
    }, options);

    overlay.tabIndex = -1;
    document.documentElement.append(overlay);
    overlay.focus({ preventScroll: true });
  }

  function withTargets(settings, mode, targets) {
    return { ...settings, targets: { ...settings.targets, [mode]: targets } };
  }

  function writeSettings(current, settings, type = "save-page-settings") {
    return chrome.runtime.sendMessage({
      type,
      url: current.url,
      settings,
    });
  }

  async function restorePage(current) {
    try {
      const response = await chrome.runtime.sendMessage({ type: "load-page-settings", url: current.url });
      if (!response?.ok) {
        throw new Error("Unable to load page settings");
      }
      if (current === page && current.url === location.href) {
        current.settings = readSettings(response.settings ?? undefined);
        current.taskId = response.taskId === stoppedTaskId ? null : response.taskId;
        if (current.taskId) {
          startTimer(current);
        }
      }
    } catch {
      if (current === page) {
        current.loadFailed = true;
        notice = "pageSettingsReadFailed";
      }
    }
    current.loading = false;
    if (current === page && current.url === location.href) {
      publishState();
    }
    return current;
  }

  function syncPage() {
    const url = location.href;
    if (page?.url === url && !page.loadFailed) {
      return page.ready;
    }

    stopTimer();
    closePicker();
    selectedButtons.clear();
    notice = "";
    const current = {
      url,
      id: `${performance.timeOrigin}-${++pageSequence}`,
      loading: true,
      settings: readSettings(),
      taskId: null,
    };
    page = current;
    current.ready = restorePage(current);
    return current.ready;
  }

  function validPoint(point) {
    return Number.isFinite(point?.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0;
  }

  function validTarget(mode, target) {
    if (!validWait(target?.waitMs)) {
      return false;
    }
    return mode === "coordinate" ? validPoint(target) : (
      typeof target.id === "string" && typeof target.label === "string" &&
      Array.isArray(target.path) && target.path.length > 0 && target.path.every((part) => typeof part === "string")
    );
  }

  async function configure(message, current) {
    if (current.taskId || picker) {
      return "stopCurrentOperation";
    }
    const { mode, type } = message;
    let settings = { ...current.settings, mode };

    if (mode === "refresh" && type === "start") {
      if (!validWait(message.refreshMs)) {
        return "invalidRefreshInterval";
      }
      if (message.hardRefresh && !["http:", "https:"].includes(location.protocol)) {
        return "hardRefreshUnsupported";
      }
      settings.refreshMs = message.refreshMs;
      settings.hardRefresh = message.hardRefresh === true;
    } else if (mode === "button" || mode === "coordinate") {
      if (!validWait(message.repeatMs) ||
        !Array.isArray(message.targets) || message.targets.some((target) => !validTarget(mode, target))) {
        return "invalidClickInterval";
      }
      settings.repeatMs = message.repeatMs;
      const targets = [...message.targets];
      if (mode === "coordinate" && message.point) {
        const { x, y } = message.point;
        if (!validPoint(message.point) || x >= window.innerWidth || y >= window.innerHeight) {
          return "pointOutsideViewport";
        }
        const target = elementAtPoint(x, y);
        if (!target || target.matches("iframe, frame")) {
          return "pointNotClickable";
        }
        targets.push({ x, y, waitMs: defaultWaitMs });
      }
      if (type === "start" && targets.length === 0) {
        return mode === "button" ? "pickFirst" : "addPointFirst";
      }
      settings = withTargets(settings, mode, targets);
    } else {
      return "selectMode";
    }

    const response = await writeSettings(current, settings, type === "start" ? "start-page-task" : "save-page-settings");
    if (!response?.ok) {
      return response?.error ?? "pageSettingsSaveFailed";
    }
    if (current !== page || current.url !== location.href) {
      return "pageChanged";
    }
    current.settings = settings;
    if (mode === "button") {
      const ids = new Set(settings.targets.button.map((target) => target.id));
      for (const id of selectedButtons.keys()) {
        if (!ids.has(id)) {
          selectedButtons.delete(id);
        }
      }
    }
    notice = "";
    if (type === "start" && response.taskId !== stoppedTaskId) {
      current.taskId = response.taskId;
      startTimer(current);
    } else if (type === "pick") {
      openPicker(current, message.pickerLanguage);
    }
    publishState();
    return "";
  }

  async function handleCommand(message) {
    const current = await syncPage();
    if (message.type === "status") {
      return "";
    }
    if (page !== current || current.url !== location.href || message.pageId !== current.id) {
      return "pageChanged";
    }

    switch (message.type) {
      case "start":
      case "pick":
      case "save":
        return configure(message, current);
      case "cancel-pick":
        closePicker();
        publishState();
        return "";
      default:
        return "";
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) {
      return;
    }
    if (message.type === "task-stopped") {
      stoppedTaskId = message.taskId;
      if (page?.taskId === stoppedTaskId) {
        stopTimer();
        page.taskId = null;
        notice = "";
        publishState();
      }
      reply({ ok: true });
      return;
    }
    if (!commands.has(message.type)) {
      return;
    }

    const response = commandQueue.then(() => handleCommand(message));
    commandQueue = response.catch(() => {});
    response.then(
      (error) => reply({ state: getState(), error }),
      () => reply({ state: getState(), error: "pageSettingsSaveFailed" }),
    );
    return true;
  });

  window.navigation?.addEventListener("currententrychange", syncPage);
  window.addEventListener("pageshow", syncPage);
  window.addEventListener("pagehide", () => {
    stopTimer();
    closePicker();
    selectedButtons.clear();
    page = null;
    notice = "";
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && nextActionAt !== null) {
      window.clearTimeout(timerId);
      tick();
    }
  });

  syncPage();
})();
