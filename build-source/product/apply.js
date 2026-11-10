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
    replace: '  <script src="i18n-extra.js"></script>\n  <script src="i18n.js"></script>\n  <script src="app.js"></script>\n  <script src="features.js"></script>\n'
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
