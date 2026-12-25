"use strict";

// QR share dialog. The QR encodes only this site's top URL (no passphrase).
(() => {
	const style = document.createElement("style");
	style.textContent = `
		#share-dialog { border: 0; border-radius: 20px; padding: 24px; max-width: min(92vw, 360px); text-align: center; }
		#share-dialog::backdrop { background: rgb(0 0 0 / 45%); }
		#share-dialog h2 { margin: 0 0 6px; font-size: 1.15rem; }
		#share-dialog p { margin: 6px 0; color: #66717e; font-size: 0.9rem; overflow-wrap: anywhere; }
		#share-dialog img { width: 240px; height: 240px; background: #fff; border-radius: 12px; }
		#share-dialog .share-actions { display: flex; gap: 8px; justify-content: center; margin-top: 14px; flex-wrap: wrap; }
		#share-dialog button { border: 1px solid rgb(127 127 127 / 35%); background: transparent; color: inherit; border-radius: 999px; padding: 9px 16px; font: inherit; cursor: pointer; }
	`;
	document.head.appendChild(style);

	const dialog = document.createElement("dialog");
	dialog.id = "share-dialog";
	dialog.innerHTML = `
		<h2>QRコードで共有</h2>
		<p>読み取ると電卓のトップページが開きます。<br>合言葉は含まれていません。</p>
		<img alt="このサイトのQRコード" src="/qr.svg">
		<p class="share-url"></p>
		<div class="share-actions">
			<button type="button" data-share-copy>URLをコピー</button>
			<button type="button" data-share-native hidden>共有…</button>
			<button type="button" data-share-close>閉じる</button>
		</div>`;
	document.body.appendChild(dialog);
	dialog.querySelector(".share-url").textContent = location.origin + "/";

	const copyButton = dialog.querySelector("[data-share-copy]");
	copyButton.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(location.origin + "/");
			copyButton.textContent = "コピーしました";
		} catch {
			copyButton.textContent = "コピーできませんでした";
		}
		setTimeout(() => {
			copyButton.textContent = "URLをコピー";
		}, 2500);
	});
	const nativeButton = dialog.querySelector("[data-share-native]");
	if (navigator.share) {
		nativeButton.hidden = false;
		nativeButton.addEventListener("click", () => {
			navigator
				.share({ title: document.title, url: location.origin + "/" })
				.catch(() => {});
		});
	}
	dialog
		.querySelector("[data-share-close]")
		.addEventListener("click", () => dialog.close());
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	for (const trigger of document.querySelectorAll("[data-share-open]")) {
		trigger.addEventListener("click", (event) => {
			event.preventDefault();
			dialog.showModal();
		});
	}
})();
