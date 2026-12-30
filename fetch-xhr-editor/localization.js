(() => {
  "use strict";

  const messages = {
    extensionName: ["网页请求编辑器", "Web Request Editor"],
    settings: ["设置", "Settings"],
    close: ["关闭", "Close"],
    endpoints: ["接口地址", "Endpoint URLs"],
    endpointHint: ["每行一个 HTTP(S) 地址，按协议、主机、端口和路径匹配，忽略查询参数。", "Enter one HTTP(S) URL per line. Rules match the scheme, host, port, and path, ignoring query parameters."],
    interceptResponses: ["拦截对应响应", "Intercept matching responses"],
    startCapture: ["拦截当前标签页", "Intercept this tab"],
    stopCapture: ["停止拦截", "Stop interception"],
    pendingCount: ["待处理请求与响应（{0}）", "Pending requests and responses ({0})"],
    requestHeaders: ["请求头", "Request headers"],
    headersHint: ["每行一个请求头，格式为「名称: 值」。", "Enter one header per line as Name: Value."],
    requestQuery: ["GET 查询参数", "GET query parameters"],
    queryHint: ["例如 page=2&tag=a&tag=b。清空可移除所有查询参数。", "For example, page=2&tag=a&tag=b. Clear the field to remove all query parameters."],
    requestBody: ["请求体", "Request body"],
    requestBodyUnavailable: ["此请求的请求体无法作为文本编辑。", "This request has no editable text body."],
    sendOriginal: ["原样发送", "Send original"],
    sendEdited: ["修改后发送", "Send edited"],
    responseHeaders: ["响应头（HTTP {0}）", "Response headers (HTTP {0})"],
    responseHeadersHint: ["每行一个响应头，格式为「名称: 值」。同名响应头可分行填写。", "Enter one header per line as Name: Value. Repeat the name on separate lines for multiple values."],
    responseBody: ["响应体", "Response body"],
    releaseResponse: ["原样放行", "Release original"],
    releaseEditedResponse: ["修改后放行", "Release edited"],
    emptyErrorResponse: ["模拟错误响应（空正文）", "Simulate an empty error response"],
    errorResponse504: ["504 网关超时", "504 Gateway Timeout"],
    errorResponse500: ["500 服务器内部错误", "500 Internal Server Error"],
    errorResponse404: ["404 未找到", "404 Not Found"],
    errorResponse403: ["403 禁止访问", "403 Forbidden"],
    errorResponse401: ["401 未认证", "401 Unauthorized"],
    releaseHint: ["停止拦截或关闭侧边栏会原样放行待处理的请求与响应。", "Stopping interception or closing the side panel resumes pending requests and responses as received."],

    captureStarting: ["正在连接当前标签页……", "Connecting to the current tab…"],
    captureActive: ["正在拦截启动时选中的标签页。", "Intercepting requests in the tab you started with."],
    captureStopping: ["正在停止拦截……", "Stopping interception…"],
    captureStopped: ["拦截已停止。", "Interception stopped."],
    noTab: ["没有可拦截的标签页。", "No tab is available for interception."],
    pageUnavailable: ["请在普通网页打开侧边栏后重试。", "Open the side panel on a regular web page and try again."],
    backgroundDisconnected: ["与后台的连接已断开，请重新开始拦截。", "The connection to the extension was lost. Start interception again."],
    openCaptureFailed: ["无法打开请求拦截会话，请重试。", "Couldn't open an interception session. Try again."],
    captureAlreadyActive: ["这个标签页已有请求编辑会话。", "This tab already has a request editing session."],
    invalidEndpoint: ["第 {0} 行请输入完整的 HTTP(S) 地址，省略用户名和密码。", "Enter a complete HTTP(S) URL on line {0}. Leave out the username and password."],
    missingEndpoint: ["请填写至少一个接口地址。", "Enter at least one endpoint URL."],
    endpointsReadFailed: ["无法读取已保存的接口地址。", "Couldn't load the saved endpoint URLs."],
    endpointsSaveFailed: ["正在拦截。接口地址保存失败。", "Interception is active. The endpoint URLs couldn't be saved."],
    attachFailed: ["无法连接当前标签页。请确认网页可调试，并关闭同标签页的开发者工具后重试。", "Couldn't connect to this tab. Use a debuggable web page and close DevTools on that tab, then try again."],
    enableCaptureFailed: ["无法启用请求拦截。", "Couldn't enable request interception."],
    releaseFailed: ["浏览器无法放行请求，拦截已停止。", "The browser couldn't resume a request. Interception stopped."],
    debuggerTargetClosed: ["标签页已关闭，拦截已停止。", "The tab closed. Interception stopped."],
    debuggerDisconnected: ["浏览器调试连接已断开，拦截已停止。", "The browser disconnected the debugger. Interception stopped."],
    detachFailedAfterRelease: ["请求已放行。请重试停止拦截，或通过浏览器的调试提示断开连接。", "Requests were resumed. Try stopping interception again or disconnect using the browser's debugging banner."],
    detachFailed: ["请重试停止拦截，或通过浏览器的调试提示断开连接。", "Try stopping interception again or disconnect using the browser's debugging banner."],
    requestResuming: ["正在继续请求……", "Resuming the request…"],
    requestContinued: ["请求已继续发送。", "The request was resumed."],
    requestExpired: ["网页已取消该请求，或请求已失效。", "The page canceled the request or the request expired."],
    requestResumeFailed: ["浏览器未能继续发送该请求，请重试。", "The browser couldn't resume that request. Try again."],
    invalidHeader: ["第 {0} 行的头部字段格式无效，请使用「名称: 值」。", "The header on line {0} is invalid. Use Name: Value."],
    managedHeader: ["第 {0} 行的请求头由浏览器生成，请移除该行。", "The browser generates the header on line {0}. Remove that line."],
    duplicateHeader: ["第 {0} 行的请求头名称重复。", "The header name on line {0} is duplicated."],
    invalidQuery: ["请在一行内填写查询参数。", "Enter the query parameters on a single line."],
    bodyTooLarge: ["请求体大小上限为 1 MiB。", "The request body limit is 1 MiB."],
    responseReading: ["正在读取响应体……", "Reading the response body…"],
    responseBodyUnavailable: ["此响应无可编辑的文本正文，可编辑上方的响应头。", "This response has no editable text body. Its headers can still be edited above."],
    responseEncodeFailed: ["无法编码修改后的响应体，请缩短内容或选择原样放行。", "Couldn't encode the edited response body. Shorten it or release the original response."],
    responseResuming: ["正在放行响应……", "Releasing the response…"],
    responseContinued: ["响应已放行。", "The response was released."],
    errorResponseSent: ["已向网页返回 HTTP {0} 空响应。", "Returned an empty HTTP {0} response to the page."],
    invalidErrorResponseCode: ["无法模拟这个 HTTP 状态码。", "This HTTP status code cannot be simulated."],
    responseResumeFailed: ["浏览器未能放行该响应，请重试。", "The browser couldn't release that response. Try again."],

    theme: ["主题", "Theme"],
    followSystem: ["跟随系统", "System"],
    light: ["白天", "Light"],
    dark: ["暗黑", "Dark"],
    themeReadFailed: ["无法读取已保存的主题。", "Couldn't load the saved theme."],
    themeSaveFailed: ["主题保存失败，请重试。", "Couldn't save the theme. Try again."],
    language: ["语言", "Language"],
    followBrowser: ["跟随浏览器", "Browser"],
    languageReadFailed: ["读取语言设置失败，当前跟随浏览器。", "Couldn't load the language setting. Using the browser language."],
    languageSaveFailed: ["保存语言设置失败，请重试。", "Couldn't save the language setting. Try again."],
    installedVersion: ["版本 {0}", "Version {0}"],
    checkUpdate: ["检查更新", "Check for updates"],
    githubProject: ["项目主页", "Project on GitHub"],
    openOnGitHub: ["在 GitHub 打开项目主页", "Open the project on GitHub"],
    updateChecking: ["正在检查版本……", "Checking for updates…"],
    updateMissing: ["GitHub main 分支尚无该插件的版本文件。", "GitHub's main branch has no version file for this extension yet."],
    updateFound: ["发现新版本 {0}。", "Version {0} is available."],
    updateLocalNewer: ["本地版本较新，GitHub 上为 {0}。", "Your version is newer than GitHub's version {0}."],
    updateCurrent: ["当前已是最新版本。", "You're up to date."],
    updateFailed: ["无法获取 GitHub 版本，请检查网络后重试。", "Couldn't get the version from GitHub. Check your connection and try again."],
  };

  function resolveLanguage(preference) {
    if (preference === "zh-CN" || preference === "en") {
      return preference;
    }
    return /^zh(?:[-_]|$)/i.test(chrome.i18n.getUILanguage()) ? "zh-CN" : "en";
  }

  function translate(language, key, ...values) {
    if (!Object.hasOwn(messages, key)) {
      return key;
    }
    const message = messages[key][language === "zh-CN" ? 0 : 1];
    return message.replace(/\{(\d+)\}/g, (placeholder, index) => values[index] ?? placeholder);
  }

  globalThis.requestEditorI18n = { resolveLanguage, translate };
})();
