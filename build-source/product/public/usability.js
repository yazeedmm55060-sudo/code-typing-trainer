// Fixes found by using Parts Desk as each kind of employee (2026-11-10):
// messages that are always visible, a confirmation after every action, form checks that name the
// missing field, "needs my action" views, clickable figures, and a safer temporary password form.

// ---------- messages that are always on screen ----------
let successText = "";
let noticeTimer = null;
let noticeSeq = 0;
let freshRequest = null;

function showNotice(text, isError) {
  noticeSeq++;
  clearTimeout(noticeTimer);
  $("notice").textContent = text || "";
  $("notice").classList.toggle("error", Boolean(isError));
  if (text) {
    noticeTimer = setTimeout(() => {
      $("notice").textContent = "";
    }, isError ? 12000 : 6000);
  }
}

$("notice").addEventListener("click", () => showNotice(""));

function successFor(path, data) {
  const rules = [
    [/^\/api\/requests$/, () => {
      freshRequest = data.id;
      return "Request " + data.id + " sent. Track it in your requests.";
    }],
    [/\/api\/requests\/\d+\/advance$/, () => data.status === "Approved" ? "Request approved. The stock is reserved." : "Request issued."],
    [/\/reject$/, () => "Request rejected."],
    [/\/substitute$/, () => "Part changed to " + data.number + "."],
    [/^\/api\/purchase-orders$/, () => "Purchase order " + data.po + " created."],
    [/\/receive$/, () => data.closed ? "Received " + data.received + ". The order is closed." : "Received " + data.received + "."],
    [/\/api\/lots\/\d+\/hold$/, () => "Lot held."],
    [/\/api\/lots\/\d+\/release$/, () => "Lot released."],
    [/\/transfer$/, () => "Moved " + data.moved + " to " + data.station + "."],
    [/\/count$/, () => "Count saved. Difference " + data.difference + "."],
    [/\/api\/lots\/\d+\/suspect$/, () => "Lot held at " + data.stations.join(", ") + ". Aircraft that received it: " + data.aircraft.length],
    [/\/api\/suspect\/\d+\/close$/, () => data.status === "Cleared" ? "Report closed. The stock is back in use." : "Report closed. The stock is scrapped."],
    [/\/api\/units\/remove$/, () => "Removal registered."],
    [/\/api\/units\/\d+\/send$/, () => "Sent to repair. Repair order " + data.repair + "."],
    [/\/api\/units\/\d+\/return$/, () => "Received from repair as lot " + data.lot + "."],
    [/\/api\/units\/\d+\/scrap$/, () => "Unit scrapped."],
    [/\/api\/admin\/alternates$/, () => "Parts linked."],
    [/\/api\/admin\/alternates\/remove$/, () => "Link removed."],
    [/\/api\/mx\/work-orders\/\d+\/start$/, () => "Work started."],
    [/\/wait-parts$/, () => "Marked as waiting for parts."],
    [/\/api\/mx\/work-orders\/\d+\/submit$/, () => "Sent to quality."],
    [/\/api\/mx\/pm\/\d+\/done$/, () => "Maintenance recorded. Next due " + formatDate(data.nextDue).slice(0, 10) + "."],
    [/\/calibrate$/, () => "Calibration recorded."],
    [/\/api\/mx\/assets\/\d+\/status$/, () => "Status changed."],
    [/\/api\/admin\/mx\/assets$/, () => "Equipment added."],
    [/\/api\/admin\/mx\/pm$/, () => "Plan added."],
    [/\/api\/admin\/mx\/tools$/, () => "Tool added."],
    [/\/api\/admin\/mx\/authorizations$/, () => "Authorisation granted."],
    [/\/revoke$/, () => "Authorisation revoked."],
    [/\/api\/admin\/users$/, () => "User added. They must set their own password at first sign in."],
    [/\/active$/, () => data.active ? "Account enabled." : "Account disabled."],
    [/\/api\/admin\/users\/[^/]+\/password$/, () => "Temporary password set. The user must change it at next sign in."],
    [/\/api\/admin\/parts$/, () => "Part added."],
    [/\/api\/admin\/opening-lots$/, () => "Stock added."],
    // These show their own result on the page.
    [/\/api\/mx\/work-orders$|\/qa$|\/api\/import\/|\/backup$|\/login$|\/logout$|\/change-password$/, () => ""]
  ];
  const rule = rules.find(([pattern]) => pattern.test(path));
  return rule ? rule[1]() : "Saved.";
}

const plainApi = api;
api = async function (path, options = {}) {
  const data = await plainApi(path, options);
  if ((options.method || "GET") === "POST") {
    successText = successFor(path.split("?")[0], data);
  }
  return data;
};

run = async function (action) {
  successText = "";
  const startedAt = noticeSeq;
  try {
    await action();
    await refresh();
    // Do not wipe a message that appeared while this was loading (for example a form check).
    if (successText || noticeSeq === startedAt) {
      showNotice(successText, false);
    }
  } catch (error) {
    showNotice(error.message, true);
  }
};

// ---------- the request form says which field is missing ----------
function requireFields(form, checks) {
  form.addEventListener("submit", (event) => {
    for (const [id, valid, message] of checks) {
      if (!valid($(id).value.trim())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        $(id).classList.add("invalid");
        $(id).focus();
        showNotice(message, true);
        return;
      }
    }
  }, true);
  for (const [id] of checks) {
    $(id).addEventListener("input", () => $(id).classList.remove("invalid"));
  }
}

const filled = (value) => value !== "";
requireFields($("newRequest"), [
  ["quantity", (value) => /^\d+$/.test(value) && Number(value) >= 1, "Quantity must be a whole number, 1 or more"],
  ["workOrder", filled, "Write the work order number"],
  ["aircraft", filled, "Write the aircraft or equipment"],
  ["note", filled, "Write the reason for the request"]
]);
requireFields($("mxNewOrder"), [["moFault", filled, "Write the fault"]]);
requireFields($("mxSubmit"), [["msFindings", filled, "Write what you found"], ["msAction", filled, "Write what you did"]]);
requireFields($("mxPmForm"), [["mpFindings", filled, "Write what you found"]]);
requireFields($("mxQa"), [["mqNote", filled, "Write the inspection note"]]);

// ---------- "needs my action" and other views of the request list ----------
function needsMyAction(item) {
  if (session.role === "supervisor") {
    return item.status === "Submitted" && item.requested_by !== session.username;
  }
  if (session.role === "storekeeper") {
    return item.status === "Approved" && item.station === session.station;
  }
  if (session.role === "technician") {
    return item.requested_by === session.username && (item.status === "Submitted" || item.status === "Approved");
  }
  return item.status === "Submitted" || item.status === "Approved";
}

const scopes = {
  all: () => true,
  action: needsMyAction,
  station: (item) => item.station === session.station,
  mine: (item) => item.requested_by === session.username,
  overdue: (item) => item.overdue
};

const unscopedDrawRequests = drawRequests;
drawRequests = function (items) {
  const shown = items.filter(scopes[$("filterScope").value] || scopes.all);
  unscopedDrawRequests(shown);
  // Highlight the request just sent and bring it into view, so the sender sees it went through.
  if (freshRequest) {
    const row = [...$("requests").children].find((tr) => tr.firstChild?.textContent === String(freshRequest));
    if (row) {
      row.classList.add("fresh");
      row.scrollIntoView({ block: "center" });
    }
    freshRequest = null;
  }
  if (shown.length === 0) {
    const row = document.createElement("tr");
    cell(row, items.length ? "Nothing here. Choose All requests to see the rest." : "No requests.").colSpan = 10;
    $("requests").append(row);
  }
};

$("filterScope").addEventListener("change", () => run(async () => {}));

// ---------- figures you can click ----------
function openView(view) {
  const button = document.querySelector('#tabs [data-view="' + view + '"]');
  if (button) {
    button.click();
    button.scrollIntoView({ block: "nearest" });
  }
}

const tileActions = {
  open: () => { $("filterScope").value = "all"; $("filterStatus").value = ""; $("filterPriority").value = ""; },
  aog: () => { $("filterScope").value = "all"; $("filterStatus").value = ""; $("filterPriority").value = "AOG"; },
  overdue: () => { $("filterScope").value = "overdue"; $("filterStatus").value = ""; $("filterPriority").value = ""; },
  issued: () => { $("filterScope").value = "all"; $("filterStatus").value = "Issued"; $("filterPriority").value = ""; },
  lowStock: () => "viewInventory",
  expiring: () => "viewLots",
  reorder: () => "viewPurchasing",
  stockValue: () => "viewInventory",
  inRepair: () => "viewRotables",
  suspectOpen: () => "viewSuspect"
};

Object.entries(tileActions).forEach(([id, action]) => {
  const tile = $(id).parentElement;
  tile.classList.add("tile-link");
  tile.tabIndex = 0;
  tile.setAttribute("role", "button");
  const go = () => {
    const view = action();
    if (view) {
      openView(view);
    } else {
      openView("viewRequests");
      run(async () => {});
    }
  };
  tile.addEventListener("click", go);
  tile.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      go();
    }
  });
});

// The parts figures stay out of the way on the maintenance screen, which has its own.
$("tabs").addEventListener("click", (event) => {
  if (event.target.dataset.view) {
    document.body.dataset.screen = event.target.dataset.view;
  }
});
document.body.dataset.screen = "viewRequests";

// ---------- temporary passwords are typed into a hidden field, not a visible prompt ----------
let resetting = null;
drawAdmin = function () {
  return Promise.all([api("/api/admin/users"), api("/api/audit")]).then(([users, audit]) => {
    $("userRows").textContent = "";
    users.forEach((user) => {
      const row = document.createElement("tr");
      [user.username, user.full_name, user.role, user.station, user.active ? "Active" : "Disabled"].forEach((value) => cell(row, value));
      const action = cell(row, "");
      if (user.username !== session.username) {
        addButton(action, user.active ? "Disable" : "Enable", async () => {
          if (user.active && !(await ask("Disable " + user.username + "? They will be signed out.", { ok: "Disable", danger: true }))) {
            return;
          }
          run(() => api("/api/admin/users/" + encodeURIComponent(user.username) + "/active", { method: "POST", body: { active: !user.active } }));
        });
        addButton(action, "Reset password", () => {
          resetting = user.username;
          $("resetTitle").textContent = "Temporary password for " + user.username;
          $("resetForm").hidden = false;
          $("resetPassword").focus();
        });
      }
      $("userRows").append(row);
    });
    fillTable("auditRows", audit.map((entry) => [formatDate(entry.at), entry.actor, entry.action, entry.ip]));
  });
};

$("resetForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const password = $("resetPassword").value;
  run(async () => {
    await api("/api/admin/users/" + encodeURIComponent(resetting) + "/password", { method: "POST", body: { password } });
    $("resetForm").reset();
    $("resetForm").hidden = true;
  });
});

$("resetCancel").addEventListener("click", () => {
  $("resetForm").reset();
  $("resetForm").hidden = true;
});

// ---------- each role starts on the view that matters to it ----------
const usabilityEnterApp = enterApp;
enterApp = async function () {
  $("filterScope").value = session.role === "admin" ? "all" : session.role === "technician" ? "mine" : "action";
  $("mxScope").value = session.role === "admin" ? "all" : "station";
  await usabilityEnterApp();
};

// ---------- questions in the page instead of browser pop-ups ----------
// Browser pop-ups (prompt and confirm) cannot be styled, ignore the Arabic direction, and after a few of
// them Chrome offers to block the page's dialogs; a blocked prompt makes buttons silently do nothing.
// ask() shows the question in the page. It resolves to the typed text, the chosen option, true for a
// plain confirmation, or null when cancelled.
function ask(message, options = {}) {
  return new Promise((resolve) => {
    const dialog = $("ask");
    const input = $("askInput");
    const select = $("askSelect");
    $("askText").textContent = message;
    input.hidden = !options.input;
    input.value = "";
    input.classList.remove("invalid");
    select.hidden = !options.choices;
    select.textContent = "";
    (options.choices || []).forEach((choice) => select.append(new Option(choice, choice)));
    $("askOk").textContent = options.ok || "OK";
    $("askOk").classList.toggle("danger", Boolean(options.danger));
    const finish = (value) => {
      $("askForm").removeEventListener("submit", submit);
      $("askCancel").removeEventListener("click", cancel);
      dialog.removeEventListener("cancel", cancel);
      if (dialog.open) {
        dialog.close();
      }
      resolve(value);
    };
    function submit(event) {
      event.preventDefault();
      if (options.input) {
        const value = input.value.trim();
        if (!value) {
          input.classList.add("invalid");
          input.focus();
          return;
        }
        finish(value);
      } else if (options.choices) {
        finish(select.value);
      } else {
        finish(true);
      }
    }
    function cancel(event) {
      if (event) {
        event.preventDefault();
      }
      finish(null);
    }
    $("askForm").addEventListener("submit", submit);
    $("askCancel").addEventListener("click", cancel);
    dialog.addEventListener("cancel", cancel);
    // Each question gets a number, so a helper (or a test) can tell two identical questions apart.
    dialog.dataset.seq = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    dialog.showModal();
    (options.input ? input : options.choices ? select : $("askOk")).focus();
  });
}

// The base screens' questions, moved into the page.
reject = async function (item) {
  const reason = await ask("Reason for rejecting " + item.work_order, { input: true, ok: "Reject", danger: true });
  if (reason) {
    run(() => api("/api/requests/" + item.id + "/reject", { method: "POST", body: { reason } }));
  }
};

transferLot = async function (lot) {
  const station = await ask("Move " + lot.lot_number + " to which station?", { choices: ["RUH", "JED", "DMM"].filter((name) => name !== lot.station), ok: "Next" });
  const quantity = station && await ask("Quantity to move, up to " + lot.quantity, { input: true, ok: "Transfer" });
  if (quantity) {
    run(() => api("/api/lots/" + lot.id + "/transfer", { method: "POST", body: { station, quantity } }));
  }
};

holdLot = async function (lot) {
  const reason = await ask("Reason for holding " + lot.lot_number, { input: true, ok: "Hold", danger: true });
  if (reason) {
    run(() => api("/api/lots/" + lot.id + "/hold", { method: "POST", body: { reason } }));
  }
};

countLot = async function (lot) {
  const counted = await ask("Counted quantity for " + lot.lot_number + " (system shows " + lot.quantity + ")", { input: true, ok: "Save count" });
  if (counted !== null) {
    run(() => api("/api/lots/" + lot.id + "/count", { method: "POST", body: { counted } }));
  }
};
