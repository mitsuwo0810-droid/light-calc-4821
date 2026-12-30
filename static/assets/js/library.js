// Bookmarks & history (localStorage sidecars via store.getRaw/setRaw).
(() => {
  const HISTORY_KEY = "history";
  const BOOKMARKS_KEY = "bookmarks";
  const HISTORY_MAX = 200;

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

  window.library = {
    recordHistory(url) {
      if (!/^https?:\/\//.test(url || "")) return;
      const list = readList(HISTORY_KEY).filter(item => item.url !== url);
      list.unshift({ url, title: titleFor(url), at: Date.now() });
      writeList(HISTORY_KEY, list.slice(0, HISTORY_MAX));
    },
    history: () => readList(HISTORY_KEY),
    removeHistory(url) {
      writeList(HISTORY_KEY, readList(HISTORY_KEY).filter(item => item.url !== url));
    },
    clearHistory() {
      store.removeRaw(HISTORY_KEY);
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
    renderList("history-list", window.library.history().slice(0, 30), "No history yet.", url => window.library.removeHistory(url));
  }

  document.addEventListener("DOMContentLoaded", () => {
    renderHome();
    document.getElementById("clear-history")?.addEventListener("click", () => {
      window.library.clearHistory();
      renderHome();
    });
  });
})();
