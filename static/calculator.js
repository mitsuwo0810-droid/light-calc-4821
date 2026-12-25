"use strict";

(function () {
	const OPERATORS = {
		"+": (a, b) => a + b,
		"−": (a, b) => a - b,
		"×": (a, b) => a * b,
		"÷": (a, b) => a / b,
	};

	function formatNumber(value) {
		if (!Number.isFinite(value)) return "エラー";
		if (Object.is(value, -0)) value = 0;

		const rounded = Number(value.toPrecision(12));
		if (
			rounded !== 0 &&
			(Math.abs(rounded) >= 1e12 || Math.abs(rounded) < 1e-9)
		) {
			return rounded
				.toExponential(7)
				.replace(/\.?0+e/, "e")
				.replace("e+", "e");
		}
		return String(rounded);
	}

	class Calculator {
		constructor() {
			this.clear();
		}

		clear() {
			this.current = "0";
			this.previous = null;
			this.operator = null;
			this.waitingForOperand = false;
			this.expression = "";
			this.lastOperator = null;
			this.lastOperand = null;
			this.error = false;
		}

		inputDigit(digit) {
			if (this.error) this.clear();
			if (this.waitingForOperand) {
				this.current = digit;
				this.waitingForOperand = false;
				return;
			}
			if (this.current.replace("-", "").replace(".", "").length >= 15) return;
			this.current = this.current === "0" ? digit : this.current + digit;
		}

		inputDecimal() {
			if (this.error) this.clear();
			if (this.waitingForOperand) {
				this.current = "0.";
				this.waitingForOperand = false;
				return;
			}
			if (!this.current.includes(".")) this.current += ".";
		}

		toggleSign() {
			if (this.error || this.current === "0") return;
			this.current = this.current.startsWith("-")
				? this.current.slice(1)
				: `-${this.current}`;
		}

		percent() {
			if (this.error) return;
			const value = Number(this.current);
			const result =
				this.previous !== null &&
				(this.operator === "+" || this.operator === "−")
					? (this.previous * value) / 100
					: value / 100;
			this.current = formatNumber(result);
			if (this.current === "エラー") this.error = true;
		}

		backspace() {
			if (this.error) {
				this.clear();
				return;
			}
			if (this.waitingForOperand) return;
			this.current =
				this.current.length <= 1 ||
				(this.current.length === 2 && this.current.startsWith("-"))
					? "0"
					: this.current.slice(0, -1);
		}

		calculate(a, b, operator) {
			const result = OPERATORS[operator](a, b);
			if (!Number.isFinite(result)) {
				this.error = true;
				this.current = "エラー";
				this.expression = "計算できません";
				return null;
			}
			return Number(result.toPrecision(12));
		}

		setOperator(nextOperator) {
			if (this.error) return;
			const inputValue = Number(this.current);

			if (this.operator && this.waitingForOperand) {
				this.operator = nextOperator;
				this.expression = `${formatNumber(this.previous)} ${nextOperator}`;
				return;
			}

			if (this.previous === null) {
				this.previous = inputValue;
			} else if (this.operator) {
				const result = this.calculate(this.previous, inputValue, this.operator);
				if (result === null) return;
				this.current = formatNumber(result);
				this.previous = result;
			}

			this.operator = nextOperator;
			this.waitingForOperand = true;
			this.expression = `${formatNumber(this.previous)} ${nextOperator}`;
			this.lastOperator = null;
			this.lastOperand = null;
		}

		equals() {
			if (this.error) return;
			const inputValue = Number(this.current);

			if (this.operator && this.previous !== null) {
				const result = this.calculate(this.previous, inputValue, this.operator);
				if (result === null) return;
				this.expression = `${formatNumber(this.previous)} ${this.operator} ${formatNumber(inputValue)} =`;
				this.lastOperator = this.operator;
				this.lastOperand = inputValue;
				this.current = formatNumber(result);
				this.previous = null;
				this.operator = null;
				this.waitingForOperand = true;
				return;
			}

			if (this.lastOperator && this.lastOperand !== null) {
				const result = this.calculate(
					inputValue,
					this.lastOperand,
					this.lastOperator
				);
				if (result === null) return;
				this.expression = `${formatNumber(inputValue)} ${this.lastOperator} ${formatNumber(this.lastOperand)} =`;
				this.current = formatNumber(result);
				this.waitingForOperand = true;
			}
		}
	}

	if (typeof module !== "undefined" && module.exports) {
		module.exports = { Calculator, formatNumber };
	}
	if (typeof document === "undefined") return;

	const calculator = new Calculator();
	const display = document.getElementById("display");
	const expression = document.getElementById("expression");
	const operatorButtons = [...document.querySelectorAll("[data-operator]")];

	function render() {
		display.textContent = calculator.current;
		expression.textContent = calculator.expression || "\u00a0";
		for (const button of operatorButtons) {
			button.classList.toggle(
				"active",
				calculator.waitingForOperand &&
					calculator.operator === button.dataset.operator
			);
		}
	}

	function press(action) {
		action();
		render();
	}

	for (const button of document.querySelectorAll("[data-digit]")) {
		button.addEventListener("click", () =>
			press(() => calculator.inputDigit(button.dataset.digit))
		);
	}
	for (const button of operatorButtons) {
		button.addEventListener("click", () =>
			press(() => calculator.setOperator(button.dataset.operator))
		);
	}

	const actions = {
		clear: () => calculator.clear(),
		sign: () => calculator.toggleSign(),
		percent: () => calculator.percent(),
		decimal: () => calculator.inputDecimal(),
		equals: () => calculator.equals(),
	};
	for (const button of document.querySelectorAll("[data-action]")) {
		button.addEventListener("click", () =>
			press(actions[button.dataset.action])
		);
	}

	document.addEventListener("keydown", (event) => {
		const dialog = document.getElementById("unlock-dialog");
		if (dialog.open) return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;

		const keyMap = {
			"*": "×",
			x: "×",
			X: "×",
			"/": "÷",
			"-": "−",
			"+": "+",
		};
		if (/^[0-9]$/.test(event.key)) {
			event.preventDefault();
			press(() => calculator.inputDigit(event.key));
		} else if (event.key === "." || event.key === ",") {
			event.preventDefault();
			press(() => calculator.inputDecimal());
		} else if (keyMap[event.key]) {
			event.preventDefault();
			press(() => calculator.setOperator(keyMap[event.key]));
		} else if (event.key === "Enter" || event.key === "=") {
			event.preventDefault();
			press(() => calculator.equals());
		} else if (event.key === "Escape") {
			event.preventDefault();
			press(() => calculator.clear());
		} else if (event.key === "Backspace") {
			event.preventDefault();
			press(() => calculator.backspace());
		} else if (event.key === "%") {
			event.preventDefault();
			press(() => calculator.percent());
		}
	});

	// A discreet route to the passphrase dialog: tap the title five times.
	const title = document.getElementById("app-title");
	const dialog = document.getElementById("unlock-dialog");
	const form = document.getElementById("unlock-form");
	const passphraseInput = document.getElementById("passphrase");
	const unlockError = document.getElementById("unlock-error");
	const submitButton = document.getElementById("unlock-submit");
	let tapCount = 0;
	let tapTimer = null;

	title.addEventListener("click", () => {
		tapCount += 1;
		clearTimeout(tapTimer);
		tapTimer = setTimeout(() => {
			tapCount = 0;
		}, 2500);
		if (tapCount < 5) return;
		tapCount = 0;
		unlockError.textContent = "";
		passphraseInput.value = "";
		dialog.showModal();
		passphraseInput.focus();
	});

	document.getElementById("unlock-cancel").addEventListener("click", () => {
		dialog.close();
	});

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		submitButton.disabled = true;
		unlockError.textContent = "";
		try {
			const response = await fetch("/api/unlock", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ passphrase: passphraseInput.value }),
				credentials: "same-origin",
			});
			if (!response.ok) {
				unlockError.textContent =
					response.status === 429
						? "試行回数が多すぎます。しばらく待ってください。"
						: "合言葉が違います。";
				passphraseInput.select();
				return;
			}
			// Verify the session cookie actually stuck before navigating;
			// otherwise the gate is a bare 404 and the cause is invisible.
			const statusResponse = await fetch("/api/status", {
				cache: "no-store",
				credentials: "same-origin",
			});
			const status = await statusResponse.json().catch(() => null);
			if (!status?.unlocked) {
				unlockError.innerHTML =
					"合言葉は合っていますが、Cookieが保存されていません。" +
					'<a href="/diagnostics.html">接続診断</a>で確認してください。';
				return;
			}
			window.location.href = "/";
		} catch {
			unlockError.innerHTML =
				'接続できませんでした。<a href="/diagnostics.html">接続診断</a>で確認してください。';
		} finally {
			submitButton.disabled = false;
		}
	});

	render();
})();
