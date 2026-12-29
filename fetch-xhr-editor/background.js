const panelUrl = chrome.runtime.getURL("panel.html");
const resourceTypes = ["Fetch", "XHR"];
const maxBodyBytes = 1024 * 1024;
const maxPending = 20;
const captures = new Map();

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
  console.error("无法为扩展按钮启用侧边栏。");
});

function endpointOf(url) {
  return url.origin + url.pathname;
}

function readEndpoints(input) {
  const endpoints = new Set();
  for (const [index, line] of input.split(/\r?\n/).entries()) {
    const address = line.trim();
    if (!address) {
      continue;
    }
    try {
      const url = new URL(address);
      if (!/^https?:\/\//i.test(address) || url.username || url.password) {
        throw new Error("Invalid endpoint");
      }
      endpoints.add(endpointOf(url));
    } catch {
      throw new Error("第 " + (index + 1) + " 行请输入省略用户名和密码的完整 HTTP(S) 地址。");
    }
  }
  if (!endpoints.size) {
    throw new Error("请填写至少一个接口地址。");
  }
  return endpoints;
}

function interceptionPatterns(endpoints) {
  return [...endpoints].flatMap((endpoint) => {
    const literal = endpoint.replace(/[\\*?]/g, "\\$&");
    return resourceTypes.flatMap((resourceType) => [
      { urlPattern: literal, resourceType, requestStage: "Request" },
      { urlPattern: literal + "\\?*", resourceType, requestStage: "Request" },
    ]);
  });
}

function headerValue(headers, name) {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return entry ? String(entry[1]).trim().toLowerCase() : "";
}

function editableBody(request) {
  const contentType = headerValue(request.headers, "content-type");
  const [mediaType] = contentType.split(";");
  const type = mediaType.trim();
  const charset = contentType.match(/;\s*charset\s*=\s*"?([^;"\s]+)/)?.[1];
  const encoding = headerValue(request.headers, "content-encoding");
  const isText = type.startsWith("text/") || type === "application/x-www-form-urlencoded"
    || type === "application/json" || type.endsWith("+json");
  if (!isText || (charset && charset !== "utf-8" && charset !== "utf8")
      || (encoding && encoding !== "identity") || !request.postDataEntries?.length) {
    return null;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const fragments = [];
  let size = 0;
  try {
    for (const { bytes } of request.postDataEntries) {
      if (typeof bytes !== "string" || bytes.length > Math.ceil(maxBodyBytes / 3) * 4) {
        return null;
      }
      const binary = atob(bytes);
      size += binary.length;
      if (size > maxBodyBytes) {
        return null;
      }
      const chunk = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      fragments.push(decoder.decode(chunk, { stream: true }));
    }
    fragments.push(decoder.decode());
    return fragments.join("");
  } catch {
    return null;
  }
}

function encodeBody(body) {
  if (body.length > maxBodyBytes) {
    throw new RangeError("Body exceeds limit");
  }
  const bytes = new TextEncoder().encode(body);
  if (bytes.length > maxBodyBytes) {
    throw new RangeError("Body exceeds limit");
  }
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)));
  }
  return btoa(chunks.join(""));
}

function send(editor, message) {
  if (editor.closed) {
    return;
  }
  try {
    editor.port.postMessage(message);
  } catch {
    closeEditor(editor);
  }
}

function finishCapture(capture, message, error = false) {
  const { editor, target } = capture;
  if (editor.capture !== capture) {
    return;
  }
  captures.delete(target.tabId);
  capture.pending.clear();
  editor.capture = null;
  send(editor, { type: "idle", message, error });
}

async function stopCapture(capture, message = "拦截已停止。", error = false) {
  if (capture.phase === "stopping" || capture.editor.capture !== capture) {
    return;
  }
  capture.phase = "stopping";
  try {
    // Chromium resumes paused requests when the debugger detaches.
    await chrome.debugger.detach(capture.target);
  } catch (detachError) {
    if (capture.editor.capture !== capture) {
      return;
    }
    if (!/not attached|no tab with (?:given )?id|target closed/i.test(detachError.message)) {
      let released = false;
      try {
        await chrome.debugger.sendCommand(capture.target, "Fetch.disable");
        capture.pending.clear();
        released = true;
      } catch {
        console.error("无法关闭请求拦截。");
      }
      if (capture.editor.capture !== capture) {
        return;
      }
      capture.phase = "stop-failed";
      send(capture.editor, {
        type: "stop-failed",
        released,
        message: released
          ? "请求已放行。请重试停止拦截，或通过浏览器的调试提示断开连接。"
          : "请重试停止拦截，或通过浏览器的调试提示断开连接。",
      });
      return;
    }
  }
  finishCapture(capture, message, error);
}

function closeEditor(editor) {
  editor.closed = true;
  const capture = editor.capture;
  if (capture && capture.phase !== "starting") {
    void stopCapture(capture);
  }
}

async function startCapture(editor, { tabId, rules }) {
  if (editor.closed || editor.capture) {
    return;
  }
  if (!Number.isInteger(tabId) || tabId < 0 || typeof rules !== "string") {
    send(editor, { type: "idle", message: "请在普通网页打开侧边栏后重试。", error: true });
    return;
  }
  if (captures.has(tabId)) {
    send(editor, { type: "idle", message: "这个标签页已有请求编辑会话。", error: true });
    return;
  }

  let endpoints;
  try {
    endpoints = readEndpoints(rules);
  } catch (error) {
    send(editor, { type: "idle", message: error.message, error: true });
    return;
  }
  const target = { tabId };
  const capture = { editor, target, endpoints, phase: "starting", pending: new Map() };
  captures.set(tabId, capture);
  editor.capture = capture;

  try {
    await chrome.debugger.attach(target, "1.3");
  } catch {
    finishCapture(capture, "无法连接当前标签页。请确认网页可调试，并关闭同标签页的开发者工具后重试。", true);
    return;
  }
  if (editor.capture !== capture) {
    return;
  }

  try {
    if (!editor.closed) {
      await chrome.debugger.sendCommand(target, "Fetch.enable", { patterns: interceptionPatterns(endpoints) });
    }
  } catch {
    await stopCapture(capture, "无法启用请求拦截。", true);
    return;
  }
  if (editor.capture !== capture) {
    return;
  }
  if (editor.closed) {
    await stopCapture(capture);
    return;
  }
  capture.phase = "active";
  send(editor, { type: "active", endpoints: [...endpoints] });
}

function requestExpired(error) {
  return /Invalid InterceptionId|Invalid state for continueInterceptedRequest/i.test(error.message);
}

async function passThrough(capture, requestId) {
  try {
    await chrome.debugger.sendCommand(capture.target, "Fetch.continueRequest", { requestId });
  } catch (error) {
    if (capture.phase === "active" && !requestExpired(error)) {
      await stopCapture(capture, "浏览器无法放行请求，拦截已停止。", true);
    }
  }
}

async function resumeRequest(capture, { requestId, body }) {
  const pending = capture?.pending.get(requestId);
  if (!pending || pending.sending || capture.phase !== "active") {
    return;
  }
  const command = { requestId };
  if (typeof body === "string") {
    try {
      command.postData = encodeBody(body);
    } catch {
      send(capture.editor, { type: "send-failed", requestId, message: "请求体大小上限为 1 MiB。" });
      return;
    }
  }

  pending.sending = true;
  let message = "";
  try {
    await chrome.debugger.sendCommand(capture.target, "Fetch.continueRequest", command);
  } catch (error) {
    if (!requestExpired(error)) {
      pending.sending = false;
      send(capture.editor, { type: "send-failed", requestId, message: "浏览器未能继续发送该请求，请重试。" });
      return;
    }
    message = "网页已取消该请求，或请求已失效。";
  }
  capture.pending.delete(requestId);
  send(capture.editor, { type: "finished", requestId, message });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "request-editor" || port.sender?.url !== panelUrl) {
    return;
  }
  const editor = { port, closed: false, capture: null };
  port.onDisconnect.addListener(() => closeEditor(editor));
  port.onMessage.addListener((message) => {
    switch (message.type) {
      case "start":
        void startCapture(editor, message);
        break;
      case "stop":
        if (editor.capture && editor.capture.phase !== "starting") {
          void stopCapture(editor.capture);
        }
        break;
      case "resume":
        void resumeRequest(editor.capture, message);
        break;
    }
  });
});

chrome.debugger.onEvent.addListener((target, method, params) => {
  const capture = captures.get(target.tabId);
  if (!capture || method !== "Fetch.requestPaused") {
    return;
  }
  const { requestId, request, resourceType } = params;
  const endpoint = endpointOf(new URL(request.url));
  if (capture.phase === "active" && capture.pending.size < maxPending
      && capture.endpoints.has(endpoint) && resourceTypes.includes(resourceType)) {
    const body = editableBody(request);
    if (body !== null) {
      capture.pending.set(requestId, { sending: false });
      send(capture.editor, { type: "paused", requestId, endpoint, method: request.method, body });
      return;
    }
  }
  void passThrough(capture, requestId);
});

chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
  const capture = captures.get(tabId);
  if (capture) {
    finishCapture(capture, reason === "target_closed"
      ? "标签页已关闭，拦截已停止。"
      : "浏览器调试连接已断开，拦截已停止。");
  }
});
