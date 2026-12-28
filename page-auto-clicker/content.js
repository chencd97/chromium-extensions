(() => {
  "use strict";

  if (globalThis.pageAutoClickerAttached) {
    return;
  }
  globalThis.pageAutoClickerAttached = true;

  const buttonSelector = 'button, a[href], input, summary, [role="button"], [role="link"], [onclick]';
  const unavailableSelector = ':disabled, [inert], [aria-disabled="true"]';
  const defaultSettings = { mode: "button", seconds: 1, point: null, buttonPath: null, running: false };
  const commands = new Set(["status", "start", "pick", "stop", "cancel-pick"]);
  let page = null;
  let pageSequence = 0;
  let selectedButton = null;
  let timerId = null;
  let nextClickAt = null;
  let lastRemainingMs = null;
  let picker = null;
  let notice = "";
  let commandQueue = Promise.resolve();

  function countdownStep() {
    return page.settings.seconds <= 1 ? 100 : 1000;
  }

  function remainingTime() {
    if (nextClickAt === null) {
      return null;
    }
    const step = countdownStep();
    const remainingMs = Math.max(0, nextClickAt - performance.now());
    return Math.min(intervalMs(), Math.ceil(remainingMs / step) * step);
  }

  function getState() {
    const { mode, seconds, point, buttonPath } = page?.settings ?? defaultSettings;
    return {
      pageId: page?.id ?? null,
      loading: page?.loading ?? true,
      mode,
      seconds,
      point,
      hasButton: buttonPath !== null,
      running: nextClickAt !== null,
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
    nextClickAt = null;
  }

  function scheduleTick() {
    const untilClick = Math.max(0, nextClickAt - performance.now());
    const step = countdownStep();
    const untilCountdownChanges = untilClick % step || step;
    timerId = window.setTimeout(tick, Math.ceil(Math.min(untilClick, untilCountdownChanges)));
  }

  function intervalMs() {
    return Math.round(page.settings.seconds * 1000);
  }

  function startTimer() {
    nextClickAt = performance.now() + intervalMs();
    scheduleTick();
  }

  function tick() {
    if (nextClickAt === null) {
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

    const now = performance.now();
    const due = now >= nextClickAt;
    if (due) {
      nextClickAt = now + intervalMs();
    }
    scheduleTick();
    const remainingMs = remainingTime();
    if (remainingMs !== lastRemainingMs) {
      lastRemainingMs = remainingMs;
      chrome.runtime.sendMessage({ type: "countdown-changed", pageId: page.id, remainingMs }).catch(() => {});
    }
    if (due) {
      clickTarget();
    }
  }

  function clickTarget() {
    const { mode, point, buttonPath } = page.settings;
    const buttonMode = mode === "button";
    if (buttonMode && (!selectedButton?.isConnected || selectedButton.ownerDocument !== document)) {
      selectedButton = findButton(buttonPath);
    }

    const target = buttonMode ? selectedButton : elementAtPoint(point.x, point.y);
    if (buttonMode && !target) {
      setNotice("暂时找不到所选按钮，出现后会继续点击。");
      return;
    }
    if (!target || target.matches("iframe, frame")) {
      setNotice("该坐标当前没有可点击的网页元素。");
      return;
    }
    if (target.closest(unavailableSelector) || (buttonMode && (
      target.getClientRects().length === 0 || getComputedStyle(target).visibility !== "visible"
    ))) {
      setNotice("目标暂不可用，恢复后会继续点击。");
      return;
    }

    setNotice("");
    if (buttonMode) {
      if (typeof target.click !== "function") {
        setNotice("所选元素不支持按钮点击。");
        return;
      }
      target.click();
      return;
    }

    target.dispatchEvent(new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: 1,
      clientX: point.x,
      clientY: point.y,
    }));
  }

  function closePicker() {
    if (picker) {
      picker.events.abort();
      picker.overlay.remove();
      picker = null;
    }
  }

  function openPicker(current) {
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
        white-space: nowrap;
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
    hint.textContent = mode === "button" ? "点击要选取的按钮 · Esc 取消" : "点击要记录的位置 · Esc 取消";
    const highlight = document.createElement("div");
    highlight.className = "highlight";
    highlight.hidden = true;
    shadow.append(hint, highlight);

    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    picker = { overlay, events };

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
        hint.textContent = "请选择主网页中的目标 · Esc 取消";
        return;
      }

      if (mode === "button") {
        selectedButton = selectableElement(target);
        current.settings.buttonPath = describeButton(selectedButton);
      } else {
        current.settings.point = { x: event.clientX, y: event.clientY };
      }
      closePicker();
      publishState();
      saveSettings(current, current.settings).catch(() => {
        if (current === page) {
          setNotice("保存页面配置失败，请重新选取。");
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

  async function saveSettings(current, settings) {
    const response = await chrome.runtime.sendMessage({
      type: "save-page-settings",
      url: current.url,
      settings,
    });
    if (!response?.ok) {
      throw new Error("Unable to save page settings");
    }
  }

  async function restorePage(current) {
    try {
      const response = await chrome.runtime.sendMessage({ type: "load-page-settings", url: current.url });
      if (!response?.ok) {
        throw new Error("Unable to load page settings");
      }
      if (current === page && current.url === location.href && response.settings) {
        current.settings = response.settings;
        if (current.settings.running) {
          startTimer();
        }
      }
    } catch {
      if (current === page) {
        current.loadFailed = true;
        notice = "读取页面配置失败，请重新打开扩展。";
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
    selectedButton = null;
    notice = "";
    const current = {
      url,
      id: `${performance.timeOrigin}-${++pageSequence}`,
      loading: true,
      settings: { ...defaultSettings },
    };
    page = current;
    current.ready = restorePage(current);
    return current.ready;
  }

  async function configure(message, current) {
    if (timerId !== null || picker) {
      return "请先停止当前操作。";
    }
    if (message.mode !== "button" && message.mode !== "coordinate") {
      return "请选择点击目标类型。";
    }
    if (!Number.isFinite(message.seconds) || message.seconds < 0.001 || message.seconds > 2147483.647) {
      return "请输入有效的点击间隔。";
    }

    const settings = { ...current.settings, mode: message.mode, seconds: message.seconds };
    if (message.type === "pick") {
      current.settings = settings;
      notice = "";
      openPicker(current);
      return "";
    }

    if (settings.mode === "button" && !settings.buttonPath) {
      return "请先在网页上选取按钮。";
    }
    if (settings.mode === "coordinate") {
      const { x, y } = message;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
        return "坐标需位于网页当前的可见区域内。";
      }
      const target = elementAtPoint(x, y);
      if (!target || target.matches("iframe, frame")) {
        return "请选择主网页中可点击的位置。";
      }
      settings.point = { x, y };
    }

    settings.running = true;
    await saveSettings(current, settings);
    if (current !== page || current.url !== location.href) {
      return "网页已切换，请在当前网页重新操作。";
    }
    current.settings = settings;
    notice = "";
    startTimer();
    publishState();
    return "";
  }

  async function handleCommand(message) {
    const current = await syncPage();
    if (message.type === "status") {
      return "";
    }
    if (page !== current || current.url !== location.href || message.pageId !== current.id) {
      return "网页已切换，请在当前网页重新操作。";
    }

    switch (message.type) {
      case "start":
      case "pick":
        return configure(message, current);
      case "stop":
        stopTimer();
        notice = "";
        current.settings.running = false;
        publishState();
        await saveSettings(current, current.settings);
        return "";
      case "cancel-pick":
        closePicker();
        return "";
      default:
        return "";
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !commands.has(message.type)) {
      return;
    }

    const response = commandQueue.then(() => handleCommand(message));
    commandQueue = response.catch(() => {});
    response.then(
      (error) => reply({ state: getState(), error }),
      () => reply({ state: getState(), error: "保存页面配置失败，请重试。" }),
    );
    return true;
  });

  window.navigation?.addEventListener("currententrychange", syncPage);
  window.addEventListener("pageshow", syncPage);
  window.addEventListener("pagehide", () => {
    stopTimer();
    closePicker();
    selectedButton = null;
    page = null;
    notice = "";
    publishState();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && nextClickAt !== null) {
      window.clearTimeout(timerId);
      tick();
    }
  });

  syncPage();
})();
