// Global chat on the home page. Messages live in server memory only
// (latest 100, cleared on restart). Rendered via textContent.
(() => {
  const list = document.getElementById("chat-list");
  const form = document.getElementById("chat-form");
  if (!list || !form) return;
  const nameInput = document.getElementById("chat-name");
  const bodyInput = document.getElementById("chat-body");
  const status = document.getElementById("chat-status");

  try {
    nameInput.value = store.getRaw("chatName") || "";
  } catch {}

  function render(messages) {
    list.textContent = "";
    if (!messages.length) {
      const empty = document.createElement("p");
      empty.className = "library-empty";
      empty.textContent = "No messages yet.";
      list.append(empty);
      return;
    }
    for (const m of messages) {
      const row = document.createElement("div");
      row.className = "chat-msg" + (m.system ? " system" : m.admin ? " admin" : "");
      const name = document.createElement("strong");
      name.textContent = m.name;
      const time = document.createElement("time");
      time.textContent = new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const body = document.createElement("span");
      body.textContent = " " + m.body;
      row.append(name, time, body);
      list.append(row);
    }
    list.scrollTop = list.scrollHeight;
  }

  async function load() {
    try {
      const res = await fetch("/api/chat");
      if (res.ok) render((await res.json()).messages || []);
    } catch {}
  }

  load();
  setInterval(() => {
    if (!document.hidden) load();
  }, 4000);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const body = bodyInput.value.trim();
    if (!body) return;
    const name = nameInput.value.trim();
    try {
      store.setRaw("chatName", name);
    } catch {}
    bodyInput.value = "";
    status.textContent = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, body }),
      });
      if (res.status === 429) status.textContent = "Slow down a little.";
      else if (!res.ok) status.textContent = "Could not send.";
    } catch {
      status.textContent = "Could not send.";
    }
    load();
  });
})();
