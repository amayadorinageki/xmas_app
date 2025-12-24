const socket = io();

const loginDiv = document.getElementById("login");
const appDiv = document.getElementById("app");
const loginBtn = document.getElementById("loginBtn");
const loginErr = document.getElementById("loginErr");

const nameInput = document.getElementById("name");
const passInput = document.getElementById("adminPassword");
const myNameEl = document.getElementById("myName");

const userList = document.getElementById("userList");
const downloadBtn = document.getElementById("downloadBtn");
const clearBtn = document.getElementById("clearBtn");

const btnFREE = document.getElementById("ornFREE");
const btnA = document.getElementById("ornA");
const btnB = document.getElementById("ornB");

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const treeImg = new Image(); treeImg.src = "tree.png";
const imgFree = new Image(); imgFree.src = "ornament_free.png";
const imgA = new Image(); imgA.src = "ornament_A.png";
const imgB = new Image(); imgB.src = "ornament_B.png";

let selfId = null;
let selectedType = "FREE";
let state = { placements: [], users: [] };

// ドラッグ（管理者は全員分OK）
let dragging = null; // {id, offsetX, offsetY}
let localOverride = new Map();

function setActive(type) {
  selectedType = type;
  [btnFREE, btnA, btnB].forEach(b => b.classList.remove("active"));
  if (type === "FREE") btnFREE.classList.add("active");
  if (type === "A") btnA.classList.add("active");
  if (type === "B") btnB.classList.add("active");
}

loginBtn.onclick = () => {
  loginErr.textContent = "";
  socket.emit("login_admin", {
    name: nameInput.value || "admin",
    adminPassword: passInput.value,
  });
};

socket.on("login_error", (msg) => {
  loginErr.textContent = msg;
});

socket.on("login_ok", ({ selfId: sid }) => {
  selfId = sid;
  myNameEl.textContent = (nameInput.value || "admin").trim().slice(0, 20);
  loginDiv.classList.add("hidden");
  appDiv.classList.remove("hidden");
});

socket.on("state", (s) => {
  state = s;
  renderUsers();
  draw();
});

function renderUsers() {
  userList.innerHTML = "";

  for (const u of state.users) {
    if (u.isAdmin) continue;

    const row = document.createElement("div");
    row.className = "userItem";

    const nameSpan = document.createElement("span");
    nameSpan.textContent = u.name;
    row.appendChild(nameSpan);

    const box = document.createElement("div");
    box.className = "chk";

    const la = document.createElement("label");
    const ca = document.createElement("input");
    ca.type = "checkbox";
    ca.checked = !!u.roles?.A;
    la.appendChild(ca);
    la.appendChild(document.createTextNode("A"));

    const lb = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!u.roles?.B;
    lb.appendChild(cb);
    lb.appendChild(document.createTextNode("B"));

    const onChange = () => {
      socket.emit("admin_set_user_roles", {
        targetSocketId: u.socketId,
        roles: { A: ca.checked, B: cb.checked },
      });
    };
    ca.onchange = onChange;
    cb.onchange = onChange;

    box.appendChild(la);
    box.appendChild(lb);

    row.appendChild(box);
    userList.appendChild(row);
  }
}

btnFREE.onclick = () => setActive("FREE");
btnA.onclick = () => setActive("A");
btnB.onclick = () => setActive("B");
setActive("FREE");

function canvasXYFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const cx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const cy = (e.clientY - rect.top) * (canvas.height / rect.height);
  return { x: cx, y: cy };
}

function pickAnyPlacementAt(x, y) {
  const r = 28;
  for (let i = state.placements.length - 1; i >= 0; i--) {
    const p = state.placements[i];
    const ox = (localOverride.get(p.id)?.x ?? p.x);
    const oy = (localOverride.get(p.id)?.y ?? p.y);
    const dx = x - ox, dy = y - oy;
    if (dx*dx + dy*dy <= r*r) return p;
  }
  return null;
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (treeImg.complete) {
    const scale = Math.min(canvas.width / treeImg.width, canvas.height / treeImg.height);
    const w = treeImg.width * scale;
    const h = treeImg.height * scale;
    const x = (canvas.width - w) / 2;
    const y = (canvas.height - h) / 2;
    ctx.drawImage(treeImg, x, y, w, h);
  }

  for (const p of state.placements) {
    let img = null;
    if (p.type === "FREE") img = imgFree;
    else if (p.type === "A") img = imgA;
    else if (p.type === "B") img = imgB;
    if (!img) continue;

    const pos = localOverride.get(p.id);
    const px = pos?.x ?? p.x;
    const py = pos?.y ?? p.y;

    const size = 48;
    if (img.complete) ctx.drawImage(img, px - size/2, py - size/2, size, size);

    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(px - 45, py + 26, 90, 18);
    ctx.fillStyle = "#fff";
    ctx.fillText(p.userName, px, py + 39);
  }
}

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);

  const { x, y } = canvasXYFromEvent(e);
  const p = pickAnyPlacementAt(x, y);
  if (p) {
    const cur = localOverride.get(p.id) || { x: p.x, y: p.y };
    dragging = { id: p.id, offsetX: x - cur.x, offsetY: y - cur.y };
    return;
  }

  socket.emit("place", { type: selectedType, x, y });
});

canvas.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const { x, y } = canvasXYFromEvent(e);

  const nx = x - dragging.offsetX;
  const ny = y - dragging.offsetY;

  localOverride.set(dragging.id, {
    x: Math.max(0, Math.min(canvas.width, nx)),
    y: Math.max(0, Math.min(canvas.height, ny)),
  });
  draw();
});

canvas.addEventListener("pointerup", () => {
  if (!dragging) return;
  const pos = localOverride.get(dragging.id);
  const placementId = dragging.id;
  dragging = null;

  if (pos) socket.emit("move", { placementId, x: pos.x, y: pos.y });
});

clearBtn.onclick = () => socket.emit("admin_clear");

downloadBtn.onclick = () => {
  draw();
  canvas.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "xmas-tree.png";
    a.click();
    URL.revokeObjectURL(a.href);
  }, "image/png");
};
