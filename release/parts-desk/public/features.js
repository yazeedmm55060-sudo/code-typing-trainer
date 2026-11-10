// Product features on top of app.js: alternates, suspect lots, rotables and import.
// app.js is a classic script, so its functions (refresh, drawParts, drawLots, drawRequests, api, run...)
// are shared globals. We wrap a few of them to add columns and buttons.
let featureData = { alternates: {}, inRepair: {}, stats: { inRepair: 0, lateRepairs: 0, suspect: 0 } };
let partList = [];
let sendingUnit = null;
let returningUnit = null;
let checkedImport = null;

const baseRefresh = refresh;
const baseDrawLots = drawLots;
const baseDrawRequests = drawRequests;

function sameOptions(target, source) {
  if (target.dataset.key === source.dataset.key && target.options.length === source.options.length) {
    return;
  }
  const chosen = target.value;
  target.innerHTML = source.innerHTML;
  target.dataset.key = source.dataset.key || "";
  if (chosen) {
    target.value = chosen;
  }
}

refresh = async function () {
  featureData = await api("/api/features/summary");
  await baseRefresh();
  $("inRepair").textContent = featureData.stats.inRepair.toLocaleString();
  $("suspectOpen").textContent = featureData.stats.suspect.toLocaleString();
  $("inRepair").classList.toggle("warn", featureData.stats.lateRepairs > 0);
  $("suspectOpen").classList.toggle("warn", featureData.stats.suspect > 0);
  sameOptions($("ruPart"), $("part"));
  const [units, suspects] = await Promise.all([api("/api/units"), api("/api/suspect")]);
  drawUnits(units);
  drawSuspects(suspects);
  if (session.role === "admin") {
    sameOptions($("naPart"), $("olPart"));
    sameOptions($("naAlternate"), $("olPart"));
    drawAlternateLinks(await api("/api/alternates"));
  }
};

// A real catalogue has tens of thousands of parts. The table shows the first 500 that match
// the inventory search, and the part lists are rebuilt only when a part or its free stock changes.
const INVENTORY_LIMIT = 500;

function drawInventory() {
  const term = $("invSearch").value.trim().toLowerCase();
  const shown = term ? partList.filter((part) => (part.number + " " + part.name + " " + part.supplier + " " + part.ata).toLowerCase().includes(term)) : partList;
  const rows = document.createDocumentFragment();
  shown.slice(0, INVENTORY_LIMIT).forEach((part) => {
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
    cell(row, featureData.alternates[part.id] || "-");
    cell(row, featureData.inRepair[part.id] || "-");
    rows.append(row);
  });
  $("parts").textContent = "";
  $("parts").append(rows);
  $("invNote").textContent = "Showing " + Math.min(INVENTORY_LIMIT, shown.length) + " of " + shown.length + " parts. Search to narrow the list.";
  $("invNote").hidden = shown.length <= INVENTORY_LIMIT;
}

drawParts = function (parts) {
  partList = parts;
  drawInventory();
  const station = featureData.station;
  const freeHere = (part) => Math.max(0, featureData.stationFree?.[part.id] || 0);
  const key = (station || "") + parts.map((part) => part.id + ":" + part.available + ":" + (station ? freeHere(part) : "") + ":" + part.number + ":" + part.name).join("|");
  if ($("part").dataset.key !== key) {
    const options = document.createDocumentFragment();
    // Show what is free at the person's own station first: that is what an approval checks.
    const label = (part) => station
      ? part.number + " - " + part.name + " (" + freeHere(part) + " free at " + station + ", " + part.available + " in all stations)"
      : part.number + " - " + part.name + " (" + part.available + " free)";
    parts.forEach((part) => options.append(new Option(label(part), part.id)));
    $("part").textContent = "";
    $("part").append(options);
    $("part").dataset.key = key;
  }
};

let inventoryTimer = null;
$("invSearch").addEventListener("input", () => {
  clearTimeout(inventoryTimer);
  inventoryTimer = setTimeout(drawInventory, 200);
});

drawLots = function (lots) {
  baseDrawLots(lots);
  [...$("lots").children].forEach((row, index) => {
    const lot = lots[index];
    const state = row.children[7];
    const action = row.lastElementChild;
    if (lot.status === "Suspect" || lot.status === "Scrapped") {
      state.className = "hold";
      state.title = lot.hold_reason || "";
    }
    const canRaise = (session.role === "supervisor" || session.role === "storekeeper") && (lot.status === "Available" || lot.status === "Quarantine");
    if (canRaise) {
      addButton(action, "Suspect", () => raiseSuspect(lot));
    }
  });
};

drawRequests = function (items) {
  baseDrawRequests(items);
  [...$("requests").children].forEach((row, index) => {
    const item = items[index];
    if (item.status === "Submitted" && session.role === "supervisor" && item.requested_by !== session.username && featureData.alternates[item.part_id]) {
      addButton(row.lastElementChild, "Alternates", () => run(() => showAlternates(item)));
    }
  });
};

async function showAlternates(item) {
  const found = await api("/api/parts/" + item.part_id + "/alternates?station=" + encodeURIComponent(item.station));
  $("altTitle").textContent = "Alternates for " + found.part.number + " at " + found.station + " (need " + item.quantity + ", free " + found.part.free + ")";
  $("altRows").textContent = "";
  if (found.alternates.length === 0) {
    const row = document.createElement("tr");
    const empty = cell(row, "No approved alternates for this part");
    empty.colSpan = 6;
    $("altRows").append(row);
  }
  found.alternates.forEach((alt) => {
    const row = document.createElement("tr");
    [alt.number, alt.name, alt.free].forEach((value) => cell(row, value));
    cell(row, Object.entries(alt.freeAll).filter(([name]) => name !== found.station).map(([name, free]) => name + ": " + free).join(", "));
    cell(row, alt.note);
    const action = cell(row, "");
    if (alt.free >= item.quantity) {
      addButton(action, "Use this part", async () => {
        const reason = await ask("Reason for using " + alt.number + " instead of " + found.part.number, { input: true, ok: "Use this part" });
        if (reason) {
          run(async () => {
            await api("/api/requests/" + item.id + "/substitute", { method: "POST", body: { alternateId: alt.id, reason } });
            $("altBox").hidden = true;
          });
        }
      });
    }
    $("altRows").append(row);
  });
  $("altBox").hidden = false;
  $("altBox").scrollIntoView({ block: "nearest" });
}

$("altClose").addEventListener("click", () => {
  $("altBox").hidden = true;
});

async function updateAltHint() {
  const id = $("part").value;
  $("altHint").hidden = true;
  if (!id || !featureData.alternates[id]) {
    return;
  }
  try {
    const found = await api("/api/parts/" + id + "/alternates");
    if ($("part").value !== id) {
      return;
    }
    const free = found.alternates.filter((alt) => alt.free > 0).map((alt) => alt.number + " (" + alt.free + ")");
    if (free.length === 0) {
      return;
    }
    $("altHint").textContent = (found.part.free > 0 ? "Alternates also free at " : "Not free here. Alternates free at ") + found.station + ": " + free.join(", ");
    $("altHint").classList.toggle("warn", found.part.free <= 0);
    $("altHint").hidden = false;
  } catch (error) {
    console.error(error);
  }
}

$("part").addEventListener("change", updateAltHint);

async function raiseSuspect(lot) {
  const reason = await ask("Why is lot " + lot.lot_number + " of " + lot.number + " suspect? All stations will stop using it.", { input: true, ok: "Suspect", danger: true });
  if (!reason) {
    return;
  }
  // The result message (stations held, aircraft affected) shows in the on-page notice.
  run(() => api("/api/lots/" + lot.id + "/suspect", { method: "POST", body: { reason } }));
}

function drawSuspects(reports) {
  const box = $("suspectList");
  box.textContent = "";
  if (reports.length === 0) {
    const empty = document.createElement("p");
    empty.className = "training";
    empty.textContent = "No suspect reports.";
    box.append(empty);
    return;
  }
  reports.forEach((report) => {
    const card = document.createElement("article");
    card.className = "suspect " + (report.status === "Open" ? "open" : "closed");
    const title = document.createElement("h3");
    title.textContent = report.number + " - lot " + report.lot_number + " - " + report.status;
    const facts = document.createElement("p");
    facts.textContent = report.reason + " | " + report.raised_by + " | " + formatDate(report.raised_at) + " | held " + report.quantity_held;
    card.append(title, facts);
    if (report.status !== "Open") {
      const outcome = document.createElement("p");
      outcome.textContent = report.closed_by + " | " + formatDate(report.closed_at) + " | " + report.outcome_note;
      card.append(outcome);
    }
    const table = document.createElement("table");
    table.innerHTML = "<thead><tr><th>Aircraft</th><th>Work order</th><th>Station</th><th>Qty</th><th>Issued</th></tr></thead>";
    const body = document.createElement("tbody");
    report.aircraft.forEach((row) => {
      const line = document.createElement("tr");
      [row.aircraft, row.work_order, row.station, row.quantity, formatDate(row.at)].forEach((value) => cell(line, value));
      body.append(line);
    });
    if (report.aircraft.length === 0) {
      const line = document.createElement("tr");
      cell(line, "No aircraft received this lot").colSpan = 5;
      body.append(line);
    }
    table.append(body);
    const scroll = document.createElement("div");
    scroll.className = "scroll";
    scroll.append(table);
    card.append(scroll);
    if (report.status === "Open" && (session.role === "supervisor" || session.role === "admin")) {
      const actions = document.createElement("div");
      actions.className = "add";
      addButton(actions, "Clear and release", () => closeSuspect(report, "Cleared"));
      addButton(actions, "Scrap all stock", () => closeSuspect(report, "Scrapped"));
      card.append(actions);
    }
    box.append(card);
  });
}

async function closeSuspect(report, outcome) {
  const note = await ask(outcome === "Cleared"
    ? "Inspection result that clears lot " + report.lot_number
    : "Reason for scrapping all stock of lot " + report.lot_number, { input: true });
  if (!note) {
    return;
  }
  if (outcome === "Scrapped" && !(await ask("Scrap all remaining stock of lot " + report.lot_number + " at every station? This cannot be undone.", { ok: "Scrap all stock", danger: true }))) {
    return;
  }
  run(() => api("/api/suspect/" + report.id + "/close", { method: "POST", body: { outcome, note } }));
}

$("suspectPrint").addEventListener("click", () => window.print());

function drawUnits(units) {
  const showAll = $("unitFilter").value === "all";
  $("unitRows").textContent = "";
  units.filter((unit) => showAll || unit.status === "Unserviceable" || unit.status === "In repair").forEach((unit) => {
    const row = document.createElement("tr");
    if (unit.late) {
      row.className = "late";
    }
    [unit.serial, unit.number + " - " + unit.name, unit.station, unit.status, unit.removed_from + " / " + unit.work_order, unit.removal_reason, unit.repair || "-", unit.vendor || "-", unit.expected_at ? formatDate(unit.expected_at).slice(0, 10) : "-"].forEach((value) => cell(row, value));
    const action = cell(row, "");
    if (session.role === "supervisor" && unit.status === "Unserviceable") {
      addButton(action, "Send to repair", () => openSend(unit));
    }
    if (session.role === "supervisor" && (unit.status === "Unserviceable" || unit.status === "In repair")) {
      addButton(action, "Scrap", () => scrapUnit(unit));
    }
    if (session.role === "storekeeper" && unit.status === "In repair" && unit.station === session.station) {
      addButton(action, "Receive back", () => openReturn(unit));
    }
    $("unitRows").append(row);
  });
  if ($("unitRows").children.length === 0) {
    const row = document.createElement("tr");
    cell(row, "No units").colSpan = 10;
    $("unitRows").append(row);
  }
}

$("unitFilter").addEventListener("change", () => run(async () => {}));

function openSend(unit) {
  sendingUnit = unit;
  $("sendTitle").textContent = "Send " + unit.serial + " (" + unit.number + ")";
  $("returnRepair").hidden = true;
  $("sendRepair").hidden = false;
  $("srVendor").focus();
}

function openReturn(unit) {
  returningUnit = unit;
  $("returnTitle").textContent = "Receive " + unit.serial + " (" + unit.number + ") from " + unit.vendor;
  $("sendRepair").hidden = true;
  $("returnRepair").hidden = false;
  $("rrCertificate").focus();
}

async function scrapUnit(unit) {
  const note = await ask("Reason for scrapping " + unit.serial, { input: true });
  if (note && (await ask("Scrap unit " + unit.serial + "? This cannot be undone.", { ok: "Scrap", danger: true }))) {
    run(() => api("/api/units/" + unit.id + "/scrap", { method: "POST", body: { note } }));
  }
}

$("srCancel").addEventListener("click", () => {
  $("sendRepair").hidden = true;
});

$("rrCancel").addEventListener("click", () => {
  $("returnRepair").hidden = true;
});

$("sendRepair").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/units/" + sendingUnit.id + "/send", { method: "POST", body: { vendor: $("srVendor").value, days: $("srDays").value, quote: $("srQuote").value, note: $("srNote").value } });
    $("sendRepair").reset();
    $("sendRepair").hidden = true;
  });
});

$("returnRepair").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/units/" + returningUnit.id + "/return", { method: "POST", body: { certificate: $("rrCertificate").value, bin: $("rrBin").value } });
    $("returnRepair").reset();
    $("returnRepair").hidden = true;
  });
});

$("removeUnit").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/units/remove", { method: "POST", body: { partId: $("ruPart").value, serial: $("ruSerial").value, aircraft: $("ruAircraft").value, workOrder: $("ruWorkOrder").value, reason: $("ruReason").value } });
    $("removeUnit").reset();
  });
});

function drawAlternateLinks(links) {
  $("alternateRows").textContent = "";
  links.forEach((link) => {
    const row = document.createElement("tr");
    [link.part_number, link.alternate_number, link.two_way ? "Yes" : "No", link.note, link.added_by].forEach((value) => cell(row, value));
    const action = cell(row, "");
    addButton(action, "Remove", async () => {
      if (await ask("Remove the link between " + link.part_number + " and " + link.alternate_number + "?", { ok: "Remove", danger: true })) {
        run(() => api("/api/admin/alternates/remove", { method: "POST", body: { partId: link.part_id, alternateId: link.alternate_id } }));
      }
    });
    $("alternateRows").append(row);
  });
}

$("newAlternate").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await api("/api/admin/alternates", { method: "POST", body: { partId: $("naPart").value, alternateId: $("naAlternate").value, twoWay: $("naTwoWay").checked, note: $("naNote").value } });
    $("naNote").value = "";
  });
});

async function download(path, name) {
  const response = await fetch(path, { headers: { Authorization: "Bearer " + session.token } });
  if (!response.ok) {
    throw new Error("Download failed. Sign in again.");
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = name;
  link.click();
}

$("importTemplate").addEventListener("click", () => {
  const kind = $("importKind").value;
  download("/api/import/template/" + kind, "parts-desk-" + kind + "-template.csv").catch((error) => {
    $("notice").textContent = error.message;
  });
});

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}

function resetImport() {
  checkedImport = null;
  $("importGo").hidden = true;
  $("importResult").textContent = "";
  $("importErrorsBox").hidden = true;
}

$("importKind").addEventListener("change", resetImport);
$("importFile").addEventListener("change", resetImport);

async function sendImport(commit) {
  const file = $("importFile").files[0];
  if (!file) {
    throw new Error("Choose a CSV or Excel file");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("The file is too large");
  }
  const kind = $("importKind").value;
  const data = await readFile(file);
  const result = await api("/api/import/" + kind, { method: "POST", body: { fileName: file.name, data, commit } });
  $("importErrors").textContent = "";
  result.errors.forEach((problem) => {
    const row = document.createElement("tr");
    cell(row, problem.row);
    cell(row, problem.error);
    $("importErrors").append(row);
  });
  $("importErrorsBox").hidden = result.errors.length === 0;
  if (result.imported > 0) {
    $("importResult").textContent = "Imported " + result.imported + " rows.";
    $("importFile").value = "";
    checkedImport = null;
    $("importGo").hidden = true;
  } else if (result.errorCount > 0) {
    $("importResult").textContent = result.errorCount + " of " + result.rows + " rows have problems. Fix them in the file and check again. Nothing was saved.";
    $("importGo").hidden = true;
  } else {
    $("importResult").textContent = "All " + result.rows + " rows are correct. Press Import to save them.";
    checkedImport = { kind, name: file.name, size: file.size };
    $("importGo").hidden = false;
  }
}

$("importCheck").addEventListener("click", () => {
  resetImport();
  sendImport(false).catch((error) => {
    $("notice").textContent = error.message;
  });
});

$("importGo").addEventListener("click", () => {
  const file = $("importFile").files[0];
  if (!checkedImport || !file || checkedImport.kind !== $("importKind").value || checkedImport.name !== file.name || checkedImport.size !== file.size) {
    resetImport();
    $("notice").textContent = "Check the file first";
    return;
  }
  $("importGo").hidden = true;
  run(() => sendImport(true));
});

const baseEnterApp = enterApp;
enterApp = async function () {
  $("importTab").hidden = session.role !== "admin";
  $("removeUnit").hidden = session.role !== "storekeeper";
  await baseEnterApp();
};
