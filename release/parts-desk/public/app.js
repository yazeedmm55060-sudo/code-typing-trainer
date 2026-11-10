let session = null;
const $ = (id) => document.getElementById(id);
const DAY = 86400000;

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (session ? session.token : "")
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => ({ error: response.status === 413 ? "The file is too large" : "Something went wrong" }));
  if (response.status === 401 && session) {
    location.reload();
  }
  if (!response.ok) {
    throw new Error(data.error);
  }
  return data;
}

function cell(row, value) {
  const td = document.createElement("td");
  td.textContent = value;
  row.append(td);
  return td;
}

function addButton(parent, label, action) {
  const button = document.createElement("button");
  button.textContent = label;
  button.addEventListener("click", action);
  parent.append(button);
}

function formatDate(time) {
  const local = new Date(time - new Date(time).getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16).replace("T", " ");
}

function dueText(item) {
  if (item.status === "Issued" || item.status === "Rejected") {
    return "Closed";
  }
  const hours = Math.round((item.deadline - Date.now()) / 3600000);
  return hours < 0 ? Math.abs(hours) + "h overdue" : hours + "h left";
}

function drawParts(parts) {
  $("parts").textContent = "";
  $("part").textContent = "";
  parts.forEach((part) => {
    const row = document.createElement("tr");
    if (part.available <= part.minimum) {
      row.className = "low";
    }
    [part.number, part.name, part.ata, part.condition, part.on_hand + " " + part.unit, part.reserved, part.available, part.on_order, part.minimum, part.unit_cost.toLocaleString()].forEach((value) => cell(row, value));
    const expiry = cell(row, part.next_expiry ? formatDate(part.next_expiry).slice(0, 10) : "-");
    if (part.next_expiry && part.next_expiry < Date.now() + 90 * DAY) {
      expiry.className = "expiring";
    }
    cell(row, part.supplier);
    $("parts").append(row);
    $("part").append(new Option(part.number + " - " + part.name + " (" + part.available + " free)", part.id));
  });
}

function drawLots(lots) {
  $("lots").textContent = "";
  lots.forEach((lot) => {
    const row = document.createElement("tr");
    [lot.lot_number, lot.number, lot.station, lot.bin, lot.quantity, lot.certificate].forEach((value) => cell(row, value));
    const expiry = cell(row, lot.expires_at ? formatDate(lot.expires_at).slice(0, 10) : "-");
    if (lot.expires_at && lot.expires_at < Date.now() + 90 * DAY) {
      expiry.className = "expiring";
    }
    const state = cell(row, lot.expired ? "Expired" : lot.status);
    if (lot.expired || lot.status === "Quarantine") {
      state.className = "hold";
      state.title = lot.hold_reason || "Shelf life expired";
    }
    const action = cell(row, "");
    if (session.role === "storekeeper" && lot.status === "Available") {
      addButton(action, "Hold", () => holdLot(lot));
      if (lot.station === session.station) {
        addButton(action, "Transfer", () => transferLot(lot));
        addButton(action, "Count", () => countLot(lot));
      }
    }
    if (session.role === "supervisor" && lot.status === "Quarantine" && lot.station === session.station) {
      addButton(action, "Release", () => run(() => api("/api/lots/" + lot.id + "/release", { method: "POST" })));
    }
    $("lots").append(row);
  });
}

function drawPurchasing(reorder, orders) {
  $("reorderRows").textContent = "";
  reorder.forEach((item) => {
    const row = document.createElement("tr");
    [item.number, item.name, item.supplier, item.available, item.onOrder, item.point, item.quantity, item.cost.toLocaleString()].forEach((value) => cell(row, value));
    const action = cell(row, "");
    if (session.role === "supervisor") {
      addButton(action, "Create PO", () => run(() => api("/api/purchase-orders", { method: "POST", body: { partId: item.id, quantity: item.quantity } })));
    }
    $("reorderRows").append(row);
  });
  $("orders").textContent = "";
  orders.forEach((order) => {
    const row = document.createElement("tr");
    if (order.late) {
      row.className = "late";
    }
    [order.po, order.number, order.supplier, order.quantity, order.received, formatDate(order.expected_at).slice(0, 10), order.status].forEach((value) => cell(row, value));
    const action = cell(row, "");
    if (session.role === "storekeeper" && order.status === "Open") {
      addButton(action, "Receive", () => openReceive(order));
    }
    $("orders").append(row);
  });
}

function fillTable(id, rows) {
  $(id).textContent = "";
  rows.forEach((values) => {
    const row = document.createElement("tr");
    values.forEach((value) => cell(row, value));
    $(id).append(row);
  });
}

function drawReports(report) {
  fillTable("slaRows", report.sla.map((row) => [row.priority, row.total, row.withinSla === null ? "-" : row.withinSla + "%", row.averageHours ?? "-"]));
  fillTable("stationRows", report.stationLoad.map((row) => [row.station, row.open]));
  fillTable("supplierRows", report.suppliers.map((row) => [row.supplier, row.orders, row.onTimeRate + "%"]));
  fillTable("topRows", report.topParts.map((row) => [row.number, row.name, row.used, row.value.toLocaleString()]));
}

function drawRequests(items) {
  $("requests").textContent = "";
  items.forEach((item) => {
    const row = document.createElement("tr");
    if (item.overdue) {
      row.className = "late";
    }
    [item.id, item.work_order, item.aircraft, item.number, item.quantity].forEach((value) => cell(row, value));
    cell(row, item.priority).className = item.priority;
    cell(row, dueText(item));
    cell(row, item.status);
    cell(row, item.requester);
    const action = cell(row, "");
    const canApprove = item.status === "Submitted" && session.role === "supervisor";
    const canIssue = item.status === "Approved" && session.role === "storekeeper" && item.station === session.station;
    if ((canApprove || canIssue) && item.requested_by !== session.username) {
      addButton(action, canApprove ? "Approve" : "Issue", () => run(() => api("/api/requests/" + item.id + "/advance", { method: "POST" })));
    }
    if (canApprove) {
      addButton(action, "Reject", () => reject(item));
    }
    addButton(action, "History", () => run(() => showHistory(item)));
    $("requests").append(row);
  });
}

function requestQuery() {
  const query = new URLSearchParams();
  if ($("search").value.trim()) {
    query.set("q", $("search").value.trim());
  }
  if ($("filterStatus").value) {
    query.set("status", $("filterStatus").value);
  }
  if ($("filterPriority").value) {
    query.set("priority", $("filterPriority").value);
  }
  return "/api/requests?" + query;
}

function drawAdmin() {
  return Promise.all([api("/api/admin/users"), api("/api/audit")]).then(([users, audit]) => {
    $("userRows").textContent = "";
    users.forEach((user) => {
      const row = document.createElement("tr");
      [user.username, user.full_name, user.role, user.station, user.active ? "Active" : "Disabled"].forEach((value) => cell(row, value));
      const action = cell(row, "");
      addButton(action, user.active ? "Disable" : "Enable", () => run(() => api("/api/admin/users/" + encodeURIComponent(user.username) + "/active", { method: "POST", body: { active: !user.active } })));
      addButton(action, "Reset password", () => {
        const password = prompt("Temporary password for " + user.username + " (12 or more characters)");
        if (password) {
          run(() => api("/api/admin/users/" + encodeURIComponent(user.username) + "/password", { method: "POST", body: { password } }));
        }
      });
      $("userRows").append(row);
    });
    fillTable("auditRows", audit.map((entry) => [formatDate(entry.at), entry.actor, entry.action, entry.ip]));
  });
}

async function refresh() {
  const lotQuery = "/api/lots?q=" + encodeURIComponent($("lotSearch").value.trim());
  const [stats, parts, requests, lots, reorder, orders, report] = await Promise.all([
    api("/api/stats"),
    api("/api/parts"),
    api(requestQuery()),
    api(lotQuery),
    api("/api/reorder"),
    api("/api/purchase-orders"),
    api("/api/reports")
  ]);
  Object.keys(stats).forEach((key) => {
    $(key).textContent = stats[key].toLocaleString();
  });
  const chosen = $("part").value;
  drawParts(parts);
  $("part").value = chosen || $("part").value;
  drawRequests(requests);
  $("limitNote").hidden = requests.length < 300;
  drawLots(lots);
  drawPurchasing(reorder, orders);
  drawReports(report);
  if ($("olPart").dataset.key !== $("part").dataset.key) {
    $("olPart").innerHTML = $("part").innerHTML;
    $("olPart").dataset.key = $("part").dataset.key || "";
  }
  if (session.role === "admin") {
    await drawAdmin();
  }
}

async function run(action) {
  try {
    await action();
    await refresh();
    $("notice").textContent = "";
  } catch (error) {
    $("notice").textContent = error.message;
  }
}

function reject(item) {
  const reason = prompt("Reason for rejecting " + item.work_order);
  if (reason) {
    run(() => api("/api/requests/" + item.id + "/reject", { method: "POST", body: { reason } }));
  }
}

function transferLot(lot) {
  const station = prompt("Move " + lot.lot_number + " to which station? RUH, JED or DMM");
  const quantity = station && prompt("Quantity to move, up to " + lot.quantity);
  if (quantity) {
    run(() => api("/api/lots/" + lot.id + "/transfer", { method: "POST", body: { station: station.trim().toUpperCase(), quantity } }));
  }
}

function holdLot(lot) {
  const reason = prompt("Reason for holding " + lot.lot_number);
  if (reason) {
    run(() => api("/api/lots/" + lot.id + "/hold", { method: "POST", body: { reason } }));
  }
}

function countLot(lot) {
  const counted = prompt("Counted quantity for " + lot.lot_number + " (system shows " + lot.quantity + ")");
  if (counted !== null && counted.trim() !== "") {
    run(() => api("/api/lots/" + lot.id + "/count", { method: "POST", body: { counted } }));
  }
}

let receiving = null;

function openReceive(order) {
  receiving = order;
  $("receiveTitle").textContent = "Receive " + order.po + " - " + order.number + ", remaining " + (order.quantity - order.received);
  $("rxQuantity").value = order.quantity - order.received;
  $("receiveForm").hidden = false;
}

async function traceLot() {
  const lot = $("traceLot").value.trim();
  if (!lot) {
    return;
  }
  const rows = await api("/api/trace/" + encodeURIComponent(lot));
  $("traceTitle").textContent = lot + ": " + rows.length + " issue records";
  $("traceList").textContent = "";
  rows.forEach((row) => {
    const line = document.createElement("li");
    line.textContent = formatDate(row.at) + " - " + row.work_order + " - " + row.aircraft + " - " + row.station + " - qty " + row.quantity;
    $("traceList").append(line);
  });
  $("traceBox").hidden = false;
}

async function showHistory(item) {
  const events = await api("/api/requests/" + item.id + "/events");
  $("historyTitle").textContent = item.work_order + " - " + item.note;
  $("historyList").textContent = "";
  events.forEach((event) => {
    const line = document.createElement("li");
    line.textContent = formatDate(event.at) + " - " + event.action + " - " + event.actor;
    $("historyList").append(line);
  });
  $("history").hidden = false;
}

async function enterApp() {
  $("who").textContent = session.fullName + " - " + session.role + " - " + session.station;
  $("app").hidden = false;
  $("logout").hidden = false;
  $("adminTab").hidden = session.role !== "admin";
  $("export").hidden = session.role === "technician";
  await run(async () => {});
}

$("showPassword").addEventListener("change", () => {
  $("password").type = $("showPassword").checked ? "text" : "password";
});

$("showNew").addEventListener("change", () => {
  const type = $("showNew").checked ? "text" : "password";
  $("currentPassword").type = type;
  $("newPassword").type = type;
});

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    session = await api("/api/login", {
      method: "POST",
      body: { username: $("username").value, password: $("password").value }
    });
    $("password").value = "";
    $("password").type = "password";
    $("showPassword").checked = false;
    $("login").hidden = true;
    if (session.mustChange) {
      $("changePassword").hidden = false;
      return;
    }
    await enterApp();
  } catch (error) {
    $("notice").textContent = error.message;
  }
});

$("newRequest").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/requests", {
      method: "POST",
      body: { partId: $("part").value, quantity: $("quantity").value, priority: $("priority").value, workOrder: $("workOrder").value, aircraft: $("aircraft").value, note: $("note").value }
    });
    $("newRequest").reset();
  });
});

let searchTimer = null;
["search", "filterStatus", "filterPriority", "lotSearch"].forEach((id) => {
  $(id).addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(async () => {}), id.startsWith("filter") ? 0 : 300);
  });
});

$("export").addEventListener("click", async () => {
  const response = await fetch("/api/export.csv", { headers: { Authorization: "Bearer " + session.token } });
  if (!response.ok) {
    $("notice").textContent = "Export failed. Sign in again.";
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = "parts-requests.csv";
  link.click();
});

$("tabs").addEventListener("click", (event) => {
  const view = event.target.dataset.view;
  if (!view) {
    return;
  }
  document.querySelectorAll(".view").forEach((section) => {
    section.hidden = section.id !== view;
  });
  document.querySelectorAll("#tabs button").forEach((button) => {
    button.classList.toggle("on", button === event.target);
  });
});

$("traceGo").addEventListener("click", () => traceLot().catch((error) => {
  $("notice").textContent = error.message;
}));

$("receiveForm").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/purchase-orders/" + receiving.id + "/receive", {
      method: "POST",
      body: { quantity: $("rxQuantity").value, lotNumber: $("rxLot").value, certificate: $("rxCertificate").value, station: $("rxStation").value, bin: $("rxBin").value, expiresInDays: $("rxDays").value }
    });
    $("receiveForm").reset();
    $("receiveForm").hidden = true;
  });
});

$("changePassword").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/change-password", { method: "POST", body: { current: $("currentPassword").value, next: $("newPassword").value } });
    alert("Password changed. Please sign in again.");
    location.reload();
  } catch (error) {
    $("notice").textContent = error.message;
  }
});

$("newUser").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/users", { method: "POST", body: { username: $("nuUsername").value, fullName: $("nuName").value, role: $("nuRole").value, station: $("nuStation").value.trim().toUpperCase(), password: $("nuPassword").value } });
    $("newUser").reset();
  });
});

$("newPart").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/parts", { method: "POST", body: { number: $("npNumber").value, name: $("npName").value, ata: $("npAta").value, unit: $("npUnit").value, condition: $("npCondition").value, minimum: $("npMinimum").value, unitCost: $("npCost").value, supplier: $("npSupplier").value, leadDays: $("npLead").value } });
    $("newPart").reset();
  });
});

$("openingLot").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/opening-lots", { method: "POST", body: { partId: $("olPart").value, quantity: $("olQuantity").value, lotNumber: $("olLot").value, certificate: $("olCertificate").value, station: $("olStation").value.trim().toUpperCase(), bin: $("olBin").value, expiresInDays: $("olDays").value } });
    $("openingLot").reset();
  });
});

$("backupNow").addEventListener("click", () => run(async () => {
  const result = await api("/api/admin/backup", { method: "POST" });
  alert("Backup created: " + result.file);
}));

$("logout").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
  } catch (error) {
    console.error(error);
  }
  location.reload();
});
