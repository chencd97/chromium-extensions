const panelUrl = chrome.runtime.getURL("panel.html");
const resourceTypes = ["Fetch", "XHR"];
const maxBodyBytes = 1024 * 1024;
const maxBase64BodyLength = Math.ceil(maxBodyBytes / 3) * 4;
const maxPending = 20;
const responseMessageChunkSize = 256 * 1024;
const browserManagedHeaders = new Set(["host", "content-length", "transfer-encoding"]);
const responseFramingHeaders = new Set(["content-encoding", "content-length", "transfer-encoding", "trailer"]);
const errorResponseCodes = new Set([504, 500, 404, 403, 401]);
const charsetParameter = /;\s*charset\s*=\s*(?:"([^"]*)"|([^;"\s]+))/i;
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
      return { messageKey: "invalidEndpoint", messageValue: index + 1 };
    }
  }
  if (!endpoints.size) {
    return { messageKey: "missingEndpoint" };
  }
  return { endpoints };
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

function formatRequestHeaders(headers) {
  return Object.entries(headers)
    .filter(([name]) => !browserManagedHeaders.has(name.toLowerCase()))
    .map(([name, value]) => name + ": " + value)
    .join("\n");
}

function readHeaders(input, response = false) {
  const headers = [];
  const names = new Set();
  for (const [index, line] of input.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) {
      continue;
    }
    const separator = line.indexOf(":");
    const name = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).replace(/^[\t ]+|[\t ]+$/g, "");
    const key = name.toLowerCase();
    if (separator < 1 || !/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(name)
        || /[\u0000-\u0008\u000A-\u001F\u007F]/.test(value)) {
      return { messageKey: "invalidHeader", messageValue: index + 1 };
    }
    if (!response) {
      if (browserManagedHeaders.has(key)) {
        return { messageKey: "managedHeader", messageValue: index + 1 };
      }
      if (names.has(key)) {
        return { messageKey: "duplicateHeader", messageValue: index + 1 };
      }
      names.add(key);
    }
    headers.push({ name, value });
  }
  return { headers };
}

function isTextMediaType(type) {
  return type.startsWith("text/") || type === "application/x-www-form-urlencoded"
    || type === "application/json" || type.endsWith("+json");
}

function editableBody(request) {
  const contentType = headerValue(request.headers, "content-type");
  const [mediaType] = contentType.split(";");
  const type = mediaType.trim();
  const charset = contentType.match(/;\s*charset\s*=\s*"?([^;"\s]+)/)?.[1];
  const encoding = headerValue(request.headers, "content-encoding");
  if (!isTextMediaType(type) || (charset && charset !== "utf-8" && charset !== "utf8")
      || (encoding && encoding !== "identity") || !request.postDataEntries?.length) {
    return null;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const fragments = [];
  let size = 0;
  try {
    for (const { bytes } of request.postDataEntries) {
      if (typeof bytes !== "string" || bytes.length > maxBase64BodyLength) {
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

function encodeBytes(bytes) {
  // Encode chunks of whole Base64 groups to avoid buffering a second binary string.
  const chunkSize = 16383;
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))));
  }
  return chunks.join("");
}

function encodeRequestBody(body) {
  if (body.length > maxBodyBytes) {
    throw new RangeError("Body exceeds limit");
  }
  const bytes = new TextEncoder().encode(body);
  if (bytes.length > maxBodyBytes) {
    throw new RangeError("Body exceeds limit");
  }
  return encodeBytes(bytes);
}

function send(editor, message) {
  if (editor.closed) {
    return false;
  }
  try {
    editor.port.postMessage(message);
    return true;
  } catch {
    closeEditor(editor);
    return false;
  }
}

function finishCapture(capture, messageKey, error = false) {
  const { editor, target } = capture;
  if (editor.capture !== capture) {
    return;
  }
  captures.delete(target.tabId);
  capture.pending.clear();
  editor.capture = null;
  send(editor, { type: "idle", messageKey, error });
}

async function stopCapture(capture, messageKey = "captureStopped", error = false) {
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
        messageKey: released ? "detachFailedAfterRelease" : "detachFailed",
      });
      return;
    }
  }
  finishCapture(capture, messageKey, error);
}

function closeEditor(editor) {
  editor.closed = true;
  const capture = editor.capture;
  if (capture && capture.phase !== "starting") {
    void stopCapture(capture);
  }
}

async function startCapture(editor, { tabId, rules, interceptResponses }) {
  if (editor.closed || editor.capture) {
    return;
  }
  if (!Number.isInteger(tabId) || tabId < 0 || typeof rules !== "string") {
    send(editor, { type: "idle", messageKey: "pageUnavailable", error: true });
    return;
  }
  if (captures.has(tabId)) {
    send(editor, { type: "idle", messageKey: "captureAlreadyActive", error: true });
    return;
  }

  const { endpoints, messageKey, messageValue } = readEndpoints(rules);
  if (!endpoints) {
    send(editor, { type: "idle", messageKey, messageValue, error: true });
    return;
  }
  const target = { tabId };
  const capture = {
    editor,
    target,
    endpoints,
    interceptResponses: interceptResponses === true,
    phase: "starting",
    pending: new Map(),
  };
  captures.set(tabId, capture);
  editor.capture = capture;

  try {
    await chrome.debugger.attach(target, "1.3");
  } catch {
    finishCapture(capture, "attachFailed", true);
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
    await stopCapture(capture, "enableCaptureFailed", true);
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

async function passThrough(capture, requestId, response = false) {
  try {
    await chrome.debugger.sendCommand(capture.target, response ? "Fetch.continueResponse" : "Fetch.continueRequest", { requestId });
  } catch (error) {
    if (capture.phase === "active" && !requestExpired(error)) {
      await stopCapture(capture, "releaseFailed", true);
    }
  }
}

function requestCommand(pending, edits, interceptResponses) {
  const command = { requestId: pending.requestId };
  if (interceptResponses) {
    command.interceptResponse = true;
  }
  if (typeof edits?.headers === "string") {
    const result = readHeaders(edits.headers);
    if (result.messageKey) {
      return result;
    }
    command.headers = result.headers;
  }
  if (pending.queryUrl && typeof edits?.query === "string") {
    if (/[\r\n\t]/.test(edits.query)) {
      return { messageKey: "invalidQuery" };
    }
    const url = new URL(pending.queryUrl);
    url.search = edits.query ? "?" + edits.query : "";
    command.url = url.href;
  }
  if (pending.bodyEditable && typeof edits?.body === "string") {
    try {
      command.postData = encodeRequestBody(edits.body);
    } catch {
      return { messageKey: "bodyTooLarge" };
    }
  }
  return { method: "Fetch.continueRequest", command };
}

function headersForEditedResponse(headers, length) {
  const result = [];
  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (responseFramingHeaders.has(name)) {
      continue;
    }
    if (name === "content-type") {
      const value = charsetParameter.test(header.value)
        ? header.value.replace(charsetParameter, "; charset=utf-8")
        : header.value + "; charset=utf-8";
      result.push({ name: header.name, value });
    } else {
      result.push(header);
    }
  }
  result.push({ name: "Content-Length", value: String(length) });
  return result;
}

function responseCommand(pending, edits) {
  const bodyChunks = pending.editedBodyChunks;
  delete pending.editedBodyChunks;
  const command = { requestId: pending.requestId };
  const changeBody = edits?.bodyChanged === true && pending.bodyEditable;
  const changeHeaders = typeof edits?.headers === "string";
  if (!changeBody && !changeHeaders) {
    return { method: "Fetch.continueResponse", command };
  }

  let headers = pending.headers;
  if (changeHeaders) {
    const result = readHeaders(edits.headers, true);
    if (result.messageKey) {
      return result;
    }
    headers = result.headers;
  }
  command.responseCode = pending.statusCode;
  // HTTP/2 and HTTP/3 responses can have an empty reason phrase.
  if (pending.statusText?.trim()) {
    command.responsePhrase = pending.statusText;
  }
  if (!changeBody) {
    command.responseHeaders = headers;
    return { method: "Fetch.continueResponse", command };
  }

  try {
    const bytes = new TextEncoder().encode(bodyChunks?.join("") ?? "");
    command.body = encodeBytes(bytes);
    command.responseHeaders = headersForEditedResponse(headers, bytes.length);
  } catch {
    return { messageKey: "responseEncodeFailed" };
  }
  return { method: "Fetch.fulfillRequest", command };
}

function emptyErrorResponseCommand(pending, responseCode) {
  if (!pending.response || !errorResponseCodes.has(responseCode)) {
    return { messageKey: "invalidErrorResponseCode" };
  }
  const responseHeaders = pending.headers.filter(({ name }) => name.toLowerCase().startsWith("access-control-"));
  responseHeaders.push({ name: "Content-Length", value: "0" }, { name: "Cache-Control", value: "no-store" });
  return {
    method: "Fetch.fulfillRequest",
    command: {
      requestId: pending.requestId,
      responseCode,
      responseHeaders,
      // Omitting body at the response stage would reuse the original body.
      body: "",
    },
  };
}

async function sendResumeCommand(capture, { method, command }) {
  try {
    await chrome.debugger.sendCommand(capture.target, method, command);
  } catch (error) {
    if (capture.phase !== "active" || command.responseCode === undefined || command.responsePhrase !== undefined
        || !error.message.includes("Invalid http status code or phrase")) {
      throw error;
    }
    // Chromium requires an explicit phrase when the status code has no default.
    await chrome.debugger.sendCommand(capture.target, method, { ...command, responsePhrase: "Unknown Status" });
  }
}

async function resumeItem(capture, { itemId, edits, errorResponseCode }) {
  const pending = capture?.pending.get(itemId);
  if (!pending || pending.sending || pending.reading || capture.phase !== "active") {
    return;
  }
  let operation;
  if (errorResponseCode !== undefined) {
    operation = emptyErrorResponseCommand(pending, errorResponseCode);
  } else if (pending.response) {
    operation = responseCommand(pending, edits);
  } else {
    operation = requestCommand(pending, edits, capture.interceptResponses);
  }
  if (operation.messageKey) {
    const { messageKey, messageValue } = operation;
    send(capture.editor, { type: "send-failed", itemId, messageKey, messageValue });
    return;
  }
  pending.sending = true;
  let expired = false;
  try {
    await sendResumeCommand(capture, operation);
  } catch (error) {
    if (!requestExpired(error)) {
      pending.sending = false;
      const messageKey = pending.response ? "responseResumeFailed" : "requestResumeFailed";
      send(capture.editor, { type: "send-failed", itemId, messageKey });
      return;
    }
    expired = true;
  }
  capture.pending.delete(itemId);
  send(capture.editor, { type: "finished", itemId, expired, errorResponseCode });
}

function responseTextCharset(request, status, headers) {
  if (status < 200 || status === 204 || status === 205 || (status >= 300 && status < 400)
      || request.method === "HEAD") {
    return null;
  }
  const contentType = headers.find(({ name }) => name.toLowerCase() === "content-type")?.value ?? "";
  const [mediaType] = contentType.toLowerCase().split(";");
  const type = mediaType.trim();
  const text = isTextMediaType(type) || type === "application/xml" || type.endsWith("+xml")
    || type === "application/javascript";
  const length = headers.find(({ name }) => name.toLowerCase() === "content-length")?.value;
  if (!text || type === "text/event-stream" || (length !== undefined && Number(length) === 0)) {
    return null;
  }
  const charset = contentType.match(charsetParameter);
  return charset?.[1] || charset?.[2] || "utf-8";
}

function decodeResponseBody({ body, base64Encoded }, charset) {
  if (!base64Encoded) {
    return body;
  }
  const decoder = new TextDecoder(charset, { fatal: true, ignoreBOM: true });
  const chunks = [];
  const chunkSize = 65536;
  for (let offset = 0; offset < body.length; offset += chunkSize) {
    const binary = atob(body.slice(offset, offset + chunkSize));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    chunks.push(decoder.decode(bytes, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function pauseResponse(capture, params, endpoint) {
  const { requestId, request, responseStatusCode, responseStatusText, responseHeaders = [] } = params;
  const itemId = "response:" + requestId;
  const charset = responseTextCharset(request, responseStatusCode, responseHeaders);
  const pending = {
    requestId,
    response: true,
    headers: responseHeaders,
    statusCode: responseStatusCode,
    statusText: responseStatusText,
    reading: charset !== null,
    sending: false,
  };
  capture.pending.set(itemId, pending);
  const headers = responseHeaders.map(({ name, value }) => name + ": " + value).join("\n");
  send(capture.editor, {
    type: "paused",
    itemId,
    endpoint,
    method: request.method,
    headers,
    responseStatusCode,
    reading: pending.reading,
  });
  if (!pending.reading || capture.phase !== "active") {
    return;
  }

  let body = null;
  try {
    const result = await chrome.debugger.sendCommand(capture.target, "Fetch.getResponseBody", { requestId });
    body = decodeResponseBody(result, charset);
  } catch {
    // A response that cannot be previewed can still be released unchanged.
  }
  if (capture.pending.get(itemId) !== pending || capture.phase !== "active") {
    return;
  }
  if (body !== null) {
    for (let offset = 0; offset < body.length; offset += responseMessageChunkSize) {
      const chunk = body.slice(offset, offset + responseMessageChunkSize);
      if (!send(capture.editor, { type: "response-body-chunk", itemId, chunk })) {
        return;
      }
    }
  }
  pending.reading = false;
  pending.bodyEditable = body !== null;
  send(capture.editor, { type: "response-body", itemId, available: pending.bodyEditable });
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
        void resumeItem(editor.capture, message);
        break;
      case "response-edit-chunk": {
        const pending = editor.capture?.pending.get(message.itemId);
        if (editor.capture?.phase === "active" && pending?.response && pending.bodyEditable
            && !pending.sending && typeof message.chunk === "string") {
          (pending.editedBodyChunks ??= []).push(message.chunk);
        }
        break;
      }
    }
  });
});

chrome.debugger.onEvent.addListener((target, method, params) => {
  const capture = captures.get(target.tabId);
  if (!capture || method !== "Fetch.requestPaused") {
    return;
  }
  const { requestId, request, resourceType } = params;
  const response = params.responseStatusCode !== undefined || params.responseErrorReason !== undefined;
  if (capture.phase !== "active" || capture.pending.size >= maxPending) {
    void passThrough(capture, requestId, response);
    return;
  }

  const url = new URL(request.url);
  const endpoint = endpointOf(url);
  if (response) {
    if (capture.interceptResponses && params.responseStatusCode !== undefined && !params.responseErrorReason) {
      void pauseResponse(capture, params, endpoint);
    } else {
      void passThrough(capture, requestId, true);
    }
    return;
  }
  if (!capture.endpoints.has(endpoint) || !resourceTypes.includes(resourceType)) {
    void passThrough(capture, requestId);
    return;
  }

  const itemId = "request:" + requestId;
  const query = request.method === "GET" ? url.search.slice(1) : null;
  const body = editableBody(request);
  capture.pending.set(itemId, {
    requestId,
    queryUrl: query === null ? null : request.url,
    bodyEditable: body !== null,
    sending: false,
  });
  const headers = formatRequestHeaders(request.headers);
  send(capture.editor, { type: "paused", itemId, endpoint, method: request.method, headers, query, body });
});

chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
  const capture = captures.get(tabId);
  if (capture) {
    finishCapture(capture, reason === "target_closed" ? "debuggerTargetClosed" : "debuggerDisconnected");
  }
});
