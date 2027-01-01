// A plain file server for the built site, with GitHub Pages' rules: a folder answers with its
// index.html, a folder path without the last slash redirects, anything else is 404.html with
// status 404. `npm start` runs it; the browser smokes start it on a free port.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};
const root = fileURLToPath(new URL("../dist/client", import.meta.url));

const { values } = parseArgs({ options: { host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "3000" } } });

const kind = async (path) => {
  const entry = await stat(path).catch(() => null);
  return entry?.isFile() ? "file" : entry?.isDirectory() ? "directory" : null;
};

/** The file a path answers with, a redirect target, or null. */
async function resolveRequest(pathname) {
  const path = resolve(join(root, pathname));
  if (path !== root && !path.startsWith(root + sep)) return null;
  const found = await kind(path);
  if (found === "file") return pathname.endsWith("/") ? null : { file: path };
  if (found !== "directory" || await kind(join(path, "index.html")) !== "file") return null;
  return pathname.endsWith("/") ? { file: join(path, "index.html") } : { redirect: `${pathname}/` };
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const target = pathname.includes("\0") ? null : await resolveRequest(pathname);
  if (target?.redirect) {
    response.writeHead(301, { Location: encodeURI(target.redirect) }).end();
    return;
  }
  const file = target?.file ?? join(root, "404.html");
  response.writeHead(target ? 200 : 404, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
  if (request.method === "HEAD") response.end();
  else createReadStream(file).on("error", () => response.destroy()).pipe(response);
});

if (await kind(join(root, "index.html")) !== "file") {
  console.error("No built site in dist/client. Run `npm run build` first.");
  process.exit(1);
}
server.listen(Number(values.port), values.host, () => console.log(`Serving dist/client on http://${values.host}:${values.port}`));
