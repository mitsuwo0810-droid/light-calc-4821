"use strict";

const resultsEl = document.getElementById("results");
const summaryEl = document.getElementById("summary");
const reportEl = document.getElementById("report");
const runButton = document.getElementById("run");
const copyButton = document.getElementById("copy");
const resetButton = document.getElementById("reset");
let reportText = "";

function group(title) {
	const section = document.createElement("section");
	section.className = "group";
	const heading = document.createElement("h2");
	heading.textContent = title;
	section.appendChild(heading);
	resultsEl.appendChild(section);
	return section;
}

function add(section, status, name, detail) {
	const row = document.createElement("div");
	row.className = "row";
	const badge = document.createElement("span");
	badge.className = `badge ${status.toLowerCase()}`;
	badge.textContent = status;
	const label = document.createElement("span");
	label.className = "name";
	label.textContent = name;
	const text = document.createElement("span");
	text.className = "detail";
	text.textContent = detail;
	row.append(badge, label, text);
	section.appendChild(row);
	reportText += `[${status}] ${name}: ${detail}\n`;
	return status;
}

async function timedFetch(url, options = {}, timeoutMs = 15000) {
	const started = performance.now();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, {
			cache: "no-store",
			credentials: "same-origin",
			signal: controller.signal,
			...options,
		});
		return { response, ms: Math.round(performance.now() - started) };
	} finally {
		clearTimeout(timer);
	}
}

function errorDetail(error) {
	if (!error) return "不明なエラー";
	return `${error.name || "Error"}: ${error.message || String(error)}`;
}

async function checkFetch(section, name, url, expected, options) {
	try {
		const { response, ms } = await timedFetch(url, options);
		const ok = expected.includes(response.status);
		add(
			section,
			ok ? "PASS" : "FAIL",
			name,
			`${url} → HTTP ${response.status} ${response.statusText || ""} / ${ms}ms` +
				(ok ? "" : `（期待: ${expected.join(" または ")}）`)
		);
		return response;
	} catch (error) {
		add(section, "FAIL", name, `${url} → ${errorDetail(error)}`);
		return null;
	}
}

function checkWebSocket(section) {
	return new Promise((resolve) => {
		const url =
			(location.protocol === "https:" ? "wss" : "ws") +
			"://" +
			location.host +
			"/api/live/";
		const started = performance.now();
		let settled = false;
		let socket;
		const finish = (status, detail) => {
			if (settled) return;
			settled = true;
			add(section, status, "Wisp WebSocket", detail);
			try {
				socket?.close();
			} catch {
				/* already closed */
			}
			resolve(status === "PASS");
		};
		try {
			socket = new WebSocket(url);
		} catch (error) {
			finish("FAIL", `${url} → ${errorDetail(error)}`);
			return;
		}
		const timer = setTimeout(
			() => finish("FAIL", `${url} → 8秒以内に接続できませんでした（タイムアウト）`),
			8000
		);
		socket.addEventListener("open", () => {
			clearTimeout(timer);
			finish(
				"PASS",
				`${url} → 接続成功 / ${Math.round(performance.now() - started)}ms`
			);
		});
		socket.addEventListener("error", () => {
			clearTimeout(timer);
			finish(
				"FAIL",
				`${url} → WebSocketエラー（未解除なら404、解除済みなら回線・フィルタで遮断の可能性）`
			);
		});
		socket.addEventListener("close", (event) => {
			clearTimeout(timer);
			finish(
				"FAIL",
				`${url} → 接続前に切断 code=${event.code} reason=${event.reason || "(なし)"} wasClean=${event.wasClean}`
			);
		});
	});
}

async function run() {
	runButton.disabled = true;
	copyButton.disabled = true;
	resultsEl.innerHTML = "";
	summaryEl.textContent = "診断中…";
	reportText = `接続診断 ${new Date().toISOString()}\nURL: ${location.href}\n\n`;

	// --- Browser capabilities ---
	const browser = group("ブラウザ機能");
	add(
		browser,
		location.protocol === "https:" ? "PASS" : "CHECK",
		"HTTPS",
		`protocol=${location.protocol} secureContext=${window.isSecureContext}`
	);
	add(
		browser,
		"serviceWorker" in navigator ? "PASS" : "FAIL",
		"Service Worker API",
		"serviceWorker" in navigator
			? "利用可能"
			: "このブラウザでは利用できません（プロキシ表示に必須）"
	);
	add(
		browser,
		typeof WebSocket === "function" ? "PASS" : "FAIL",
		"WebSocket API",
		typeof WebSocket === "function" ? "利用可能" : "利用できません"
	);
	add(
		browser,
		navigator.cookieEnabled ? "PASS" : "FAIL",
		"Cookie有効設定",
		`navigator.cookieEnabled=${navigator.cookieEnabled}`
	);
	add(
		browser,
		navigator.onLine ? "PASS" : "FAIL",
		"オンライン状態",
		`navigator.onLine=${navigator.onLine}`
	);
	for (const [name, storage] of [
		["localStorage", () => localStorage],
		["sessionStorage", () => sessionStorage],
	]) {
		try {
			const store = storage();
			store.setItem("__diag__", "1");
			const ok = store.getItem("__diag__") === "1";
			store.removeItem("__diag__");
			add(browser, ok ? "PASS" : "FAIL", name, ok ? "読み書き可能" : "値が保持されません");
		} catch (error) {
			add(browser, "FAIL", name, errorDetail(error));
		}
	}
	add(
		browser,
		"indexedDB" in window ? "PASS" : "CHECK",
		"IndexedDB",
		"indexedDB" in window ? "利用可能" : "利用できません"
	);
	if ("serviceWorker" in navigator) {
		try {
			const registration = await navigator.serviceWorker.getRegistration("/");
			add(
				browser,
				"INFO",
				"Service Worker登録状態",
				registration
					? `登録あり scope=${registration.scope} active=${Boolean(registration.active)} installing=${Boolean(registration.installing)} waiting=${Boolean(registration.waiting)} controller=${Boolean(navigator.serviceWorker.controller)}`
					: "未登録（解除後にSONSI searchを開くと登録されます）"
			);
		} catch (error) {
			add(browser, "FAIL", "Service Worker登録状態", errorDetail(error));
		}
	}
	const connection = navigator.connection;
	add(
		browser,
		"INFO",
		"端末・回線情報",
		[
			`UA: ${navigator.userAgent}`,
			`言語: ${navigator.language} / タイムゾーン: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
			`画面: ${screen.width}x${screen.height} viewport=${innerWidth}x${innerHeight} dpr=${devicePixelRatio}`,
			connection
				? `回線推定: type=${connection.effectiveType || "?"} downlink=${connection.downlink ?? "?"}Mbps rtt=${connection.rtt ?? "?"}ms saveData=${connection.saveData}`
				: "回線推定: 取得不可",
		].join("\n")
	);
	const nav = performance.getEntriesByType("navigation")[0];
	if (nav) {
		add(
			browser,
			"INFO",
			"このページの読み込み",
			`DNS=${Math.round(nav.domainLookupEnd - nav.domainLookupStart)}ms 接続=${Math.round(nav.connectEnd - nav.connectStart)}ms TLS=${nav.secureConnectionStart ? Math.round(nav.connectEnd - nav.secureConnectionStart) : "?"}ms 応答開始=${Math.round(nav.responseStart - nav.requestStart)}ms 転送=${Math.round(nav.responseEnd - nav.responseStart)}ms 合計=${Math.round(nav.duration)}ms protocol=${nav.nextHopProtocol || "?"}`
		);
	}

	// --- Server reachability ---
	const server = group("サーバー到達性");
	await checkFetch(server, "ヘルスチェック", "/healthz", [200]);
	await checkFetch(server, "電卓CSS", "/calculator.css", [200]);
	await checkFetch(server, "診断ページ自身", "/diagnostics.html", [200]);

	// --- Cookie / session ---
	const session = group("Cookie・解除状態");
	let status = null;
	try {
		const { response, ms } = await timedFetch("/api/status");
		status = await response.json().catch(() => null);
		add(
			session,
			response.ok && status?.ok ? "PASS" : "FAIL",
			"ステータスAPI",
			`/api/status → HTTP ${response.status} / ${ms}ms`
		);
	} catch (error) {
		add(session, "FAIL", "ステータスAPI", errorDetail(error));
	}
	if (status) {
		add(
			session,
			status.configured ? "PASS" : "FAIL",
			"サーバー設定",
			status.configured
				? "合言葉とセッション秘密鍵が設定されています"
				: "サーバー側の環境変数が未設定です（管理者確認が必要）"
		);
		add(
			session,
			status.unlocked ? "PASS" : "CHECK",
			"解除状態",
			status.unlocked
				? "解除済みです（セッションCookieがサーバーに届いています）"
				: "未解除です。合言葉を入力した直後でもこの表示なら、Cookieが保存されていないか、途中で除去されています"
		);
		const skew = Math.round((Date.now() - status.serverTime) / 1000);
		add(
			session,
			Math.abs(skew) < 300 ? "PASS" : "CHECK",
			"端末とサーバーの時刻差",
			`約${skew}秒（大きいとCookieの有効期限判定に影響します）`
		);
	}
	// Cookie round-trip test.
	try {
		await timedFetch("/api/cookie-test");
		const visible = document.cookie
			.split(";")
			.some((part) => part.trim().startsWith("lc_diag="));
		const { response } = await timedFetch("/api/status");
		const after = await response.json().catch(() => null);
		const serverSees = Boolean(after?.diagCookie);
		add(
			session,
			visible && serverSees ? "PASS" : "FAIL",
			"Cookie往復テスト",
			`ブラウザ側で読める=${visible} / サーバーへ届く=${serverSees}` +
				(visible && serverSees
					? ""
					: "（どちらかfalseなら、ブラウザ設定・フィルタ・拡張機能がCookieを止めています）")
		);
	} catch (error) {
		add(session, "FAIL", "Cookie往復テスト", errorDetail(error));
	}

	// --- Protected routes ---
	const protectedGroup = group("保護ルート（解除後に開くもの）");
	const unlocked = Boolean(status?.unlocked);
	const expectProtected = unlocked ? [200] : [404];
	const note = unlocked ? "" : "（未解除なので404が正常です）";
	await checkFetch(protectedGroup, `SONSI search画面${note}`, "/browser", expectProtected);
	await checkFetch(protectedGroup, `Halcyonプロキシ画面${note}`, "/proxy/", expectProtected);
	await checkFetch(protectedGroup, `Service Worker本体${note}`, "/sw.js", expectProtected);
	await checkFetch(
		protectedGroup,
		`Scramjet本体${note}`,
		"/scram/scramjet.js",
		expectProtected,
		{ method: "HEAD" }
	);
	await checkFetch(
		protectedGroup,
		"SonsiSearch診断プローブ",
		"/.well-known/sonsisearch-diagnostics",
		[200]
	);
	await checkWebSocket(protectedGroup);

	// Bare HTTP fallback: token issuance and an actual egress fetch through
	// the Bare server (the path used when Wisp WebSocket is blocked).
	if (unlocked) {
		try {
			const { response, ms } = await timedFetch("/.well-known/halcyon-bare-token");
			add(
				protectedGroup,
				response.ok ? "PASS" : "FAIL",
				"Bareトークン発行",
				`/.well-known/halcyon-bare-token → HTTP ${response.status} / ${ms}ms`
			);
			if (response.ok) {
				const { token } = await response.json();
				const nativeFetch = window.fetch.bind(window);
				window.fetch = (input, init = {}) => {
					let requestUrl;
					try {
						requestUrl = new URL(
							input instanceof Request ? input.url : String(input),
							location.href
						);
					} catch {
						return nativeFetch(input, init);
					}
					if (
						requestUrl.origin !== location.origin ||
						!requestUrl.pathname.startsWith("/bare/")
					) {
						return nativeFetch(input, init);
					}
					const headers = new Headers(
						init.headers || (input instanceof Request ? input.headers : undefined)
					);
					headers.set("Authorization", `Bearer ${token}`);
					return nativeFetch(input, { ...init, headers });
				};
				try {
					const { default: BareClient } = await import("/baremod/index.mjs");
					const client = new BareClient(new URL("/bare/", location.href));
					const started = performance.now();
					const result = await client.request(
						new URL("https://example.com/"),
						"GET",
						undefined,
						[],
						AbortSignal.timeout(15000)
					);
					const reader = result.body?.getReader();
					let bytes = 0;
					if (reader) {
						const first = await reader.read();
						bytes = first.value?.byteLength || 0;
						await reader.cancel();
					}
					add(
						protectedGroup,
						result.status >= 200 && result.status < 400 && bytes > 0
							? "PASS"
							: "FAIL",
						"Bare経由の外部取得",
						`example.com → HTTP ${result.status} / ${bytes}bytes / ${Math.round(performance.now() - started)}ms`
					);
				} finally {
					window.fetch = nativeFetch;
				}
			}
		} catch (error) {
			add(protectedGroup, "FAIL", "Bare HTTPフォールバック", errorDetail(error));
		}
		add(
			protectedGroup,
			"INFO",
			"選択中の通信方式",
			`halcyon:transport=${localStorage.getItem("halcyon:transport") || "(未設定=Wisp)"}`
		);
	}

	// --- External reachability (filter comparison) ---
	const external = group("外部サイト到達性（回線フィルタの比較用）");
	for (const [name, url] of [
		["example.com", "https://example.com/"],
		["Google generate_204", "https://www.google.com/generate_204"],
		["render.com", "https://render.com/"],
		["DuckDuckGo", "https://duckduckgo.com/"],
	]) {
		try {
			const { ms } = await timedFetch(url, { mode: "no-cors", credentials: "omit" }, 10000);
			add(external, "PASS", name, `${url} → 到達（no-corsのためステータス不明）/ ${ms}ms`);
		} catch (error) {
			add(external, "FAIL", name, `${url} → ${errorDetail(error)}（遮断・DNS失敗・タイムアウトの可能性）`);
		}
	}

	const fails = (reportText.match(/\[FAIL\]/g) || []).length;
	const checks = (reportText.match(/\[CHECK\]/g) || []).length;
	summaryEl.textContent =
		fails === 0
			? `完了: FAILなし${checks ? ` / 要確認 ${checks}件` : ""}`
			: `完了: FAIL ${fails}件${checks ? ` / 要確認 ${checks}件` : ""}。結果をコピーして送ってください。`;
	reportEl.textContent = reportText;
	copyButton.disabled = false;
	runButton.disabled = false;
}

resetButton.addEventListener("click", async () => {
	resetButton.disabled = true;
	resetButton.textContent = "リセット中…";
	try {
		localStorage.removeItem("halcyon:transport");
		localStorage.removeItem("halcyon:wisp");
		if ("serviceWorker" in navigator) {
			const registrations = await navigator.serviceWorker.getRegistrations();
			await Promise.all(registrations.map((r) => r.unregister()));
		}
		if ("caches" in window) {
			const keys = await caches.keys();
			await Promise.all(keys.map((key) => caches.delete(key)));
		}
	} catch {
		/* best effort */
	}
	location.href = "/";
});

runButton.addEventListener("click", run);
copyButton.addEventListener("click", async () => {
	try {
		await navigator.clipboard.writeText(reportText);
		copyButton.textContent = "コピーしました";
	} catch {
		const range = document.createRange();
		range.selectNodeContents(reportEl);
		const selection = getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		copyButton.textContent = "選択しました（Ctrl+C）";
	}
	setTimeout(() => {
		copyButton.textContent = "結果をコピー";
	}, 2500);
});

run();
