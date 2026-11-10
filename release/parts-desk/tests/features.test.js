// Tests the product features against the real server on a temporary data folder:
// alternates, suspect lots, rotables, spreadsheet import and the station fixes.
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), zlib = require("node:zlib");
const { DatabaseSync } = require("node:sqlite");
const root = path.join(__dirname, "..");
const PORT = 4118, API = "http://127.0.0.1:" + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (name, cond, extra) => { if (cond) pass++; else fails.push(name + (extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400))); };
const req = async (method, p, body, token, raw) => {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + (token || "") }, body: method === "POST" ? (raw ?? JSON.stringify(body || {})) : undefined });
  const x = await r.text(); let j = x; try { j = JSON.parse(x); } catch {}
  return { s: r.status, j, h: r.headers };
};

// ---- a tiny .xlsx writer, so the reader is tested on a real zip with deflate ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const locals = [], centrals = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8"), packed = zlib.deflateRawSync(data), nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed); centrals.push(central, nameBuf); offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
function xlsx(rows) {
  const strings = []; const index = (s) => { let i = strings.indexOf(s); if (i < 0) { strings.push(s); i = strings.length - 1; } return i; };
  const col = (i) => String.fromCharCode(65 + i);
  const body = rows.map((row, r) => '<row r="' + (r + 1) + '">' + row.map((v, c) => typeof v === "number"
    ? '<c r="' + col(c) + (r + 1) + '"><v>' + v + "</v></c>"
    : '<c r="' + col(c) + (r + 1) + '" t="s"><v>' + index(v) + "</v></c>").join("") + "</row>").join("");
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return zip({
    "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Stock" sheetId="1" r:id="rId7"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<?xml version="1.0"?><Relationships><Relationship Id="rId7" Type="worksheet" Target="worksheets/data.xml"/></Relationships>',
    "xl/worksheets/data.xml": '<?xml version="1.0"?><worksheet><sheetData>' + body + "</sheetData></worksheet>",
    "xl/sharedStrings.xml": '<?xml version="1.0"?><sst>' + strings.map((s) => "<si><t>" + esc(s) + "</t></si>").join("") + "</sst>"
  });
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "partsdesk-features-"));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  let out = ""; child.stdout.on("data", (d) => out += d); child.stderr.on("data", (d) => out += d);
  const ended = new Promise((r) => child.on("exit", r));
  process.on("exit", () => { try { child.kill(); } catch {} });
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { try { up = (await fetch(API + "/api/health")).ok; } catch {} if (!up) await sleep(150); }
  ok("server starts", up, out.slice(-400));
  const T = {};
  for (const u of ["tech", "tech2", "super", "super2", "store", "store2", "admin"]) T[u] = (await req("POST", "/api/login", { username: u, password: "demo1234" })).j.token;
  ok("all demo users signed in", Object.values(T).every(Boolean));

  // ---- page wiring ----
  const page = await (await fetch(API + "/")).text();
  ok("page loads feature scripts", page.includes('src="features.js"') && page.includes('src="i18n-extra.js"') && page.includes('href="features.css"'));
  ok("page has new tabs", page.includes('data-view="viewRotables"') && page.includes('data-view="viewSuspect"') && page.includes('id="importTab"'));
  for (const f of ["features.js", "features.css", "i18n-extra.js"]) ok("serves " + f, (await fetch(API + "/" + f)).status === 200);
  ok("feature source not served", (await fetch(API + "/features.js")).status === 200 && (await fetch(API + "/sheet-reader.js")).status === 404);

  // ---- alternates ----
  const mk = async (number, minimum = 1) => (await req("POST", "/api/admin/parts", { number, name: "Test " + number, ata: "29", unit: "EA", condition: "New", minimum, unitCost: 100, supplier: "Test Supplier", leadDays: 10 }, T.admin)).j.id;
  const A = await mk("TST-ORIG"), B = await mk("TST-ALT"), C = await mk("TST-ONEWAY"), Z = await mk("TST-ZERO", 0);
  ok("test parts created", A && B && C && Z);
  ok("opening stock for alternate", (await req("POST", "/api/admin/opening-lots", { partId: B, quantity: 5, lotNumber: "LOT-ALT-1", certificate: "CERT-1", station: "RUH", bin: "T-1" }, T.admin)).s === 201);
  ok("non admin cannot link", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: B, note: "IPC 1" }, T.super)).s === 403);
  ok("link needs reference", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: B, note: "" }, T.admin)).s === 400);
  ok("cannot link part to itself", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: A, note: "x" }, T.admin)).s === 400);
  ok("link two way", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: B, note: "IPC 29-11 item 40" }, T.admin)).s === 201);
  ok("duplicate link refused", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: B, note: "again" }, T.admin)).s === 409);
  ok("reverse duplicate refused", (await req("POST", "/api/admin/alternates", { partId: B, alternateId: A, note: "again" }, T.admin)).s === 409);
  ok("link one way", (await req("POST", "/api/admin/alternates", { partId: A, alternateId: C, twoWay: false, note: "SB 29-004" }, T.admin)).s === 201);
  const altA = (await req("GET", "/api/parts/" + A + "/alternates", null, T.tech)).j;
  ok("alternates of original", altA.alternates.map((x) => x.number).join() === "TST-ALT,TST-ONEWAY" && altA.alternates[0].free === 5 && altA.station === "RUH", altA);
  const altC = (await req("GET", "/api/parts/" + C + "/alternates", null, T.tech)).j;
  ok("one way link does not reverse", altC.alternates.length === 0, altC);
  const altB = (await req("GET", "/api/parts/" + B + "/alternates", null, T.tech)).j;
  ok("two way link reverses", altB.alternates.length === 1 && altB.alternates[0].number === "TST-ORIG", altB);
  ok("alternates list", (await req("GET", "/api/alternates", null, T.tech)).j.length === 2);
  const summary1 = (await req("GET", "/api/features/summary", null, T.tech)).j;
  ok("summary counts alternates", summary1.alternates[A] === 2 && summary1.alternates[B] === 1 && !summary1.alternates[C], summary1.alternates);

  const r1 = await req("POST", "/api/requests", { partId: A, quantity: 2, priority: "AOG", workOrder: "WO-T1", aircraft: "HZ-TST", note: "test" }, T.tech);
  ok("request for original", r1.s === 201);
  const appr1 = await req("POST", "/api/requests/" + r1.j.id + "/advance", null, T.super);
  ok("approval names free alternates", appr1.s === 409 && /Alternates free at RUH - TST-ALT: 5$/.test(appr1.j.error), appr1.j);
  ok("technician cannot substitute", (await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: B, reason: "x" }, T.tech)).s === 403);
  ok("substitute needs approved alternate", (await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: Z, reason: "x" }, T.super)).s === 400);
  ok("substitute needs reason", (await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: B, reason: "" }, T.super)).s === 400);
  ok("substitute needs free stock", (await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: C, reason: "x" }, T.super)).s === 409);
  const sub = await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: B, reason: "AOG, original not in stock" }, T.super);
  ok("substitute works", sub.s === 200 && sub.j.number === "TST-ALT", sub.j);
  const hist = (await req("GET", "/api/requests/" + r1.j.id + "/events", null, T.tech)).j;
  ok("substitution in history", hist.some((e) => e.action === "Part changed from TST-ORIG to TST-ALT: AOG, original not in stock"), hist);
  ok("approve after substitution", (await req("POST", "/api/requests/" + r1.j.id + "/advance", null, T.super)).s === 200);
  ok("cannot substitute approved request", (await req("POST", "/api/requests/" + r1.j.id + "/substitute", { alternateId: A, reason: "x" }, T.super)).s === 409);
  ok("issue after substitution", (await req("POST", "/api/requests/" + r1.j.id + "/advance", null, T.store)).s === 200);
  ok("remove link", (await req("POST", "/api/admin/alternates/remove", { partId: A, alternateId: C }, T.admin)).s === 200);
  ok("remove missing link", (await req("POST", "/api/admin/alternates/remove", { partId: A, alternateId: C }, T.admin)).s === 404);

  // ---- station fixes on hold and release ----
  const lots = (await req("GET", "/api/lots?q=LOT-ALT-1", null, T.store)).j;
  const lotB = lots.find((l) => l.station === "RUH");
  ok("alternate lot after issue", lotB && lotB.quantity === 3, lots);
  ok("hold on a non available lot refused", (await req("POST", "/api/lots/" + lotB.id + "/hold", { reason: "x" }, T.store2)).s === 200 && (await req("POST", "/api/lots/" + lotB.id + "/hold", { reason: "x" }, T.store)).s === 409);
  ok("own station releases", (await req("POST", "/api/lots/" + lotB.id + "/release", null, T.super)).s === 200);
  ok("release refuses a lot not on hold", (await req("POST", "/api/lots/" + lotB.id + "/release", null, T.super)).s === 409);
  ok("transfer part of lot to JED", (await req("POST", "/api/lots/" + lotB.id + "/transfer", { station: "JED", quantity: 1 }, T.store)).s === 200);
  const reorder = (await req("GET", "/api/reorder", null, T.super)).j;
  ok("reorder skips zero suggestions", !reorder.some((r) => r.quantity <= 0) && !reorder.some((r) => r.id === Z), reorder.filter((r) => r.quantity <= 0));

  // ---- suspect lots ----
  ok("technician cannot raise suspect", (await req("POST", "/api/lots/" + lotB.id + "/suspect", { reason: "x" }, T.tech)).s === 403);
  ok("suspect needs reason", (await req("POST", "/api/lots/" + lotB.id + "/suspect", { reason: "" }, T.store)).s === 400);
  const s1 = await req("POST", "/api/lots/" + lotB.id + "/suspect", { reason: "Certificate does not match the part" }, T.store);
  ok("raise suspect", s1.s === 201 && s1.j.stations.sort().join() === "JED,RUH" && s1.j.quantity === 3 && s1.j.aircraft.length === 1 && s1.j.aircraft[0].aircraft === "HZ-TST", s1.j);
  ok("raise twice refused", (await req("POST", "/api/lots/" + lotB.id + "/suspect", { reason: "again" }, T.super)).s === 409);
  const all = (await req("GET", "/api/lots?q=LOT-ALT-1", null, T.store)).j;
  ok("every station copy is suspect", all.length === 2 && all.every((l) => l.status === "Suspect"), all);
  ok("suspect stock not available", (await req("GET", "/api/parts/" + B + "/alternates?station=JED", null, T.tech)).j.part.free === 0);
  ok("hold refuses suspect lot", (await req("POST", "/api/lots/" + lotB.id + "/hold", { reason: "x" }, T.store)).s === 409);
  ok("release refuses suspect lot", (await req("POST", "/api/lots/" + lotB.id + "/release", null, T.super)).s === 409);
  ok("transfer refuses suspect lot", (await req("POST", "/api/lots/" + lotB.id + "/transfer", { station: "DMM", quantity: 1 }, T.store)).s === 409);
  const r2 = await req("POST", "/api/requests", { partId: B, quantity: 1, priority: "Routine", workOrder: "WO-T2", aircraft: "HZ-TS2", note: "test" }, T.tech);
  ok("approval refused while suspect", (await req("POST", "/api/requests/" + r2.j.id + "/advance", null, T.super)).s === 409);
  const reports = (await req("GET", "/api/suspect", null, T.tech)).j;
  ok("suspect list with aircraft", reports.length === 1 && reports[0].status === "Open" && reports[0].aircraft[0].work_order === "WO-T1", reports);
  ok("summary counts suspect", (await req("GET", "/api/features/summary", null, T.tech)).j.stats.suspect === 1);
  ok("storekeeper cannot close", (await req("POST", "/api/suspect/" + s1.j.id + "/close", { outcome: "Cleared", note: "ok" }, T.store)).s === 403);
  ok("close needs note", (await req("POST", "/api/suspect/" + s1.j.id + "/close", { outcome: "Cleared", note: "" }, T.super)).s === 400);
  ok("close needs outcome", (await req("POST", "/api/suspect/" + s1.j.id + "/close", { outcome: "Maybe", note: "x" }, T.super)).s === 400);
  ok("clear report", (await req("POST", "/api/suspect/" + s1.j.id + "/close", { outcome: "Cleared", note: "Supplier sent the right certificate" }, T.super)).s === 200);
  ok("close twice refused", (await req("POST", "/api/suspect/" + s1.j.id + "/close", { outcome: "Cleared", note: "x" }, T.super)).s === 409);
  ok("cleared lots available", (await req("GET", "/api/lots?q=LOT-ALT-1", null, T.store)).j.every((l) => l.status === "Available"));
  ok("approval works after clearing", (await req("POST", "/api/requests/" + r2.j.id + "/advance", null, T.super)).s === 200);

  // quarantine plus suspect, then scrap
  ok("hold own lot", (await req("POST", "/api/lots/" + lotB.id + "/hold", { reason: "Damaged box" }, T.store)).s === 200);
  const s2 = await req("POST", "/api/lots/" + lotB.id + "/suspect", { reason: "Second check" }, T.super);
  ok("raise suspect on held lot", s2.s === 201, s2.j);
  ok("held lot keeps quarantine", (await req("GET", "/api/lots?q=LOT-ALT-1", null, T.store)).j.find((l) => l.id === lotB.id).status === "Quarantine");
  ok("release blocked by open report", /open suspect report/.test((await req("POST", "/api/lots/" + lotB.id + "/release", null, T.super)).j.error));
  ok("other station supervisor cannot release", (await req("POST", "/api/lots/" + lotB.id + "/release", null, T.super2)).s === 403);
  ok("scrap report", (await req("POST", "/api/suspect/" + s2.j.id + "/close", { outcome: "Scrapped", note: "Counterfeit confirmed" }, T.admin)).s === 200);
  const db = new DatabaseSync(path.join(data, "parts-desk.db"));
  db.exec("PRAGMA busy_timeout = 5000");
  const scrapped = db.prepare("SELECT status, quantity FROM lots WHERE lot_number = 'LOT-ALT-1'").all();
  ok("scrap empties every copy", scrapped.every((l) => l.status === "Scrapped" && l.quantity === 0), scrapped);
  ok("scrap recorded as movement", db.prepare("SELECT COUNT(*) AS c FROM movements WHERE reference LIKE 'SCRAP SUSPECT / LOT-ALT-1%'").get().c === 2);

  // ---- rotables ----
  ok("technician cannot register removal", (await req("POST", "/api/units/remove", { partId: A, serial: "sn1", aircraft: "HZ-A", workOrder: "WO-R1", reason: "x" }, T.tech)).s === 403);
  ok("removal needs fields", (await req("POST", "/api/units/remove", { partId: A, serial: "", aircraft: "HZ-A", workOrder: "WO-R1", reason: "x" }, T.store)).s === 400);
  const u1 = await req("POST", "/api/units/remove", { partId: A, serial: "sn-100", aircraft: "HZ-A", workOrder: "WO-R1", reason: "Leaking" }, T.store);
  ok("register removal", u1.s === 201, u1.j);
  ok("duplicate removal refused", (await req("POST", "/api/units/remove", { partId: A, serial: "SN-100", aircraft: "HZ-A", workOrder: "WO-R1", reason: "x" }, T.store)).s === 409);
  ok("storekeeper cannot send", (await req("POST", "/api/units/" + u1.j.id + "/send", { vendor: "Shop", days: 10 }, T.store)).s === 403);
  ok("send needs days", (await req("POST", "/api/units/" + u1.j.id + "/send", { vendor: "Shop", days: 0 }, T.super)).s === 400);
  ok("send refuses bad quote", (await req("POST", "/api/units/" + u1.j.id + "/send", { vendor: "Shop", days: 10, quote: -5 }, T.super)).s === 400);
  ok("return refused before sending", (await req("POST", "/api/units/" + u1.j.id + "/return", { certificate: "C", bin: "B" }, T.store)).s === 409);
  const ro = await req("POST", "/api/units/" + u1.j.id + "/send", { vendor: "Example Repair Shop", days: 14, quote: "12000" }, T.super);
  ok("send to repair", ro.s === 201 && /^RO-\d+$/.test(ro.j.repair), ro.j);
  ok("send twice refused", (await req("POST", "/api/units/" + u1.j.id + "/send", { vendor: "Shop", days: 10 }, T.super)).s === 409);
  const sum2 = (await req("GET", "/api/features/summary", null, T.tech)).j;
  ok("summary counts repair", sum2.stats.inRepair === 1 && sum2.inRepair[A] === 1 && sum2.stats.lateRepairs === 0, sum2);
  ok("other station cannot receive", (await req("POST", "/api/units/" + u1.j.id + "/return", { certificate: "C", bin: "B" }, T.store2)).s === 403);
  ok("receive needs certificate", (await req("POST", "/api/units/" + u1.j.id + "/return", { certificate: "", bin: "B" }, T.store)).s === 400);
  const before = (await req("GET", "/api/parts", null, T.tech)).j.find((p) => p.id === A).on_hand;
  const back = await req("POST", "/api/units/" + u1.j.id + "/return", { certificate: "EASA-F1-777", bin: "R-1" }, T.store);
  ok("receive from repair", back.s === 200 && back.j.lot === "SN-SN-100", back.j);
  ok("returned unit is stock", (await req("GET", "/api/parts", null, T.tech)).j.find((p) => p.id === A).on_hand === before + 1);
  const units = (await req("GET", "/api/units", null, T.tech)).j;
  ok("unit serviceable", units.find((u) => u.id === u1.j.id).status === "Serviceable", units);
  ok("removed again later", (await req("POST", "/api/units/remove", { partId: A, serial: "SN-100", aircraft: "HZ-B", workOrder: "WO-R2", reason: "Fault again" }, T.store)).s === 201);
  ok("technician cannot scrap", (await req("POST", "/api/units/" + u1.j.id + "/scrap", { note: "x" }, T.tech)).s === 403);
  ok("scrap unit", (await req("POST", "/api/units/" + u1.j.id + "/scrap", { note: "Beyond economic repair" }, T.super)).s === 200);
  ok("scrapped serial cannot return", (await req("POST", "/api/units/remove", { partId: A, serial: "SN-100", aircraft: "HZ-B", workOrder: "WO-R3", reason: "x" }, T.store)).s === 409);
  const late = await req("POST", "/api/units/remove", { partId: B, serial: "LATE-1", aircraft: "HZ-C", workOrder: "WO-R4", reason: "x" }, T.store);
  await req("POST", "/api/units/" + late.j.id + "/send", { vendor: "Slow Shop", days: 1 }, T.super);
  db.prepare("UPDATE repair_orders SET expected_at = ? WHERE unit_id = ?").run(Date.now() - 1000, late.j.id);
  ok("late repair flagged", (await req("GET", "/api/units", null, T.tech)).j.find((u) => u.id === late.j.id).late === true);
  ok("late repair counted", (await req("GET", "/api/features/summary", null, T.tech)).j.stats.lateRepairs === 1);

  // ---- import ----
  const b64 = (s) => Buffer.from(s).toString("base64");
  const tpl = await fetch(API + "/api/import/template/parts", { headers: { Authorization: "Bearer " + T.admin } });
  ok("parts template", tpl.status === 200 && (await tpl.text()).includes("number,name,ata,unit,condition,minimum,unit_cost,supplier,lead_days"));
  ok("template for admin only", (await fetch(API + "/api/import/template/parts", { headers: { Authorization: "Bearer " + T.super } })).status === 403);
  ok("import for admin only", (await req("POST", "/api/import/parts", { fileName: "a.csv", data: b64("x") }, T.super)).s === 403);
  ok("unknown import kind", (await req("POST", "/api/import/users", { fileName: "a.csv", data: b64("x") }, T.admin)).s === 404);
  ok("import needs file", (await req("POST", "/api/import/parts", { fileName: "", data: "" }, T.admin)).s === 400);
  ok("old xls refused", /xlsx/.test((await req("POST", "/api/import/parts", { fileName: "a.xls", data: b64("x") }, T.admin)).j.error));
  ok("broken xlsx refused", (await req("POST", "/api/import/parts", { fileName: "a.xlsx", data: b64("not a zip") }, T.admin)).j.error === "This is not a valid Excel file");
  ok("missing columns named", /Missing columns: name/.test((await req("POST", "/api/import/parts", { fileName: "a.csv", data: b64("number\nX-1\n") }, T.admin)).j.error));
  const partsBefore = db.prepare("SELECT COUNT(*) AS c FROM parts").get().c;
  const badCsv = "﻿Number,Name,ATA,Unit,Condition,Minimum,Unit Cost,Supplier,Lead Days\r\n" +
    'IMP-1,"Seal, O-ring ""big""",29,EA,New,2,15,Supplier A,7\r\n' +
    "IMP-2,Gasket,29,EA,New,-1,15,Supplier A,7\r\n" +
    "IMP-1,Again,29,EA,New,1,15,Supplier A,7\r\n" +
    "TST-ORIG,Exists,29,EA,New,1,15,Supplier A,7\r\n" +
    ",,,,,,,,\r\n";
  const check1 = await req("POST", "/api/import/parts", { fileName: "parts.csv", data: b64(badCsv), commit: true }, T.admin);
  ok("import finds every problem", check1.s === 200 && check1.j.errorCount === 3 && check1.j.imported === 0 && check1.j.errors.map((e) => e.row).join() === "3,4,5", check1.j);
  ok("nothing saved on errors", db.prepare("SELECT COUNT(*) AS c FROM parts").get().c === partsBefore);
  const goodCsv = "number;name;ata;unit;condition;minimum;unit_cost;supplier;lead_days\n" +
    'IMP-1;"Seal, O-ring ""big""";29;EA;New;2;15;Supplier A;7\n' +
    "IMP-2;Gasket;29;EA;New;0;15;Supplier A;7\n";
  const check2 = await req("POST", "/api/import/parts", { fileName: "parts.csv", data: b64(goodCsv) }, T.admin);
  ok("check only does not save", check2.j.valid === 2 && check2.j.imported === 0 && db.prepare("SELECT COUNT(*) AS c FROM parts").get().c === partsBefore, check2.j);
  const save2 = await req("POST", "/api/import/parts", { fileName: "parts.csv", data: b64(goodCsv), commit: true }, T.admin);
  ok("import parts with semicolons and quotes", save2.j.imported === 2 && db.prepare("SELECT name FROM parts WHERE number = 'IMP-1'").get().name === 'Seal, O-ring "big"', save2.j);
  const sheet = xlsx([
    ["Part Number", "Quantity", "Lot Number", "Certificate", "Station", "Bin", "Expiry Date"],
    ["IMP-1", 12, "IMP-LOT-1", "CERT & 1", "jed", "J-1", 46387],
    ["IMP-2", 3, "IMP-LOT-2", "CERT-2", "DMM", "D-1", "2028-02-29"],
    ["imp-2", 4, "IMP-LOT-3", "CERT-3", "RUH", "R-9", ""]
  ]);
  const xcheck = await req("POST", "/api/import/stock", { fileName: "Stock.XLSX", data: sheet.toString("base64"), commit: true }, T.admin);
  ok("import stock from xlsx", xcheck.j.imported === 3, xcheck.j);
  const imported = db.prepare("SELECT lots.*, parts.number FROM lots JOIN parts ON parts.id = part_id WHERE lot_number LIKE 'IMP-LOT-%' ORDER BY lot_number").all();
  ok("xlsx values read", imported.length === 3 && imported[0].station === "JED" && imported[0].quantity === 12 && imported[0].certificate === "CERT & 1", imported);
  ok("excel serial date", new Date(imported[0].expires_at).toISOString().slice(0, 10) === "2026-12-31", imported[0].expires_at);
  ok("text date and empty date", new Date(imported[1].expires_at).toISOString().slice(0, 10) === "2028-02-29" && imported[2].expires_at === null);
  ok("import stock movement", db.prepare("SELECT COUNT(*) AS c FROM movements WHERE reference LIKE 'IMPORT OPENING BALANCE / IMP-LOT-%'").get().c === 3);
  const again = await req("POST", "/api/import/stock", { fileName: "s.xlsx", data: sheet.toString("base64") }, T.admin);
  ok("same stock twice refused", again.j.errorCount === 3 && /already exists/.test(again.j.errors[0].error), again.j);
  const badDate = await req("POST", "/api/import/stock", { fileName: "s.csv", data: b64("part_number,quantity,lot_number,certificate,station,bin,expiry_date\nIMP-1,1,L9,C,RUH,B,2027-02-30\nNOPE,1,L9,C,RUH,B,\nIMP-1,1,L8,C,XXX,B,\n") }, T.admin);
  ok("stock row checks", badDate.j.errors.map((e) => e.error).join("|") === "expiry_date must look like 2027-12-31|Unknown part NOPE|station must be one of RUH, JED, DMM", badDate.j);
  const altCsv = "part_number,alternate_number,two_way,note\nIMP-1,IMP-2,no,SB 1\nIMP-2,IMP-1,yes,SB 2\n";
  const altImp = await req("POST", "/api/import/alternates", { fileName: "a.csv", data: b64(altCsv), commit: true }, T.admin);
  ok("alternates import refuses repeated pair", altImp.j.errorCount === 1 && altImp.j.errors[0].row === 3, altImp.j);
  const altImp2 = await req("POST", "/api/import/alternates", { fileName: "a.csv", data: b64("part_number,alternate_number,two_way,note\nIMP-1,IMP-2,no,SB 1\n"), commit: true }, T.admin);
  ok("alternates import", altImp2.j.imported === 1 && db.prepare("SELECT two_way FROM part_alternates JOIN parts ON parts.id = part_id WHERE number = 'IMP-1'").get().two_way === 0, altImp2.j);
  const big = await req("POST", "/api/import/parts", null, T.admin, JSON.stringify({ fileName: "a.csv", data: "A".repeat(13 * 1024 * 1024) }));
  ok("import body limit", big.s === 413, big.s);
  const bigLogin = await req("POST", "/api/login", null, null, JSON.stringify({ username: "x".repeat(200000), password: "y" }));
  ok("other routes keep the small limit", bigLogin.s === 413, bigLogin.s);
  const many = "number,name,ata,unit,condition,minimum,unit_cost,supplier,lead_days\n" + Array.from({ length: 5001 }, (_, i) => "M-" + i + ",x,29,EA,New,1,1,S,1").join("\n");
  ok("row limit", /5000/.test((await req("POST", "/api/import/parts", { fileName: "m.csv", data: b64(many) }, T.admin)).j.error));

  // ---- hardening found in the security review ----
  const sheetWith = (xml) => {
    const dataBuf = Buffer.from(xml), packed = zlib.deflateRawSync(dataBuf), name = Buffer.from("xl/worksheets/sheet1.xml");
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(dataBuf.length, 22); local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(packed.length, 20); cen.writeUInt32LE(dataBuf.length, 24); cen.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + packed.length, 16);
    return Buffer.concat([local, name, packed, cen, name, end]).toString("base64");
  };
  let started = Date.now();
  const hostile = await req("POST", "/api/import/parts", { fileName: "h.xlsx", data: sheetWith('<worksheet><sheetData><row r="1">' + "<c ".repeat(300000) + "</row></sheetData></worksheet>") }, T.admin);
  ok("hostile sheet answered fast", hostile.s === 400 && Date.now() - started < 3000, [hostile.s, Date.now() - started]);
  started = Date.now();
  const wide = await req("POST", "/api/import/parts", { fileName: "w.xlsx", data: sheetWith("<worksheet><sheetData>" + Array.from({ length: 6000 }, (_, i) => '<row><c r="XFD' + (i + 1) + '"><v>1</v></c></row>').join("") + "</sheetData></worksheet>") }, T.admin);
  ok("very wide sheet does not exhaust memory", wide.s === 400 && Date.now() - started < 3000, [wide.s, wide.j]);
  const bombBuf = (() => { const big = Buffer.alloc(100 * 1024 * 1024); const packed = zlib.deflateRawSync(big); const name = Buffer.from("xl/worksheets/sheet1.xml");
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(packed.length, 20); cen.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + packed.length, 16);
    return Buffer.concat([local, name, packed, cen, name, end]); })();
  ok("zip bomb refused with a plain message", (await req("POST", "/api/import/parts", { fileName: "b.xlsx", data: bombBuf.toString("base64") }, T.admin)).j.error === "The file is too large or damaged");
  ok("hex id refused", (await req("POST", "/api/requests/0x1/advance", {}, T.super)).s === 404);
  ok("count of true refused", (await req("POST", "/api/lots/1/count", { counted: true }, T.store)).s === 400);
  ok("count of empty text refused", (await req("POST", "/api/lots/1/count", { counted: "" }, T.store)).s === 400);
  await req("POST", "/api/login", { username: "nobody-here", password: "wrong-password" });
  const signIns = db.prepare("SELECT actor, action FROM audit_log WHERE action LIKE 'LOGIN%'").all();
  ok("sign ins audited", signIns.some((r) => r.actor === "nobody-here" && r.action === "LOGIN FAILED") && signIns.some((r) => r.actor === "admin" && r.action === "LOGIN"), signIns.slice(-3));
  const headers = (await fetch(API + "/")).headers;
  ok("strict browser policy", /base-uri 'none'/.test(headers.get("content-security-policy")) && /object-src 'none'/.test(headers.get("content-security-policy")) && /camera=\(\)/.test(headers.get("permissions-policy") || ""), headers.get("content-security-policy"));
  const stats = (await req("GET", "/api/stats", null, T.super)).j;
  const everyRequest = db.prepare("SELECT status, priority, opened_at FROM requests").all();
  const openRows = everyRequest.filter((r) => r.status === "Submitted" || r.status === "Approved");
  ok("dashboard counts match the table", stats.open === openRows.length && stats.issued === everyRequest.filter((r) => r.status === "Issued").length && stats.aog === openRows.filter((r) => r.priority === "AOG").length, [stats, openRows.length]);

  // ---- audit covers the new actions ----
  const audit = db.prepare("SELECT action FROM audit_log").all().map((r) => r.action);
  ok("audit records feature actions", ["/api/requests/", "/substitute", "/suspect", "/api/units/remove", "/api/import/stock"].every((bit) => audit.some((a) => a.includes(bit))));
  db.close();

  child.kill(); await ended; await sleep(300);
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
  console.log("PASS " + pass + " FAIL " + fails.length);
  fails.forEach((f) => console.log("  FAIL " + f));
  process.exit(fails.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
