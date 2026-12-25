import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import QRCode from "qrcode";

import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { libcurlPath } from "@mercuryworkshop/libcurl-transport";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));
const privatePath = fileURLToPath(new URL("../private/", import.meta.url));

const COOKIE_NAME = "lc_session";
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_FAILED_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

// Only these routes are reachable before unlocking. Everything else is
// fail-closed, including Scramjet's assets, its service worker, proxied
// routes created by the service worker, and the Wisp upgrade endpoint.
const PUBLIC_PATHS = new Set([
	"/",
	"/calculator.html",
	"/calculator.css",
	"/calculator.js",
	"/credits.html",
	"/favicon.svg",
	"/healthz",
	"/api/unlock",
	"/api/status",
	"/api/cookie-test",
	"/diagnostics.html",
	"/diagnostics.css",
	"/diagnostics.js",
	"/share.js",
	"/qr.svg",
]);

logging.set_level(logging.NONE);
Object.assign(wisp.options, {
	allow_udp_streams: false,
	hostname_blacklist: [/example\.com/],
	dns_servers: ["1.1.1.3", "1.0.0.3"],
});

function base64url(input) {
	return Buffer.from(input).toString("base64url");
}

function sessionSecret() {
	const secret = process.env.SESSION_SECRET;
	return typeof secret === "string" && secret.length >= 32 ? secret : null;
}

function accessPassphrase() {
	const passphrase = process.env.ACCESS_PASSPHRASE;
	return typeof passphrase === "string" && passphrase.length > 0
		? passphrase
		: null;
}

function sign(payload, secret) {
	return createHmac("sha256", secret).update(payload).digest("base64url");
}

function createSessionToken() {
	const secret = sessionSecret();
	if (!secret) return null;
	const now = Math.floor(Date.now() / 1000);
	const payload = base64url(
		JSON.stringify({ v: 1, iat: now, exp: now + SESSION_TTL_SECONDS })
	);
	return `${payload}.${sign(payload, secret)}`;
}

function parseCookies(header) {
	const cookies = {};
	if (!header) return cookies;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index <= 0) continue;
		const name = part.slice(0, index).trim();
		const value = part.slice(index + 1).trim();
		try {
			cookies[name] = decodeURIComponent(value);
		} catch {
			cookies[name] = value;
		}
	}
	return cookies;
}

function isAuthenticated(req) {
	// If either secret is missing the protected side stays closed, even if a
	// previously issued cookie is presented.
	if (!accessPassphrase() || !sessionSecret()) return false;

	const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
	if (!token) return false;
	const [payload, signature, extra] = token.split(".");
	if (!payload || !signature || extra) return false;

	const expected = sign(payload, sessionSecret());
	const actualBuffer = Buffer.from(signature);
	const expectedBuffer = Buffer.from(expected);
	if (
		actualBuffer.length !== expectedBuffer.length ||
		!timingSafeEqual(actualBuffer, expectedBuffer)
	) {
		return false;
	}

	try {
		const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
		return (
			data.v === 1 &&
			Number.isFinite(data.exp) &&
			data.exp > Math.floor(Date.now() / 1000)
		);
	} catch {
		return false;
	}
}

function passphraseMatches(candidate) {
	const expected = accessPassphrase();
	if (!expected || typeof candidate !== "string") return false;
	const candidateHash = createHash("sha256").update(candidate).digest();
	const expectedHash = createHash("sha256").update(expected).digest();
	return timingSafeEqual(candidateHash, expectedHash);
}

const failedAttempts = new Map();

function clientKey(req) {
	const forwarded = req.headers["x-forwarded-for"];
	if (typeof forwarded === "string" && forwarded.trim()) {
		// Render appends the real client address; earlier entries can be
		// supplied by the client, so use the last one.
		const parts = forwarded.split(",");
		return parts[parts.length - 1].trim();
	}
	return req.ip || req.socket?.remoteAddress || "unknown";
}

function recentFailures(key, now = Date.now()) {
	if (failedAttempts.size > 10000) {
		for (const [k, v] of failedAttempts) {
			if (!v.some((t) => now - t < RATE_LIMIT_WINDOW_MS)) {
				failedAttempts.delete(k);
			}
		}
	}
	const attempts = (failedAttempts.get(key) || []).filter(
		(timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS
	);
	if (attempts.length) failedAttempts.set(key, attempts);
	else failedAttempts.delete(key);
	return attempts;
}

function pathnameOf(url) {
	try {
		return new URL(url, "http://localhost").pathname;
	} catch {
		return "/";
	}
}

function isPublicPath(pathname) {
	return PUBLIC_PATHS.has(pathname);
}

const fastify = Fastify({
	trustProxy: true,
	serverFactory: (handler) => {
		return createServer()
			.on("request", (req, res) => {
				res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
				res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
				res.setHeader("X-Content-Type-Options", "nosniff");
				handler(req, res);
			})
			.on("upgrade", (req, socket, head) => {
				if (pathnameOf(req.url) !== "/wisp/" || !isAuthenticated(req)) {
					socket.write(
						"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
					);
					socket.destroy();
					return;
				}
				wisp.routeRequest(req, socket, head);
			});
	},
});

fastify.addHook("onRequest", async (req, reply) => {
	const pathname = pathnameOf(req.url);
	if (isPublicPath(pathname) || isAuthenticated(req)) return;
	return reply
		.code(404)
		.header("cache-control", "no-store")
		.type("text/html; charset=utf-8")
		.sendFile("404.html", privatePath);
});

// sendFile support without exposing either directory as a static root.
fastify.register(fastifyStatic, {
	root: publicPath,
	decorateReply: true,
	serve: false,
});

fastify.register(fastifyStatic, {
	root: scramjetPath,
	prefix: "/scram/",
	decorateReply: false,
});

fastify.register(fastifyStatic, {
	root: libcurlPath,
	prefix: "/libcurl/",
	decorateReply: false,
});

fastify.register(fastifyStatic, {
	root: baremuxPath,
	prefix: "/baremux/",
	decorateReply: false,
});

fastify.get("/healthz", async () => ({ status: "ok" }));

// Diagnostics support: reports only booleans and server time, never secrets
// or cookie values.
fastify.get("/api/status", async (req, reply) => {
	reply.header("cache-control", "no-store");
	return {
		ok: true,
		configured: Boolean(accessPassphrase() && sessionSecret()),
		unlocked: isAuthenticated(req),
		diagCookie: Boolean(parseCookies(req.headers.cookie).lc_diag),
		serverTime: Date.now(),
	};
});

fastify.get("/api/cookie-test", async (req, reply) => {
	reply.header("cache-control", "no-store");
	const secure =
		process.env.NODE_ENV === "production" ||
		req.headers["x-forwarded-proto"] === "https";
	reply.header(
		"set-cookie",
		[
			"lc_diag=1",
			"Path=/",
			"Max-Age=600",
			"SameSite=Lax",
			...(secure ? ["Secure"] : []),
		].join("; ")
	);
	return { ok: true };
});

// QR code for sharing this site's top page. The encoded URL is always this
// origin's root, never a caller-supplied value, and contains no passphrase.
fastify.get("/qr.svg", async (req, reply) => {
	const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : req.protocol;
	const url = `${proto}://${req.headers.host}/`;
	const svg = await QRCode.toString(url, {
		type: "svg",
		margin: 2,
		width: 480,
		errorCorrectionLevel: "M",
	});
	return reply
		.header("cache-control", "public, max-age=86400")
		.type("image/svg+xml; charset=utf-8")
		.send(svg);
});

fastify.get("/", async (req, reply) => {
	return reply
		.header("cache-control", "no-cache")
		.type("text/html; charset=utf-8")
		.sendFile("calculator.html", publicPath);
});

for (const file of [
	"calculator.html",
	"calculator.css",
	"calculator.js",
	"credits.html",
	"diagnostics.html",
	"diagnostics.css",
	"diagnostics.js",
	"share.js",
	"favicon.svg",
]) {
	fastify.get(`/${file}`, async (req, reply) => {
		return reply.header("cache-control", "no-cache").sendFile(file, publicPath);
	});
}

fastify.post("/api/unlock", { bodyLimit: 4096 }, async (req, reply) => {
	reply.header("cache-control", "no-store");

	const origin = req.headers.origin;
	if (origin) {
		try {
			if (new URL(origin).host !== req.headers.host) {
				return reply.code(403).send({ ok: false });
			}
		} catch {
			return reply.code(403).send({ ok: false });
		}
	}

	if (!accessPassphrase() || !sessionSecret()) {
		return reply.code(503).send({ ok: false });
	}

	const key = clientKey(req);
	const failures = recentFailures(key);
	if (failures.length >= MAX_FAILED_ATTEMPTS) {
		const retryAfter = Math.max(
			1,
			Math.ceil((RATE_LIMIT_WINDOW_MS - (Date.now() - failures[0])) / 1000)
		);
		return reply
			.code(429)
			.header("retry-after", String(retryAfter))
			.send({ ok: false });
	}

	const candidate = req.body?.passphrase;
	if (
		typeof candidate !== "string" ||
		candidate.length > 256 ||
		!passphraseMatches(candidate)
	) {
		failures.push(Date.now());
		failedAttempts.set(key, failures);
		return reply.code(401).send({ ok: false });
	}

	failedAttempts.delete(key);
	const token = createSessionToken();
	const secure =
		process.env.NODE_ENV === "production" ||
		req.headers["x-forwarded-proto"] === "https";
	const cookie = [
		`${COOKIE_NAME}=${encodeURIComponent(token)}`,
		"Path=/",
		`Max-Age=${SESSION_TTL_SECONDS}`,
		"HttpOnly",
		"SameSite=Lax",
		...(secure ? ["Secure"] : []),
	].join("; ");

	return reply.header("set-cookie", cookie).send({ ok: true });
});

fastify.get("/app", async (req, reply) => {
	return reply
		.header("cache-control", "no-store")
		.type("text/html; charset=utf-8")
		.sendFile("app.html", privatePath);
});

for (const file of [
	"index.css",
	"index.js",
	"register-sw.js",
	"search.js",
	"sw.js",
]) {
	fastify.get(`/${file}`, async (req, reply) => {
		return reply
			.header("cache-control", "no-store")
			.sendFile(file, privatePath);
	});
}

fastify.setNotFoundHandler(async (req, reply) => {
	return reply
		.code(404)
		.header("cache-control", "no-store")
		.type("text/html; charset=utf-8")
		.sendFile("404.html", privatePath);
});

fastify.server.on("listening", () => {
	const address = fastify.server.address();
	console.log("Listening on:");
	console.log(`\thttp://localhost:${address.port}`);
	console.log(`\thttp://${hostname()}:${address.port}`);
	console.log(
		`\thttp://${
			address.family === "IPv6" ? `[${address.address}]` : address.address
		}:${address.port}`
	);
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function shutdown() {
	console.log("SIGTERM signal received: closing HTTP server");
	fastify.close();
	process.exit(0);
}

let port = parseInt(process.env.PORT || "");
if (isNaN(port)) port = 8080;

fastify.listen({
	port,
	host: "0.0.0.0",
});
