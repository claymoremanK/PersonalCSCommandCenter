// serve.js: a tiny local web server, so the app can be opened with `npm start`.
//
// The app uses <script type="module">, which browsers refuse to load from a
// file:// address. This serves the three things the app needs and nothing else.
// It listens on 127.0.0.1 only, so it is not reachable from other machines.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 5173;

const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
};

// Only these are served. package.json, node_modules and everything else stay private.
function isServable(pathname) {
    return pathname === "/dashboard.html" || pathname === "/output.css" || pathname.startsWith("/js/");
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
    res.writeHead(status, { "Content-Type": type });
    res.end(body);
}

const server = createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
        return send(res, 405, "Method not allowed");
    }

    try {
        let { pathname } = new URL(req.url, "http://localhost");
        pathname = decodeURIComponent(pathname);
        if (pathname === "/") pathname = "/dashboard.html";

        if (!isServable(pathname)) return send(res, 404, "Not found");

        // "/js/../package.json" starts with "/js/" but resolves outside it.
        const filePath = resolve(ROOT, "." + pathname);
        if (!filePath.startsWith(ROOT.replace(/[\\/]$/, "") + sep)) {
            return send(res, 403, "Forbidden");
        }

        const type = CONTENT_TYPES[extname(filePath)];
        if (!type) return send(res, 404, "Not found");

        send(res, 200, req.method === "HEAD" ? "" : await readFile(filePath), type);
    } catch (err) {
        // A missing file or a badly encoded address is the caller's problem, not a crash.
        send(res, err?.code === "ENOENT" ? 404 : 400, err?.code === "ENOENT" ? "Not found" : "Bad request");
    }
});

server.listen(PORT, "127.0.0.1", () => {
    console.log(`Command Center running at http://localhost:${PORT}`);
});
