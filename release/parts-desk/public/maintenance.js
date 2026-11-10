// Sustainment Desk screens: readiness, work orders, preventive maintenance, equipment, tools, authorisations.
let mx = { assets: [], orders: [], pm: [], tools: [], auths: [], types: [] };
let mxOrder = null;
let mxPlan = null;

const mxBaseRefresh = refresh;

refresh = async function () {
  await mxBaseRefresh();
  const all = $("mxOrderFilter").value === "all";
  const [summary, assets, orders, pm, tools, auths, types] = await Promise.all([
    api("/api/mx/summary"), api("/api/mx/assets"), api("/api/mx/work-orders" + (all ? "?status=all" : "")),
    api("/api/mx/pm"), api("/api/mx/tools"), api("/api/mx/authorizations"), api("/api/mx/types")
  ]);
  mx = { assets, orders, pm, tools, auths, types };
  // "My station" keeps each person on the work they can actually do; the readiness figures stay company wide.
  const here = (item) => $("mxScope").value === "all" || item.station === session.station;
  drawMxSummary(summary);
  drawMxOrders(orders.filter(here));
  drawMxPm(pm.filter(here));
  drawMxAssets(assets.filter(here));
  drawMxTools(tools.filter(here));
  drawMxAuths(auths.filter(here));
  fillMxLists();
  if (session.role === "admin") {
    const users = await api("/api/admin/users");
    const pick = $("nzUser").value;
    $("nzUser").textContent = "";
    users.filter((user) => user.active && (user.role === "technician" || user.role === "supervisor")).forEach((user) => {
      $("nzUser").append(new Option(user.full_name + " (" + user.username + ", " + user.role + ")", user.username));
    });
    if (pick) {
      $("nzUser").value = pick;
    }
  }
};

// A message that stays on the page until the next one, instead of a pop-up box.
function say(message) {
  $("mxMessage").textContent = message;
  $("mxMessage").hidden = false;
}

const percent = (value) => (value === null || value === undefined ? "-" : value + "%");
const shortDate = (time) => (time ? formatDate(time).slice(0, 10) : "-");

function hoursText(order) {
  if (order.status === "Closed") {
    return order.release_number || "Closed";
  }
  const hours = Math.round((order.target_at - Date.now()) / 3600000);
  return hours < 0 ? Math.abs(hours) + "h overdue" : hours + "h left";
}

function drawMxSummary(s) {
  const cards = [
    ["Availability 30 days", percent(s.availability), s.availability !== null && s.availability < 95],
    ["Equipment down", s.down, s.down > 0],
    ["Open work orders", s.openOrders, false],
    ["Late work orders", s.lateOrders, s.lateOrders > 0],
    ["On time, last 90 days", percent(s.onTimeRate), s.onTimeRate !== null && s.onTimeRate < 90],
    ["PM overdue", s.pmOverdue, s.pmOverdue > 0],
    ["PM due in 7 days", s.pmDueSoon, false],
    ["Tools out of calibration", s.toolsExpired, s.toolsExpired > 0],
    ["Authorisations expiring in 30 days", s.authExpiring, s.authExpiring > 0]
  ];
  $("mxCards").textContent = "";
  cards.forEach(([label, value, warn]) => {
    const box = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = label;
    const number = document.createElement("b");
    number.textContent = value;
    if (warn) {
      number.className = "warn";
    }
    box.append(name, number);
    $("mxCards").append(box);
  });
  fillTable("mxCustomerRows", s.byCustomer.map((row) => [row.customer, row.assets, row.down, row.degraded, percent(row.availability)]));
}

function drawMxOrders(orders) {
  $("mxOrderRows").textContent = "";
  orders.forEach((order) => {
    const row = document.createElement("tr");
    if (order.late && order.status !== "Closed") {
      row.className = "late";
    }
    [order.number, order.tag + " - " + order.asset_name, order.customer + " / " + order.site].forEach((value) => cell(row, value));
    cell(row, order.priority).className = order.priority === "Critical" ? "AOG" : "";
    [order.kind, order.status, order.assigned_name || "-", hoursText(order)].forEach((value) => cell(row, value));
    const action = cell(row, "");
    const here = order.station === session.station;
    if (session.role === "technician" && here && (order.status === "Open" || order.status === "Awaiting parts") && (!order.assigned_to || order.assigned_to === session.username)) {
      addButton(action, "Start", () => run(() => api("/api/mx/work-orders/" + order.id + "/start", { method: "POST" })));
    }
    if (session.role === "technician" && order.status === "In work" && order.assigned_to === session.username) {
      addButton(action, "Waiting for parts", () => {
        const note = prompt("Which parts are you waiting for on " + order.number + "? Use " + order.number + " as the work order when you request them.");
        if (note) {
          run(() => api("/api/mx/work-orders/" + order.id + "/wait-parts", { method: "POST", body: { note } }));
        }
      });
      addButton(action, "Send to quality", () => openMxSubmit(order));
    }
    if (session.role === "supervisor" && here && order.status === "Awaiting QA" && order.submitted_by !== session.username) {
      addButton(action, "Quality check", () => openMxQa(order));
    }
    addButton(action, "Details", () => run(() => showMxOrder(order)));
    $("mxOrderRows").append(row);
  });
  if (orders.length === 0) {
    const row = document.createElement("tr");
    cell(row, "No work orders").colSpan = 9;
    $("mxOrderRows").append(row);
  }
}

// Tick boxes for the calibrated tools at the person's own station: the ones they can really pick up.
function usableTools(box) {
  box.textContent = "";
  const tools = mx.tools.filter((tool) => tool.usable && (tool.station === session.station || session.role === "admin"));
  tools.forEach((tool) => {
    const label = document.createElement("label");
    const tick = document.createElement("input");
    tick.type = "checkbox";
    tick.value = tool.id;
    label.append(tick, " " + tool.tag + " - " + tool.name);
    box.append(label);
  });
  if (tools.length === 0) {
    const empty = document.createElement("span");
    empty.textContent = "No calibrated tools at your station";
    box.append(empty);
  }
}

function openMxSubmit(order) {
  mxOrder = order;
  $("mxSubmitTitle").textContent = "Send " + order.number + " to quality";
  usableTools($("msTools"));
  $("mxQa").hidden = true;
  $("mxSubmit").hidden = false;
  $("msFindings").focus();
}

function openMxQa(order) {
  mxOrder = order;
  $("mxQaTitle").textContent = "Quality check " + order.number + " - " + order.tag;
  $("mxSubmit").hidden = true;
  $("mxQa").hidden = false;
  $("mqNote").focus();
}

async function showMxOrder(order) {
  const detail = await api("/api/mx/work-orders/" + order.id);
  $("mxDetailTitle").textContent = detail.number + " - " + detail.asset.tag + " " + detail.asset.name;
  const lines = [detail.fault];
  if (detail.findings) {
    lines.push("Found: " + detail.findings, "Done: " + detail.action_taken);
  }
  if (detail.tools.length) {
    lines.push("Tools: " + detail.tools.map((tool) => tool.tag).join(", "));
  }
  if (detail.parts.length) {
    lines.push("Parts cost SAR " + detail.partsCost.toLocaleString());
  }
  $("mxDetailInfo").textContent = lines.join(" | ");
  $("mxDetailList").textContent = "";
  detail.events.forEach((entry) => {
    const line = document.createElement("li");
    line.textContent = formatDate(entry.at) + " - " + entry.action + " - " + entry.actor;
    $("mxDetailList").append(line);
  });
  fillTable("mxDetailParts", detail.parts.map((part) => [part.id, part.number, part.name, part.quantity, part.issued, part.status]));
  $("mxDetailPartsBox").hidden = detail.parts.length === 0;
  $("mxDetail").hidden = false;
  $("mxDetail").scrollIntoView({ block: "nearest" });
}

async function showMxAsset(asset) {
  const history = await api("/api/mx/assets/" + asset.id + "/history");
  $("mxDetailTitle").textContent = asset.tag + " - " + asset.name;
  $("mxDetailInfo").textContent = asset.customer + " / " + asset.site + " | " + asset.serial;
  $("mxDetailList").textContent = "";
  history.forEach((entry) => {
    const line = document.createElement("li");
    line.textContent = formatDate(entry.at) + " - " + entry.status + " - " + entry.note + " - " + entry.actor;
    $("mxDetailList").append(line);
  });
  $("mxDetailPartsBox").hidden = true;
  $("mxDetail").hidden = false;
  $("mxDetail").scrollIntoView({ block: "nearest" });
}

function drawMxPm(plans) {
  $("mxPmRows").textContent = "";
  plans.forEach((plan) => {
    const row = document.createElement("tr");
    if (plan.state === "Overdue") {
      row.className = "late";
    }
    [plan.tag + " - " + plan.asset_name, plan.task, plan.interval_days + "d", shortDate(plan.last_done_at), shortDate(plan.next_due_at)].forEach((value) => cell(row, value));
    cell(row, plan.state).className = plan.state === "Overdue" ? "hold" : plan.state === "Due soon" ? "expiring" : "";
    const action = cell(row, "");
    if (session.role === "technician" && plan.station === session.station) {
      addButton(action, "Record done", () => {
        mxPlan = plan;
        $("mxPmTitle").textContent = plan.tag + " - " + plan.task;
        usableTools($("mpTools"));
        $("mxPmForm").hidden = false;
        $("mpFindings").focus();
      });
    }
    $("mxPmRows").append(row);
  });
}

function drawMxAssets(assets) {
  $("mxAssetRows").textContent = "";
  assets.forEach((asset) => {
    const row = document.createElement("tr");
    [asset.tag, asset.name, asset.type, asset.customer, asset.site, asset.station].forEach((value) => cell(row, value));
    cell(row, asset.status).className = asset.status === "Down" ? "hold" : asset.status === "Degraded" ? "expiring" : "";
    [percent(asset.availability), asset.open_orders, shortDate(asset.next_pm)].forEach((value) => cell(row, value));
    const action = cell(row, "");
    if ((session.role === "technician" || session.role === "supervisor") && asset.station === session.station) {
      addButton(action, "Change status", () => {
        const status = prompt("New status for " + asset.tag + ": Operational, Degraded or Down");
        const clean = status && ["Operational", "Degraded", "Down"].find((name) => name.toLowerCase() === status.trim().toLowerCase());
        if (status && !clean) {
          $("notice").textContent = "Choose the status and write a note";
          return;
        }
        const note = clean && prompt("Reason for the change on " + asset.tag);
        if (note) {
          run(() => api("/api/mx/assets/" + asset.id + "/status", { method: "POST", body: { status: clean, note } }));
        }
      });
    }
    addButton(action, "History", () => run(() => showMxAsset(asset)));
    $("mxAssetRows").append(row);
  });
}

function drawMxTools(tools) {
  $("mxToolRows").textContent = "";
  tools.forEach((tool) => {
    const row = document.createElement("tr");
    [tool.tag, tool.name, tool.serial, tool.station, shortDate(tool.cal_due_at)].forEach((value) => cell(row, value));
    const state = tool.status === "Retired" ? "Retired" : !tool.usable ? "Out of calibration" : tool.dueSoon ? "Due soon" : "Calibrated";
    cell(row, state).className = state === "Out of calibration" ? "hold" : state === "Due soon" ? "expiring" : "";
    const action = cell(row, "");
    if ((session.role === "storekeeper" && tool.station === session.station) || session.role === "admin") {
      addButton(action, "Record calibration", () => {
        const certificate = prompt("Calibration certificate number for " + tool.tag);
        if (certificate) {
          run(() => api("/api/mx/tools/" + tool.id + "/calibrate", { method: "POST", body: { certificate } }));
        }
      });
    }
    $("mxToolRows").append(row);
  });
}

function drawMxAuths(auths) {
  $("mxAuthRows").textContent = "";
  auths.forEach((auth) => {
    const row = document.createElement("tr");
    [auth.full_name, auth.station, auth.scope, shortDate(auth.expires_at)].forEach((value) => cell(row, value));
    cell(row, auth.state).className = auth.state === "Valid" ? "" : auth.state === "Expiring" ? "expiring" : "hold";
    const action = cell(row, "");
    if (session.role === "admin" && auth.state !== "Revoked") {
      addButton(action, "Revoke", () => {
        if (confirm("Revoke " + auth.scope + " for " + auth.full_name + "?")) {
          run(() => api("/api/admin/mx/authorizations/" + auth.id + "/revoke", { method: "POST" }));
        }
      });
    }
    $("mxAuthRows").append(row);
  });
}

function fillMxLists() {
  const keep = (select, fill) => {
    const chosen = select.value;
    select.textContent = "";
    fill(select);
    if (chosen && [...select.options].some((option) => option.value === chosen)) {
      select.value = chosen;
    }
  };
  keep($("moAsset"), (select) => mx.assets.filter((asset) => asset.station === session.station).forEach((asset) => select.append(new Option(asset.tag + " - " + asset.name + " (" + asset.status + ")", asset.id))));
  keep($("plAsset"), (select) => mx.assets.forEach((asset) => select.append(new Option(asset.tag + " - " + asset.name, asset.id))));
  keep($("nzScope"), (select) => mx.types.forEach((type) => select.append(new Option(type, type))));
  $("mxTypeList").textContent = "";
  mx.types.filter((type) => type !== "QA inspector").forEach((type) => $("mxTypeList").append(new Option(type, type)));
}

$("mxOrderFilter").addEventListener("change", () => run(async () => {}));
$("mxScope").addEventListener("change", () => run(async () => {}));
$("mxDetailClose").addEventListener("click", () => {
  $("mxDetail").hidden = true;
});
$("msCancel").addEventListener("click", () => {
  $("mxSubmit").hidden = true;
});
$("mqCancel").addEventListener("click", () => {
  $("mxQa").hidden = true;
});
$("mpCancel").addEventListener("click", () => {
  $("mxPmForm").hidden = true;
});

const chosenTools = (box) => [...box.querySelectorAll("input:checked")].map((tick) => Number(tick.value));

$("mxNewOrder").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const result = await api("/api/mx/work-orders", { method: "POST", body: { assetId: $("moAsset").value, priority: $("moPriority").value, kind: $("moKind").value, assetStatus: $("moAssetStatus").value, fault: $("moFault").value } });
    $("moFault").value = "";
    say("Work order " + result.number + " opened. Use this number as the work order when you request parts.");
  });
});

$("mxSubmit").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!mxOrder) {
    return;
  }
  run(async () => {
    await api("/api/mx/work-orders/" + mxOrder.id + "/submit", { method: "POST", body: { findings: $("msFindings").value, action: $("msAction").value, toolIds: chosenTools($("msTools")) } });
    $("mxSubmit").reset();
    $("mxSubmit").hidden = true;
  });
});

$("mxQa").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!mxOrder) {
    return;
  }
  run(async () => {
    const result = await api("/api/mx/work-orders/" + mxOrder.id + "/qa", { method: "POST", body: { decision: $("mqDecision").value, assetStatus: $("mqAssetStatus").value, note: $("mqNote").value } });
    $("mxQa").reset();
    $("mxQa").hidden = true;
    say(result.release ? "Released. Certificate of release " + result.release : "Returned to the technician.");
  });
});

$("mxPmForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!mxPlan) {
    return;
  }
  run(async () => {
    await api("/api/mx/pm/" + mxPlan.id + "/done", { method: "POST", body: { findings: $("mpFindings").value, toolIds: chosenTools($("mpTools")) } });
    $("mxPmForm").reset();
    $("mxPmForm").hidden = true;
  });
});

$("mxNewAsset").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/mx/assets", { method: "POST", body: { tag: $("eqTag").value, name: $("eqName").value, type: $("eqType").value, customer: $("eqCustomer").value, site: $("eqSite").value, station: $("eqStation").value, serial: $("eqSerial").value } });
    $("mxNewAsset").reset();
  });
});

$("mxNewPlan").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/mx/pm", { method: "POST", body: { assetId: $("plAsset").value, task: $("plTask").value, intervalDays: $("plInterval").value, firstDueDays: $("plFirst").value } });
    $("plTask").value = "";
  });
});

$("mxNewTool").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/mx/tools", { method: "POST", body: { tag: $("ntTag").value, name: $("ntName").value, serial: $("ntSerial").value, station: $("ntStation").value, intervalDays: $("ntInterval").value, calDueDays: $("ntDue").value } });
    $("mxNewTool").reset();
  });
});

$("mxNewAuth").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/mx/authorizations", { method: "POST", body: { username: $("nzUser").value, scope: $("nzScope").value, days: $("nzDays").value } });
    $("nzDays").value = "";
  });
});

const mxBaseEnterApp = enterApp;
enterApp = async function () {
  $("mxNewOrder").hidden = !(session.role === "technician" || session.role === "supervisor");
  $("mxAdmin").hidden = session.role !== "admin";
  await mxBaseEnterApp();
};
