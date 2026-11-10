// Takes a picture of every Parts Desk screen, for each role, at desktop and phone size, so the
// layout can be reviewed by eye. Usage: node screens.js "<chrome.exe>" <output folder>
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const [chrome, outDir] = process.argv.slice(2);
const release = fs.existsSync(path.join(__dirname, "..", "server.js")) ? path.join(__dirname, "..") : path.join(__dirname, "..", "..", "..", "release", "parts-desk");
const APP = 4124, DEBUG = 9344, URL = "http://127.0.0.1:" + APP + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = [
  // [file name, user (or null for the sign in page), view, width, language]
  ["login-desktop", null, null, 1366, "en"],
  ["login-phone", null, null, 390, "en"],
  ["login-arabic", null, null, 1366, "ar"],
  ["tech-requests", "tech", "viewRequests", 1366, "en"],
  ["tech-maintenance", "tech", "viewMaint", 1366, "en"],
  ["super-requests", "super", "viewRequests", 1366, "en"],
  ["store-lots", "store", "viewLots", 1366, "en"],
  ["store-purchasing", "store", "viewPurchasing", 1366, "en"],
  ["admin-inventory", "admin", "viewInventory", 1366, "en"],
  ["admin-reports", "admin", "viewReports", 1366, "en"],
  ["admin-rotables", "admin", "viewRotables", 1366, "en"],
  ["admin-suspect", "admin", "viewSuspect", 1366, "en"],
  ["admin-import", "admin", "viewImport", 1366, "en"],
  ["admin-admin", "admin", "viewAdmin", 1366, "en"],
  ["admin-maintenance", "admin", "viewMaint", 1366, "en"],
  ["tech-requests-arabic", "tech", "viewRequests", 1366, "ar"],
  ["tech-maintenance-arabic", "tech", "viewMaint", 1366, "ar"],
  ["tech-requests-phone", "tech", "viewRequests", 390, "en"],
  ["tech-maintenance-phone", "tech", "viewMaint", 390, "en"],
  ["super-requests-phone-arabic", "super", "viewRequests", 390, "ar"]
];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "screens-"));
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: release, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(APP), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "screens-chrome-"));
  const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=" + DEBUG, "--user-data-dir=" + profile, "--window-size=1366,900", "--no-first-run", "about:blank"]);
  let ws = null;
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(URL + "api/health")).ok) break; } catch {} await sleep(150); }
    for (let i = 0; i < 80; i++) { try { if ((await fetch("http://127.0.0.1:" + DEBUG + "/json/version")).ok) break; } catch {} await sleep(250); }
    let id = 0; const waiting = new Map();
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const js = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
    const until = async (expression, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (await js(expression)) return true; await sleep(100); } return false; };
    let current = null;
    for (const [name, user, view, width, lang] of shots) {
      if (ws) { try { ws.close(); } catch {} }
      if (current) await fetch("http://127.0.0.1:" + DEBUG + "/json/close/" + current).catch(() => {});
      const target = await (await fetch("http://127.0.0.1:" + DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
      current = target.id;
      ws = new WebSocket(target.webSocketDebuggerUrl);
      ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
      await new Promise((r) => ws.onopen = r);
      await send("Page.enable"); await send("Runtime.enable");
      await send("Emulation.setDeviceMetricsOverride", { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send("Page.navigate", { url: URL }); await sleep(300);
      await until('document.readyState === "complete" && !!document.getElementById("login")');
      await js(`try { localStorage.setItem("parts-desk-lang", "${lang}"); } catch {} document.getElementById("lang").value = "${lang}"; document.getElementById("lang").dispatchEvent(new Event("change")); true`);
      if (user) {
        await js(`document.getElementById("username").value = "${user}"; document.getElementById("password").value = "demo1234"; document.querySelector("#login button[type=submit]").click(); true`);
        await until('!document.getElementById("app").hidden && document.querySelectorAll("#parts tr").length > 0');
        await js(`document.querySelector('#tabs [data-view="${view}"]').click(); window.scrollTo(0, 0); true`);
        await sleep(700);
      }
      await sleep(300);
      const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(shot.result.data, "base64"));
      console.log("saved", name);
    }
  } catch (error) {
    console.error(error);
  }
  try { ws.close(); } catch {}
  browser.kill(); server.kill(); await sleep(600);
  for (const d of [data, profile]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
})();
