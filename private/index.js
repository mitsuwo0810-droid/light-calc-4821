"use strict";
/**
 * @type {HTMLFormElement}
 */
const form = document.getElementById("sj-form");
/**
 * @type {HTMLInputElement}
 */
const address = document.getElementById("sj-address");
/**
 * @type {HTMLInputElement}
 */
const searchEngine = document.getElementById("sj-search-engine");
const submitButton = document.getElementById("sj-submit");
/**
 * @type {HTMLParagraphElement}
 */
const status = document.getElementById("sj-status");
/**
 * @type {HTMLParagraphElement}
 */
const error = document.getElementById("sj-error");
/**
 * @type {HTMLPreElement}
 */
const errorCode = document.getElementById("sj-error-code");

const { ScramjetController } = $scramjetLoadController();

const scramjet = new ScramjetController({
	files: {
		wasm: "/scram/scramjet.wasm.wasm",
		all: "/scram/scramjet.all.js",
		sync: "/scram/scramjet.sync.js",
	},
});

scramjet.init();

const connection = new BareMux.BareMuxConnection("/baremux/worker.js");

async function go(url) {
	error.textContent = "";
	errorCode.textContent = "";
	submitButton.disabled = true;
	try {
		status.textContent = "Service Workerを登録しています…";
		await registerSW();
	} catch (err) {
		status.textContent = "";
		error.textContent =
			"Service Workerの登録に失敗しました。接続診断で詳細を確認してください。";
		errorCode.textContent = err.toString();
		submitButton.disabled = false;
		return;
	}

	try {
		status.textContent = "接続しています…";
		const wispUrl =
			(location.protocol === "https:" ? "wss" : "ws") +
			"://" +
			location.host +
			"/wisp/";
		if ((await connection.getTransport()) !== "/libcurl/index.mjs") {
			await connection.setTransport("/libcurl/index.mjs", [
				{ websocket: wispUrl },
			]);
		}
		const frame = scramjet.createFrame();
		frame.frame.id = "sj-frame";
		document.body.appendChild(frame.frame);
		status.textContent = "";
		frame.go(url);
	} catch (err) {
		status.textContent = "";
		error.textContent =
			"接続に失敗しました。接続診断でWisp WebSocketの項目を確認してください。";
		errorCode.textContent = err.toString();
		submitButton.disabled = false;
	}
}

form.addEventListener("submit", (event) => {
	event.preventDefault();
	const value = address.value.trim();
	if (!value) return;
	go(search(value, searchEngine.value));
});

for (const card of document.querySelectorAll(".site-card[data-url]")) {
	card.addEventListener("click", () => go(card.dataset.url));
}
