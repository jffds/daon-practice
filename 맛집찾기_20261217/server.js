// 실행: node server.js  →  http://localhost:5178
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createApi } = require("./api.js");

const PORT = Number(process.env.PORT) || 5178;
const PUBLIC = path.join(__dirname, "public");
const FILES = {
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
};

// 키는 요청할 때마다 읽어서, .env를 만든 뒤 서버를 다시 켜지 않아도 돼요.
function envValue(name) {
  if (process.env[name]) return process.env[name];
  try {
    const text = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    const match = text.match(new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*(.*)$`, "m"));
    return match ? match[1].trim().replace(/^["']|["']$/g, "") : "";
  } catch {
    return "";
  }
}

const { handleApi, UserError } = createApi(envValue);

function send(res, status, type, body) {
  res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      send(res, 200, "application/json", JSON.stringify(await handleApi(url)));
    } else if (Object.hasOwn(FILES, url.pathname)) {
      // 목록에 있는 파일만 보내요. .env는 절대 나가지 않아요.
      const [file, type] = FILES[url.pathname];
      send(res, 200, type, fs.readFileSync(path.join(PUBLIC, file)));
    } else {
      send(res, 404, "text/plain", "없는 주소예요.");
    }
  } catch (error) {
    const status = error instanceof UserError ? error.status : 500;
    const message = error instanceof UserError ? error.message : "서버에서 문제가 생겼어요.";
    send(res, status, "application/json", JSON.stringify({ error: message }));
  }
});

// 내 컴퓨터에서만 접속할 수 있게 열어요.
server.listen(PORT, "127.0.0.1", () => console.log(`맛집 찾기: http://localhost:${PORT}`));
