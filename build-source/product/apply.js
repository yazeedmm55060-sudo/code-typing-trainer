// Turns the lesson output in release/parts-desk into the full product.
// The typing lessons never see these changes. Each patch must match exactly once,
// so a lesson edit that moves the code stops the build instead of silently skipping a fix.
const fs = require("node:fs");
const path = require("node:path");

const here = __dirname;

const patches = [
  // ----- server.js -----
  {
    file: "server.js",
    why: "load the product features",
    find: 'const { login, logout, requireUser, requireSession, requireRole, changePassword, setPassword } = require("./auth");\n',
    add: 'const features = require("./features");\n'
  },
  {
    file: "server.js",
    why: "spreadsheet import needs a larger body only on its own route",
    find: "app.use(express.json());\n",
    replace: 'const smallJson = express.json();\nconst importJson = express.json({ limit: "12mb" });\napp.use((req, res, next) => (req.path.startsWith("/api/import/") ? importJson : smallJson)(req, res, next));\n'
  },
  {
    file: "server.js",
    why: "fix: a part with no minimum and no use was listed for reorder with a suggested quantity of 0",
    find: "  }).filter((item) => item.position <= item.point).sort((a, b) => a.available - b.available);\n",
    replace: "  }).filter((item) => item.position <= item.point && item.quantity > 0).sort((a, b) => a.available - b.available);\n"
  },
  {
    file: "server.js",
    why: "speed: stock figures in one pass per table instead of one scan per part (20,000 parts took minutes)",
    find: `function partRows() {
  const now = Date.now();
  const rows = db.prepare(\`
    SELECT parts.*,
      COALESCE((SELECT SUM(quantity) FROM lots WHERE part_id = parts.id AND \${usable}), 0) AS on_hand,
      COALESCE((SELECT SUM(quantity) FROM requests WHERE part_id = parts.id AND status = 'Approved'), 0) AS reserved,
      COALESCE((SELECT SUM(quantity - received) FROM purchase_orders WHERE part_id = parts.id AND status = 'Open'), 0) AS on_order,
      (SELECT MIN(expires_at) FROM lots WHERE part_id = parts.id AND quantity > 0 AND \${usable}) AS next_expiry,
      (SELECT COALESCE(SUM(issues.quantity), 0) FROM issues JOIN lots ON lots.id = issues.lot_id WHERE lots.part_id = parts.id AND issues.at > ?) AS used_90
    FROM parts ORDER BY number
  \`).all(now, now, now - 90 * DAY);
`,
    replace: `function partRows() {
  const now = Date.now();
  const rows = db.prepare(\`
    WITH stock AS (
      SELECT part_id, SUM(quantity) AS on_hand, MIN(CASE WHEN quantity > 0 THEN expires_at END) AS next_expiry
      FROM lots WHERE \${usable} GROUP BY part_id
    ), held AS (
      SELECT part_id, SUM(quantity) AS reserved FROM requests WHERE status = 'Approved' GROUP BY part_id
    ), ordered AS (
      SELECT part_id, SUM(quantity - received) AS on_order FROM purchase_orders WHERE status = 'Open' GROUP BY part_id
    ), used AS (
      SELECT lots.part_id, SUM(issues.quantity) AS used_90 FROM issues JOIN lots ON lots.id = issues.lot_id WHERE issues.at > ? GROUP BY lots.part_id
    )
    SELECT parts.*,
      COALESCE(stock.on_hand, 0) AS on_hand,
      COALESCE(held.reserved, 0) AS reserved,
      COALESCE(ordered.on_order, 0) AS on_order,
      stock.next_expiry,
      COALESCE(used.used_90, 0) AS used_90
    FROM parts
    LEFT JOIN stock ON stock.part_id = parts.id
    LEFT JOIN held ON held.part_id = parts.id
    LEFT JOIN ordered ON ordered.part_id = parts.id
    LEFT JOIN used ON used.part_id = parts.id
    ORDER BY parts.number
  \`).all(now, now - 90 * DAY);
`
  },
  {
    file: "server.js",
    why: "usability: open requests first (oldest first, so the ones near their deadline lead), closed ones after",
    find: "    ORDER BY CASE requests.priority WHEN 'AOG' THEN 0 WHEN 'Urgent' THEN 1 ELSE 2 END, requests.opened_at DESC LIMIT 300\n",
    replace: "    ORDER BY CASE WHEN requests.status IN ('Submitted', 'Approved') THEN 0 ELSE 1 END,\n      CASE requests.priority WHEN 'AOG' THEN 0 WHEN 'Urgent' THEN 1 ELSE 2 END,\n      CASE WHEN requests.status IN ('Submitted', 'Approved') THEN requests.opened_at END,\n      requests.opened_at DESC LIMIT 300\n"
  },
  {
    file: "server.js",
    why: "speed: the dashboard reuses one stock calculation instead of two",
    find: "function reorderList() {\n  return partRows().map((part) => {\n",
    replace: "function reorderList(rows = partRows()) {\n  return rows.map((part) => {\n"
  },
  {
    file: "server.js",
    why: "speed: the dashboard counts open requests in SQL instead of loading every request ever made",
    find: '  const rows = db.prepare("SELECT * FROM requests").all().map(present);\n  const open = rows.filter((row) => row.status === "Submitted" || row.status === "Approved");\n',
    replace: '  const rows = db.prepare("SELECT id, priority, status, opened_at FROM requests WHERE status IN (\'Submitted\', \'Approved\')").all().map(present);\n  const open = rows;\n  const issuedTotal = db.prepare("SELECT COUNT(*) AS total FROM requests WHERE status = \'Issued\'").get().total;\n'
  },
  {
    file: "server.js",
    why: "speed: issued count from SQL",
    find: '    issued: rows.filter((row) => row.status === "Issued").length,\n',
    replace: "    issued: issuedTotal,\n"
  },
  {
    file: "server.js",
    why: "speed: reuse the stock rows",
    find: "    reorder: reorderList().length,\n",
    replace: "    reorder: reorderList(parts).length,\n"
  },
  {
    file: "server.js",
    why: "speed: purchase order list keeps every open order and the latest closed ones",
    find: "    FROM purchase_orders JOIN parts ON parts.id = part_id ORDER BY status = 'Closed', expected_at`).all();\n",
    replace: "    FROM purchase_orders JOIN parts ON parts.id = part_id\n    ORDER BY status = 'Closed', CASE WHEN status = 'Closed' THEN -received_at ELSE expected_at END LIMIT 1000`).all();\n"
  },
  {
    file: "server.js",
    why: "fix: ids like 0x10 or 1e3 were read as numbers",
    find: "  const number = Number(value);\n  return Number.isInteger(number) && number > 0 && number <= 1000000 ? number : null;\n",
    add_before: "  if (typeof value === \"string\" && !/^\\s*\\d+\\s*$/.test(value)) {\n    return null;\n  }\n"
  },
  {
    file: "server.js",
    why: "fix: a cycle count of true or an empty text was read as 1 or 0",
    find: "  const counted = Number(req.body?.counted);\n",
    replace: "  const rawCount = req.body?.counted;\n  const counted = typeof rawCount === \"number\" || (typeof rawCount === \"string\" && /^\\s*\\d+\\s*$/.test(rawCount)) ? Number(rawCount) : NaN;\n"
  },
  {
    file: "server.js",
    why: "security: stricter browser policy",
    find: "    res.set(\"Content-Security-Policy\", \"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'\");\n",
    replace: "    res.set(\"Content-Security-Policy\", \"default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'\");\n"
  },
  {
    file: "server.js",
    why: "security: the page never needs camera, microphone or location",
    find: '  res.set("Referrer-Policy", "no-referrer");\n',
    add: '  res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");\n'
  },
  {
    file: "server.js",
    why: "security: sign ins, failed sign ins and lockouts go into the audit trail",
    find: "  const session = login(username, password);\n",
    add: "  try {\n    db.prepare(\"INSERT INTO audit_log (actor, action, ip, at) VALUES (?, ?, ?, ?)\").run(username, session?.locked ? \"LOGIN LOCKED\" : session ? \"LOGIN\" : \"LOGIN FAILED\", req.ip || \"-\", Date.now());\n  } catch (error) {\n    console.error(\"Audit failed\", error.message);\n  }\n"
  },
  {
    file: "server.js",
    why: "security: many addresses could empty the whole per-address limit table at once",
    find: "    if (loginHits.size > 5000) {\n      loginHits.clear();\n    }\n",
    replace: "    if (loginHits.size > 5000) {\n      for (const [address, entry] of loginHits) {\n        if (entry.reset < now) {\n          loginHits.delete(address);\n        }\n      }\n    }\n"
  },
  {
    file: "auth.js",
    why: "security: 5000 made-up user names could clear every lockout, including a locked admin",
    find: "  if (failures.size > 5000) {\n    failures.clear();\n  }\n",
    replace: "  if (failures.size > 5000) {\n    const now = Date.now();\n    for (const [name, entry] of failures) {\n      if (entry.until < now) {\n        failures.delete(name);\n      }\n    }\n  }\n"
  },
  {
    file: "server.js",
    why: "show free alternates when approval fails for lack of stock",
    find: '      return res.status(409).json({ error: "Only " + Math.max(0, free) + " free at " + item.station + ". " + otherStations(item.part_id, item.station) });\n',
    replace: '      return res.status(409).json({ error: "Only " + Math.max(0, free) + " free at " + item.station + ". " + otherStations(item.part_id, item.station) + features.alternatesNote(item.part_id, item.station) });\n'
  },
  {
    file: "server.js",
    why: "fix: a hold could overwrite a suspect lot or a scrapped lot. Holding another station's lot stays allowed for safety.",
    find: "  db.prepare(\"UPDATE lots SET status = 'Quarantine', hold_reason = ? WHERE id = ?\").run(reason, lot.id);\n",
    add_before: '  if (lot.status !== "Available") {\n    return res.status(409).json({ error: "Only available lots can be held" });\n  }\n'
  },
  {
    file: "server.js",
    why: "fix: a supervisor could release another station's lot, any lot that was not on hold, or a lot under a suspect report",
    find: "  db.prepare(\"UPDATE lots SET status = 'Available', hold_reason = NULL WHERE id = ?\").run(lot.id);\n",
    add_before: '  if (!inStation(req, lot.station)) {\n    return res.status(403).json({ error: "This lot belongs to station " + lot.station });\n  }\n  if (lot.status !== "Quarantine") {\n    return res.status(409).json({ error: "Only lots on hold can be released" });\n  }\n  if (features.openSuspect(lot.part_id, lot.lot_number)) {\n    return res.status(409).json({ error: "This lot has an open suspect report. Close the report first." });\n  }\n'
  },
  {
    file: "server.js",
    why: "register the feature routes before the /api 404 handler",
    find: 'app.use("/api", (req, res) => {\n',
    add_before: "features.install(app, { transaction, positiveInteger, text, stations, availableAt, inStation, moveStock, record });\n\n"
  },
  // ----- public/app.js -----
  {
    file: "public/app.js",
    why: "fix: the Release button showed for other stations' lots, which the server refuses",
    find: '    if (session.role === "supervisor" && lot.status === "Quarantine") {\n',
    replace: '    if (session.role === "supervisor" && lot.status === "Quarantine" && lot.station === session.station) {\n'
  },
  {
    file: "public/app.js",
    why: "speed: typing in a search box reloaded every screen on each key; now it waits for a short pause",
    find: '["search", "filterStatus", "filterPriority", "lotSearch"].forEach((id) => {\n  $(id).addEventListener("input", () => run(async () => {}));\n});\n',
    replace: 'let searchTimer = null;\n["search", "filterStatus", "filterPriority", "lotSearch"].forEach((id) => {\n  $(id).addEventListener("input", () => {\n    clearTimeout(searchTimer);\n    searchTimer = setTimeout(() => run(async () => {}), id.startsWith("filter") ? 0 : 300);\n  });\n});\n'
  },
  {
    file: "public/app.js",
    why: "speed: copy the long part list into the opening stock form only when it changed",
    find: '  $("olPart").innerHTML = $("part").innerHTML;\n',
    replace: '  if ($("olPart").dataset.key !== $("part").dataset.key) {\n    $("olPart").innerHTML = $("part").innerHTML;\n    $("olPart").dataset.key = $("part").dataset.key || "";\n  }\n'
  },
  {
    file: "public/index.html",
    why: "inventory search for large catalogues",
    find: '      <h2>Inventory</h2>\n',
    add: '      <div class="add"><input id="invSearch" placeholder="Search part number, description or supplier" autocomplete="off"></div>\n      <p id="invNote" class="training" hidden></p>\n'
  },
  {
    file: "public/app.js",
    why: "fix: a failed sign out left the page signed in with no message",
    find: '$("logout").addEventListener("click", async () => {\n  await api("/api/logout", { method: "POST" });\n  location.reload();\n});\n',
    replace: '$("logout").addEventListener("click", async () => {\n  try {\n    await api("/api/logout", { method: "POST" });\n  } catch (error) {\n    console.error(error);\n  }\n  location.reload();\n});\n'
  },
  {
    file: "public/app.js",
    why: "fix: a non JSON reply (for example a proxy error page) showed a confusing parser error",
    find: "  const data = await response.json();\n",
    replace: '  const data = await response.json().catch(() => ({ error: response.status === 413 ? "The file is too large" : "Something went wrong" }));\n'
  },
  // ----- public/index.html -----
  {
    file: "public/index.html",
    why: "feature styles",
    find: '  <link rel="stylesheet" href="style.css">\n',
    add: '  <link rel="stylesheet" href="features.css">\n'
  },
  {
    file: "public/index.html",
    why: "new tiles",
    find: '      <div><span>Stock value SAR</span><b id="stockValue">0</b></div>\n',
    add: '      <div><span>Units in repair</span><b id="inRepair">0</b></div>\n      <div><span>Suspect lots</span><b id="suspectOpen">0</b></div>\n'
  },
  {
    file: "public/index.html",
    why: "new tabs",
    find: '      <button type="button" data-view="viewAdmin" id="adminTab" hidden>Admin</button>\n',
    add_before: '      <button type="button" data-view="viewRotables">Rotables and repair</button>\n      <button type="button" data-view="viewSuspect">Suspect parts</button>\n      <button type="button" data-view="viewImport" id="importTab" hidden>Import</button>\n'
  },
  {
    file: "public/index.html",
    why: "usability: each person sees the requests that need their action first",
    find: '      <button id="export" type="button">Export CSV</button>\n',
    add_before: '      <select id="filterScope" aria-label="Show">\n        <option value="action">Needs my action</option>\n        <option value="mine">My requests</option>\n        <option value="station">My station</option>\n        <option value="overdue">Overdue</option>\n        <option value="all">All requests</option>\n      </select>\n'
  },
  {
    file: "public/index.html",
    why: "usability: station is chosen from a list, not typed (typos made users unusable)",
    find: '        <input id="nuStation" placeholder="Station" autocomplete="off">\n',
    replace: '        <select id="nuStation" aria-label="Station"><option>RUH</option><option>JED</option><option>DMM</option><option value="ALL">ALL (admin)</option></select>\n'
  },
  {
    file: "public/index.html",
    why: "usability: station is chosen from a list for opening stock",
    find: '        <input id="olStation" placeholder="Station" autocomplete="off">\n',
    replace: '        <select id="olStation" aria-label="Station"><option>RUH</option><option>JED</option><option>DMM</option></select>\n'
  },
  {
    file: "public/index.html",
    why: "security: temporary passwords are typed into a hidden field instead of a visible prompt",
    find: '      <div class="scroll"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Station</th><th>Status</th><th></th></tr></thead><tbody id="userRows"></tbody></table></div>\n',
    add_before: '      <form id="resetForm" class="add" hidden>\n        <strong id="resetTitle"></strong>\n        <input id="resetPassword" type="password" placeholder="Temporary password, 12 or more characters" autocomplete="new-password">\n        <button type="submit">Set password</button>\n        <button id="resetCancel" type="button" class="quiet">Cancel</button>\n      </form>\n'
  },
  {
    file: "public/index.html",
    why: "usability: questions shown in the page instead of browser pop-ups that Chrome can block",
    find: "  </main>\n",
    add: '  <dialog id="ask" aria-labelledby="askText">\n    <form id="askForm">\n      <p id="askText"></p>\n      <input id="askInput" autocomplete="off" aria-label="Answer">\n      <select id="askSelect" aria-label="Choice"></select>\n      <div class="ask-buttons">\n        <button id="askCancel" type="button" class="quiet">Cancel</button>\n        <button id="askOk" type="submit">OK</button>\n      </div>\n    </form>\n  </dialog>\n'
  },
  {
    file: "public/index.html",
    why: "maintenance tab next to requests",
    find: '      <button type="button" data-view="viewInventory">Inventory</button>\n',
    add_before: '      <button type="button" data-view="viewMaint">Maintenance</button>\n'
  },
  {
    file: "public/index.html",
    why: "maintenance section",
    find: '    <section id="viewAdmin" class="view" hidden>\n',
    add_before: fs.readFileSync(path.join(here, "public", "maintenance.html"), "utf8")
  },
  {
    file: "public/index.html",
    why: "alternate hint under the new request form",
    find: '      <button type="submit">Submit request</button>\n    </form>\n',
    add: '    <p id="altHint" class="alt-hint" hidden></p>\n'
  },
  {
    file: "public/index.html",
    why: "alternates panel for supervisors",
    find: '    <section id="history" class="card" hidden>\n',
    add_before: '    <section id="altBox" class="card wide" hidden>\n      <h2 id="altTitle"></h2>\n      <div class="scroll"><table><thead><tr><th>Part</th><th>Description</th><th>Free here</th><th>Other stations</th><th>Approval reference</th><th></th></tr></thead><tbody id="altRows"></tbody></table></div>\n      <button id="altClose" type="button">Close</button>\n    </section>\n'
  },
  {
    file: "public/index.html",
    why: "inventory columns",
    find: "<th>Next expiry</th><th>Supplier</th></tr></thead>\n          <tbody id=\"parts\"></tbody>",
    replace: "<th>Next expiry</th><th>Supplier</th><th>Alternates</th><th>In repair</th></tr></thead>\n          <tbody id=\"parts\"></tbody>"
  },
  {
    file: "public/index.html",
    why: "new sections",
    find: '    <section id="viewAdmin" class="view" hidden>\n',
    add_before: fs.readFileSync(path.join(here, "public", "sections.html"), "utf8")
  },
  {
    file: "public/index.html",
    why: "alternates management for the admin",
    find: '      <h2>Opening stock</h2>\n',
    add_before: '      <h2>Alternate part numbers</h2>\n      <form id="newAlternate" class="add">\n        <select id="naPart" aria-label="Part"></select>\n        <select id="naAlternate" aria-label="Alternate part"></select>\n        <label class="show"><input id="naTwoWay" type="checkbox" checked> Both ways</label>\n        <input id="naNote" placeholder="Approval reference (IPC, SB)" autocomplete="off">\n        <button type="submit">Link parts</button>\n      </form>\n      <div class="scroll"><table><thead><tr><th>Part</th><th>Can use</th><th>Both ways</th><th>Approval reference</th><th>Added by</th><th></th></tr></thead><tbody id="alternateRows"></tbody></table></div>\n'
  },
  {
    file: "public/index.html",
    why: "scripts",
    find: '  <script src="i18n.js"></script>\n  <script src="app.js"></script>\n',
    replace: '  <script src="i18n-extra.js"></script>\n  <script src="i18n.js"></script>\n  <script src="app.js"></script>\n  <script src="features.js"></script>\n  <script src="maintenance.js"></script>\n  <script src="usability.js"></script>\n'
  },
  // ----- public/i18n.js -----
  {
    file: "public/i18n.js",
    why: "extra translations",
    find: "  const AR = {\n",
    replace: "  const AR = {\n    ...(window.PD_AR_EXTRA || {}),\n"
  },
  {
    file: "public/i18n.js",
    why: "extra translation patterns, checked before the general ones",
    find: "  const PATTERNS = [\n",
    replace: "  const PATTERNS = [\n    ...(window.PD_PATTERNS_EXTRA || []),\n"
  },
  {
    file: "public/i18n.js",
    why: "translate confirmation questions too",
    find: "  window.alert = m => nativeAlert(lang === 'ar' ? toAr(m) : m);\n",
    add: "  const nativeConfirm = window.confirm.bind(window);\n  window.confirm = m => nativeConfirm(lang === 'ar' ? toAr(m) : m);\n"
  },
  // ----- README.md -----
  {
    file: "README.md",
    why: "document the features",
    find: "## Operations\n",
    add_before: fs.readFileSync(path.join(here, "README-features.md"), "utf8")
  }
];

function count(haystack, needle) {
  let total = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
    total++;
  }
  return total;
}

module.exports = function applyProduct(rel) {
  const cache = new Map();
  const read = (file) => {
    if (!cache.has(file)) {
      cache.set(file, fs.readFileSync(path.join(rel, file), "utf8"));
    }
    return cache.get(file);
  };
  for (const patch of patches) {
    const source = read(patch.file);
    const found = count(source, patch.find);
    if (found !== 1) {
      throw new Error("Product patch \"" + patch.why + "\" matched " + found + " times in " + patch.file);
    }
    let next;
    if (patch.replace !== undefined) {
      next = source.replace(patch.find, () => patch.replace);
    } else if (patch.add !== undefined) {
      next = source.replace(patch.find, () => patch.find + patch.add);
    } else {
      next = source.replace(patch.find, () => patch.add_before + patch.find);
    }
    cache.set(patch.file, next);
  }
  for (const [file, content] of cache) {
    fs.writeFileSync(path.join(rel, file), content);
  }
  const copies = {
    "features.js": "features.js",
    "sheet-reader.js": "sheet-reader.js",
    "maintenance.js": "maintenance.js",
    "public/maintenance.js": "public/maintenance.js",
    "public/usability.js": "public/usability.js",
    "tests/maintenance.test.js": "tests/maintenance.test.js",
    "tests/maintenance-ui.js": "tests/maintenance-ui.js",
    "tests/usability-ui.js": "tests/usability-ui.js",
    "tests/screens.js": "tests/screens.js",
    "public/features.js": "public/features.js",
    "public/features.css": "public/features.css",
    "public/i18n-extra.js": "public/i18n-extra.js",
    "tests/features.test.js": "tests/features.test.js",
    "tests/features-ui.js": "tests/features-ui.js"
  };
  for (const [from, to] of Object.entries(copies)) {
    fs.copyFileSync(path.join(here, from), path.join(rel, to));
  }
  return patches.length;
};
