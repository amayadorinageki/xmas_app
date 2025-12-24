const socket = io();

const loginDiv = document.getElementById("login");
const appDiv = document.getElementById("app");
const loginBtn = document.getElementById("loginBtn");
const loginErr = document.getElementById("loginErr");
const nameInput = document.getElementById("name");
const joinCodeInput = document.getElementById("joinCode");

const myNameEl = document.getElementById("myName");

const btnFREE = document.getElementById("ornFREE");
const btnA = document.getElementById("ornA");
const btnB = document.getElementById("ornB");

const tagFREE = document.getElementById("tagFREE");
const tagA = document.getElementById("tagA");
const tagB = document.getElementById("tagB");

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const treeImg = new Image(); treeImg.src = "tree.png";
const imgFree = new Image(); imgFree.src = "ornament_free.png";
const imgA = new Image(); imgA.src = "ornament_A.png";
const imgB = new Image(); imgB.src = "ornament_B.png";

let selfId = null;
let me = { name: "", roles: { A: false, B: false } };
let selectedType = "FREE";
let state = { placements: [], users: [] };

// ドラッグ用
let dragging = null; // {id, offsetX, offsetY}
let localOverride = new Map(); // placementId -> {x,y} （ドラッグ中だけローカル反映）

function setActive(type) {
  selectedType = type;
  [btnFREE, btnA, btnB].forEach(b => b.classList.remove("active"));
  if (type === "FREE") btnFREE.classList.add("active");
  if (type === "A") btnA.classList.add("active");
  if (type === "B") btnB.classList.add("active");
}

loginBtn.onclick = () => {
  loginErr.textContent = "";
  socket.emit("login_user", {
    name: nameInput.value,
    joinCode: joinCodeInput.value,
  });
};

socket.on("login_error", (msg) => {
  loginErr.textContent = msg;
});

socket.on("login_ok", ({ selfId: sid }) => {
  selfId = sid;
  me.name = (nameInput.value || "").trim().slice(0, 20);
  myNameEl.textContent = me.name;

  loginDiv.classList.add("hidden");
  appDiv.classList.remove("hidden");
});

socket.on("state", (s) => {
  state = s;

  // 自分のroles取得（socketIdで判定できる）
  const u = state.users.find(uu => uu.socketId === selfId);
  if (u?.roles) me.roles = u.roles;

  refreshButtons();
  draw();
});

function myPlaced(type) {
  return state.placements.some(p => p.ownerId === selfId && p.type === type);
}

function refreshButtons() {
  const placedFREE = myPlaced("FREE");
  const placedA = myPlaced("A");
  const placedB = myPlaced("B");

  btnFREE.disabled = placedFREE;
  btnA.disabled = !me.roles.A || placedA;
  btnB.disabled = !me.roles.B || placedB;

  tagFREE.textContent = placedFREE ? "配置済み" : "誰でも";
  tagA.textContent = !me.roles.A ? "権限なし" : (placedA ? "配置済み" : "権限A");
  tagB.textContent = !me.roles.B ? "権限なし" : (placedB ? "配置済み" : "権限B");

  // 選択中が押せなくなったら自動でFREEへ
  if ((selectedType === "A" && btnA.disabled) ||
      (selectedType === "B" && btnB.disabled) ||
      (selectedType === "FREE" && btnFREE.disabled)) {
    if (!btnFREE.disabled) setActive("FREE");
    else if (!btnA.disabled) setActive("A");
    else if (!btnB.disabled) setActive("B");
  }

  // 初期 active
  setActive(selectedType);
}

btnFREE.onclick = () => setActive("FREE");
btnA.onclick = () => setActive("A");
btnB.onclick = () => setActive("B");

function canvasXYFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const cx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const cy = (e.clientY - rect.top) * (canvas.height / rect.height);
  return { x: cx, y: cy };
}

function pickPlacementAt(x, y) {
  // 自分のものだけ選択可
  const r = 28;
  for (let i = state.placements.length - 1; i >= 0; i--) {
    const p = state.placements[i];
    if (p.ownerId !== selfId) continue;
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

// pointer events（スマホ/PC共通）
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);

  const { x, y } = canvasXYFromEvent(e);
  const p = pickPlacementAt(x, y);
  if (p) {
    const cur = localOverride.get(p.id) || { x: p.x, y: p.y };
    dragging = { id: p.id, offsetX: x - cur.x, offsetY: y - cur.y };
    return;
  }

  // 置く（ドラッグ対象でない場合）
  if (selectedType === "A" && btnA.disabled) return;
  if (selectedType === "B" && btnB.disabled) return;
  if (selectedType === "FREE" && btnFREE.disabled) return;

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

canvas.addEventListener("pointerup", (e) => {
  if (!dragging) return;

  const pos = localOverride.get(dragging.id);
  const placementId = dragging.id;
  dragging = null;

  if (pos) {
    // ドロップ時だけ送信（反映は1秒ティック）
    socket.emit("move", { placementId, x: pos.x, y: pos.y });
    // overrideは残してOK（次のstateで同期される）。ズレが気になるなら消してもOK。
  }
});
