const http = require("http");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const PORT = Number(process.env.PORT || 4379);
const ROOT_DIR = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const DATA_DIR = path.join(__dirname, "data");
const SEED_FILE = path.join(DATA_DIR, "seed.json");
const RUNTIME_FILE = path.join(DATA_DIR, "runtime.json");

const roles = {
  family: "家属",
  reception: "接待员",
  nurse: "护士长",
  finance: "财务",
  director: "院长"
};

const statusLabels = {
  submitted: "待接待初审",
  reception_approved: "待护理评估",
  nurse_approved: "待押金确认",
  deposit_confirmed: "已入住",
  rejected: "已驳回",
  withdrawn: "已撤回"
};

const transitions = {
  approve_reception: {
    role: "reception",
    from: "submitted",
    to: "reception_approved",
    action: "approve",
    note: "接待初审通过，进入护理评估"
  },
  approve_nurse: {
    role: "nurse",
    from: "reception_approved",
    to: "nurse_approved",
    action: "approve",
    note: "护理评估通过，等待押金确认"
  },
  confirm_deposit: {
    role: "finance",
    from: "nurse_approved",
    to: "deposit_confirmed",
    action: "confirm_deposit",
    note: "押金已确认，床位转为入住"
  },
  withdraw: {
    role: "family",
    from: ["submitted", "reception_approved", "nurse_approved"],
    to: "withdrawn",
    action: "withdraw",
    note: "申请人撤回预约，释放预占床位"
  },
  reject_reception: {
    role: "reception",
    from: "submitted",
    to: "rejected",
    action: "reject",
    note: "接待初审驳回"
  },
  reject_nurse: {
    role: "nurse",
    from: "reception_approved",
    to: "rejected",
    action: "reject",
    note: "护理评估驳回"
  },
  reject_finance: {
    role: "finance",
    from: "nurse_approved",
    to: "rejected",
    action: "reject",
    note: "押金材料驳回"
  },
  resubmit: {
    role: "family",
    from: "rejected",
    to: "submitted",
    action: "resubmit",
    note: "补充材料后重新提交，并重新预占床位"
  }
};

function ensureRuntimeFile() {
  if (!fs.existsSync(RUNTIME_FILE)) {
    fs.copyFileSync(SEED_FILE, RUNTIME_FILE);
  }
}

function readStore() {
  ensureRuntimeFile();
  return JSON.parse(fs.readFileSync(RUNTIME_FILE, "utf8"));
}

function writeStore(store) {
  fs.writeFileSync(RUNTIME_FILE, JSON.stringify(store, null, 2), "utf8");
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(message);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error("JSON 格式错误"));
      }
    });
  });
}

function now() {
  return new Date().toISOString();
}

function createId(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function isAllowedFrom(current, allowed) {
  return Array.isArray(allowed) ? allowed.includes(current) : current === allowed;
}

function getRole(req) {
  return req.headers["x-role"] || "family";
}

function getActorName(role) {
  return roles[role] || role;
}

function summarize(store) {
  const beds = store.beds;
  const reservations = store.reservations;
  const pendingStatuses = ["submitted", "reception_approved", "nurse_approved"];
  const totalDeposit = reservations
    .filter(item => item.status === "deposit_confirmed")
    .reduce((sum, item) => sum + Number(item.depositAmount || 0), 0);

  return {
    bedsTotal: beds.length,
    bedsAvailable: beds.filter(item => item.status === "available").length,
    bedsReserved: beds.filter(item => item.status === "reserved").length,
    bedsOccupied: beds.filter(item => item.status === "occupied").length,
    pendingReservations: reservations.filter(item => pendingStatuses.includes(item.status)).length,
    rejectedReservations: reservations.filter(item => item.status === "rejected").length,
    confirmedDepositAmount: totalDeposit
  };
}

function decorate(store) {
  return {
    roles,
    statusLabels,
    stats: summarize(store),
    beds: store.beds,
    reservations: store.reservations.map(item => ({
      ...item,
      bed: store.beds.find(bed => bed.id === item.bedId) || null,
      statusLabel: statusLabels[item.status] || item.status
    }))
  };
}

function findAvailableBed(store, careLevel) {
  return store.beds.find(bed => bed.status === "available" && bed.careLevel === careLevel)
    || store.beds.find(bed => bed.status === "available");
}

function reserveBed(store, reservation, careLevel) {
  const bed = findAvailableBed(store, careLevel);
  if (!bed) {
    throw Object.assign(new Error("没有可用床位，无法提交预约"), { status: 409 });
  }
  bed.status = "reserved";
  bed.reservationId = reservation.id;
  bed.updatedAt = now();
  reservation.bedId = bed.id;
  return bed;
}

function releaseBed(store, reservation) {
  if (!reservation.bedId) {
    return;
  }
  const bed = store.beds.find(item => item.id === reservation.bedId);
  if (bed && bed.reservationId === reservation.id && bed.status !== "occupied") {
    bed.status = "available";
    bed.reservationId = null;
    bed.updatedAt = now();
  }
  reservation.bedId = null;
}

function occupyBed(store, reservation) {
  const bed = store.beds.find(item => item.id === reservation.bedId);
  if (!bed || bed.reservationId !== reservation.id) {
    throw Object.assign(new Error("床位预占记录不一致，不能确认入住"), { status: 409 });
  }
  bed.status = "occupied";
  bed.updatedAt = now();
}

function appendHistory(reservation, role, action, fromStatus, toStatus, note) {
  const item = {
    id: createId("his"),
    actorRole: role,
    actorName: getActorName(role),
    action,
    fromStatus,
    toStatus,
    note,
    createdAt: now()
  };
  reservation.history.unshift(item);
}

function validateReservationInput(input) {
  const required = ["applicantName", "applicantPhone", "elderName", "elderAge", "careLevel"];
  for (const key of required) {
    if (input[key] === undefined || input[key] === null || String(input[key]).trim() === "") {
      throw Object.assign(new Error(`缺少字段：${key}`), { status: 400 });
    }
  }
  const age = Number(input.elderAge);
  if (!Number.isInteger(age) || age < 55 || age > 110) {
    throw Object.assign(new Error("入住人年龄需在 55 到 110 之间"), { status: 400 });
  }
  if (!["low", "medium", "high"].includes(input.careLevel)) {
    throw Object.assign(new Error("护理等级不正确"), { status: 400 });
  }
}

function normalizeAttachments(input) {
  const names = String(input.attachmentNames || "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
  if (names.length === 0) {
    throw Object.assign(new Error("至少需要填写一份附件名称"), { status: 400 });
  }
  return names.map(name => ({
    id: createId("att"),
    name,
    kind: name.toLowerCase().includes("deposit") ? "deposit" : "material",
    uploadedAt: now()
  }));
}

function createReservation(store, input) {
  validateReservationInput(input);
  const reservation = {
    id: `res-${store.nextReservationNumber++}`,
    applicantName: String(input.applicantName).trim(),
    applicantPhone: String(input.applicantPhone).trim(),
    elderName: String(input.elderName).trim(),
    elderAge: Number(input.elderAge),
    careLevel: input.careLevel,
    bedId: null,
    depositAmount: Number(input.depositAmount || 3000),
    status: "submitted",
    rejectReason: "",
    attachments: normalizeAttachments(input),
    history: [],
    version: 1,
    createdAt: now(),
    updatedAt: now()
  };
  const bed = reserveBed(store, reservation, reservation.careLevel);
  appendHistory(reservation, "family", "submit", null, "submitted", `提交床位预约并预占 ${bed.code}`);
  store.reservations.unshift(reservation);
  return reservation;
}

function applyAction(store, reservationId, actionName, role, input) {
  const transition = transitions[actionName];
  if (!transition) {
    throw Object.assign(new Error("未知操作"), { status: 400 });
  }
  if (transition.role !== role) {
    throw Object.assign(new Error("当前角色不能执行该操作"), { status: 403 });
  }
  const reservation = store.reservations.find(item => item.id === reservationId);
  if (!reservation) {
    throw Object.assign(new Error("预约不存在"), { status: 404 });
  }
  if (Number(input.version || reservation.version) !== reservation.version) {
    throw Object.assign(new Error("记录已被其他人更新，请刷新后再操作"), { status: 409 });
  }
  if (!isAllowedFrom(reservation.status, transition.from)) {
    throw Object.assign(new Error(`当前状态不能执行该操作：${statusLabels[reservation.status] || reservation.status}`), { status: 409 });
  }

  const fromStatus = reservation.status;
  if (actionName.startsWith("reject")) {
    const reason = String(input.reason || "").trim();
    if (!reason) {
      throw Object.assign(new Error("驳回需要填写原因"), { status: 400 });
    }
    releaseBed(store, reservation);
    reservation.rejectReason = reason;
    reservation.status = transition.to;
    appendHistory(reservation, role, transition.action, fromStatus, transition.to, `${transition.note}：${reason}`);
  } else if (actionName === "withdraw") {
    releaseBed(store, reservation);
    reservation.rejectReason = "";
    reservation.status = transition.to;
    appendHistory(reservation, role, transition.action, fromStatus, transition.to, input.note || transition.note);
  } else if (actionName === "resubmit") {
    const attachments = normalizeAttachments(input);
    validateReservationInput({
      ...reservation,
      ...input,
      elderAge: input.elderAge || reservation.elderAge,
      careLevel: input.careLevel || reservation.careLevel
    });
    reservation.applicantPhone = String(input.applicantPhone || reservation.applicantPhone).trim();
    reservation.elderAge = Number(input.elderAge || reservation.elderAge);
    reservation.careLevel = input.careLevel || reservation.careLevel;
    reservation.attachments.unshift(...attachments);
    reservation.rejectReason = "";
    const bed = reserveBed(store, reservation, reservation.careLevel);
    reservation.status = transition.to;
    appendHistory(reservation, role, transition.action, fromStatus, transition.to, `${transition.note}：${bed.code}`);
  } else if (actionName === "confirm_deposit") {
    occupyBed(store, reservation);
    reservation.status = transition.to;
    reservation.rejectReason = "";
    appendHistory(reservation, role, transition.action, fromStatus, transition.to, input.note || transition.note);
  } else {
    reservation.status = transition.to;
    reservation.rejectReason = "";
    appendHistory(reservation, role, transition.action, fromStatus, transition.to, input.note || transition.note);
  }

  reservation.version += 1;
  reservation.updatedAt = now();
  return reservation;
}

function serveStatic(req, res, url) {
  const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(FRONTEND_DIR, pathname));
  if (!filePath.startsWith(FRONTEND_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendText(res, 404, "Not Found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8"
  };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res, url) {
  try {
    const role = getRole(req);
    if (!roles[role]) {
      sendJson(res, 403, { error: "未知角色" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/overview") {
      sendJson(res, 200, decorate(readStore()));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/reservations") {
      if (role !== "family") {
        sendJson(res, 403, { error: "只有家属可以新增预约" });
        return;
      }
      const store = readStore();
      const body = await parseBody(req);
      const reservation = createReservation(store, body);
      writeStore(store);
      sendJson(res, 201, { reservation, overview: decorate(store) });
      return;
    }

    const actionMatch = url.pathname.match(/^\/api\/reservations\/([^/]+)\/actions\/([^/]+)$/);
    if (req.method === "POST" && actionMatch) {
      const store = readStore();
      const body = await parseBody(req);
      const reservation = applyAction(store, actionMatch[1], actionMatch[2], role, body);
      writeStore(store);
      sendJson(res, 200, { reservation, overview: decorate(store) });
      return;
    }

    sendJson(res, 404, { error: "API 不存在" });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || "服务器错误" });
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url);
    return;
  }
  serveStatic(req, res, url);
});

server.listen(PORT, "127.0.0.1", () => {
  ensureRuntimeFile();
  console.log(`rw-carebed running at http://127.0.0.1:${PORT}`);
});
