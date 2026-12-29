(() => {
  "use strict";

  const messages = {
    extensionName: ["网页连点助手", "Page Auto Clicker"],
    settings: ["设置", "Settings"],
    closeSettings: ["关闭设置", "Close settings"],
    close: ["关闭", "Close"],

    taskSettings: ["任务设置", "Task settings"],
    taskMode: ["任务模式", "Task mode"],
    refreshPage: ["整页刷新", "Refresh"],
    clickButton: ["点击按钮", "Click button"],
    clickPoint: ["点击坐标", "Click point"],
    refreshSettings: ["刷新设置", "Refresh settings"],
    refreshInterval: ["刷新间隔", "Refresh interval"],
    hardRefresh: ["清空缓存并硬性重新加载", "Clear cache and hard reload"],
    hardRefreshHelp: ["只清理当前站点的 HTTP 缓存，保留 Cookie 和网站存储。", "Clears this site's HTTP cache and keeps cookies and site storage."],
    clickSettings: ["点击设置", "Click settings"],
    viewportCoordinates: ["视口坐标", "Viewport coordinates"],
    xPixels: ["X（像素）", "X (px)"],
    yPixels: ["Y（像素）", "Y (px)"],
    coordinateOrigin: ["以网页可见区域左上角为原点。", "Coordinates start at the top-left of the visible page."],
    addCoordinate: ["添加坐标", "Add point"],
    pickButton: ["在网页上选取按钮", "Pick a button on the page"],
    pickCoordinates: ["在网页上选取坐标", "Pick a point on the page"],
    clickSequence: ["点击顺序", "Click sequence"],
    clickInterval: ["点击间隔", "Click interval"],
    repeatFromFirst: ["回到第 1 项", "Back to step 1"],
    repeatDelay: ["每轮结束后等待", "Wait between rounds"],
    afterClickDelay: ["点击后等待", "Wait after click"],
    savedButton: ["已选按钮", "Selected button"],
    moveUp: ["上移", "Up"],
    moveDown: ["下移", "Down"],
    remove: ["删除", "Remove"],
    moveItemUp: ["上移第 {0} 项", "Move step {0} up"],
    moveItemDown: ["下移第 {0} 项", "Move step {0} down"],
    removeItem: ["删除第 {0} 项", "Remove step {0}"],
    milliseconds: ["毫秒", "ms"],
    seconds: ["{0} 秒", "{0} s"],
    presetSeconds: ["{0}秒", "{0} s"],
    setIntervalTo: ["将间隔设为 {0} 秒", "Set interval to {0} s"],
    intervalSummary: ["{0} ms · {1} 秒", "{0} ms · {1} s"],
    stepWaitSummary: ["等待 {0} ms · {1} 秒", "Wait {0} ms · {1} s"],
    invalidInterval: ["待填写有效间隔", "Enter a valid interval"],

    connecting: ["连接中", "Connecting"],
    disconnected: ["无法连接", "Disconnected"],
    running: ["运行中", "Running"],
    picking: ["选取中", "Picking"],
    stopped: ["已停止", "Stopped"],
    startRefresh: ["开始刷新", "Start refreshing"],
    startClick: ["开始点击", "Start clicking"],
    stopTask: ["停止任务", "Stop task"],
    cancelPick: ["取消选取", "Cancel selection"],
    waitingForPage: ["正在刷新或等待页面加载", "Refreshing or waiting for the page to load"],
    untilRefresh: ["距下次刷新", "Until next refresh"],
    untilClick: ["距下次点击", "Until next click"],
    untilStep: ["距第 {0} 项点击", "Until step {0}"],
    pickInstruction: ["点击网页选取目标，按 Esc 取消。", "Click a target on the page. Press Esc to cancel."],
    pickFirst: ["请先在网页上选取按钮。", "Pick a button on the page first."],
    pageUnavailable: ["无法访问当前页面，请在普通网页上重新打开扩展。", "This page is unavailable. Open the extension on a regular web page."],
    stopFailed: ["停止失败，请重试。", "Couldn't stop the task. Try again."],
    pageDisconnected: ["已与网页断开连接，请重新打开扩展。", "Connection to the page was lost. Reopen the extension."],
    missingCoordinates: ["请输入 X 和 Y 坐标。", "Enter both X and Y coordinates."],
    durationValidation: ["请输入 {0} 到 {1} 之间的整数毫秒值。", "Enter a whole number from {0} to {1} ms."],
    coordinateValidation: ["请输入大于或等于 {0} 的数字。", "Enter a number greater than or equal to {0}."],

    theme: ["主题", "Theme"],
    followSystem: ["跟随系统", "System"],
    light: ["白天", "Light"],
    dark: ["暗黑", "Dark"],
    themeReadFailed: ["读取主题失败，当前跟随系统。", "Couldn't load the theme. Using the system theme."],
    themeSaveFailed: ["保存主题失败，请重试。", "Couldn't save the theme. Try again."],
    language: ["语言", "Language"],
    followBrowser: ["跟随浏览器", "Browser"],
    languageReadFailed: ["读取语言设置失败，当前跟随浏览器。", "Couldn't load the language setting. Using the browser language."],
    languageSaveFailed: ["保存语言设置失败，请重试。", "Couldn't save the language setting. Try again."],
    installedVersion: ["版本 {0}", "Version {0}"],
    checkUpdate: ["检查更新", "Check for updates"],
    githubProject: ["GitHub 项目", "Project on GitHub"],
    openOnGitHub: ["在 GitHub 打开项目", "Open the project on GitHub"],
    updateChecking: ["正在检查更新…", "Checking for updates…"],
    updateFound: ["发现新版本 {0}。", "Version {0} is available."],
    updateCurrent: ["当前已是最新版本。", "You're up to date."],
    updateLocalNewer: ["本地版本较新，GitHub 上为 {0}。", "Your version is newer than GitHub's version {0}."],
    updateFailed: ["无法获取 GitHub 版本，请检查网络后重试。", "Couldn't get the version from GitHub. Check your connection and try again."],

    stopCurrentTask: ["请先停止当前任务。", "Stop the current task first."],
    taskAlreadyRunning: ["已有任务正在运行，请先停止当前任务。", "A task is already running. Stop it first."],
    pageChanged: ["网页已切换，请在当前网页重新操作。", "The page changed. Try again on the current page."],
    hardRefreshUnsupported: ["强制刷新仅支持 HTTP 或 HTTPS 网页。", "Hard reload is available on HTTP and HTTPS pages only."],
    refreshFailed: ["刷新失败，将按设定间隔重试。", "Couldn't refresh the page. The task will retry after the set interval."],
    buttonNotFound: ["暂时找不到当前按钮，出现后会继续。", "The button is missing. Clicking will resume when it reappears."],
    noElementAtPoint: ["当前坐标没有可点击的网页元素。", "There's no clickable element at these coordinates."],
    targetUnavailable: ["当前目标暂不可用，恢复后会继续。", "The target is unavailable. Clicking will resume when it's available."],
    unsupportedClick: ["当前元素不支持按钮点击。", "This element doesn't support button clicks."],
    pickButtonHint: ["点击要选取的按钮 · Esc 取消", "Click a button to select it · Esc to cancel"],
    pickPointHint: ["点击要记录的位置 · Esc 取消", "Click a point to record it · Esc to cancel"],
    pickMainPageHint: ["请选择主网页中的目标 · Esc 取消", "Choose a target on the main page · Esc to cancel"],
    savePickedFailed: ["保存页面配置失败，请重新选取。", "Couldn't save the selection. Pick the target again."],
    pageSettingsReadFailed: ["读取页面配置失败，请重新打开扩展。", "Couldn't load the page settings. Reopen the extension."],
    stopCurrentOperation: ["请先停止当前操作。", "Stop the current action first."],
    invalidRefreshInterval: ["请输入至少 100 毫秒的刷新间隔。", "Enter a refresh interval of at least 100 ms."],
    invalidClickInterval: ["请输入至少 100 毫秒的有效间隔。", "Enter a valid interval of at least 100 ms."],
    pointOutsideViewport: ["坐标需位于网页当前的可见区域内。", "Coordinates must be inside the visible page."],
    pointNotClickable: ["请选择主网页中可点击的位置。", "Choose a clickable point on the main page."],
    addPointFirst: ["请先添加坐标。", "Add a point first."],
    selectMode: ["请选择任务模式。", "Choose a task mode."],
    pageSettingsSaveFailed: ["保存页面配置失败，请重试。", "Couldn't save the page settings. Try again."],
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

  globalThis.pageAutoClickerI18n = { resolveLanguage, translate };
})();
