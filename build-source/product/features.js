// Parts Desk product features that are not part of the typing lessons:
// alternate part numbers, suspect lots, rotable repair loop and spreadsheet import.
// server.js calls install() once, after its own routes and before the /api 404 handler.
const { db } = require("./db");
const { requireUser, requireRole } = require("./auth");
const { readSheet } = require("./sheet-reader");

const DAY = 24 * 3600000;

db.exec(`
  CREATE TABLE IF NOT EXISTS part_alternates (
    part_id INTEGER NOT NULL REFERENCES parts(id),
    alternate_id INTEGER NOT NULL REFERENCES parts(id),
    two_way INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL,
    added_by TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (part_id, alternate_id),
    CHECK (part_id <> alternate_id)
  );
  CREATE TABLE IF NOT EXISTS suspect_reports (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    lot_number TEXT NOT NULL,
    reason TEXT NOT NULL,
    quantity_held INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    raised_by TEXT NOT NULL,
    raised_at INTEGER NOT NULL,
    closed_by TEXT,
    closed_at INTEGER,
    outcome_note TEXT
  );
  CREATE TABLE IF NOT EXISTS units (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    serial TEXT NOT NULL,
    station TEXT NOT NULL,
    status TEXT NOT NULL,
    removed_from TEXT NOT NULL,
    work_order TEXT NOT NULL,
    removal_reason TEXT NOT NULL,
    removed_by TEXT NOT NULL,
    removed_at INTEGER NOT NULL,
    lot_id INTEGER REFERENCES lots(id),
    UNIQUE (part_id, serial)
  );
  CREATE TABLE IF NOT EXISTS repair_orders (
    id INTEGER PRIMARY KEY,
    unit_id INTEGER NOT NULL REFERENCES units(id),
    vendor TEXT NOT NULL,
    quote INTEGER NOT NULL,
    note TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    sent_by TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    expected_at INTEGER NOT NULL,
    closed_by TEXT,
    closed_at INTEGER,
    certificate TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_alternates_alt ON part_alternates(alternate_id);
  CREATE INDEX IF NOT EXISTS idx_lots_number ON lots(part_id, lot_number);
  CREATE INDEX IF NOT EXISTS idx_units_status ON units(status);
  CREATE INDEX IF NOT EXISTS idx_repairs_unit ON repair_orders(unit_id, status);
`);

const roNumber = (id) => "RO-" + (51000 + id);

// Parts that may be fitted instead of partId. A row (A, B) means B may replace A;
// two_way = 1 also lets A replace B.
function alternatesOf(partId) {
  return db.prepare(`
    SELECT parts.id, parts.number, parts.name, alt.two_way, alt.note, 'replaces' AS direction
      FROM part_alternates alt JOIN parts ON parts.id = alt.alternate_id WHERE alt.part_id = ?
    UNION ALL
    SELECT parts.id, parts.number, parts.name, alt.two_way, alt.note, 'two-way' AS direction
      FROM part_alternates alt JOIN parts ON parts.id = alt.part_id WHERE alt.alternate_id = ? AND alt.two_way = 1
    ORDER BY number
  `).all(partId, partId);
}

let core = null;

function alternatesNote(partId, station) {
  if (!core) {
    return "";
  }
  const free = alternatesOf(partId)
    .map((alt) => ({ number: alt.number, free: core.availableAt(alt.id, station) }))
    .filter((alt) => alt.free > 0);
  return free.length ? ". Alternates free at " + station + " - " + free.map((alt) => alt.number + ": " + alt.free).join(", ") : "";
}

function install(app, given) {
  core = given;
  const { transaction, positiveInteger, text, stations, availableAt, inStation, moveStock, record } = given;
  const admin = requireRole("admin");
  const part = (id) => db.prepare("SELECT * FROM parts WHERE id = ?").get(positiveInteger(id) ?? 0);

  // ---------- Alternate part numbers ----------
  app.get("/api/alternates", requireUser, (req, res) => {
    res.json(db.prepare(`SELECT alt.part_id, a.number AS part_number, alt.alternate_id, b.number AS alternate_number,
      alt.two_way, alt.note, alt.added_by, alt.added_at
      FROM part_alternates alt JOIN parts a ON a.id = alt.part_id JOIN parts b ON b.id = alt.alternate_id
      ORDER BY a.number, b.number`).all());
  });

  app.get("/api/parts/:id/alternates", requireUser, (req, res) => {
    const found = part(req.params.id);
    if (!found) {
      return res.status(404).json({ error: "Part not found" });
    }
    const station = stations.includes(req.query.station) ? req.query.station : (stations.includes(req.user.station) ? req.user.station : stations[0]);
    const freeAll = (id) => Object.fromEntries(stations.map((name) => [name, Math.max(0, availableAt(id, name))]));
    res.json({
      part: { id: found.id, number: found.number, free: Math.max(0, availableAt(found.id, station)), freeAll: freeAll(found.id) },
      station,
      alternates: alternatesOf(found.id).map((alt) => ({ ...alt, free: Math.max(0, availableAt(alt.id, station)), freeAll: freeAll(alt.id) }))
    });
  });

  function addAlternate(partId, alternateId, twoWay, note, actor) {
    db.prepare("INSERT INTO part_alternates (part_id, alternate_id, two_way, note, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(partId, alternateId, twoWay ? 1 : 0, note, actor, Date.now());
  }

  function alternateProblem(partId, alternateId) {
    if (!partId || !alternateId || partId === alternateId) {
      return "Choose two different parts";
    }
    if (db.prepare("SELECT 1 FROM part_alternates WHERE (part_id = ? AND alternate_id = ?) OR (part_id = ? AND alternate_id = ?)").get(partId, alternateId, alternateId, partId)) {
      return "These parts are already linked";
    }
    return null;
  }

  app.post("/api/admin/alternates", requireUser, admin, (req, res) => {
    const partId = positiveInteger(req.body?.partId);
    const alternateId = positiveInteger(req.body?.alternateId);
    const note = text(req.body?.note, 200);
    if (!part(partId) || !part(alternateId)) {
      return res.status(400).json({ error: "Choose two different parts" });
    }
    if (!note) {
      return res.status(400).json({ error: "Write the approval reference, for example the IPC or service bulletin" });
    }
    const problem = alternateProblem(partId, alternateId);
    if (problem) {
      return res.status(problem.startsWith("These") ? 409 : 400).json({ error: problem });
    }
    addAlternate(partId, alternateId, req.body?.twoWay !== false, note, req.user.fullName);
    res.status(201).json({ ok: true });
  });

  app.post("/api/admin/alternates/remove", requireUser, admin, (req, res) => {
    const partId = positiveInteger(req.body?.partId);
    const alternateId = positiveInteger(req.body?.alternateId);
    const result = db.prepare("DELETE FROM part_alternates WHERE part_id = ? AND alternate_id = ?").run(partId ?? 0, alternateId ?? 0);
    if (result.changes === 0) {
      return res.status(404).json({ error: "Link not found" });
    }
    res.json({ ok: true });
  });

  app.post("/api/requests/:id/substitute", requireUser, requireRole("supervisor"), (req, res) => {
    const item = db.prepare("SELECT * FROM requests WHERE id = ?").get(positiveInteger(req.params.id) ?? 0);
    const alternateId = positiveInteger(req.body?.alternateId);
    const reason = text(req.body?.reason, 200);
    if (!item) {
      return res.status(404).json({ error: "Request not found" });
    }
    if (item.status !== "Submitted") {
      return res.status(409).json({ error: "Only submitted requests can change part" });
    }
    if (item.requested_by === req.user.username) {
      return res.status(403).json({ error: "You cannot process your own request" });
    }
    const alternate = alternatesOf(item.part_id).find((alt) => alt.id === alternateId);
    if (!alternate) {
      return res.status(400).json({ error: "That part is not an approved alternate" });
    }
    if (!reason) {
      return res.status(400).json({ error: "A reason is required" });
    }
    const free = availableAt(alternate.id, item.station);
    if (free < item.quantity) {
      return res.status(409).json({ error: "Only " + Math.max(0, free) + " of the alternate free at " + item.station });
    }
    const original = part(item.part_id);
    transaction(() => {
      db.prepare("UPDATE requests SET part_id = ? WHERE id = ?").run(alternate.id, item.id);
      record(item.id, "Part changed from " + original.number + " to " + alternate.number + ": " + reason, req.user.fullName);
    });
    res.json({ partId: alternate.id, number: alternate.number });
  });

  // ---------- Suspect lots ----------
  const lotsOf = (partId, lotNumber) => db.prepare("SELECT * FROM lots WHERE part_id = ? AND lot_number = ?").all(partId, lotNumber);

  function affected(partId, lotNumber) {
    return db.prepare(`SELECT requests.aircraft, requests.work_order, requests.station, issues.quantity, issues.at
      FROM issues JOIN lots ON lots.id = issues.lot_id JOIN requests ON requests.id = issues.request_id
      WHERE lots.part_id = ? AND lots.lot_number = ? ORDER BY issues.at DESC`).all(partId, lotNumber);
  }

  app.post("/api/lots/:id/suspect", requireUser, requireRole("supervisor", "storekeeper"), (req, res) => {
    const lot = db.prepare("SELECT * FROM lots WHERE id = ?").get(positiveInteger(req.params.id) ?? 0);
    const reason = text(req.body?.reason, 300);
    if (!lot) {
      return res.status(404).json({ error: "Lot not found" });
    }
    if (!reason) {
      return res.status(400).json({ error: "A reason is required" });
    }
    if (db.prepare("SELECT 1 FROM suspect_reports WHERE part_id = ? AND lot_number = ? AND status = 'Open'").get(lot.part_id, lot.lot_number)) {
      return res.status(409).json({ error: "This lot already has an open suspect report" });
    }
    // Every station's copy of the lot is held. Lots already in quarantine keep that status,
    // and the core release route refuses them while this report is open.
    const held = transaction(() => {
      const lots = lotsOf(lot.part_id, lot.lot_number).filter((row) => row.status !== "Scrapped");
      for (const row of lots.filter((row) => row.status === "Available")) {
        db.prepare("UPDATE lots SET status = 'Suspect', hold_reason = ? WHERE id = ?").run("SUSPECT: " + reason, row.id);
      }
      const quantity = lots.reduce((sum, row) => sum + row.quantity, 0);
      const done = db.prepare("INSERT INTO suspect_reports (part_id, lot_number, reason, quantity_held, raised_by, raised_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(lot.part_id, lot.lot_number, reason, quantity, req.user.fullName, Date.now());
      return { id: Number(done.lastInsertRowid), quantity, stations: [...new Set(lots.map((row) => row.station))] };
    });
    res.status(201).json({ ...held, aircraft: affected(lot.part_id, lot.lot_number) });
  });

  app.get("/api/suspect", requireUser, (req, res) => {
    const rows = db.prepare(`SELECT suspect_reports.*, parts.number, parts.name FROM suspect_reports JOIN parts ON parts.id = part_id
      ORDER BY status = 'Open' DESC, raised_at DESC LIMIT 200`).all();
    res.json(rows.map((row) => ({ ...row, aircraft: affected(row.part_id, row.lot_number) })));
  });

  app.post("/api/suspect/:id/close", requireUser, requireRole("supervisor", "admin"), (req, res) => {
    const report = db.prepare("SELECT * FROM suspect_reports WHERE id = ?").get(positiveInteger(req.params.id) ?? 0);
    const outcome = req.body?.outcome;
    const note = text(req.body?.note, 300);
    if (!report) {
      return res.status(404).json({ error: "Report not found" });
    }
    if (report.status !== "Open") {
      return res.status(409).json({ error: "This report is already closed" });
    }
    if (outcome !== "Cleared" && outcome !== "Scrapped") {
      return res.status(400).json({ error: "Choose cleared or scrapped" });
    }
    if (!note) {
      return res.status(400).json({ error: "Write the finding, for example the inspection or supplier reply" });
    }
    transaction(() => {
      const lots = lotsOf(report.part_id, report.lot_number)
        .filter((row) => outcome === "Cleared" ? row.status === "Suspect" : row.status !== "Scrapped");
      for (const lot of lots) {
        if (outcome === "Cleared") {
          db.prepare("UPDATE lots SET status = 'Available', hold_reason = NULL WHERE id = ?").run(lot.id);
        } else {
          db.prepare("UPDATE lots SET status = 'Scrapped', hold_reason = ?, quantity = 0 WHERE id = ?").run("SCRAPPED: " + note, lot.id);
          if (lot.quantity > 0) {
            moveStock(lot.part_id, -lot.quantity, "SCRAP SUSPECT / " + lot.lot_number + " / " + lot.station, req.user.fullName);
          }
        }
      }
      db.prepare("UPDATE suspect_reports SET status = ?, closed_by = ?, closed_at = ?, outcome_note = ? WHERE id = ?")
        .run(outcome, req.user.fullName, Date.now(), note, report.id);
    });
    res.json({ status: outcome });
  });

  // ---------- Rotables and repair orders ----------
  const findUnit = (id) => db.prepare("SELECT * FROM units WHERE id = ?").get(positiveInteger(id) ?? 0);
  const openRepair = (unitId) => db.prepare("SELECT * FROM repair_orders WHERE unit_id = ? AND status = 'Open'").get(unitId);

  app.get("/api/units", requireUser, (req, res) => {
    const rows = db.prepare(`SELECT units.*, parts.number, parts.name, parts.unit_cost,
        ro.id AS repair_id, ro.vendor, ro.quote, ro.sent_at, ro.expected_at
      FROM units JOIN parts ON parts.id = units.part_id
      LEFT JOIN repair_orders ro ON ro.unit_id = units.id AND ro.status = 'Open'
      ORDER BY CASE units.status WHEN 'Unserviceable' THEN 0 WHEN 'In repair' THEN 1 ELSE 2 END, units.removed_at DESC LIMIT 300`).all();
    const now = Date.now();
    res.json(rows.map((row) => ({ ...row, repair: row.repair_id ? roNumber(row.repair_id) : null, late: row.status === "In repair" && row.expected_at < now })));
  });

  app.post("/api/units/remove", requireUser, requireRole("storekeeper"), (req, res) => {
    const partId = positiveInteger(req.body?.partId);
    const serial = text(req.body?.serial, 24).toUpperCase();
    const aircraft = text(req.body?.aircraft, 20);
    const workOrder = text(req.body?.workOrder, 30);
    const reason = text(req.body?.reason, 200);
    if (!part(partId) || !serial || !aircraft || !workOrder || !reason) {
      return res.status(400).json({ error: "Part, serial number, aircraft, work order and reason are required" });
    }
    if (!stations.includes(req.user.station)) {
      return res.status(403).json({ error: "Removals must come from a station account" });
    }
    const existing = db.prepare("SELECT * FROM units WHERE part_id = ? AND serial = ?").get(partId, serial);
    if (existing && (existing.status === "Unserviceable" || existing.status === "In repair")) {
      return res.status(409).json({ error: "This serial number is already waiting for repair" });
    }
    if (existing && existing.status === "Scrapped") {
      return res.status(409).json({ error: "This serial number was scrapped" });
    }
    const now = Date.now();
    const values = [req.user.station, aircraft, workOrder, reason, req.user.fullName, now];
    const id = transaction(() => {
      if (existing) {
        db.prepare(`UPDATE units SET status = 'Unserviceable', station = ?, removed_from = ?, work_order = ?, removal_reason = ?, removed_by = ?, removed_at = ?, lot_id = NULL WHERE id = ?`)
          .run(...values, existing.id);
        return existing.id;
      }
      const done = db.prepare(`INSERT INTO units (part_id, serial, status, station, removed_from, work_order, removal_reason, removed_by, removed_at)
        VALUES (?, ?, 'Unserviceable', ?, ?, ?, ?, ?, ?)`).run(partId, serial, ...values);
      return Number(done.lastInsertRowid);
    });
    res.status(201).json({ id });
  });

  app.post("/api/units/:id/send", requireUser, requireRole("supervisor"), (req, res) => {
    const unit = findUnit(req.params.id);
    const vendor = text(req.body?.vendor, 80);
    const days = positiveInteger(req.body?.days);
    const quote = req.body?.quote === undefined || req.body?.quote === "" ? 0 : Number(req.body.quote);
    const note = text(req.body?.note, 200);
    if (!unit) {
      return res.status(404).json({ error: "Unit not found" });
    }
    if (unit.status !== "Unserviceable") {
      return res.status(409).json({ error: "Only unserviceable units can be sent for repair" });
    }
    if (!vendor || !days || days > 365 || !Number.isInteger(quote) || quote < 0 || quote > 100000000) {
      return res.status(400).json({ error: "Check the repair shop, days and quote" });
    }
    const now = Date.now();
    const id = transaction(() => {
      const done = db.prepare("INSERT INTO repair_orders (unit_id, vendor, quote, note, sent_by, sent_at, expected_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(unit.id, vendor, quote, note, req.user.fullName, now, now + days * DAY);
      db.prepare("UPDATE units SET status = 'In repair' WHERE id = ?").run(unit.id);
      return Number(done.lastInsertRowid);
    });
    res.status(201).json({ repair: roNumber(id) });
  });

  app.post("/api/units/:id/return", requireUser, requireRole("storekeeper"), (req, res) => {
    const unit = findUnit(req.params.id);
    const certificate = text(req.body?.certificate, 60);
    const bin = text(req.body?.bin, 20);
    if (!unit) {
      return res.status(404).json({ error: "Unit not found" });
    }
    const order = openRepair(unit.id);
    if (unit.status !== "In repair" || !order) {
      return res.status(409).json({ error: "This unit is not at a repair shop" });
    }
    if (!inStation(req, unit.station)) {
      return res.status(403).json({ error: "This unit belongs to station " + unit.station });
    }
    if (!certificate || !bin) {
      return res.status(400).json({ error: "The release certificate and bin are required" });
    }
    const now = Date.now();
    const lotNumber = "SN-" + unit.serial;
    transaction(() => {
      const lot = db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)")
        .run(unit.part_id, lotNumber, certificate, unit.station, bin, now);
      db.prepare("UPDATE units SET status = 'Serviceable', lot_id = ? WHERE id = ?").run(Number(lot.lastInsertRowid), unit.id);
      db.prepare("UPDATE repair_orders SET status = 'Returned', closed_by = ?, closed_at = ?, certificate = ? WHERE id = ?").run(req.user.fullName, now, certificate, order.id);
      moveStock(unit.part_id, 1, roNumber(order.id) + " / " + lotNumber, req.user.fullName);
    });
    res.json({ lot: lotNumber });
  });

  app.post("/api/units/:id/scrap", requireUser, requireRole("supervisor"), (req, res) => {
    const unit = findUnit(req.params.id);
    const note = text(req.body?.note, 200);
    if (!unit) {
      return res.status(404).json({ error: "Unit not found" });
    }
    if (unit.status !== "Unserviceable" && unit.status !== "In repair") {
      return res.status(409).json({ error: "Only units waiting for repair can be scrapped" });
    }
    if (!note) {
      return res.status(400).json({ error: "A reason is required" });
    }
    const now = Date.now();
    transaction(() => {
      db.prepare("UPDATE units SET status = 'Scrapped', removal_reason = removal_reason || ? WHERE id = ?").run(" | SCRAPPED: " + note, unit.id);
      db.prepare("UPDATE repair_orders SET status = 'Scrapped', closed_by = ?, closed_at = ? WHERE unit_id = ? AND status = 'Open'").run(req.user.fullName, now, unit.id);
    });
    res.json({ status: "Scrapped" });
  });

  // One small call the page uses to decorate the core screens.
  app.get("/api/features/summary", requireUser, (req, res) => {
    const now = Date.now();
    const alternates = {};
    for (const row of db.prepare("SELECT part_id, alternate_id, two_way FROM part_alternates").all()) {
      alternates[row.part_id] = (alternates[row.part_id] || 0) + 1;
      if (row.two_way) {
        alternates[row.alternate_id] = (alternates[row.alternate_id] || 0) + 1;
      }
    }
    const inRepair = {};
    for (const row of db.prepare("SELECT part_id, COUNT(*) AS total FROM units WHERE status IN ('Unserviceable', 'In repair') GROUP BY part_id").all()) {
      inRepair[row.part_id] = row.total;
    }
    const repairs = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(expected_at < ?), 0) AS late FROM units
      JOIN repair_orders ro ON ro.unit_id = units.id AND ro.status = 'Open' WHERE units.status = 'In repair'`).get(now);
    // Free stock at the signed-in person's own station, so the part list does not
    // promise stock that is really at another station.
    const station = stations.includes(req.user.station) ? req.user.station : null;
    const stationFree = {};
    if (station) {
      for (const row of db.prepare("SELECT part_id, SUM(quantity) AS total FROM lots WHERE station = ? AND status = 'Available' AND (expires_at IS NULL OR expires_at > ?) GROUP BY part_id").all(station, now)) {
        stationFree[row.part_id] = row.total;
      }
      for (const row of db.prepare("SELECT part_id, SUM(quantity) AS total FROM requests WHERE station = ? AND status = 'Approved' GROUP BY part_id").all(station)) {
        stationFree[row.part_id] = (stationFree[row.part_id] || 0) - row.total;
      }
    }
    res.json({
      alternates,
      inRepair,
      station,
      stationFree,
      stats: {
        inRepair: db.prepare("SELECT COUNT(*) AS total FROM units WHERE status IN ('Unserviceable', 'In repair')").get().total,
        lateRepairs: repairs.late,
        suspect: db.prepare("SELECT COUNT(*) AS total FROM suspect_reports WHERE status = 'Open'").get().total
      }
    });
  });

  // ---------- Spreadsheet import ----------
  const kinds = {
    parts: {
      columns: ["number", "name", "ata", "unit", "condition", "minimum", "unit_cost", "supplier", "lead_days"],
      example: ["D5-1234-01", "Hydraulic filter element", "29", "EA", "New", "4", "850", "Example Supplier", "21"]
    },
    stock: {
      columns: ["part_number", "quantity", "lot_number", "certificate", "station", "bin", "expiry_date"],
      example: ["D5-1234-01", "10", "LOT-0001", "FAA-8130-0001", stations[0], "A-01-01", "2027-12-31"]
    },
    alternates: {
      columns: ["part_number", "alternate_number", "two_way", "note"],
      example: ["D5-1234-01", "D5-1234-02", "yes", "IPC 29-11-01 item 40"]
    }
  };

  function excelDate(value) {
    const raw = String(value).trim();
    if (!raw) {
      return { ok: true, time: null };
    }
    if (/^\d+(\.\d+)?$/.test(raw) && Number(raw) > 20000 && Number(raw) < 80000) {
      return { ok: true, time: Math.round((Number(raw) - 25569) * DAY) };
    }
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw) || /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(raw);
    if (match) {
      const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      const check = new Date(time);
      if (check.getUTCDate() === Number(match[3]) && check.getUTCMonth() === Number(match[2]) - 1) {
        return { ok: true, time };
      }
    }
    return { ok: false };
  }

  const whole = (value, min) => {
    const raw = String(value).trim();
    if (!/^\d+(\.0+)?$/.test(raw)) {
      return null;
    }
    const number = Number(raw);
    return Number.isSafeInteger(number) && number >= min && number <= 100000000 ? number : null;
  };

  function checkRows(kind, rows) {
    const errors = [];
    const ready = [];
    const partByNumber = new Map(db.prepare("SELECT id, number FROM parts").all().map((row) => [row.number.toUpperCase(), row.id]));
    const seen = new Set();
    rows.forEach((row, index) => {
      const line = index + 2;
      const fail = (message) => errors.push({ row: line, error: message });
      const value = (name, max) => String(row[name] ?? "").trim().slice(0, max);
      if (kind === "parts") {
        const item = {
          number: value("number", 40), name: value("name", 120), ata: value("ata", 10), unit: value("unit", 10),
          condition: value("condition", 30), minimum: whole(row.minimum ?? "", 0), unitCost: whole(row.unit_cost ?? "", 1),
          supplier: value("supplier", 80), leadDays: whole(row.lead_days ?? "", 1)
        };
        const missing = ["number", "name", "ata", "unit", "condition", "supplier"].filter((key) => !item[key]);
        if (missing.length) return fail("Missing " + missing.join(", "));
        if (item.minimum === null) return fail("minimum must be a whole number 0 or more");
        if (item.unitCost === null) return fail("unit_cost must be a whole number 1 or more");
        if (item.leadDays === null || item.leadDays > 3650) return fail("lead_days must be a whole number from 1 to 3650");
        const key = item.number.toUpperCase();
        if (partByNumber.has(key)) return fail("Part " + item.number + " already exists");
        if (seen.has(key)) return fail("Part " + item.number + " is repeated in the file");
        seen.add(key);
        ready.push(item);
      } else if (kind === "stock") {
        const partId = partByNumber.get(value("part_number", 40).toUpperCase());
        const item = {
          partId, quantity: whole(row.quantity ?? "", 1), lotNumber: value("lot_number", 30), certificate: value("certificate", 60),
          station: value("station", 10).toUpperCase(), bin: value("bin", 20), expiry: excelDate(row.expiry_date ?? "")
        };
        if (!partId) return fail("Unknown part " + (value("part_number", 40) || "(empty)"));
        if (item.quantity === null) return fail("quantity must be a whole number 1 or more");
        if (!item.lotNumber || !item.certificate || !item.bin) return fail("lot_number, certificate and bin are required");
        if (!stations.includes(item.station)) return fail("station must be one of " + stations.join(", "));
        if (!item.expiry.ok) return fail("expiry_date must look like 2027-12-31");
        const key = partId + "|" + item.lotNumber.toUpperCase() + "|" + item.station;
        if (seen.has(key)) return fail("Lot " + item.lotNumber + " is repeated for the same part and station");
        if (db.prepare("SELECT 1 FROM lots WHERE part_id = ? AND lot_number = ? AND station = ?").get(partId, item.lotNumber, item.station)) return fail("Lot " + item.lotNumber + " already exists at " + item.station);
        seen.add(key);
        ready.push(item);
      } else {
        const partId = partByNumber.get(value("part_number", 40).toUpperCase());
        const alternateId = partByNumber.get(value("alternate_number", 40).toUpperCase());
        const twoWayText = value("two_way", 5).toLowerCase();
        const note = value("note", 200);
        if (!partId) return fail("Unknown part " + (value("part_number", 40) || "(empty)"));
        if (!alternateId) return fail("Unknown alternate " + (value("alternate_number", 40) || "(empty)"));
        if (!["", "yes", "no", "y", "n", "1", "0", "true", "false"].includes(twoWayText)) return fail("two_way must be yes or no");
        if (!note) return fail("note is required, for example the IPC or service bulletin");
        const problem = alternateProblem(partId, alternateId);
        if (problem) return fail(problem);
        const key = [partId, alternateId].sort().join("|");
        if (seen.has(key)) return fail("This pair is repeated in the file");
        seen.add(key);
        ready.push({ partId, alternateId, twoWay: !["no", "n", "0", "false"].includes(twoWayText), note });
      }
    });
    return { errors, ready };
  }

  app.get("/api/import/template/:kind", requireUser, admin, (req, res) => {
    const kind = kinds[req.params.kind];
    if (!kind) {
      return res.status(404).json({ error: "Not found" });
    }
    res.type("text/csv").send("﻿" + kind.columns.join(",") + "\n" + kind.example.join(",") + "\n");
  });

  app.post("/api/import/:kind", requireUser, admin, (req, res) => {
    const kind = req.params.kind;
    if (!Object.hasOwn(kinds, kind)) {
      return res.status(404).json({ error: "Not found" });
    }
    const fileName = text(req.body?.fileName, 200);
    const data = typeof req.body?.data === "string" ? Buffer.from(req.body.data, "base64") : null;
    if (!fileName || !data || data.length === 0) {
      return res.status(400).json({ error: "Choose a CSV or Excel file" });
    }
    let rows;
    try {
      rows = readSheet(fileName, data);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const missing = kinds[kind].columns.filter((name) => name !== "expiry_date" && name !== "two_way" && !rows.headers.includes(name));
    if (missing.length) {
      return res.status(400).json({ error: "Missing columns: " + missing.join(", ") + ". Download the template to see the layout." });
    }
    if (rows.items.length === 0) {
      return res.status(400).json({ error: "The file has no rows under the header" });
    }
    if (rows.items.length > 5000) {
      return res.status(400).json({ error: "Up to 5000 rows per file. Split the file and import each part." });
    }
    const { errors, ready } = checkRows(kind, rows.items);
    if (errors.length || req.body?.commit !== true) {
      return res.json({ rows: rows.items.length, valid: ready.length, errors: errors.slice(0, 200), errorCount: errors.length, imported: 0 });
    }
    const actor = req.user.fullName;
    transaction(() => {
      const now = Date.now();
      for (const item of ready) {
        if (kind === "parts") {
          db.prepare("INSERT INTO parts (number, name, ata, unit, condition, minimum, unit_cost, supplier, lead_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(item.number, item.name, item.ata, item.unit, item.condition, item.minimum, item.unitCost, item.supplier, item.leadDays);
        } else if (kind === "stock") {
          db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(item.partId, item.lotNumber, item.certificate, item.station, item.bin, item.quantity, now, item.expiry.time);
          moveStock(item.partId, item.quantity, "IMPORT OPENING BALANCE / " + item.lotNumber, actor);
        } else {
          addAlternate(item.partId, item.alternateId, item.twoWay, item.note, actor);
        }
      }
    });
    res.json({ rows: rows.items.length, valid: ready.length, errors: [], errorCount: 0, imported: ready.length });
  });

  // Sustainment Desk: equipment, work orders, preventive maintenance, tools and authorisations.
  require("./maintenance").install(app, given);
}

function openSuspect(partId, lotNumber) {
  return Boolean(db.prepare("SELECT 1 FROM suspect_reports WHERE part_id = ? AND lot_number = ? AND status = 'Open'").get(partId, lotNumber));
}

module.exports = { install, alternatesNote, openSuspect };
