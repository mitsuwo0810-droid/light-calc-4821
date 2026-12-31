import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import chalk from "chalk";
import mime from "mime";
import config from "../config.js";
// import { mountAnalytics } from "./analytics.js";
import { ghGamesProxies, mountGhGames } from "./games.js";
import { injectVersionInfo, resolveVersionInfo } from "./version.js";
import { handleWispUpgrade } from "./workers/wisp.js";

const IS_WORKERS = typeof WebSocketPair !== "undefined";
const { connect } = IS_WORKERS ? await import("cloudflare:sockets") : { connect: undefined };

const routes = [
  { path: "/tools", file: "apps.html" },
  { path: "/quiz", file: "games.html" },
  { path: "/play.html", file: "games.html" },
  { path: "/memo", file: "settings.html" },
  { path: "/math", file: "tabs.html" },
  { path: "/notes", file: "home.html" },
  { path: "/", file: "home.html" },
];

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const blockedSiteMatchers = config.blockedSites.map(host => new RegExp(`(^|\\.)${escapeRegExp(host.trim().toLowerCase())}$`, "i"));

const vendorMap = IS_WORKERS ? (await import("../dist/.runtime/vendor-map.cjs")).default : loadNodeVendorMap();

const WISP_PATH = vendorMap?.wisp ?? "/wisp/";
const BUILD_MARKER = vendorMap?.build ? `.${vendorMap.build}` : null;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const REVALIDATE_CACHE = "no-cache";
const cacheEnabled = config.cache?.enabled === true;

const pageFiles = new Map(routes.map(route => [vendorMap?.routes?.[route.path] || route.path, route.file]));

function projectRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function loadNodeVendorMap() {
  const require = createRequire(import.meta.url);
  const file = path.join(projectRoot(), "dist", ".runtime", "vendor-map.cjs");
  return existsSync(file) ? require(file) : null;
}

async function startNodeServer() {
  const { server: wisp } = await import("@mercuryworkshop/wisp-js/server");
  const { createBlockVerdict, setupFiltering } = await import("./filtering/index.js");
  const { default: express } = await import("express");
  const { default: basicAuth } = await import("express-basic-auth");
  const { mountMasqr } = await import("./Masqr.js");
  console.log(chalk.yellow("🚀 Starting server..."));
  const NETLIFY = process.argv.includes("--netlify");

  const require = createRequire(import.meta.url);
  const root = projectRoot();

  const DIST_DIR = path.join(root, "dist");
  const STATIC_DIR = path.join(root, "static");

  if (!vendorMap && process.env.VERCEL) {
    throw new Error("dist/.runtime/vendor-map.cjs is missing on Vercel. The build did not run before the function was packaged.");
  }

  if (NETLIFY && !vendorMap?.netlify) {
    console.log(chalk.red("--netlify needs a Netlify build in dist/. Run `pnpm build:netlify` first."));
    process.exit(1);
  }
  if (!NETLIFY && vendorMap?.netlify) {
    console.log(chalk.red("dist/ is a Netlify build (no server-side Wisp). Run `pnpm start:netlify` to preview it, or `pnpm build` for the normal server build."));
    process.exit(1);
  }

  const SERVE_DIR = vendorMap ? DIST_DIR : STATIC_DIR;
  console.log(chalk.blue(`Serving from ${path.relative(root, SERVE_DIR)}/`));
  if (vendorMap) {
    console.log(chalk.blue(`Build ${vendorMap.build}, proxy scope ${vendorMap.scopes.uv}, scramjet ${vendorMap.scopes.scramjet}`));
  } else if (existsSync(DIST_DIR)) {
    console.log(chalk.yellow("dist/ exists but has no .runtime/vendor-map.cjs, run `pnpm build`. Falling back to static/."));
  }

  const server = http.createServer();
  const app = express();

  function resolvePort() {
    const args = process.argv.slice(2);
    let flag = null;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--port" || arg === "-p") flag = args[i + 1];
      else if (arg.startsWith("--port=")) flag = arg.slice("--port=".length);
      else continue;

      if (!/^\d+$/.test(flag ?? "") || Number(flag) < 1 || Number(flag) > 65535) {
        console.log(chalk.red(`Invalid port ${JSON.stringify(flag ?? null)}, expected 1-65535.`));
        process.exit(1);
      }
      break;
    }

    return flag ? Number(flag) : process.env.PORT || 8080;
  }

  const PORT = resolvePort();

  wisp.options.allow_loopback_ips = false;
  wisp.options.allow_private_ips = false;

  wisp.options.hostname_blacklist = blockedSiteMatchers.length ? blockedSiteMatchers : null;

  const filteringState = await setupFiltering({ wisp, filtering: config.filtering });
  const blockVerdict = createBlockVerdict({ blocklist: blockedSiteMatchers, policy: filteringState.policy });

  if (NETLIFY) console.log(chalk.yellow("Netlify preview: static files only (plus the /gh-games proxy, which Netlify does with _redirects). No Wisp, password protection or Masqr, as on a static host."));

  if (!NETLIFY && config.challenge !== false) {
    console.log(chalk.green("🔒 Password protection is enabled."));
    app.use(basicAuth({ users: config.users, challenge: true }));
  }

  let masqr = null;
  if (!NETLIFY && config.masqr?.enabled) {
    masqr = mountMasqr(app, {
      decoyBase: path.join(STATIC_DIR, "decoy"),
      decoySet: config.masqr.decoy ?? "default",
      trigger: process.env.MASQR_TRIGGER ?? config.masqr.trigger ?? null,
      searchTrigger: process.env.MASQR_SEARCH_TRIGGER ?? config.masqr.searchTrigger ?? null,
      cloaks: config.masqr.cloaks ?? {},
      sites: config.masqr.sites ?? [],
      decoyOnly: config.masqr.decoyOnly === true,
      secureCookie: config.masqr.secureCookie !== false,
      sessionMs: (config.masqr.sessionDays ?? 30) * 24 * 60 * 60 * 1000,
    });
    console.log(chalk.green("🔑 Masqr gate is enabled"));
  }


  // Calculator gate (でんたく): passphrase from ACCESS_PASSPHRASE env.
  const GATE_PASS = process.env.ACCESS_PASSPHRASE || "";
  const GATE_TOKEN = GATE_PASS ? createHash("sha256").update(GATE_PASS + ":" + (process.env.SESSION_SECRET || "dentaku")).digest("hex") : "";
  const gateAuthed = req => {
    if (!GATE_PASS) return false;
    const cookie = req.headers.cookie || "";
    return cookie.split(";").some(part => {
      const [k, v] = part.trim().split("=");
      if (k !== "dentaku_auth" || !v || v.length !== GATE_TOKEN.length) return false;
      try { return timingSafeEqual(Buffer.from(v), Buffer.from(GATE_TOKEN)); } catch { return false; }
    });
  };
  const GATE_PUBLIC = new Set(["/calculator.html","/calculator.css","/calculator.js","/diagnostics.html","/diagnostics.css","/diagnostics.js","/favicon.ico","/favicon.png","/healthz","/api/unlock","/api/status","/api/cookie-test"]);

  // Admin page: Basic auth against ADMIN_USER / ADMIN_PASS env vars.
  // Disabled (404) when either is unset. Independent of the calculator gate.
  const safeEq = (a, b) => {
    const ha = createHash("sha256").update(String(a)).digest();
    const hb = createHash("sha256").update(String(b)).digest();
    return timingSafeEqual(ha, hb);
  };
  // Returns true/false, or null when admin is disabled (env unset).
  const adminAuthed = req => {
    const adminUser = process.env.ADMIN_USER || "";
    const adminPass = process.env.ADMIN_PASS || "";
    if (!adminUser || !adminPass) return null;
    const [scheme, encoded] = (req.headers.authorization || "").split(" ");
    if (scheme === "Basic" && encoded) {
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const i = decoded.indexOf(":");
      if (i > 0) return safeEq(decoded.slice(0, i), adminUser) && safeEq(decoded.slice(i + 1), adminPass);
    }
    return false;
  };

  // Global chat: in-memory only (cleared on restart), latest 100 messages.
  // Reading/posting requires the calculator-gate cookie; the admin
  // endpoints sit behind the same Basic auth as /control. Message text
  // is stored raw and always rendered via textContent on the client.
  const chatMessages = [];
  let chatSeq = 0;
  const chatRate = new Map(); // ip -> [timestamps]
  const chatIp = req => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const chatRateOk = req => {
    const now = Date.now();
    const list = (chatRate.get(chatIp(req)) || []).filter(t => now - t < 60000);
    if (list.length >= 10 || (list.length && now - list[list.length - 1] < 2000)) return false;
    list.push(now);
    chatRate.set(chatIp(req), list);
    if (chatRate.size > 1000) chatRate.clear();
    return true;
  };
  const chatPost = (name, body, admin) => {
    const msg = { id: ++chatSeq, name, body, admin: Boolean(admin), at: Date.now() };
    chatMessages.push(msg);
    if (chatMessages.length > 100) chatMessages.splice(0, chatMessages.length - 100);
    return msg;
  };
  // Seed an explanatory system message so an empty chat (fresh start or
  // after an admin clear) still tells users this chat is temporary.
  const chatSeed = () => {
    chatMessages.length = 0;
    chatMessages.push({
      id: ++chatSeq,
      name: "システム",
      body: "これは一時チャットです。直近100件だけ残り、サーバーが再起動すると消えます。",
      admin: false,
      system: true,
      at: Date.now(),
    });
  };
  chatSeed();
  const chatClean = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
  app.get("/api/chat", (req, res) => {
    if (!gateAuthed(req)) return res.status(401).json({ ok: false });
    res.set("Cache-Control", "no-store").json({ ok: true, messages: chatMessages });
  });
  app.post("/api/chat", express.json({ limit: "4kb" }), (req, res) => {
    if (!gateAuthed(req)) return res.status(401).json({ ok: false });
    const body = chatClean(req.body?.body, 300);
    if (!body) return res.status(400).json({ ok: false, error: "empty" });
    if (!chatRateOk(req)) return res.status(429).json({ ok: false, error: "rate" });
    const name = chatClean(req.body?.name, 24) || "匿名";
    res.json({ ok: true, message: chatPost(name, body, false) });
  });
  app.get("/api/chat/admin", (req, res) => {
    const ok = adminAuthed(req);
    if (ok === null) return res.status(404).json({ ok: false });
    if (!ok) return res.status(401).json({ ok: false });
    res.set("Cache-Control", "no-store").json({ ok: true, messages: chatMessages });
  });
  app.post("/api/chat/admin", express.json({ limit: "4kb" }), (req, res) => {
    const ok = adminAuthed(req);
    if (ok === null) return res.status(404).json({ ok: false });
    if (!ok) return res.status(401).json({ ok: false });
    const body = chatClean(req.body?.body, 300);
    if (!body) return res.status(400).json({ ok: false, error: "empty" });
    res.json({ ok: true, message: chatPost("管理者", body, true) });
  });
  app.delete("/api/chat", (req, res) => {
    const ok = adminAuthed(req);
    if (ok === null) return res.status(404).json({ ok: false });
    if (!ok) return res.status(401).json({ ok: false });
    chatSeed();
    res.json({ ok: true });
  });

  // Global theme: set from /control, applied to every user in place of
  // their own saved theme. In-memory only (cleared on restart). Names
  // match the settings dropdown / main.js theme map ("default" = the
  // built-in look, still forced on everyone until cleared).
  const GLOBAL_THEMES = [
    ["default", "既定"], ["black", "黒"], ["midnight", "ミッドナイト"],
    ["tokyo", "Tokyo Night"], ["sky", "空"], ["arctic", "北極"],
    ["forest", "森"], ["rose", "ローズ"], ["retro", "レトロ"],
    ["neon", "ネオン"], ["ocean", "深海"], ["synthwave", "シンセウェーブ"],
    ["light", "ライト"], ["cream", "クリーム"], ["parchment", "羊皮紙"],
    ["red", "赤"], ["orange", "オレンジ"], ["yellow", "黄"],
    ["green", "緑"], ["turquoise", "ターコイズ"], ["blue", "青"],
    ["purple", "紫"], ["pink", "ピンク"],
    ["pastelRed", "パステル赤"], ["pastelOrange", "パステルオレンジ"],
    ["pastelYellow", "パステル黄"], ["pastelGreen", "パステル緑"],
    ["pastelTurquoise", "パステルターコイズ"], ["pastelBlue", "パステル青"],
    ["pastelPurple", "パステル紫"], ["pastelPink", "パステルピンク"],
    ["mocha", "Mocha"], ["macchiato", "Macchiato"],
    ["frappe", "Frappe"], ["latte", "Latte"],
  ];
  let globalTheme = null;
  app.get("/api/theme", (req, res) => {
    if (!gateAuthed(req)) return res.status(401).json({ ok: false });
    res.set("Cache-Control", "no-store").json({ ok: true, theme: globalTheme });
  });
  app.post("/api/theme/admin", express.json({ limit: "4kb" }), (req, res) => {
    const ok = adminAuthed(req);
    if (ok === null) return res.status(404).json({ ok: false });
    if (!ok) return res.status(401).json({ ok: false });
    const theme = req.body?.theme;
    if (theme === null || theme === undefined || theme === "") {
      globalTheme = null;
    } else if (typeof theme === "string" && GLOBAL_THEMES.some(([name]) => name === theme)) {
      globalTheme = theme;
    } else {
      return res.status(400).json({ ok: false, error: "unknown theme" });
    }
    res.set("Cache-Control", "no-store").json({ ok: true, theme: globalTheme });
  });

  app.get("/control", (req, res) => {
    const ok = adminAuthed(req);
    if (ok === null) return res.status(404).type("text").send("Not found");
    if (!ok) {
      res.setHeader("WWW-Authenticate", 'Basic realm="control", charset="UTF-8"');
      return res.status(401).type("text").send("Authentication required");
    }
    const mem = process.memoryUsage();
    const mb = n => (n / 1048576).toFixed(1) + " MB";
    const up = Math.floor(process.uptime());
    const envRows = ["ACCESS_PASSPHRASE", "SESSION_SECRET", "ADMIN_USER", "ADMIN_PASS", "PORT", "NODE_ENV"]
      .map(k => `<tr><td>${k}</td><td>${process.env[k] ? "設定済み" : "未設定"}</td></tr>`).join("");
    const themeLabel = name => (GLOBAL_THEMES.find(([n]) => n === name) || [])[1] || name;
    const themeOptions = GLOBAL_THEMES
      .map(([name, label]) => `<option value="${name}"${name === globalTheme ? " selected" : ""}>${label} (${name})</option>`).join("");
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>でんたく</title><style>
      body{margin:0;min-height:100vh;background:#080b13;color:#e5e9f5;font-family:system-ui,sans-serif;background-image:radial-gradient(60% 50% at 20% 0%,rgba(37,99,235,.35),transparent),radial-gradient(50% 40% at 90% 10%,rgba(6,182,212,.25),transparent)}
      main{max-width:720px;margin:0 auto;padding:48px 20px}h1{font-size:28px}h1 span{background:linear-gradient(90deg,#60a5fa,#22d3ee);-webkit-background-clip:text;background-clip:text;color:transparent}
      .card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:18px;padding:20px;margin:16px 0;backdrop-filter:blur(8px)}
      table{width:100%;border-collapse:collapse}td{padding:8px 4px;border-bottom:1px solid rgba(255,255,255,.07)}td:first-child{color:#94a3b8}
      a{color:#7dd3fc;text-decoration:none;margin-right:14px}a:hover{text-decoration:underline}
      #chat-list{max-height:320px;overflow-y:auto;display:grid;gap:6px;margin:10px 0}
      .chat-msg{font-size:14px;line-height:1.5;word-break:break-word}.chat-msg b{color:#7dd3fc}.chat-msg.admin b{color:#fbbf24}.chat-msg.system{color:#94a3b8}.chat-msg.system b{color:#94a3b8}
      .chat-msg time{color:#64748b;font-size:11px;margin-left:6px}.chat-note{color:#94a3b8;font-size:12px}
      #chat-form{display:flex;gap:8px}#chat-input{flex:1;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.15);border-radius:10px;color:#e5e9f5;padding:9px 12px;font:inherit}
      button{background:linear-gradient(90deg,#2563eb,#06b6d4);border:0;border-radius:10px;color:#fff;padding:9px 16px;font:inherit;cursor:pointer}
      #chat-clear{background:rgba(255,255,255,.08);color:#fca5a5}
      #theme-form{display:flex;gap:8px;flex-wrap:wrap}#theme-select{flex:1;min-width:180px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.15);border-radius:10px;color:#e5e9f5;padding:9px 12px;font:inherit}
      #theme-select option{color:#111}#theme-reset{background:rgba(255,255,255,.08);color:#e5e9f5}</style></head><body><main>
      <h1>Sonsi<span>Search</span> Control</h1>
      <div class="card"><table>
      <tr><td>稼働時間</td><td>${Math.floor(up / 3600)}時間 ${Math.floor(up % 3600 / 60)}分 ${up % 60}秒</td></tr>
      <tr><td>Node</td><td>${process.version}</td></tr>
      <tr><td>メモリ (RSS / Heap)</td><td>${mb(mem.rss)} / ${mb(mem.heapUsed)}</td></tr>
      <tr><td>電卓ゲート</td><td>${GATE_PASS ? "有効" : "無効（合言葉未設定）"}</td></tr>
      </table></div>
      <div class="card"><table>${envRows}</table></div>
      <div class="card"><h2 style="margin:0">全ユーザーのテーマ</h2>
      <p class="chat-note">適用すると全ユーザーの画面がこのテーマになります（各自の設定より優先）。メモリに保持するため、サーバー再起動で未設定に戻ります。</p>
      <p>現在の設定: <b id="theme-current">${globalTheme ? `${themeLabel(globalTheme)} (${globalTheme})` : "未設定（各自の設定）"}</b></p>
      <form id="theme-form"><select id="theme-select">${themeOptions}</select><button type="submit">適用</button><button type="button" id="theme-reset">各自の設定に戻す</button></form></div>
      <div class="card"><h2 style="margin:0">グローバルチャット</h2>
      <p class="chat-note">直近100件をメモリに保持します。サーバー再起動で消えます。</p>
      <div id="chat-list"></div>
      <form id="chat-form"><input id="chat-input" maxlength="300" placeholder="管理者として投稿" autocomplete="off"><button type="submit">送信</button><button type="button" id="chat-clear">全削除</button></form></div>
      <script>
      const chatList=document.getElementById("chat-list");
      function renderChat(messages){chatList.textContent="";for(const m of messages){const row=document.createElement("div");row.className="chat-msg"+(m.system?" system":m.admin?" admin":"");const name=document.createElement("b");name.textContent=m.name;const time=document.createElement("time");time.textContent=new Date(m.at).toLocaleTimeString("ja-JP",{hour:"2-digit",minute:"2-digit"});const body=document.createElement("span");body.textContent=" "+m.body;row.append(name,time,body);chatList.append(row);}chatList.scrollTop=chatList.scrollHeight;}
      async function loadChat(){try{const r=await fetch("/api/chat/admin");if(r.ok)renderChat((await r.json()).messages||[]);}catch{}}
      loadChat();setInterval(()=>{if(!document.hidden)loadChat();},4000);
      document.getElementById("chat-form").addEventListener("submit",async e=>{e.preventDefault();const input=document.getElementById("chat-input");const body=input.value.trim();if(!body)return;input.value="";await fetch("/api/chat/admin",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({body})});loadChat();});
      document.getElementById("chat-clear").addEventListener("click",async()=>{if(!confirm("チャットを全て削除しますか？"))return;await fetch("/api/chat",{method:"DELETE"});loadChat();});
      async function setTheme(theme){const r=await fetch("/api/theme/admin",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({theme})});if(r.ok){const d=await r.json();document.getElementById("theme-current").textContent=d.theme?d.theme:"未設定（各自の設定）";}}
      document.getElementById("theme-form").addEventListener("submit",e=>{e.preventDefault();setTheme(document.getElementById("theme-select").value);});
      document.getElementById("theme-reset").addEventListener("click",()=>setTheme(null));
      </script>
      <div class="card"><a href="/">トップ</a><a href="/notes">Home</a><a href="/math">Browser</a><a href="/memo">Settings</a><a href="/diagnostics.html">接続診断</a><a href="/healthz">healthz</a></div>
      </main></body></html>`);
  });
  app.get("/healthz", (_req, res) => res.type("text").send("ok"));
  app.post("/api/unlock", express.json(), (req, res) => {
    const given = typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
    const a = Buffer.from(given), b = Buffer.from(GATE_PASS);
    if (!GATE_PASS || a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ ok: false });
    res.setHeader("Set-Cookie", `dentaku_auth=${GATE_TOKEN}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7*24*3600}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
    res.json({ ok: true });
  });
  app.get("/api/status", (req, res) => res.json({ unlocked: gateAuthed(req) }));
  const BARE_TOKEN = createHash("sha256").update("bare:" + GATE_TOKEN).digest("hex").slice(0, 32);
  app.get("/api/transport-token", (req, res) => gateAuthed(req) ? res.json({ token: BARE_TOKEN }) : res.status(401).json({}));
  app.get("/api/cookie-test", (req, res) => {
    if (req.query.set) { res.setHeader("Set-Cookie", "dentaku_probe=1; SameSite=Lax; Path=/; Max-Age=60"); return res.json({ set: true }); }
    res.json({ cookie: (req.headers.cookie || "").includes("dentaku_probe=1") });
  });
  app.use((req, res, next) => {
    if (gateAuthed(req) || GATE_PUBLIC.has(req.path) || /^\/bare\/[0-9a-f]{32}\//.test(req.path)) return next();
    if (req.path === "/") return res.sendFile(path.join(STATIC_DIR, "calculator.html"));
    return res.status(404).type("html").send("<!doctype html><html lang=ja><meta charset=utf-8><title>ページが見つかりませんでした</title><body style='font-family:sans-serif;text-align:center;padding:3em'><h1>ページが見つかりませんでした。</h1><p><a href='/'>電卓に戻る</a> / <a href='/diagnostics.html'>接続診断</a></p>");
  });

  mountGhGames(app);

  const useAssetCache = cacheEnabled && Boolean(vendorMap?.build);
  if (cacheEnabled) {
    console.log(useAssetCache ? chalk.green("📦 Asset caching is enabled (assets cached until the HTML changes)") : chalk.yellow("config.cache.enabled is set but this is not a dist build, so caching is off. Run `pnpm build`."));
  }
  const buildMarker = useAssetCache ? BUILD_MARKER : null;

  function cacheControlFor(filePath) {
    return filePath.includes(buildMarker) ? IMMUTABLE_CACHE : REVALIDATE_CACHE;
  }

  const jsStaticOptions = {
    setHeaders: (res, filePath) => {
      // Unbuilt (static/) serving has no build marker, so HTML/JS/CSS must
      // always revalidate; otherwise browsers can keep running a stale
      // search.js after a deploy (observed 2026-12-26: debug build never ran).
      if (useAssetCache && filePath.startsWith(SERVE_DIR)) res.setHeader("Cache-Control", cacheControlFor(filePath));
      else if (/\.(?:html|js|mjs|css)$/.test(filePath)) res.setHeader("Cache-Control", REVALIDATE_CACHE);
      const ext = path.extname(filePath);
      if (ext === ".js" || ext === ".mjs") {
        res.type("text/javascript");
        res.setHeader("Service-Worker-Allowed", "/");
      } else if (ext === ".wasm") {
        res.type("application/wasm");
      }
    },
  };

  app.use("/.runtime", (_req, res) => {
    res.sendStatus(404);
  });

  if (!NETLIFY)
    app.post("/filter/verdict", express.json(), async (req, res) => {
      const host = typeof req.body?.host === "string" ? req.body.host.slice(0, 254) : "";
      res.set("Cache-Control", "no-store").json(await blockVerdict(host));
    });

  // if (vendorMap?.analytics) mountAnalytics(app, vendorMap.analytics);

  if (!vendorMap) {
    try {
      const info = await resolveVersionInfo();
      const settingsHtml = injectVersionInfo(readFileSync(path.join(SERVE_DIR, "settings.html"), "utf8"), info).html;
      const sendSettings = (_req, res) => res.type("html").send(settingsHtml);
      app.get("/memo", sendSettings);
      app.get("/settings.html", sendSettings);
    } catch (err) {
      console.warn(chalk.yellow(`Settings version injection skipped, serving placeholders: ${err.message}`));
    }
  }

  app.use(express.static(SERVE_DIR, { ...jsStaticOptions, dotfiles: "ignore" }));

  if (!vendorMap) {
    const epoxyPath = require("@mercuryworkshop/epoxy-transport").epoxyPath || path.join(root, "node_modules/@mercuryworkshop/epoxy-transport/dist");
    const { baremuxPath } = require("@mercuryworkshop/bare-mux/node");
    const libcurlPath = require("@mercuryworkshop/libcurl-transport").libcurlPath || path.join(root, "node_modules/@mercuryworkshop/libcurl-transport/dist");
    const { uvPath } = require("@titaniumnetwork-dev/ultraviolet");
    const { scramjetPath } = require("@useinterstellar/scramjet/path");

    app.use("/epoxy/", express.static(epoxyPath));
    app.use("/libcurl/", express.static(libcurlPath));
    app.use("/baremux/", express.static(baremuxPath));
    app.use("/assets/ultraviolet/", express.static(uvPath, jsStaticOptions));
    app.use("/assets/scramjet/", express.static(scramjetPath, jsStaticOptions));
    // HTTPS (Bare) transport for networks where WebSocket is blocked.
    const { createBareServer } = require("@tomphttp/bare-server-node");
    const bare = createBareServer("/bare/", { connectionLimiter: { maxConnectionsPerIP: 1000, windowDuration: 60, blockDuration: 5 } });
    app.use("/baremod/", express.static(path.join(root, "node_modules/@mercuryworkshop/bare-as-module3/dist")));
    app.use((req, res, next) => {
      // Bare client fetches with credentials:"omit", so auth rides in the path.
      const m = req.path.match(/^\/bare\/([0-9a-f]{32})(\/.*)?$/);
      if (!m || m[1] !== BARE_TOKEN) return next();
      req.url = "/bare" + (m[2] || "/") + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
      return bare.routeRequest(req, res);
    });
  }

  for (const [servePath, file] of pageFiles) {
    app.get(servePath, (_req, res) => {
      res.setHeader("Cache-Control", REVALIDATE_CACHE);
      res.sendFile(path.join(SERVE_DIR, file));
    });
  }

  app.use((_req, res) => {
    res.status(404).sendFile(path.join(SERVE_DIR, "404.html"));
  });

  app.use((err, _req, res, _next) => {
    console.error(err.stack);
    res.status(500).sendFile(path.join(SERVE_DIR, "404.html"));
  });

  server.on("request", (req, res) => {
    app(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    if (NETLIFY) return socket.destroy();
    if (masqr && masqr.isGated(req) && !masqr.isAuthorized(req)) return socket.destroy();
    if (!gateAuthed(req)) return socket.destroy();
    if (new URL(req.url, "http://localhost").pathname !== WISP_PATH) return socket.destroy();
    wisp.routeRequest(req, socket, head);
  });

  server.on("listening", () => {
    console.log(chalk.green(`🌍 Server is running on http://localhost:${PORT}`));
  });

  server.listen({ port: PORT });
}

const WORKER_NO_MIME_EXTS = new Set([".unityweb"]);

const isBlockedHost = host => blockedSiteMatchers.some(matcher => matcher.test(host));

function plainText(body, status) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=UTF-8" } });
}

function workerBasicAuthFailure(request) {
  if (!config.challenge) return null;
  const [scheme, value] = (request.headers.get("Authorization") ?? "").split(" ");
  if (scheme === "Basic" && value) {
    const decoded = atob(value);
    const separator = decoded.indexOf(":");
    const user = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    if (separator >= 0 && Object.hasOwn(config.users, user) && config.users[user] === password) return null;
  }
  return new Response("Unauthorized", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Interstellar", charset="UTF-8"' },
  });
}

function withWorkerCacheHeaders(response, pathname, { page = false } = {}) {
  if (!cacheEnabled && !page) return response;
  const headers = new Headers(response.headers);
  const immutable = !page && BUILD_MARKER && pathname.includes(BUILD_MARKER);
  headers.set("Cache-Control", immutable ? IMMUTABLE_CACHE : REVALIDATE_CACHE);
  if (pathname.endsWith(".js") || pathname.endsWith(".mjs")) {
    headers.set("Content-Type", "text/javascript");
    headers.set("Service-Worker-Allowed", "/");
  }
  return new Response(response.body, { status: response.status, headers });
}

async function workerNotFound(env, url) {
  const page = await env.ASSETS.fetch(new Request(new URL("/404.html", url)));
  return new Response(page.body, { status: 404, headers: { "Content-Type": "text/html; charset=UTF-8" } });
}

async function workerFilterVerdict(request) {
  let host = "";
  try {
    const body = await request.json();
    host = typeof body?.host === "string" ? body.host.slice(0, 254) : "";
  } catch {}
  const normalized = host.trim().toLowerCase().replace(/\.$/, "");
  const result = normalized && isBlockedHost(normalized) ? { blocked: true, source: "blocklist" } : { blocked: false };
  return new Response(JSON.stringify(result), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function workerGameAsset(pathname, request, env, url) {
  const sources = ghGamesProxies();
  const prefix = Object.keys(sources).find(base => pathname.startsWith(base));
  if (!prefix) return workerNotFound(env, url);
  const target = sources[prefix] + pathname.slice(prefix.length);
  const upstreamHeaders = {};
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch) upstreamHeaders["If-None-Match"] = ifNoneMatch;

  const upstream = await fetch(target, { headers: upstreamHeaders });
  if (upstream.status === 304) return new Response(null, { status: 304 });
  if (!upstream.ok) return workerNotFound(env, url);

  const ext = new URL(target).pathname.match(/\.[^./]*$/)?.[0] ?? "";
  const headers = {
    "Content-Type": WORKER_NO_MIME_EXTS.has(ext) ? "application/octet-stream" : (mime.getType(ext) ?? "application/octet-stream"),
    "Cache-Control": IMMUTABLE_CACHE,
  };
  const etag = upstream.headers.get("etag");
  const lastModified = upstream.headers.get("last-modified");
  if (etag) headers.ETag = etag;
  if (lastModified) headers["Last-Modified"] = lastModified;
  return new Response(upstream.body, { status: 200, headers });
}

async function workersFetch(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === "/.runtime" || pathname.startsWith("/.runtime/")) return plainText("Not found", 404);

  if (pathname === WISP_PATH) return handleWispUpgrade(request, { connect, isBlockedHost });

  const denied = workerBasicAuthFailure(request);
  if (denied) return denied;

  if (request.method === "POST" && pathname === "/filter/verdict") return workerFilterVerdict(request);
  if (pathname.startsWith("/gh-games/")) return workerGameAsset(pathname, request, env, url);

  if (request.method !== "GET" && request.method !== "HEAD") return workerNotFound(env, url);

  const page = pageFiles.get(pathname);
  if (page) {
    const response = await env.ASSETS.fetch(new Request(new URL(`/${page}`, url), request));
    if (!response.ok) return workerNotFound(env, url);
    return withWorkerCacheHeaders(response, pathname, { page: true });
  }

  const response = await env.ASSETS.fetch(request);
  if (response.status === 404) return workerNotFound(env, url);
  return withWorkerCacheHeaders(response, pathname);
}

export default {
  fetch: (request, env) => workersFetch(request, env),
};

if (!IS_WORKERS) await startNodeServer();
