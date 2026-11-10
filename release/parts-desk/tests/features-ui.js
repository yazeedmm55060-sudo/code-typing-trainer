// Clicks every new button of the product features in real headless Chrome.
// Usage: node features-ui.js "<chrome.exe>"   (run from release/parts-desk/tests or build-source/product/tests)
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const chrome = process.argv[2];
const release = fs.existsSync(path.join(__dirname, "..", "server.js")) ? path.join(__dirname, "..") : path.join(__dirname, "..", "..", "..", "release", "parts-desk");
const APP = 4119, DEBUG = 9341, URL = "http://127.0.0.1:" + APP + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (name, cond, extra) => { if (cond) pass++; else fails.push(name + (extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300))); };

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "pd-ui-"));
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: release, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(APP), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  let serverOut = ""; server.stdout.on("data", (d) => serverOut += d); server.stderr.on("data", (d) => serverOut += d);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pd-ui-chrome-"));
  const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=" + DEBUG, "--user-data-dir=" + profile, "--window-size=1500,1000", "--no-first-run", "--no-default-browser-check", "about:blank"]);
  const cleanup = async () => { try { ws.close(); } catch {} browser.kill(); server.kill(); await sleep(600); for (const d of [data, profile]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };
  let ws;
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(URL + "api/health")).ok) break; } catch {} await sleep(150); }
    for (let i = 0; i < 80; i++) { try { if ((await fetch("http://127.0.0.1:" + DEBUG + "/json/version")).ok) break; } catch {} await sleep(250); }
    let id = 0; const waiting = new Map(); const answers = []; const dialogs = []; const errors = [];
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const onMessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); return; }
      if (d.method === "Page.javascriptDialogOpening") {
        dialogs.push(d.params.type + ": " + d.params.message);
        const answer = answers.length ? answers.shift() : "";
        ws.send(JSON.stringify({ id: ++id, method: "Page.handleJavaScriptDialog", params: { accept: answer !== null, promptText: answer || "" } }));
      }
      if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
      if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value || a.description).join(" "));
    };
    const js = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? "EXC " + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
    const until = async (expression, ms = 4000) => { for (let t = 0; t < ms; t += 100) { if (await js(expression)) return true; await sleep(100); } return false; };
    const settle = () => sleep(500);
    const notice = () => js('document.getElementById("notice").textContent');

    // Answers the in-page question box the way a person would: type or choose, then OK or Cancel.
    let answering = false;
    let lastAnswered = null;
    // A call on a tab that was just closed never answers; give up after a moment so the loop keeps going.
    const loopJs = (expression) => Promise.race([js(expression), sleep(1500).then(() => null)]);
    const answerLoop = globalThis.__answerLoop = setInterval(async () => {
      if (answering || !ws || ws.readyState !== 1) return;
      answering = true;
      try {
        const seq = await loopJs('document.getElementById("ask")?.open ? document.getElementById("ask").dataset.seq : null');
        // Wait until the test has given an answer; never cancel on its behalf.
        if (seq && seq !== lastAnswered && answers.length) {
          lastAnswered = seq;
          const text = await loopJs('document.getElementById("askText").textContent');
          {
            const answer = answers.length ? answers.shift() : null;
            dialogs.push("ask: " + text);
            await loopJs(answer === null
              ? 'document.getElementById("askCancel").click(); true'
              : `(() => { const a = ${JSON.stringify(String(answer))}; const i = document.getElementById("askInput"); const s = document.getElementById("askSelect");
                  if (!s.hidden) { const o = [...s.options].find((x) => x.value.toLowerCase() === a.toLowerCase()); if (o) s.value = o.value; }
                  if (!i.hidden) i.value = a; document.getElementById("askOk").click(); return true; })()`);
          }
        }
      } catch {}
      answering = false;
    }, 120);
    // A fresh tab per person, like separate employees. Headless Chrome stops showing prompts
    // on one tab after a number of them, which made results depend on timing.
    let current = null;
    async function newTab() {
      if (ws) { try { ws.close(); } catch {} }
      if (current) { await fetch("http://127.0.0.1:" + DEBUG + "/json/close/" + current).catch(() => {}); }
      const target = await (await fetch("http://127.0.0.1:" + DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
      current = target.id;
      ws = new WebSocket(target.webSocketDebuggerUrl); ws.onmessage = onMessage; await new Promise((r) => ws.onopen = r);
      await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
    }

    async function signIn(user) {
      await newTab();
      await send("Page.navigate", { url: URL }); await sleep(300);
      await until('document.readyState === "complete" && !!document.getElementById("login")');
      await js(`document.getElementById("username").value = "${user}"; document.getElementById("password").value = "demo1234"; document.querySelector("#login button[type=submit]").click(); true`);
      const signedIn = await until('!document.getElementById("app").hidden && document.querySelectorAll("#parts tr").length > 0', 6000);
      await js('document.getElementById("filterScope").value = "all"; document.getElementById("filterScope").dispatchEvent(new Event("change")); true');
      await until('document.querySelectorAll("#requests tr").length > 5');
      return signedIn;
    }
    const tab = (view) => js(`document.querySelector('[data-view="${view}"]').click(); !document.getElementById("${view}").hidden`);
    // click the first button with this text inside a row whose text contains `rowText`
    const clickIn = (selector, rowText, label) => js(`(() => { const row = [...document.querySelectorAll(${JSON.stringify(selector)})].find((r) => r.textContent.includes(${JSON.stringify(rowText)})); if (!row) return "no row"; const b = [...row.querySelectorAll("button")].find((x) => x.textContent === ${JSON.stringify(label)}); if (!b) return "no button"; b.click(); return "ok"; })()`);
    const api = async (token, method, p, body) => (await fetch(URL + p.replace(/^\//, ""), { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: body ? JSON.stringify(body) : undefined })).json();

    // test data through the API: an original part with no stock and an alternate with stock at RUH
    const admin = (await api("", "POST", "/api/login", { username: "admin", password: "demo1234" })).token;
    const mk = async (number) => (await api(admin, "POST", "/api/admin/parts", { number, name: "UI " + number, ata: "32", unit: "EA", condition: "New", minimum: 1, unitCost: 500, supplier: "UI Supplier", leadDays: 5 })).id;
    const orig = await mk("UI-ORIG"), alt = await mk("UI-ALT");
    await api(admin, "POST", "/api/admin/opening-lots", { partId: alt, quantity: 6, lotNumber: "UI-LOT-1", certificate: "UI-CERT", station: "RUH", bin: "U-1" });

    // ---------- admin ----------
    ok("admin signs in", await signIn("admin"));
    ok("import tab shown to admin", await js('!document.getElementById("importTab").hidden'));
    ok("new tiles", await js('document.getElementById("inRepair").textContent === "0" && document.getElementById("suspectOpen").textContent === "0"'));
    ok("inventory has new columns", await js('document.querySelector("#parts tr").children.length === 14'));
    ok("admin tab", await tab("viewAdmin"));
    ok("alternate selects filled", await js(`document.getElementById("naPart").options.length > 30`));
    await js(`document.getElementById("naPart").value = "${orig}"; document.getElementById("naAlternate").value = "${alt}"; document.getElementById("naNote").value = "IPC 32-41 item 10"; document.querySelector("#newAlternate button[type=submit]").click(); true`);
    ok("link parts from the form", await until('[...document.querySelectorAll("#alternateRows tr")].some((r) => r.textContent.includes("UI-ORIG") && r.textContent.includes("IPC 32-41"))'), await notice());
    answers.push(null);
    ok("remove asks first", await clickIn("#alternateRows tr", "UI-ORIG", "Remove") === "ok");
    await settle();
    ok("cancelled remove keeps the link", dialogs.at(-1)?.startsWith("ask: Remove the link between UI-ORIG and UI-ALT?") && await js('[...document.querySelectorAll("#alternateRows tr")].some((r) => r.textContent.includes("UI-ORIG"))'), dialogs.at(-1));
    answers.push("yes");
    await clickIn("#alternateRows tr", "UI-ORIG", "Remove");
    ok("confirmed remove", await until('![...document.querySelectorAll("#alternateRows tr")].some((r) => r.textContent.includes("UI-ORIG"))'));
    await js(`document.getElementById("naPart").value = "${orig}"; document.getElementById("naAlternate").value = "${alt}"; document.getElementById("naNote").value = "IPC 32-41 item 10"; document.querySelector("#newAlternate button[type=submit]").click(); true`);
    ok("link again", await until('[...document.querySelectorAll("#alternateRows tr")].some((r) => r.textContent.includes("UI-ORIG"))'));
    ok("inventory shows alternates", await until(`[...document.querySelectorAll("#parts tr")].find((r) => r.children[0].textContent === "UI-ORIG")?.children[12].textContent === "1"`));

    ok("import tab", await tab("viewImport"));
    const csvFile = path.join(data, "ui-parts.csv");
    fs.writeFileSync(csvFile, "number,name,ata,unit,condition,minimum,unit_cost,supplier,lead_days\nUI-IMP-1,Imported one,21,EA,New,1,10,S,3\nUI-IMP-2,Imported two,21,EA,New,0,10,S,3\n");
    const badFile = path.join(data, "ui-bad.csv");
    fs.writeFileSync(badFile, "number,name,ata,unit,condition,minimum,unit_cost,supplier,lead_days\nUI-IMP-9,Bad,21,EA,New,x,10,S,3\n");
    const setFile = async (file) => { const doc = await send("DOM.getDocument"); const node = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#importFile" }); await send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [file] }); await js('document.getElementById("importFile").dispatchEvent(new Event("change")); true'); };
    await js('document.getElementById("importCheck").click(); true');
    ok("check without a file explains", await until('document.getElementById("notice").textContent === "Choose a CSV or Excel file"'));
    await setFile(badFile);
    await js('document.getElementById("importCheck").click(); true');
    ok("bad file lists the row", await until('document.getElementById("importErrors").textContent.includes("minimum must be a whole number")') && await js('document.getElementById("importGo").hidden'));
    await setFile(csvFile);
    await js('document.getElementById("importCheck").click(); true');
    ok("good file can be imported", await until('!document.getElementById("importGo").hidden && document.getElementById("importResult").textContent === "All 2 rows are correct. Press Import to save them."'));
    await js('document.getElementById("importKind").value = "stock"; document.getElementById("importKind").dispatchEvent(new Event("change")); true');
    ok("changing the type hides Import", await js('document.getElementById("importGo").hidden'));
    await js('document.getElementById("importKind").value = "parts"; document.getElementById("importCheck").click(); true');
    await until('!document.getElementById("importGo").hidden');
    await js('document.getElementById("importGo").click(); true');
    ok("import saves", await until('document.getElementById("importResult").textContent === "Imported 2 rows."', 6000), await js('document.getElementById("importResult").textContent'));
    ok("imported parts listed", await until('[...document.querySelectorAll("#parts tr")].some((r) => r.children[0].textContent === "UI-IMP-2")'));
    await js('document.getElementById("importTemplate").click(); true'); await settle();
    ok("template download has no error", (await notice()) === "");

    await js('document.getElementById("lang").value = "ar"; document.getElementById("lang").dispatchEvent(new Event("change")); true'); await settle();
    ok("arabic labels", await js('[document.querySelector(\'[data-view="viewRotables"]\').textContent, document.querySelector(\'[data-view="viewSuspect"]\').textContent, document.getElementById("importCheck").textContent].join("|")') === "القطع الدوّارة والإصلاح|القطع المشتبه فيها|فحص الملف");
    ok("arabic import result", await js('document.getElementById("importResult").textContent') === "تم استيراد 2 صف.");
    await js('document.getElementById("lang").value = "en"; document.getElementById("lang").dispatchEvent(new Event("change")); true');

    // ---------- technician ----------
    ok("technician signs in", await signIn("tech"));
    ok("technician has no import tab", await js('document.getElementById("importTab").hidden'));
    ok("technician has no removal form", await js('document.getElementById("removeUnit").hidden'));
    await js(`document.getElementById("part").value = "${orig}"; document.getElementById("part").dispatchEvent(new Event("change")); true`);
    ok("alternate hint", await until('!document.getElementById("altHint").hidden && document.getElementById("altHint").textContent === "Not free here. Alternates free at RUH: UI-ALT (6)"'), await js('document.getElementById("altHint").textContent'));
    await js(`document.getElementById("quantity").value = "2"; document.getElementById("priority").value = "AOG"; document.getElementById("workOrder").value = "WO-UI-1"; document.getElementById("aircraft").value = "HZ-UI1"; document.getElementById("note").value = "Leak"; document.querySelector("#newRequest button[type=submit]").click(); true`);
    ok("technician request", await until('[...document.querySelectorAll("#requests tr")].some((r) => r.textContent.includes("WO-UI-1"))'));
    ok("technician sees no Alternates button", await clickIn("#requests tr", "WO-UI-1", "Alternates") === "no button");

    // ---------- supervisor ----------
    ok("supervisor signs in", await signIn("super"));
    ok("alternates button", await clickIn("#requests tr", "WO-UI-1", "Alternates") === "ok");
    ok("alternates panel", await until('!document.getElementById("altBox").hidden && document.getElementById("altTitle").textContent === "Alternates for UI-ORIG at RUH (need 2, free 0)"'), await js('document.getElementById("altTitle").textContent'));
    answers.push(null);
    await clickIn("#altRows tr", "UI-ALT", "Use this part"); await settle();
    ok("cancelled prompt changes nothing", await js('[...document.querySelectorAll("#requests tr")].find((r) => r.textContent.includes("WO-UI-1")).children[3].textContent') === "UI-ORIG");
    // Chrome blocks a second prompt that follows a cancelled one on the same tab, so continue in a fresh tab.
    await signIn("super");
    await clickIn("#requests tr", "WO-UI-1", "Alternates");
    await until('!document.getElementById("altBox").hidden');
    answers.push("Original not in stock");
    await clickIn("#altRows tr", "UI-ALT", "Use this part");
    ok("use alternate", await until('[...document.querySelectorAll("#requests tr")].find((r) => r.textContent.includes("WO-UI-1")).children[3].textContent === "UI-ALT" && document.getElementById("altBox").hidden'), await notice());
    await clickIn("#requests tr", "WO-UI-1", "History");
    ok("history shows the change", await until('document.getElementById("historyList").textContent.includes("Part changed from UI-ORIG to UI-ALT: Original not in stock")'));
    await clickIn("#requests tr", "WO-UI-1", "Approve");
    ok("approve", await until('[...document.querySelectorAll("#requests tr")].find((r) => r.textContent.includes("WO-UI-1")).children[7].textContent === "Approved"'), await notice());
    ok("close panel button", await js('document.getElementById("altBox").hidden'));

    // ---------- storekeeper ----------
    ok("storekeeper signs in", await signIn("store"));
    await clickIn("#requests tr", "WO-UI-1", "Issue");
    ok("issue", await until('[...document.querySelectorAll("#requests tr")].find((r) => r.textContent.includes("WO-UI-1")).children[7].textContent === "Issued"'), await notice());
    ok("lots tab", await tab("viewLots"));
    answers.push("Wrong certificate");
    ok("suspect button", await clickIn("#lots tr", "UI-LOT-1", "Suspect") === "ok");
    ok("suspect message on the page", await until('document.getElementById("suspectOpen").textContent === "1"') && await until('document.getElementById("notice").textContent === "Lot held at RUH. Aircraft that received it: 1"'), await notice());
    ok("lot shows suspect", await js('[...document.querySelectorAll("#lots tr")].find((r) => r.textContent.includes("UI-LOT-1")).children[7].textContent') === "Suspect");
    ok("suspect tab", await tab("viewSuspect"));
    ok("suspect card with aircraft", await js('document.querySelector("#suspectList .suspect.open")?.textContent.includes("HZ-UI1")'));
    ok("storekeeper cannot close", await js('![...document.querySelectorAll("#suspectList button")].length'));
    ok("rotables tab", await tab("viewRotables"));
    await js(`document.getElementById("ruPart").value = "${orig}"; document.getElementById("ruSerial").value = "ui-777"; document.getElementById("ruAircraft").value = "HZ-UI1"; document.getElementById("ruWorkOrder").value = "WO-UI-2"; document.getElementById("ruReason").value = "Vibration"; document.querySelector("#removeUnit button[type=submit]").click(); true`);
    ok("register removal", await until('[...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-777") && r.textContent.includes("Unserviceable"))'), await notice());
    await js(`document.getElementById("ruPart").value = "${alt}"; document.getElementById("ruSerial").value = "ui-888"; document.getElementById("ruAircraft").value = "HZ-UI2"; document.getElementById("ruWorkOrder").value = "WO-UI-3"; document.getElementById("ruReason").value = "Cracked"; document.querySelector("#removeUnit button[type=submit]").click(); true`);
    await until('[...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-888"))');
    ok("tile counts units", await js('document.getElementById("inRepair").textContent') === "2");

    // ---------- supervisor: repair and suspect ----------
    ok("supervisor again", await signIn("super"));
    await tab("viewRotables");
    ok("send to repair button", await clickIn("#unitRows tr", "UI-777", "Send to repair") === "ok" && await js('!document.getElementById("sendRepair").hidden'));
    await js('document.getElementById("srCancel").click(); true');
    ok("cancel hides the form", await js('document.getElementById("sendRepair").hidden'));
    await clickIn("#unitRows tr", "UI-777", "Send to repair");
    await js('document.getElementById("srVendor").value = "UI Repair Shop"; document.getElementById("srDays").value = "10"; document.getElementById("srQuote").value = "4000"; document.querySelector("#sendRepair button[type=submit]").click(); true');
    ok("sent to repair", await until('[...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-777") && r.textContent.includes("In repair") && /RO-\\d+/.test(r.textContent))'), await notice());
    answers.push("Beyond repair", null);
    await clickIn("#unitRows tr", "UI-888", "Scrap"); await settle();
    ok("scrap asks to confirm", dialogs.at(-1) === "ask: Scrap unit UI-888? This cannot be undone." && await js('[...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-888"))'));
    answers.push("Beyond repair", "yes");
    await clickIn("#unitRows tr", "UI-888", "Scrap");
    ok("scrap unit", await until('![...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-888"))'), await notice());
    await js('document.getElementById("unitFilter").value = "all"; document.getElementById("unitFilter").dispatchEvent(new Event("change")); true');
    ok("all units filter", await until('[...document.querySelectorAll("#unitRows tr")].some((r) => r.textContent.includes("UI-888") && r.textContent.includes("Scrapped"))'));
    await tab("viewSuspect");
    answers.push("Supplier sent the right certificate");
    ok("clear button", await clickIn("#suspectList .suspect.open", "UI-LOT-1", "Clear and release") === "ok");
    ok("suspect cleared", await until('document.getElementById("suspectOpen").textContent === "0" && !!document.querySelector("#suspectList .suspect.closed")'), await notice());
    await tab("viewLots");
    answers.push("Second look");
    await clickIn("#lots tr", "UI-LOT-1", "Suspect");
    await until('document.getElementById("suspectOpen").textContent === "1"');
    await tab("viewSuspect");
    answers.push("Counterfeit", null);
    await clickIn("#suspectList .suspect.open", "UI-LOT-1", "Scrap all stock"); await settle();
    ok("scrap stock asks to confirm", dialogs.at(-1) === "ask: Scrap all remaining stock of lot UI-LOT-1 at every station? This cannot be undone." && await js('document.getElementById("suspectOpen").textContent') === "1");
    answers.push("Counterfeit", "yes");
    await clickIn("#suspectList .suspect.open", "UI-LOT-1", "Scrap all stock");
    ok("scrap stock", await until('document.getElementById("suspectOpen").textContent === "0"'), await notice());
    ok("print button", await js('typeof document.getElementById("suspectPrint").onclick === "object"'));

    // ---------- storekeeper: receive from repair ----------
    ok("storekeeper again", await signIn("store"));
    await tab("viewRotables");
    ok("receive back button", await clickIn("#unitRows tr", "UI-777", "Receive back") === "ok" && await js('!document.getElementById("returnRepair").hidden'));
    await js('document.getElementById("rrCancel").click(); true');
    ok("cancel receive", await js('document.getElementById("returnRepair").hidden'));
    await clickIn("#unitRows tr", "UI-777", "Receive back");
    await js('document.getElementById("rrCertificate").value = "EASA-F1-UI"; document.getElementById("rrBin").value = "R-7"; document.querySelector("#returnRepair button[type=submit]").click(); true');
    ok("received serviceable", await until('document.getElementById("inRepair").textContent === "0"'), await notice());
    await tab("viewLots");
    ok("returned unit is a lot", await until('[...document.querySelectorAll("#lots tr")].some((r) => r.textContent.includes("SN-UI-777"))'));

    ok("no page errors", errors.length === 0, errors);
    ok("server had no errors", !/Error|error:/.test(serverOut.split("\n").filter((l) => !/ \d{3} \d+ms /.test(l)).join("\n")), serverOut.slice(-500));
  } catch (error) {
    fails.push("crashed: " + (error.stack || error));
  }
  await cleanup();
  console.log("PASS " + pass + " FAIL " + fails.length);
  fails.forEach((f) => console.log("  FAIL " + f));
  process.exit(fails.length ? 1 : 0);
})();
