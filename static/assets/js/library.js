// Bookmarks only (localStorage sidecar via store.getRaw/setRaw).
// Browsing history is intentionally not kept: any history saved by an
// earlier build is deleted as soon as this script loads.
(() => {
  const BOOKMARKS_KEY = "bookmarks";

  // Purge history saved by earlier builds (sidecar and any cfg field).
  store.removeRaw("history");
  if (store.get("history") != null) store.remove("history");

  function readList(key) {
    try {
      const list = JSON.parse(store.getRaw(key) || "[]");
      return Array.isArray(list) ? list.filter(item => item && typeof item.url === "string") : [];
    } catch {
      return [];
    }
  }

  function writeList(key, list) {
    store.setRaw(key, JSON.stringify(list));
  }

  function titleFor(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  // Quick sites: editable shortcuts on the home page (localStorage).
  const QUICK_KEY = "quickSites";
  const DEFAULT_QUICK_SITES = [
    { name: "YouTube", url: "https://www.youtube.com" },
    { name: "Discord", url: "https://discord.com/app" },
    { name: "Reddit", url: "https://www.reddit.com" },
    { name: "TikTok", url: "https://www.tiktok.com" },
    { name: "Spotify", url: "https://open.spotify.com" },
    { name: "GitHub", url: "https://github.com" },
  ];

  function normalizeQuickUrl(raw) {
    let value = String(raw || "").trim();
    if (!value) return null;
    if (!/^https?:\/\//i.test(value)) value = "https://" + value;
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      return url.href;
    } catch {
      return null;
    }
  }

  function quickSites() {
    try {
      const list = JSON.parse(store.getRaw(QUICK_KEY) || "null");
      if (Array.isArray(list)) {
        return list
          .filter(item => item && typeof item.name === "string" && normalizeQuickUrl(item.url))
          .map(item => ({ name: item.name.slice(0, 40), url: normalizeQuickUrl(item.url) }))
          .slice(0, 24);
      }
    } catch {}
    return DEFAULT_QUICK_SITES.map(site => ({ ...site }));
  }

  function saveQuickSites(list) {
    store.setRaw(QUICK_KEY, JSON.stringify(list.slice(0, 24)));
  }

  window.library = {
    quickSites,
    addQuickSite(name, url) {
      const normalized = normalizeQuickUrl(url);
      const label = String(name || "").trim().slice(0, 40);
      if (!normalized) return false;
      const list = quickSites();
      if (list.length >= 24) return false;
      list.push({ name: label || titleFor(normalized), url: normalized });
      saveQuickSites(list);
      return true;
    },
    removeQuickSite(index) {
      const list = quickSites();
      list.splice(index, 1);
      saveQuickSites(list);
    },
    resetQuickSites() {
      store.removeRaw(QUICK_KEY);
    },
    bookmarks: () => readList(BOOKMARKS_KEY),
    isBookmarked: url => readList(BOOKMARKS_KEY).some(item => item.url === url),
    toggleBookmark(url) {
      if (!/^https?:\/\//.test(url || "")) return false;
      const list = readList(BOOKMARKS_KEY);
      const exists = list.some(item => item.url === url);
      writeList(BOOKMARKS_KEY, exists ? list.filter(item => item.url !== url) : [{ url, title: titleFor(url), at: Date.now() }, ...list]);
      return !exists;
    },
    removeBookmark(url) {
      writeList(BOOKMARKS_KEY, readList(BOOKMARKS_KEY).filter(item => item.url !== url));
    },
    clearBookmarks() {
      store.removeRaw(BOOKMARKS_KEY);
    },
  };

  // Home page lists.
  function renderList(elementId, items, emptyText, onRemove) {
    const container = document.getElementById(elementId);
    if (!container) return;
    container.textContent = "";
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "library-empty";
      empty.textContent = emptyText;
      container.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "library-row";
      const link = document.createElement("button");
      link.type = "button";
      link.className = "library-link";
      const title = document.createElement("strong");
      title.textContent = item.title || item.url;
      const url = document.createElement("small");
      url.textContent = item.url;
      link.append(title, url);
      link.addEventListener("click", () => window.openUrl(item.url));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "library-remove";
      remove.title = "Remove";
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        onRemove(item.url);
        renderHome();
      });
      row.append(link, remove);
      container.append(row);
    }
  }

  function renderHome() {
    renderList("bookmarks-list", window.library.bookmarks(), "No bookmarks yet. Use ☆ in the browser bar.", url => window.library.removeBookmark(url));
  }

  function renderQuickSites() {
    const grid = document.getElementById("quick-sites-grid");
    if (!grid) return;
    grid.textContent = "";
    for (const site of quickSites()) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "site-card";
      const glyph = document.createElement("span");
      glyph.className = "site-glyph";
      glyph.textContent = (site.name.trim()[0] || "?").toUpperCase();
      const copy = document.createElement("span");
      copy.className = "site-copy";
      const strong = document.createElement("strong");
      strong.textContent = site.name;
      const small = document.createElement("small");
      small.textContent = titleFor(site.url);
      copy.append(strong, small);
      const arrow = document.createElement("span");
      arrow.className = "site-arrow";
      arrow.textContent = "↗";
      card.append(glyph, copy, arrow);
      card.addEventListener("click", () => window.openUrl(site.url));
      grid.append(card);
    }
    renderQuickEditList();
  }

  function renderQuickEditList() {
    const container = document.getElementById("quick-edit-list");
    if (!container) return;
    container.textContent = "";
    quickSites().forEach((site, index) => {
      const row = document.createElement("div");
      row.className = "library-row";
      const label = document.createElement("div");
      label.className = "library-link";
      const strong = document.createElement("strong");
      strong.textContent = site.name;
      const small = document.createElement("small");
      small.textContent = site.url;
      label.append(strong, small);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "library-remove";
      remove.title = "Remove";
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        window.library.removeQuickSite(index);
        renderQuickSites();
      });
      row.append(label, remove);
      container.append(row);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    renderHome();
    renderQuickSites();
    const toggle = document.getElementById("quick-edit-toggle");
    const panel = document.getElementById("quick-edit-panel");
    toggle?.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      toggle.textContent = panel.hidden ? "Edit" : "Done";
    });
    document.getElementById("quick-add-form")?.addEventListener("submit", event => {
      event.preventDefault();
      const name = document.getElementById("quick-add-name");
      const url = document.getElementById("quick-add-url");
      if (window.library.addQuickSite(name.value, url.value)) {
        name.value = "";
        url.value = "";
        renderQuickSites();
      } else {
        url.focus();
      }
    });
    document.getElementById("quick-reset")?.addEventListener("click", () => {
      window.library.resetQuickSites();
      renderQuickSites();
    });
  });
})();
