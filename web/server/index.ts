import { randomBytes, randomInt } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import type { PlayerIndex, ServerMessage } from "../src/online/protocol.ts";
import { Room, RoomError } from "./room.ts";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
const STATIC_DIR = path.resolve(process.env.STATIC_DIR ?? "dist");
const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_LENGTH = 5;
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 30 * 1000;
const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

interface RoomRuntime {
  room: Room;
  sockets: [WebSocket | null, WebSocket | null];
}

interface Session {
  roomId: string;
  player: PlayerIndex;
  token: string;
}

const rooms = new Map<string, RoomRuntime>();
const sessions = new WeakMap<WebSocket, Session>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function rawToString(data: unknown): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data as Uint8Array[]).toString("utf8");
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return String(data);
}

function send(ws: WebSocket | null | undefined, message: ServerMessage): void {
  if (
    ws !== null
    && ws !== undefined
    && ws.readyState === WebSocket.OPEN
  ) {
    ws.send(JSON.stringify(message));
  }
}

function sendError(ws: WebSocket, message: string): void {
  send(ws, { type: "error", message });
}

function generateRoomId(): string {
  for (;;) {
    let id = "";
    for (let index = 0; index < ROOM_ID_LENGTH; index += 1) {
      id += ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)];
    }
    if (!rooms.has(id)) {
      return id;
    }
  }
}

function generateToken(): string {
  return randomBytes(24).toString("hex");
}

function broadcastState(runtime: RoomRuntime): void {
  const state = runtime.room.getState();
  for (const socket of runtime.sockets) {
    send(socket, { type: "state", state });
  }
}

function createRoom(ws: WebSocket): void {
  if (sessions.has(ws)) {
    throw new RoomError("你已经在房间中。");
  }
  const roomId = generateRoomId();
  const token = generateToken();
  const room = new Room(roomId);
  const player = room.addPlayer(token);
  const runtime: RoomRuntime = { room, sockets: [null, null] };
  runtime.sockets[player] = ws;
  rooms.set(roomId, runtime);
  sessions.set(ws, { roomId, player, token });
  send(ws, {
    type: "joined",
    roomId,
    player,
    token,
    state: room.getState(),
  });
}

function joinRoom(ws: WebSocket, roomId: string, token?: string): void {
  if (sessions.has(ws)) {
    throw new RoomError("你已经在房间中。");
  }
  const runtime = rooms.get(roomId);
  if (runtime === undefined) {
    throw new RoomError("房间不存在或已经关闭。");
  }
  const { room } = runtime;

  const existing = token === undefined ? null : room.findPlayerByToken(token);
  if (existing !== null && token !== undefined) {
    const previous = runtime.sockets[existing];
    if (previous !== null && previous !== ws) {
      sessions.delete(previous);
      previous.close(4001, "replaced");
    }
    runtime.sockets[existing] = ws;
    room.setConnected(existing, true);
    sessions.set(ws, { roomId, player: existing, token });
    send(ws, {
      type: "joined",
      roomId,
      player: existing,
      token,
      state: room.getState(),
    });
    broadcastState(runtime);
    return;
  }

  if (room.playerCount >= 2) {
    throw new RoomError("房间已满。");
  }

  const newToken = generateToken();
  const player = room.addPlayer(newToken);
  runtime.sockets[player] = ws;
  sessions.set(ws, { roomId, player, token: newToken });
  send(ws, {
    type: "joined",
    roomId,
    player,
    token: newToken,
    state: room.getState(),
  });
  broadcastState(runtime);
}

function requireSession(ws: WebSocket): {
  session: Session;
  runtime: RoomRuntime;
} {
  const session = sessions.get(ws);
  if (session === undefined) {
    throw new RoomError("请先创建或加入一个房间。");
  }
  const runtime = rooms.get(session.roomId);
  if (runtime === undefined) {
    sessions.delete(ws);
    throw new RoomError("房间已经关闭。");
  }
  return { session, runtime };
}

function leaveRoom(ws: WebSocket): void {
  const session = sessions.get(ws);
  if (session === undefined) {
    ws.close(1000, "left");
    return;
  }
  const runtime = rooms.get(session.roomId);
  rooms.delete(session.roomId);
  if (runtime !== undefined) {
    for (const socket of runtime.sockets) {
      if (socket === null) {
        continue;
      }
      sessions.delete(socket);
      if (socket !== ws) {
        send(socket, { type: "closed", message: "对手已经离开房间。" });
      }
      socket.close(4000, "room_closed");
    }
  } else {
    sessions.delete(ws);
    ws.close(1000, "left");
  }
}

function handleMessage(ws: WebSocket, data: unknown): void {
  let payload: unknown;
  try {
    payload = JSON.parse(rawToString(data));
  } catch {
    sendError(ws, "消息格式错误。");
    return;
  }
  if (!isRecord(payload) || typeof payload.type !== "string") {
    sendError(ws, "消息格式错误。");
    return;
  }

  try {
    switch (payload.type) {
      case "ping":
        send(ws, { type: "pong" });
        return;
      case "create":
        createRoom(ws);
        return;
      case "join": {
        const roomId =
          typeof payload.roomId === "string"
            ? payload.roomId.trim().toUpperCase()
            : "";
        if (!/^[A-Z2-9]{5}$/.test(roomId)) {
          throw new RoomError("请输入正确的房间号。");
        }
        const token =
          typeof payload.token === "string" && payload.token.length > 0
            ? payload.token
            : undefined;
        joinRoom(ws, roomId, token);
        return;
      }
      case "submit": {
        const { session, runtime } = requireSession(ws);
        runtime.room.submit(session.player, payload.maze);
        broadcastState(runtime);
        return;
      }
      case "move": {
        const { session, runtime } = requireSession(ws);
        runtime.room.move(session.player, payload.direction);
        broadcastState(runtime);
        return;
      }
      case "rematch": {
        const { session, runtime } = requireSession(ws);
        runtime.room.requestRematch(session.player);
        broadcastState(runtime);
        return;
      }
      case "leave":
        leaveRoom(ws);
        return;
      default:
        throw new RoomError("未知操作。");
    }
  } catch (error) {
    sendError(
      ws,
      error instanceof Error ? error.message : "操作失败。",
    );
  }
}

function handleClose(ws: WebSocket): void {
  const session = sessions.get(ws);
  sessions.delete(ws);
  if (session === undefined) {
    return;
  }
  const runtime = rooms.get(session.roomId);
  if (runtime === undefined) {
    return;
  }
  if (runtime.sockets[session.player] !== ws) {
    return;
  }
  runtime.sockets[session.player] = null;
  runtime.room.setConnected(session.player, false);
  broadcastState(runtime);
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(
      new URL(req.url ?? "/", "http://localhost").pathname,
    );
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }

  if (pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (pathname.endsWith("/")) {
    pathname += "index.html";
  }
  const relativePath = pathname.replace(/^\/+/, "");
  let filePath = path.resolve(STATIC_DIR, relativePath);
  if (
    filePath !== STATIC_DIR
    && !filePath.startsWith(`${STATIC_DIR}${path.sep}`)
  ) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    let info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = path.join(filePath, "index.html");
      info = await stat(filePath);
    }
    if (!info.isFile()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    const isAsset = filePath.startsWith(`${STATIC_DIR}${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      "content-type": MIME_TYPES[extension] ?? "application/octet-stream",
      "content-length": info.size,
      "cache-control": isAsset
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      "x-content-type-options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = createReadStream(filePath);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end();
    });
    stream.pipe(res);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }
}

const server = createServer((req, res) => {
  void handleHttp(req, res);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const alive = new WeakMap<WebSocket, boolean>();

wss.on("connection", (ws) => {
  alive.set(ws, true);
  ws.on("pong", () => {
    alive.set(ws, true);
  });
  ws.on("message", (data) => {
    handleMessage(ws, data);
  });
  ws.on("close", () => {
    handleClose(ws);
  });
  ws.on("error", (error) => {
    console.error("WebSocket error:", error.message);
  });
});

server.on("upgrade", (req, socket, head) => {
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    pathname = "";
  }
  if (pathname !== "/ws") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_INTERVAL_MS);
heartbeat.unref();

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [roomId, runtime] of rooms) {
    if (
      runtime.room.connectedCount === 0
      && now - runtime.room.lastActivityAt > EMPTY_ROOM_TTL_MS
    ) {
      rooms.delete(roomId);
    }
  }
}, SWEEP_INTERVAL_MS);
sweeper.unref();

const shutdown = (): void => {
  clearInterval(heartbeat);
  clearInterval(sweeper);
  for (const ws of wss.clients) {
    ws.close(1001, "server shutting down");
  }
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(0);
  }, 3000).unref();
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(PORT, HOST, () => {
  console.log(`Maze game server listening on http://${HOST}:${PORT}`);
  console.log(`Static files: ${STATIC_DIR}`);
});
