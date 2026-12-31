// Guard against nesting: if this tabs page was loaded inside another tab's
// iframe, it would show a second address bar. Fall back to the home page.
try {
  const parentFrames = window.parent !== window ? window.parent.document.getElementById("frame-container") : null;
  if (parentFrames && window.frameElement?.parentElement === parentFrames) {
    location.replace("/notes");
  }
} catch {}

function isUrl(val = "") {
  return /^http(s?):\/\//.test(val) || (val.includes(".") && val[0] !== " ");
}

function prependHttps(url) {
  return url.startsWith("http://") || url.startsWith("https://") ? url : `https://${url}`;
}

// Navigate a tab iframe with location.replace so each visited site does not
// add an entry to the browser's joint session history (setting iframe.src
// would). Falls back to src if the frame window is not reachable yet.
function navigateFrameWithoutHistory(frame, url) {
  try {
    frame.contentWindow.location.replace(new URL(url, window.location.origin).href);
  } catch {
    frame.src = url;
  }
}

function isScramjetEnabled(proxyOverride) {
  return (proxyOverride ?? store.get("proxy")) === "sj";
}

async function encodeProxyUrl(url, proxyOverride) {
  if (isScramjetEnabled(proxyOverride)) {
    if (window.__ready && !window.__urls?.encodeUrl) {
      await Promise.race([window.__ready.catch(() => {}), new Promise(resolve => setTimeout(resolve, 3000))]);
    }
    if (window.__urls?.encodeUrl) return window.__urls.encodeUrl(url);
  }
  return `/uv/${__uv$config.encodeUrl ? __uv$config.encodeUrl(url) : window.encode.xor(url)}`;
}

function encodeProxyUrlSync(url) {
  if (isScramjetEnabled() && window.__urls?.encodeUrl) return window.__urls.encodeUrl(url);
  return `/uv/${__uv$config.encodeUrl ? __uv$config.encodeUrl(url) : window.encode.xor(url)}`;
}

window.__mkurl = encodeProxyUrlSync;

function realUrlOf(frame) {
  try {
    const href = frame.contentWindow.location.href;
    if (href.includes("/uv/scramjet/")) return window.__urls?.decodeUrl ? window.__urls.decodeUrl(href) : null;
    if (href.includes("/uv/")) {
      const path = href.replace(window.location.origin, "").replace("/uv/", "");
      return __uv$config.decodeUrl ? __uv$config.decodeUrl(path) : window.decode.xor(path);
    }
    return href;
  } catch {
    return null;
  }
}

function realDestinationOf(url, base) {
  const absolute = resolveAgainst(url, base);
  if (absolute.includes("/uv/scramjet/") && window.__urls?.decodeUrl) return window.__urls.decodeUrl(absolute);
  return absolute;
}

function realUrlFromHref(href) {
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return url.href;
    if (url.pathname.includes("/uv/scramjet/")) return window.__urls?.decodeUrl ? window.__urls.decodeUrl(url.href) : null;
    if (url.pathname.startsWith("/uv/")) {
      const path = url.href.replace(window.location.origin, "").replace("/uv/", "");
      return __uv$config.decodeUrl ? __uv$config.decodeUrl(path) : window.decode.xor(path);
    }
    return null;
  } catch {
    return null;
  }
}

function resolveAgainst(url, base) {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

const addressBar = (() => {
  const ZERO_WIDTH_RE = /​|‌|‍|‎|‏|⁠|﻿/g;
  let addressValue = "";
  let addressEditing = false;

  const INTERNAL_PAGES = {
    home: { route: "/notes", title: "New Tab", displayUrl: "interstellar://newtab" },
    apps: { route: "/tools", title: "Apps", displayUrl: "interstellar://apps" },
    games: { route: "/quiz", title: "Games", displayUrl: "interstellar://games" },
    settings: { route: "/memo", title: "Settings", displayUrl: "interstellar://settings" },
  };

  function internalPageForUrl(href) {
    let url;
    try {
      url = new URL(href, window.location.origin);
    } catch {
      return null;
    }
    if (url.origin !== window.location.origin) return null;
    return Object.values(INTERNAL_PAGES).find(page => new URL(page.route, window.location.origin).pathname === url.pathname) ?? null;
  }

  function internalPageOf(frame) {
    try {
      return internalPageForUrl(frame.contentWindow.location.href);
    } catch {
      return null;
    }
  }

  function addrInput() {
    return document.getElementById("input");
  }

  function stripZeroWidth(text) {
    return text.replace(ZERO_WIDTH_RE, "");
  }

  function laceKeywords(url) {
    return window.laceTitle ? window.laceTitle(url, false) : url;
  }

  // Page URLs are hidden by default: the address bar shows a neutral
  // label instead of the real URL. Focusing the bar reveals it for
  // editing, and the "showUrl" setting restores always-visible URLs.
  function showUrlEnabled() {
    try { return store.get("showUrl") === "true"; } catch { return false; }
  }

  function renderAddress() {
    const input = addrInput();
    if (!input) return;
    if (!addressValue) input.value = "";
    else if (addressEditing) input.value = addressValue;
    else if (showUrlEnabled() || addressValue.startsWith("interstellar://")) input.value = laceKeywords(addressValue);
    else input.value = "でんたく";
  }

  function setAddress(url) {
    addressValue = url || "";
    renderAddress();
  }

  function setupAddressBar() {
    const input = addrInput();
    if (!input) return;
    input.addEventListener("focus", () => {
      addressEditing = true;
      renderAddress();
      input.select();
    });
    input.addEventListener("blur", () => {
      addressEditing = false;
      renderAddress();
    });

    input.addEventListener("copy", event => {
      try {
        const start = input.selectionStart;
        const end = input.selectionEnd;
        if (start == null || end == null || start === end) return;
        const selected = input.value.slice(start, end);
        const cleaned = stripZeroWidth(selected);
        if (cleaned === selected) return;
        if (event.clipboardData && typeof event.clipboardData.setData === "function") {
          event.clipboardData.setData("text/plain", cleaned);
          event.preventDefault();
        }
      } catch {}
    });
    input.addEventListener("paste", event => {
      try {
        const pasted = event.clipboardData ? event.clipboardData.getData("text/plain") : null;
        if (pasted == null) return;
        const cleaned = stripZeroWidth(pasted);
        if (cleaned === pasted) return;
        event.preventDefault();
        insertCleanText(input, cleaned);
      } catch {}
    });
    renderAddress();
  }

  function insertCleanText(input, text) {
    if (typeof input.setRangeText === "function") {
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.setRangeText(text, start, end, "end");
    } else {
      input.value += text;
    }
  }

  function updateAddressBar() {
    const activeIframe = document.querySelector("#frame-container iframe.active");
    if (!activeIframe) return;
    if (activeIframe.dataset.blockedUrl) {
      addressBar.setAddress(activeIframe.dataset.blockedUrl);
      return;
    }

    let currentUrl;
    try {
      if (activeIframe.contentWindow.document.readyState !== "complete") return;
      currentUrl = activeIframe.contentWindow.document.location.href;
    } catch {
      return;
    }

    const input = document.getElementById("input");
    if (!input) return;

    const blockedFrom = new URL(currentUrl).pathname === "/block.html" ? decodeURIComponent(new URL(currentUrl).hash.slice(1)) : "";
    if (blockedFrom.includes("|")) {
      addressBar.setAddress(blockedFrom.slice(blockedFrom.indexOf("|") + 1));
      return;
    }

    const page = internalPageOf(activeIframe);
    if (page) {
      setAddress(page.displayUrl);
      return;
    }

    if (currentUrl.includes("/uv/scramjet/")) {
      if (window.__urls?.decodeUrl) {
        setAddress(window.__urls.decodeUrl(currentUrl));
      } else {
        setAddress(currentUrl);
      }
    } else if (currentUrl.includes("/uv/")) {
      const path = currentUrl.replace(window.location.origin, "").replace("/uv/", "");
      setAddress(__uv$config.decodeUrl ? __uv$config.decodeUrl(path) : window.decode.xor(path));
    } else {
      setAddress(currentUrl.replace(window.location.origin, ""));
    }
  }

  return {
    INTERNAL_PAGES,
    internalPageForUrl,
    internalPageOf,
    setAddress,
    updateAddressBar,
    setupAddressBar,
    stripZeroWidth,
    laceKeywords,
  };
})();

function reload() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (activeIframe) {
    activeIframe.contentWindow.location.reload();
    addressBar.updateAddressBar();
  } else {
    console.error("No active iframe found");
  }
}

function popoutTab() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (!activeIframe) {
    console.error("No active iframe found");
    return;
  }

  const newWindow = window.open("about:blank", "_blank");
  if (!newWindow) return;

  const cloakName = store.get("name") || "My Drive - Google Drive";
  const cloakIcon = store.get("icon") || "https://ssl.gstatic.com/docs/doclist/images/drive_2022q3_32dp.png";

  newWindow.document.title = (window.laceTitle || addressBar.laceKeywords)(cloakName);

  const link = newWindow.document.createElement("link");
  link.rel = "icon";
  link.href = absoluteUrl(encodeURI(cloakIcon));
  newWindow.document.head.appendChild(link);

  const newIframe = newWindow.document.createElement("iframe");
  const style = newIframe.style;
  style.position = "fixed";
  style.top = style.bottom = style.left = style.right = 0;
  style.border = style.outline = "none";
  style.width = style.height = "100%";
  newIframe.src = activeIframe.src;

  newWindow.document.body.appendChild(newIframe);
}

function toggleDevTools() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (!activeIframe) {
    console.error("No active iframe found");
    return;
  }

  const iframeWindow = activeIframe.contentWindow;
  if (!iframeWindow) {
    console.error("No content window found for the active iframe");
    return;
  }

  if (iframeWindow.eruda) {
    if (iframeWindow.eruda._isInit) {
      iframeWindow.eruda.destroy();
    } else {
      console.error("Eruda is not initialized in the active iframe");
    }
    return;
  }

  const iframeDocument = activeIframe.contentDocument;
  if (!iframeDocument) {
    console.error("No content document found for the active iframe");
    return;
  }

  const script = iframeDocument.createElement("script");
  script.src = "https://cdn.jsdelivr.net/npm/eruda";
  script.onload = () => {
    if (!iframeWindow.eruda) {
      console.error("Failed to load Eruda in the active iframe");
      return;
    }
    iframeWindow.eruda.init();
    iframeWindow.eruda.show();
  };
  iframeDocument.head.appendChild(script);
}

function toggleFullscreen() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (!activeIframe) {
    console.error("No active iframe found");
    return;
  }

  if (activeIframe.contentDocument.fullscreenElement) {
    activeIframe.contentDocument.exitFullscreen();
  } else {
    activeIframe.contentDocument.documentElement.requestFullscreen();
  }
}

function goHome() {
  window.location.replace(addressBar.INTERNAL_PAGES.home.route);
}

function goBack() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (activeIframe) {
    activeIframe.contentWindow.history.back();
    addressBar.updateAddressBar();
  } else {
    console.error("No active iframe found");
  }
}

function goForward() {
  const activeIframe = document.querySelector("#frame-container iframe.active");
  if (activeIframe) {
    activeIframe.contentWindow.history.forward();
    addressBar.updateAddressBar();
  } else {
    console.error("No active iframe found");
  }
}

window.addEventListener("load", () => {
  navigator.serviceWorker.register("../sw.js", { scope: "/uv/" }).catch(err => console.error("[SW] registration failed:", err));

  const form = document.getElementById("search-form");
  const input = document.getElementById("input");

  addressBar.setupAddressBar();

  if (form && input) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      await navigateActiveTab(toTargetUrl(input.value));
      input.blur();
    });
  }

  async function navigateFrame(frame, url, proxyOverride) {
    if (window.__settled) await window.__settled();
    const verdict = await window.blockPages.check(url);
    if (verdict) {
      frame.dataset.blockedUrl = url;
      navigateFrameWithoutHistory(frame, window.blockPages.pageUrl(url, verdict));
      frame.dataset.tabUrl = url;
      if (frame.classList.contains("active")) addressBar.setAddress(url);
      return;
    }
    const proxyUrl = await encodeProxyUrl(url, proxyOverride);
    delete frame.dataset.blockedUrl;
    navigateFrameWithoutHistory(frame, proxyUrl);
    frame.dataset.tabUrl = url;
    if (frame.classList.contains("active")) addressBar.setAddress(url);
  }

  async function navigateActiveTab(url) {
    const activeIframe = Array.from(document.getElementById("frame-container").querySelectorAll("iframe")).find(f => f.classList.contains("active"));
    if (!activeIframe) {
      console.error("No active iframe found");
      return;
    }
    await navigateFrame(activeIframe, url);
  }

  function toTargetUrl(raw) {
    const formValue = addressBar.stripZeroWidth(String(raw)).trim();
    const engine = store.get("engine") || "https://search.yahoo.co.jp/search?p=";
    return isUrl(formValue) ? prependHttps(formValue) : `${engine}${encodeURIComponent(formValue)}`;
  }

  window.addEventListener("message", event => {
    const data = event.data;
    if (event.origin !== location.origin || !data || data.type !== "interstellar:tabs-navigate") return;
    const frame = Array.from(document.querySelectorAll("#frame-container iframe")).find(f => f.contentWindow === event.source);
    if (!frame || !addressBar.stripZeroWidth(String(data.value ?? "")).trim()) return;
    const destination = toTargetUrl(data.value);
    // Home search / Quick sites / bookmarks open a fresh tab by
    // default; reusing the current iframe often left result links dead.
    if (data.newTab && window.__openUrlInNewTab) {
      window.__openUrlInNewTab(destination, data.proxy);
    } else {
      navigateFrame(frame, destination, data.proxy);
    }
  });
});

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("fullscreen-button")?.addEventListener("click", toggleFullscreen);
  document.getElementById("home-page")?.addEventListener("click", goHome);

  const tabToggleBtn = document.getElementById("tabs-button");
  function syncToggleIcon() {
    tabToggleBtn.title = document.body.classList.contains("tabs-collapsed") ? "Show tabs" : "Hide tabs";
  }
  function applyTabsLayout() {
    const vertical = window.store.get("tabsLayout") === "vertical";
    document.body.classList.toggle("tabs-vertical", vertical);
    document.getElementById("layout-button").title = vertical ? "Use horizontal tabs" : "Use vertical tabs";
    syncToggleIcon();
  }
  document.getElementById("layout-button")?.addEventListener("click", () => {
    const next = window.store.get("tabsLayout") === "vertical" ? "horizontal" : "vertical";
    window.store.set("tabsLayout", next);
    applyTabsLayout();
  });
  tabToggleBtn?.addEventListener("click", () => {
    document.body.classList.toggle("tabs-collapsed");
    syncToggleIcon();
  });
  applyTabsLayout();
  window.addEventListener("storage", applyTabsLayout);

  const addTabButton = document.getElementById("add-tab");
  const tabList = document.getElementById("tab-list");
  const iframeContainer = document.getElementById("frame-container");
  let tabCounter = 1;

  addTabButton.addEventListener("click", () => createNewTab(addressBar.INTERNAL_PAGES.home.route));

  function resolveStoredUrl(value) {
    if (!value) return null;
    return value.startsWith("/") ? window.location.origin + value : value;
  }

  function takeHandoffUrl() {
    const url = sessionStorage.getItem("GoUrl");
    sessionStorage.removeItem("GoUrl");
    return url;
  }

  function setAllInactive() {
    for (const tab of tabList.querySelectorAll("li")) tab.classList.remove("active");
    for (const frame of iframeContainer.querySelectorAll("iframe")) frame.classList.remove("active");
  }

  async function openInNewTab(destination) {
    // Never nest the tabs page itself inside a tab (double address bar).
    try {
      const parsed = new URL(destination, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname === "/math") destination = "/notes";
    } catch {}
    const realUrl = realUrlFromHref(destination);
    const verdict = realUrl ? await window.blockPages.check(realUrl) : null;
    if (verdict) {
      const frame = createNewTab(window.blockPages.pageUrl(realUrl, verdict));
      frame.dataset.blockedUrl = realUrl;
      frame.dataset.tabUrl = realUrl;
      addressBar.setAddress(realUrl);
      return;
    }
    const proxyUrl = destination.startsWith("/") || destination.startsWith(window.location.origin) ? destination : window.__mkurl ? window.__mkurl(destination) : `/uv/${__uv$config.encodeUrl(destination)}`;
    const frame = createNewTab(proxyUrl);
    if (realUrl) {
      frame.dataset.tabUrl = realUrl;
      addressBar.setAddress(realUrl);
    }
  }

  // Open a real (unproxied) URL in a fresh tab. Used by the home page's
  // search / Quick sites / bookmarks via postMessage.
  window.__openUrlInNewTab = async (url, proxyOverride) => {
    if (window.__settled) await window.__settled();
    const verdict = await window.blockPages.check(url);
    if (verdict) {
      const frame = createNewTab(window.blockPages.pageUrl(url, verdict));
      frame.dataset.blockedUrl = url;
      frame.dataset.tabUrl = url;
      addressBar.setAddress(url);
      return;
    }
    const frame = createNewTab(await encodeProxyUrl(url, proxyOverride));
    frame.dataset.tabUrl = url;
    addressBar.setAddress(url);
  };

  // Tab iframes are sandboxed without allow-popups / allow-top-navigation,
  // so links with target="_blank" (common on search result pages), "_top",
  // "_parent" or a named target silently do nothing when clicked. Intercept
  // them in the capture phase and open the destination in a new tab instead.
  function handleFrameNavigation(event, frame) {
    const isSubmit = event.type === "submit";
    const source = isSubmit ? event.target : event.target?.closest?.("a[href], area[href]");
    if (!source || source.hasAttribute?.("download")) return;

    const baseTarget = source.ownerDocument?.querySelector?.("base[target]")?.target || "";
    const target = (source.target || baseTarget || "").toLowerCase();
    const wantsNewTab = event.type === "auxclick" ? event.button === 1 : Boolean(event.ctrlKey || event.metaKey);
    if (!wantsNewTab && (!target || target === "_self")) return;

    let destination;
    if (isSubmit) {
      if ((source.method || "get").toLowerCase() !== "get") {
        source.target = "_self";
        return;
      }
      const action = new URL(source.action, source.ownerDocument.baseURI);
      action.search = new URLSearchParams(new FormData(source)).toString();
      destination = action.href;
    } else {
      destination = source.href;
    }
    if (!destination || /^(javascript|mailto|tel|sms|data|blob):/i.test(destination)) return;

    event.preventDefault();
    event.stopPropagation();

    // Internal pages (home/apps/games/settings) link out to real sites such
    // as BBS; keep those as real browser tabs instead of proxying them.
    let parsed = null;
    try {
      parsed = new URL(destination, window.location.origin);
    } catch {}
    const isProxied = parsed?.origin === window.location.origin && parsed.pathname.startsWith("/uv/");
    if (addressBar.internalPageOf(frame) && parsed && parsed.origin !== window.location.origin && !isProxied) {
      window.open(destination, "_blank", "noopener,noreferrer");
      return;
    }
    openInNewTab(destination);
  }

  function createNewTab(startUrl = null) {
    const newTab = document.createElement("li");
    const tabTitle = document.createElement("span");
    const newIframe = document.createElement("iframe");

    newIframe.sandbox = "allow-same-origin allow-scripts allow-forms allow-pointer-lock allow-modals allow-orientation-lock allow-presentation allow-storage-access-by-user-activation";

    const src = (startUrl && resolveStoredUrl(startUrl)) || window.location.origin + addressBar.INTERNAL_PAGES.home.route;
    const startPage = addressBar.internalPageForUrl(src);

    tabTitle.textContent = addressBar.laceKeywords(startPage ? startPage.title : `New Tab ${tabCounter}`);
    tabTitle.className = "t";
    newTab.dataset.tabId = tabCounter;
    newTab.addEventListener("click", switchTab);
    newTab.setAttribute("draggable", true);

    const closeButton = document.createElement("button");
    closeButton.classList.add("close-tab");
    closeButton.innerHTML = "&#10005;";
    closeButton.addEventListener("click", closeTab);

    newTab.appendChild(tabTitle);
    newTab.appendChild(closeButton);
    tabList.appendChild(newTab);

    setAllInactive();
    newTab.classList.add("active");

    newIframe.dataset.tabId = tabCounter;
    newIframe.classList.add("active");
    if (startPage) addressBar.setAddress(startPage.displayUrl);

    newIframe.addEventListener("load", () => {
      const page = addressBar.internalPageOf(newIframe);
      try {
        const title = newIframe.contentDocument?.title;
        const showTitle = page || store.get("showUrl") === "true";
        tabTitle.textContent = addressBar.laceKeywords(page ? page.title : showTitle && title && title.length > 1 ? title : "でんたく");

        newIframe.contentWindow.open = url => {
          const blank = !url || url === "about:blank";
          const target = blank ? null : realDestinationOf(String(url), realUrlOf(newIframe));
          // Opening our own tabs page would nest a second address bar.
          let proxyUrl = null;
          if (!blank) {
            let parsed = null;
            try {
              parsed = new URL(target, window.location.origin);
            } catch {}
            if (parsed?.origin === window.location.origin && parsed.pathname === "/math") proxyUrl = "/notes";
            else if (parsed?.origin === window.location.origin && parsed.pathname.startsWith("/uv/")) proxyUrl = parsed.href;
            else proxyUrl = window.__mkurl ? window.__mkurl(target) : `/uv/${__uv$config.encodeUrl(target)}`;
          }
          const frame = createNewTab(proxyUrl);
          const realUrl = blank ? null : realUrlFromHref(proxyUrl) || target;
          if (realUrl && /^https?:\/\//.test(realUrl)) {
            frame.dataset.tabUrl = realUrl;
          }
          return frame.contentWindow;
        };

        const formProto = newIframe.contentWindow.HTMLFormElement.prototype;
        for (const method of ["submit", "requestSubmit"]) {
          const original = formProto[method];
          formProto[method] = function (...args) {
            // Programmatic submits bypass the submit event; keep them in
            // this frame instead of letting the sandbox swallow them.
            if (this.target && this.target.toLowerCase() !== "_self") this.target = "_self";
            return original.apply(this, args);
          };
        }

        const doc = newIframe.contentDocument;
        doc.addEventListener("click", event => handleFrameNavigation(event, newIframe), true);
        doc.addEventListener("auxclick", event => handleFrameNavigation(event, newIframe), true);
        doc.addEventListener("submit", event => handleFrameNavigation(event, newIframe), true);
      } catch {}
      addressBar.updateAddressBar();
    });

    iframeContainer.appendChild(newIframe);

    if (window.__settled) {
      window.__settled().then(() => {
        navigateFrameWithoutHistory(newIframe, src);
      });
    } else {
      navigateFrameWithoutHistory(newIframe, src);
    }
    tabCounter += 1;
    return newIframe;
  }

  function closeTab(event) {
    event.stopPropagation();
    const tabId = event.target.closest("li").dataset.tabId;
    const tabToRemove = tabList.querySelector(`[data-tab-id='${tabId}']`);
    const iframeToRemove = iframeContainer.querySelector(`[data-tab-id='${tabId}']`);

    if (!tabToRemove || !iframeToRemove) return;

    tabToRemove.remove();
    iframeToRemove.remove();

    const remainingTabs = Array.from(tabList.querySelectorAll("li"));
    if (remainingTabs.length === 0) {
      tabCounter = 0;
      addressBar.setAddress("");
      return;
    }

    const nextTab = remainingTabs[0];
    const nextIframe = iframeContainer.querySelector(`[data-tab-id='${nextTab.dataset.tabId}']`);
    setAllInactive();
    nextTab.classList.add("active");
    if (nextIframe) nextIframe.classList.add("active");
  }

  function switchTab(event) {
    const tabId = event.target.closest("li").dataset.tabId;
    setAllInactive();

    const selectedTab = tabList.querySelector(`[data-tab-id='${tabId}']`);
    const selectedIframe = iframeContainer.querySelector(`[data-tab-id='${tabId}']`);

    if (selectedTab) {
      selectedTab.classList.add("active");
    } else {
      console.error("No selected tab found with ID:", tabId);
    }

    if (selectedIframe) {
      selectedIframe.classList.add("active");
      addressBar.updateAddressBar();
    } else {
      console.error("No selected iframe found with ID:", tabId);
    }
  }

  let dragTab = null;

  tabList.addEventListener("dragstart", event => {
    dragTab = event.target;
  });
  tabList.addEventListener("dragover", event => {
    event.preventDefault();
    const targetTab = event.target;
    if (targetTab.tagName === "LI" && targetTab !== dragTab) {
      const children = Array.from(tabList.children);
      const targetIndex = children.indexOf(targetTab);
      const dragIndex = children.indexOf(dragTab);
      tabList.insertBefore(dragTab, targetIndex < dragIndex ? targetTab : targetTab.nextSibling);
    }
  });
  tabList.addEventListener("dragend", () => {
    dragTab = null;
  });

  createNewTab(takeHandoffUrl());
});

if (navigator.userAgent.includes("Chrome")) {
  window.addEventListener("resize", () => {
    navigator.keyboard.lock(["Escape"]);
  });
}

// Bookmark star: toggles the active tab's current URL.
document.addEventListener("DOMContentLoaded", () => {
  const button = document.getElementById("bookmark-button");
  if (!button) return;
  const currentUrl = () => document.querySelector("#frame-container iframe.active")?.dataset.tabUrl || "";
  const refresh = () => {
    const url = currentUrl();
    button.textContent = url && window.library?.isBookmarked(url) ? "★" : "☆";
  };
  button.addEventListener("click", () => {
    const url = currentUrl();
    if (url) window.library?.toggleBookmark(url);
    refresh();
  });
  new MutationObserver(refresh).observe(document.getElementById("frame-container"), { subtree: true, attributes: true, attributeFilter: ["class", "data-tab-url"] });
  refresh();
});
