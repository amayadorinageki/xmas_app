const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const JOIN_CODE = process.env.JOIN_CODE || "JOINME";
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.static("public"));
app.get("/", (req, res) => res.sendFile(__dirname + "/public/user.html"));
app.get("/admin", (req, res) => res.sendFile(__dirname + "/public/admin.html"));

const server = http.createServer(app);
const io = new Server(server);

// ===== State (in-memory) =====
const CANVAS_W = 900;
const CANVAS_H = 650;
const MAX_PLACEMENTS = 400; // 今日だけならこのくらいでOK

const state = {
  placements: [], // {id,type,x,y,userName,ownerId}
  users: new Map(), // socket.id -> {name,isAdmin,roles:{A,B},ip,lastPlaceAt,lastMoveAt}
};

// ===== Rate limit =====
const ipBuckets = new Map(); // ip -> {count, windowStart}
const IP_WINDOW_MS = 10_000;
const IP_MAX = 40; // 10秒40操作まで（place+move含む）
const PER_SOCKET_PLACE_MS = 800; // 置く頻度
const PER_SOCKET_MOVE_MS = 600;  // 移動（ドロップ）頻度

function getIp(socket) {
  const xf = socket.handshake.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.length) return xf.split(",")[0].trim();
  return socket.handshake.address || "unknown";
}

function checkIpRateLimit(ip) {
  const now = Date.now();
  const b = ipBuckets.get(ip) || { count: 0, windowStart: now };
  if (now - b.windowStart > IP_WINDOW_MS) {
    b.count = 0;
    b.windowStart = now;
  }
  b.count += 1;
  ipBuckets.set(ip, b);
  return b.count <= IP_MAX;
}

// ===== sanitize =====
function sanitizeName(raw) {
  let s = String(raw || "").trim().slice(0, 20);
  s = s.replace(/[<>"]/g, "");
  if (!s) return null;
  return s;
}

function normalizeType(type) {
  if (type === "FREE" || type === "A" || type === "B") return type;
  return "FREE";
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function snapshot() {
  return {
    placements: state.placements.map(p => ({
      id: p.id,
      type: p.type,
      x: p.x,
      y: p.y,
      userName: p.userName,
      ownerId: p.ownerId, // クライアント側で「自分の飾り判定」に使う
    })),
    users: Array.from(state.users.entries()).map(([sid, u]) => ({
      socketId: sid,
      name: u.name,
      isAdmin: u.isAdmin,
      roles: u.roles,
    })),
  };
}

function sendSnapshotTo(socket) {
  socket.emit("state", snapshot());
}

// ===== 1秒ティック配信 =====
let dirty = false;
function markDirty() { dirty = true; }

setInterval(() => {
  if (!dirty) return;
  dirty = false;
  io.emit("state", snapshot());
}, 1000);

// ===== Socket handlers =====
io.on("connection", (socket) => {
  const ip = getIp(socket);

  // 参加者ログイン
  socket.on("login_user", ({ name, joinCode }) => {
    const safeName = sanitizeName(name);
    if (!safeName) return socket.emit("login_error", "名前を入力してください");

    if (String(joinCode || "") !== JOIN_CODE) {
      return socket.emit("login_error", "入室コードが違います");
    }

    state.users.set(socket.id, {
      name: safeName,
      isAdmin: false,
      roles: { A: false, B: false },
      ip,
      lastPlaceAt: 0,
      lastMoveAt: 0,
    });

    socket.emit("login_ok", { role: "user", selfId: socket.id });
    sendSnapshotTo(socket); // 即時に現状を表示
    markDirty(); // 次のティックで全員にもユーザー増加を反映
  });

  // 管理者ログイン
  socket.on("login_admin", ({ name, adminPassword }) => {
    const safeName = sanitizeName(name) || "admin";
    if (String(adminPassword || "") !== ADMIN_PASSWORD) {
      return socket.emit("login_error", "管理者パスワードが違います");
    }

    state.users.set(socket.id, {
      name: safeName,
      isAdmin: true,
      roles: { A: true, B: true }, // 管理者は置ける
      ip,
      lastPlaceAt: 0,
      lastMoveAt: 0,
    });

    socket.emit("login_ok", { role: "admin", selfId: socket.id });
    sendSnapshotTo(socket);
    markDirty();
  });

  // 管理者：権限付与（A/Bチェック）
  socket.on("admin_set_user_roles", ({ targetSocketId, roles }) => {
    const me = state.users.get(socket.id);
    if (!me?.isAdmin) return;

    const u = state.users.get(targetSocketId);
    if (!u || u.isAdmin) return;

    u.roles = {
      A: !!roles?.A,
      B: !!roles?.B,
    };
    markDirty();
  });

  // 置く（FREE/A/B 1人1種1個まで）
  socket.on("place", ({ type, x, y }) => {
    const me = state.users.get(socket.id);
    if (!me) return;

    if (!checkIpRateLimit(me.ip)) return;

    const now = Date.now();
    if (now - me.lastPlaceAt < PER_SOCKET_PLACE_MS) return;
    me.lastPlaceAt = now;

    const t = normalizeType(type);

    // 権限チェック（FREEはOK）
    if (!me.isAdmin) {
      if (t === "A" && !me.roles.A) return;
      if (t === "B" && !me.roles.B) return;
    }

    // 1人1種1個まで（管理者も同じ制限にするなら !me.isAdmin を外す）
    if (!me.isAdmin) {
      const already = state.placements.some(p => p.ownerId === socket.id && p.type === t);
      if (already) return;
    }

    const px = Number(x), py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;

    const clampedX = clamp(px, 0, CANVAS_W);
    const clampedY = clamp(py, 0, CANVAS_H);

    state.placements.push({
      id: `${Date.now()}_${Math.random().toString(16).slice(2)}`,
      type: t,
      x: clampedX,
      y: clampedY,
      userName: me.name,
      ownerId: socket.id,
    });

    if (state.placements.length > MAX_PLACEMENTS) {
      state.placements.splice(0, state.placements.length - MAX_PLACEMENTS);
    }

    markDirty();
  });

  // 移動（ドロップ時のみ送信）
  socket.on("move", ({ placementId, x, y }) => {
    const me = state.users.get(socket.id);
    if (!me) return;

    if (!checkIpRateLimit(me.ip)) return;

    const now = Date.now();
    if (now - me.lastMoveAt < PER_SOCKET_MOVE_MS) return;
    me.lastMoveAt = now;

    const p = state.placements.find(pp => pp.id === placementId);
    if (!p) return;

    // 自分の飾りだけ動かせる（管理者は全員分OK）
    if (!me.isAdmin && p.ownerId !== socket.id) return;

    const px = Number(x), py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;

    p.x = clamp(px, 0, CANVAS_W);
    p.y = clamp(py, 0, CANVAS_H);

    markDirty();
  });

  // 管理者：全消し
  socket.on("admin_clear", () => {
    const me = state.users.get(socket.id);
    if (!me?.isAdmin) return;
    state.placements = [];
    markDirty();
  });

  socket.on("disconnect", () => {
    state.users.delete(socket.id);
    markDirty();
  });
});

server.listen(PORT, () => {
  console.log(`User:  http://localhost:${PORT}/`);
  console.log(`Admin: http://localhost:${PORT}/admin`);
});
