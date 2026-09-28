import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const extensionRoot = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/health") {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("ok");
    return;
  }

  const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const filePath = path.resolve(extensionRoot, relativePath);
  if (!filePath.startsWith(extensionRoot + path.sep)) {
    response.writeHead(403);
    response.end("forbidden");
    return;
  }

  try {
    const metadata = await stat(filePath);
    if (!metadata.isFile()) {
      throw new Error("not a file");
    }
    response.writeHead(200, {
      // `?bfcache=1` lets a test opt into the back/forward cache, which no-store can block
      "cache-control": url.searchParams.has("bfcache") ? "no-cache" : "no-store",
      "content-type": contentTypes[path.extname(filePath)] ?? "application/octet-stream",
    });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
  }
});

server.listen(4173, "127.0.0.1", () => {
  process.stdout.write("fixture server ready on 4173\n");
});
