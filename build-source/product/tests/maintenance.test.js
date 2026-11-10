// Sustainment Desk rules against the real server: readiness figures, work order flow,
// authorisations, calibrated tools only, quality check, preventive maintenance and stations.
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const root = path.join(__dirname, "..");
const PORT = 4121, API = "http://127.0.0.1:" + PORT, DAY = 86400000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (name, cond, extra) => { if (cond) pass++; else fails.push(name + (extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400))); };
const req = async (method, p, body, token) => {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + (token || "") }, body: method === "POST" ? JSON.stringify(body || {}) : undefined });
  const x = await r.text(); let j = x; try { j = JSON.parse(x); } catch {}
  return { s: r.status, j };
};

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "partsdesk-mx-"));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  let out = ""; child.stdout.on("data", (d) => out += d); child.stderr.on("data", (d) => out += d);
  const ended = new Promise((r) => child.on("exit", r));
  process.on("exit", () => { try { child.kill(); } catch {} });
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { try { up = (await fetch(API + "/api/health")).ok; } catch {} if (!up) await sleep(150); }
  ok("server starts", up, out.slice(-400));
  const T = {};
  for (const u of ["tech", "tech2", "tech3", "super", "super2", "store", "store2", "admin"]) T[u] = (await req("POST", "/api/login", { username: u, password: "demo1234" })).j.token;
  const db = new DatabaseSync(path.join(data, "parts-desk.db"));
  db.exec("PRAGMA busy_timeout = 5000");

  // ---- demo data and readiness figures ----
  const s0 = (await req("GET", "/api/mx/summary", null, T.tech)).j;
  ok("summary counts", s0.down === 2 && s0.openOrders === 4 && s0.lateOrders === 1 && s0.onTimeRate === 50 && s0.closed90 === 4, s0);
  ok("summary planning counts", s0.pmOverdue === 4 && s0.pmDueSoon === 3 && s0.toolsExpired === 1 && s0.toolsDueSoon === 2 && s0.authExpiring === 3, s0);
  ok("three customers, worst first", s0.byCustomer.length === 3 && s0.byCustomer[0].availability <= s0.byCustomer[2].availability, s0.byCustomer);
  const assets = (await req("GET", "/api/mx/assets", null, T.tech)).j;
  const A = Object.fromEntries(assets.map((a) => [a.tag, a]));
  ok("twelve assets", assets.length === 12 && assets[0].status === "Down");
  ok("availability from history", Math.abs(A["RDR-111"].availability - 90) < 0.2 && Math.abs(A["RDR-102"].availability - 93.3) < 0.2 && A["RDR-101"].availability === 100, [A["RDR-111"].availability, A["RDR-102"].availability]);
  ok("types list has QA scope", (await req("GET", "/api/mx/types", null, T.tech)).j.includes("QA inspector"));
  ok("signed out refused", (await req("GET", "/api/mx/summary")).s === 401);

  // ---- open a work order ----
  const body = { assetId: A["RDR-101"].id, priority: "Critical", kind: "Field", assetStatus: "Down", fault: "No video on display" };
  ok("storekeeper cannot open", (await req("POST", "/api/mx/work-orders", body, T.store)).s === 403);
  ok("other station cannot open", (await req("POST", "/api/mx/work-orders", body, T.tech2)).s === 403);
  ok("bad priority refused", (await req("POST", "/api/mx/work-orders", { ...body, priority: "Urgent" }, T.tech)).s === 400);
  ok("fault required", (await req("POST", "/api/mx/work-orders", { ...body, fault: " " }, T.tech)).s === 400);
  const wo = await req("POST", "/api/mx/work-orders", body, T.tech);
  ok("open work order", wo.s === 201 && /^MWO-\d+$/.test(wo.j.number), wo.j);
  const assetNow = () => (async () => (await req("GET", "/api/mx/assets", null, T.tech)).j.find((a) => a.tag === "RDR-101"))();
  ok("asset set down", (await assetNow()).status === "Down");
  const order = () => (async () => (await req("GET", "/api/mx/work-orders/" + wo.j.id, null, T.tech)).j)();
  ok("target is 24 hours", Math.abs((await order()).target_at - (await order()).opened_at - DAY) < 1000);

  // ---- authorisation is required to start ----
  const radarAuth = db.prepare("SELECT id FROM mx_authorizations WHERE username = 'tech' AND scope = 'Surveillance radar'").get().id;
  ok("revoke needs admin", (await req("POST", "/api/admin/mx/authorizations/" + radarAuth + "/revoke", {}, T.super)).s === 403);
  ok("revoke", (await req("POST", "/api/admin/mx/authorizations/" + radarAuth + "/revoke", {}, T.admin)).s === 200);
  const noAuth = await req("POST", "/api/mx/work-orders/" + wo.j.id + "/start", {}, T.tech);
  ok("start refused without authorisation", noAuth.s === 403 && noAuth.j.error === "You need a valid authorisation for Surveillance radar", noAuth.j);
  ok("grant checks role", (await req("POST", "/api/admin/mx/authorizations", { username: "super", scope: "Surveillance radar", days: 100 }, T.admin)).s === 400);
  ok("grant checks scope", (await req("POST", "/api/admin/mx/authorizations", { username: "tech", scope: "Teleporter", days: 100 }, T.admin)).s === 400);
  ok("QA only for supervisors", (await req("POST", "/api/admin/mx/authorizations", { username: "tech", scope: "QA inspector", days: 100 }, T.admin)).s === 400);
  ok("grant again", (await req("POST", "/api/admin/mx/authorizations", { username: "tech", scope: "Surveillance radar", days: 365 }, T.admin)).s === 201);
  ok("supervisor cannot start", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/start", {}, T.super)).s === 403);
  ok("start", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/start", {}, T.tech)).s === 200);
  ok("assigned", (await order()).assigned_to === "tech" && (await order()).status === "In work");

  // ---- waiting for parts and the link to Parts Desk ----
  ok("wait needs note", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/wait-parts", { note: "" }, T.tech)).s === 400);
  ok("wait for parts", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/wait-parts", { note: "Display driver board" }, T.tech)).s === 200);
  ok("submit refused while waiting", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "x", action: "y", toolIds: [1] }, T.tech)).s === 409);
  const parts = (await req("GET", "/api/parts", null, T.tech)).j;
  const stocked = parts.find((p) => p.available >= 1);
  const pr = await req("POST", "/api/requests", { partId: stocked.id, quantity: 1, priority: "AOG", workOrder: wo.j.number, aircraft: "RDR-101", note: "Display driver board" }, T.tech);
  ok("parts request with work order number", pr.s === 201);
  await req("POST", "/api/requests/" + pr.j.id + "/advance", {}, T.super);
  const issued = await req("POST", "/api/requests/" + pr.j.id + "/advance", {}, T.store);
  const linked = await order();
  ok("issued parts show on the work order", issued.s === 200 && linked.parts.length === 1 && linked.parts[0].issued === 1 && linked.partsCost === stocked.unit_cost, [issued.j, linked.parts, linked.partsCost]);
  ok("resume", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/start", {}, T.tech)).s === 200);

  // ---- calibrated tools only ----
  const tools = (await req("GET", "/api/mx/tools", null, T.tech)).j;
  const TL = Object.fromEntries(tools.map((t) => [t.tag, t]));
  ok("tool states", TL["TL-003"].usable === false && TL["TL-002"].dueSoon === true && TL["TL-001"].usable === true);
  ok("tools required", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "Driver board failed", action: "Replaced board", toolIds: [] }, T.tech)).s === 400);
  const expired = await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "Driver board failed", action: "Replaced board", toolIds: [TL["TL-001"].id, TL["TL-003"].id] }, T.tech);
  ok("expired tool refused", expired.s === 400 && expired.j.error === "Tool TL-003 is out of calibration and cannot be used", expired.j);
  ok("other technician cannot submit", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "a", action: "b", toolIds: [TL["TL-001"].id] }, T.tech2)).s === 403);
  ok("findings required", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "", action: "b", toolIds: [TL["TL-001"].id] }, T.tech)).s === 400);
  ok("submit", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "Driver board failed", action: "Replaced board, tested video", toolIds: [TL["TL-001"].id, TL["TL-002"].id] }, T.tech)).s === 200);
  ok("tool use recorded", (await order()).tools.map((t) => t.tag).sort().join() === "TL-001,TL-002");

  // ---- quality check by a second, authorised person ----
  const qa = (decision, token, extra = {}) => req("POST", "/api/mx/work-orders/" + wo.j.id + "/qa", { decision, note: "Checked video and alarms", assetStatus: "Operational", ...extra }, token);
  ok("technician cannot release", (await qa("release", T.tech)).s === 403);
  ok("other station supervisor refused", (await qa("release", T.super2)).s === 403);
  const qaAuth = db.prepare("SELECT id FROM mx_authorizations WHERE username = 'super' AND scope = 'QA inspector' AND revoked = 0").get().id;
  await req("POST", "/api/admin/mx/authorizations/" + qaAuth + "/revoke", {}, T.admin);
  ok("release needs QA authorisation", (await qa("release", T.super)).j.error === "You need a valid quality inspector authorisation");
  await req("POST", "/api/admin/mx/authorizations", { username: "super", scope: "QA inspector", days: 365 }, T.admin);
  ok("note required", (await qa("release", T.super, { note: "" })).s === 400);
  ok("reject returns to technician", (await qa("reject", T.super, { note: "Alarm log not attached" })).j.status === "In work");
  ok("resubmit", (await req("POST", "/api/mx/work-orders/" + wo.j.id + "/submit", { findings: "Driver board failed", action: "Replaced board, alarm log attached", toolIds: [TL["TL-001"].id] }, T.tech)).s === 200);
  const released = await qa("release", T.super);
  ok("release", released.s === 200 && /^CRS-\d+$/.test(released.j.release), released.j);
  const closed = await order();
  ok("closed with release number", closed.status === "Closed" && closed.release_number === released.j.release && closed.qa_by === "super");
  ok("history complete", ["Opened", "Work started", "Waiting for parts", "Sent for quality check", "Returned by quality", "Released"].every((w) => closed.events.some((e) => e.action.startsWith(w))), closed.events.map((e) => e.action));
  ok("asset operational again", (await assetNow()).status === "Operational");
  ok("cannot release twice", (await qa("release", T.super)).s === 409);
  const s1 = (await req("GET", "/api/mx/summary", null, T.tech)).j;
  ok("on time count includes it", s1.closed90 === 5 && s1.onTimeRate === 60, s1);

  // ---- preventive maintenance ----
  const pm = (await req("GET", "/api/mx/pm", null, T.tech)).j;
  const radarPm = pm.find((p) => p.tag === "RDR-101");
  ok("pm overdue state", radarPm.state === "Overdue");
  ok("pm other station refused", (await req("POST", "/api/mx/pm/" + radarPm.id + "/done", { findings: "ok", toolIds: [TL["TL-011"].id] }, T.tech2)).s === 403);
  ok("pm findings required", (await req("POST", "/api/mx/pm/" + radarPm.id + "/done", { findings: "", toolIds: [TL["TL-001"].id] }, T.tech)).s === 400);
  ok("pm expired tool refused", (await req("POST", "/api/mx/pm/" + radarPm.id + "/done", { findings: "ok", toolIds: [TL["TL-003"].id] }, T.tech)).s === 400);
  const done = await req("POST", "/api/mx/pm/" + radarPm.id + "/done", { findings: "Power and sensitivity within limits", toolIds: [TL["TL-002"].id] }, T.tech);
  ok("pm done, late flagged, next due in 30 days", done.s === 200 && done.j.late === true && Math.abs(done.j.nextDue - Date.now() - 30 * DAY) < 5000, done.j);
  ok("pm overdue count down", (await req("GET", "/api/mx/summary", null, T.tech)).j.pmOverdue === 3);

  // ---- tools: calibration ----
  ok("technician cannot calibrate", (await req("POST", "/api/mx/tools/" + TL["TL-003"].id + "/calibrate", { certificate: "C-1" }, T.tech)).s === 403);
  ok("other station cannot calibrate", (await req("POST", "/api/mx/tools/" + TL["TL-003"].id + "/calibrate", { certificate: "C-1" }, T.store2)).s === 403);
  ok("certificate required", (await req("POST", "/api/mx/tools/" + TL["TL-003"].id + "/calibrate", { certificate: "" }, T.store)).s === 400);
  ok("calibrate", (await req("POST", "/api/mx/tools/" + TL["TL-003"].id + "/calibrate", { certificate: "CAL-2026-114" }, T.store)).s === 200);
  ok("tool usable again", (await req("GET", "/api/mx/tools", null, T.tech)).j.find((t) => t.tag === "TL-003").usable === true);

  // ---- equipment status and master data ----
  ok("status note required", (await req("POST", "/api/mx/assets/" + A["GEN-201"].id + "/status", { status: "Degraded", note: "" }, T.tech)).s === 400);
  ok("status other station refused", (await req("POST", "/api/mx/assets/" + A["GEN-201"].id + "/status", { status: "Degraded", note: "x" }, T.tech2)).s === 403);
  ok("status change", (await req("POST", "/api/mx/assets/" + A["GEN-201"].id + "/status", { status: "Degraded", note: "Smoke at start" }, T.tech)).s === 200);
  ok("same status refused", (await req("POST", "/api/mx/assets/" + A["GEN-201"].id + "/status", { status: "Degraded", note: "again" }, T.tech)).s === 409);
  const hist = (await req("GET", "/api/mx/assets/" + A["GEN-201"].id + "/history", null, T.tech)).j;
  ok("status history", hist[0].status === "Degraded" && hist[0].note === "Smoke at start");
  const newAsset = { tag: "rdr-900", name: "Test radar", type: "Surveillance radar", customer: "Customer D", site: "Test Site", station: "RUH", serial: "SR-1" };
  ok("asset needs admin", (await req("POST", "/api/admin/mx/assets", newAsset, T.super)).s === 403);
  ok("add asset", (await req("POST", "/api/admin/mx/assets", newAsset, T.admin)).s === 201);
  ok("duplicate tag refused", (await req("POST", "/api/admin/mx/assets", newAsset, T.admin)).s === 409);
  ok("QA type refused for equipment", (await req("POST", "/api/admin/mx/assets", { ...newAsset, tag: "X-1", type: "QA inspector" }, T.admin)).s === 400);
  const added = (await req("GET", "/api/mx/assets", null, T.tech)).j.find((a) => a.tag === "RDR-900");
  ok("new asset available 100%", added && added.availability === 100 && added.status === "Operational");
  ok("add plan", (await req("POST", "/api/admin/mx/pm", { assetId: added.id, task: "Weekly check", intervalDays: 7 }, T.admin)).s === 201);
  ok("plan days checked", (await req("POST", "/api/admin/mx/pm", { assetId: added.id, task: "Bad", intervalDays: 0 }, T.admin)).s === 400);
  ok("add tool", (await req("POST", "/api/admin/mx/tools", { tag: "tl-900", name: "Test meter", serial: "T-1", station: "RUH", intervalDays: 365, calDueDays: 100 }, T.admin)).s === 201);
  ok("duplicate tool refused", (await req("POST", "/api/admin/mx/tools", { tag: "TL-900", name: "Test meter", serial: "T-1", station: "RUH", intervalDays: 365, calDueDays: 100 }, T.admin)).s === 409);

  // ---- who sees which authorisations ----
  const mine = (await req("GET", "/api/mx/authorizations", null, T.tech)).j;
  ok("technician sees only own", mine.length > 0 && mine.every((a) => a.username === "tech"));
  ok("supervisor sees all", (await req("GET", "/api/mx/authorizations", null, T.super)).j.some((a) => a.username === "tech3"));
  ok("revoked shown as revoked", mine.some((a) => a.state === "Revoked") && mine.some((a) => a.state === "Valid"));

  // ---- audit trail ----
  const audit = db.prepare("SELECT action FROM audit_log").all().map((r) => r.action);
  ok("audit has maintenance actions", ["/api/mx/work-orders", "/qa", "/api/mx/pm/", "/calibrate", "/api/admin/mx/authorizations"].every((bit) => audit.some((a) => a.includes(bit))));
  ok("server printed no errors", !/Error|error:/.test(out.split("\n").filter((l) => !/ \d{3} \d+ms /.test(l)).join("\n")), out.slice(-400));
  db.close();
  child.kill(); await ended; await sleep(300);
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
  console.log("PASS " + pass + " FAIL " + fails.length);
  fails.forEach((f) => console.log("  FAIL " + f));
  process.exit(fails.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
