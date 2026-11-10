// Clicks every Sustainment Desk button in real headless Chrome, as each role.
// Usage: node maintenance-ui.js "<chrome.exe>"
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const chrome = process.argv[2];
const release = fs.existsSync(path.join(__dirname, "..", "server.js")) ? path.join(__dirname, "..") : path.join(__dirname, "..", "..", "..", "release", "parts-desk");
const APP = 4122, DEBUG = 9342, URL = "http://127.0.0.1:" + APP + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (name, cond, extra) => { if (cond) pass++; else fails.push(name + (extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300))); };

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "mx-ui-"));
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: release, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(APP), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  let serverOut = ""; server.stdout.on("data", (d) => serverOut += d); server.stderr.on("data", (d) => serverOut += d);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mx-ui-chrome-"));
  const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=" + DEBUG, "--user-data-dir=" + profile, "--window-size=1500,1000", "--no-first-run", "--no-default-browser-check", "about:blank"]);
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
    const until = async (expression, ms = 5000) => { for (let t = 0; t < ms; t += 100) { if (await js(expression)) return true; await sleep(100); } return false; };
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
    // Each person gets a fresh browser tab, like a separate employee. Headless Chrome stops showing
    // prompts on a tab after a number of them, so one long-lived tab would hide real results.
    let current = null;
    async function newTab() {
      if (ws) { try { ws.close(); } catch {} }
      if (current) { await fetch("http://127.0.0.1:" + DEBUG + "/json/close/" + current).catch(() => {}); }
      const target = await (await fetch("http://127.0.0.1:" + DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
      current = target.id;
      ws = new WebSocket(target.webSocketDebuggerUrl); ws.onmessage = onMessage; await new Promise((r) => ws.onopen = r);
      await send("Page.enable"); await send("Runtime.enable");
    }
    async function signIn(user) {
      await newTab();
      await send("Page.navigate", { url: URL }); await sleep(300);
      await until('document.readyState === "complete" && !!document.getElementById("login")');
      await js(`document.getElementById("username").value = "${user}"; document.getElementById("password").value = "demo1234"; document.querySelector("#login button[type=submit]").click(); true`);
      const okIn = await until('!document.getElementById("app").hidden && document.querySelectorAll("#mxAssetRows tr").length > 0', 8000);
      await js('document.querySelector(\'[data-view="viewMaint"]\').click(); true');
      return okIn && await js('!document.getElementById("viewMaint").hidden');
    }
    const clickIn = (selector, rowText, label) => js(`(() => { const row = [...document.querySelectorAll(${JSON.stringify(selector)})].find((r) => r.textContent.includes(${JSON.stringify(rowText)})); if (!row) return "no row"; const b = [...row.querySelectorAll("button")].find((x) => x.textContent === ${JSON.stringify(label)}); if (!b) return "no button"; b.click(); return "ok"; })()`);
    const rowText = (selector, text) => js(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((r) => r.textContent.includes(${JSON.stringify(text)}))?.textContent || ""`);
    const pickTool = (box, tag) => js(`(() => { const l = [...document.querySelectorAll("#${box} label")].find((x) => x.textContent.trim().startsWith("${tag} ")); if (!l) return false; l.querySelector("input").checked = true; return true; })()`);

    // ---------- technician ----------
    ok("technician opens maintenance", await signIn("tech"));
    ok("nine readiness cards", await js('document.querySelectorAll("#mxCards div").length') === 9);
    ok("customer readiness rows", await js('document.querySelectorAll("#mxCustomerRows tr").length') === 3);
    ok("order form shown to technician", await js('!document.getElementById("mxNewOrder").hidden && document.getElementById("mxAdmin").hidden'));
    ok("only own station equipment in the form", await js('[...document.getElementById("moAsset").options].every((o) => /^(RDR-10|GEN-201|UPS-301)/.test(o.textContent))'));
    await js(`(() => { const s = document.getElementById("moAsset"); s.value = [...s.options].find((o) => o.textContent.startsWith("RDR-101")).value; document.getElementById("moPriority").value = "Critical"; document.getElementById("moAssetStatus").value = "Down"; document.getElementById("moFault").value = "No video on display"; document.querySelector("#mxNewOrder button[type=submit]").click(); return true; })()`);
    ok("open work order", await until('[...document.querySelectorAll("#mxOrderRows tr")].some((r) => r.textContent.includes("RDR-101") && r.textContent.includes("No video") === false && r.textContent.includes("Open"))') && /^Work order MWO-\d+ opened/.test(await js('document.getElementById("mxMessage").textContent')), await notice());
    const number = (/MWO-\d+/.exec(await js('document.getElementById("mxMessage").textContent')) || [""])[0];
    ok("equipment shows down", (await rowText("#mxAssetRows tr", "RDR-101")).includes("Down"));
    ok("start button", await clickIn("#mxOrderRows tr", number, "Start") === "ok");
    ok("in work", await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("In work")`), await notice());
    answers.push("Display driver board");
    ok("waiting for parts button", await clickIn("#mxOrderRows tr", number, "Waiting for parts") === "ok");
    ok("awaiting parts", await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("Awaiting parts")`) && dialogs.at(-1).includes("Use " + number + " as the work order"), dialogs.at(-1));
    await clickIn("#mxOrderRows tr", number, "Start");
    await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("In work")`);
    ok("send to quality opens form", await clickIn("#mxOrderRows tr", number, "Send to quality") === "ok" && await js('!document.getElementById("mxSubmit").hidden'));
    const offered = await js('[...document.querySelectorAll("#msTools label")].map((l) => l.textContent.trim().split(" ")[0]).join()');
    ok("only calibrated tools at my station offered", offered.split(",").sort().join() === "TL-001,TL-002", offered);
    await js('document.getElementById("msCancel").click(); true');
    ok("cancel hides form", await js('document.getElementById("mxSubmit").hidden'));
    await clickIn("#mxOrderRows tr", number, "Send to quality");
    await js('document.querySelector("#mxSubmit button[type=submit]").click(); true');
    ok("missing findings named and focused", await until('document.getElementById("notice").textContent === "Write what you found"') && await js('document.activeElement.id') === "msFindings");
    await js('document.getElementById("msFindings").value = "x"; document.getElementById("msAction").value = "y"; document.querySelector("#mxSubmit button[type=submit]").click(); true');
    ok("missing tools explained by the server", await until('document.getElementById("notice").textContent === "Choose the measuring tools you used"'), await notice());
    await pickTool("msTools", "TL-001");
    await js('document.getElementById("msFindings").value = "Driver board failed"; document.getElementById("msAction").value = "Replaced board, tested video"; document.querySelector("#mxSubmit button[type=submit]").click(); true');
    ok("awaiting quality", await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("Awaiting QA")`), await notice());
    ok("technician has no quality button", await clickIn("#mxOrderRows tr", number, "Quality check") === "no button");
    ok("record pm button", await clickIn("#mxPmRows tr", "RDR-101", "Record done") === "ok" && await js('!document.getElementById("mxPmForm").hidden'));
    await pickTool("mpTools", "TL-002");
    await js('document.getElementById("mpFindings").value = "Within limits"; document.querySelector("#mxPmForm button[type=submit]").click(); true');
    ok("pm recorded", await until('[...document.querySelectorAll("#mxPmRows tr")].find((r) => r.textContent.includes("RDR-101"))?.textContent.includes("Planned")'), await notice());
    answers.push("degraded", "Smoke at start");
    ok("change status button", await clickIn("#mxAssetRows tr", "GEN-201", "Change status") === "ok");
    ok("status changed", await until('[...document.querySelectorAll("#mxAssetRows tr")].find((r) => r.textContent.includes("GEN-201"))?.textContent.includes("Degraded")'), await notice());
    await clickIn("#mxAssetRows tr", "GEN-201", "Change status");
    ok("status is chosen from a list without the current one", await until('document.getElementById("ask").open && [...document.getElementById("askSelect").options].map((o) => o.value).join() === "Operational,Down"'));
    answers.push(null);
    ok("cancel closes the question", await until('!document.getElementById("ask").open'));
    ok("history button", await clickIn("#mxAssetRows tr", "GEN-201", "History") === "ok" && await until('!document.getElementById("mxDetail").hidden && document.getElementById("mxDetailList").textContent.includes("Smoke at start")'));
    await js('document.getElementById("mxDetailClose").click(); true');
    ok("close detail", await js('document.getElementById("mxDetail").hidden'));
    ok("technician sees own authorisations only", await js('[...document.querySelectorAll("#mxAuthRows tr")].every((r) => r.textContent.includes("Salem Al-Otaibi"))'));

    // ---------- supervisor ----------
    ok("supervisor opens maintenance", await signIn("super"));
    ok("quality button", await clickIn("#mxOrderRows tr", number, "Quality check") === "ok" && await js('!document.getElementById("mxQa").hidden'));
    await js('document.getElementById("mqDecision").value = "reject"; document.getElementById("mqNote").value = "Alarm log missing"; document.querySelector("#mxQa button[type=submit]").click(); true');
    ok("returned to technician", await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("In work")`), await notice());
    ok("details button", await clickIn("#mxOrderRows tr", number, "Details") === "ok" && await until('document.getElementById("mxDetailList").textContent.includes("Returned by quality: Alarm log missing")'));

    // ---------- technician resubmits ----------
    await signIn("tech");
    await clickIn("#mxOrderRows tr", number, "Send to quality");
    await pickTool("msTools", "TL-001");
    await js('document.getElementById("msFindings").value = "Driver board failed"; document.getElementById("msAction").value = "Replaced board, alarm log attached"; document.querySelector("#mxSubmit button[type=submit]").click(); true');
    ok("resubmitted", await until(`[...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent.includes("Awaiting QA")`), await notice());

    // ---------- supervisor releases ----------
    await signIn("super");
    await clickIn("#mxOrderRows tr", number, "Quality check");
    await js('document.getElementById("mqDecision").value = "release"; document.getElementById("mqAssetStatus").value = "Operational"; document.getElementById("mqNote").value = "Video and alarms checked"; document.querySelector("#mxQa button[type=submit]").click(); true');
    ok("released with certificate", await until(`![...document.querySelectorAll("#mxOrderRows tr")].some((r) => r.textContent.includes("${number}"))`) && /^Released\. Certificate of release CRS-\d+$/.test(await js('document.getElementById("mxMessage").textContent')), await notice());
    ok("equipment operational", (await rowText("#mxAssetRows tr", "RDR-101")).includes("Operational"));
    await js('document.getElementById("mxOrderFilter").value = "all"; document.getElementById("mxOrderFilter").dispatchEvent(new Event("change")); true');
    ok("all filter shows closed with CRS", await until(`/CRS-\\d+/.test([...document.querySelectorAll("#mxOrderRows tr")].find((r) => r.textContent.includes("${number}"))?.textContent || "")`));
    await js('document.getElementById("mxScope").value = "all"; document.getElementById("mxScope").dispatchEvent(new Event("change")); true');
    ok("supervisor sees all authorisations", await until('[...document.querySelectorAll("#mxAuthRows tr")].some((r) => r.textContent.includes("Nawaf"))'), await js('[...document.querySelectorAll("#mxAuthRows tr")].length'));

    // ---------- storekeeper calibrates ----------
    await signIn("store");
    ok("storekeeper has no order form", await js('document.getElementById("mxNewOrder").hidden'));
    answers.push("CAL-2026-114");
    ok("calibration button", await clickIn("#mxToolRows tr", "TL-003", "Record calibration") === "ok");
    ok("tool calibrated", await until('[...document.querySelectorAll("#mxToolRows tr")].find((r) => r.textContent.includes("TL-003"))?.textContent.includes("Calibrated")'), await notice());
    ok("other station tools hidden in my station view", await clickIn("#mxToolRows tr", "TL-011", "Record calibration") === "no row");

    // ---------- admin ----------
    await signIn("admin");
    ok("admin forms shown", await js('!document.getElementById("mxAdmin").hidden'));
    await js('document.getElementById("eqTag").value = "rdr-900"; document.getElementById("eqName").value = "Test radar"; document.getElementById("eqType").value = "Surveillance radar"; document.getElementById("eqCustomer").value = "Customer D"; document.getElementById("eqSite").value = "Test Site"; document.getElementById("eqSerial").value = "SR-9"; document.querySelector("#mxNewAsset button[type=submit]").click(); true');
    ok("add equipment", await until('[...document.querySelectorAll("#mxAssetRows tr")].some((r) => r.textContent.includes("RDR-900"))'), await notice());
    await js(`(() => { const s = document.getElementById("plAsset"); s.value = [...s.options].find((o) => o.textContent.startsWith("RDR-900")).value; document.getElementById("plTask").value = "Weekly test"; document.getElementById("plInterval").value = "7"; document.querySelector("#mxNewPlan button[type=submit]").click(); return true; })()`);
    ok("add plan", await until('[...document.querySelectorAll("#mxPmRows tr")].some((r) => r.textContent.includes("Weekly test"))'), await notice());
    await js('document.getElementById("ntTag").value = "tl-900"; document.getElementById("ntName").value = "Test meter"; document.getElementById("ntSerial").value = "T-9"; document.getElementById("ntInterval").value = "365"; document.getElementById("ntDue").value = "100"; document.querySelector("#mxNewTool button[type=submit]").click(); true');
    ok("add tool", await until('[...document.querySelectorAll("#mxToolRows tr")].some((r) => r.textContent.includes("TL-900"))'), await notice());
    await js('document.getElementById("nzUser").value = "tech2"; document.getElementById("nzScope").value = "Simulator"; document.getElementById("nzDays").value = "90"; document.querySelector("#mxNewAuth button[type=submit]").click(); true');
    ok("grant authorisation", await until('[...document.querySelectorAll("#mxAuthRows tr")].some((r) => r.textContent.includes("Majed") && r.textContent.includes("Simulator") && r.textContent.includes("Valid"))'), await notice());
    answers.push(null);
    await clickIn("#mxAuthRows tr", "Simulator", "Revoke"); await sleep(500);
    ok("revoke asks first", dialogs.at(-1).startsWith("ask: Revoke Simulator for") && await js('[...document.querySelectorAll("#mxAuthRows tr")].some((r) => r.textContent.includes("Majed") && r.textContent.includes("Simulator") && r.textContent.includes("Valid"))'));
    answers.push("yes");
    await clickIn("#mxAuthRows tr", "Majed", "Revoke");
    ok("revoked", await until('[...document.querySelectorAll("#mxAuthRows tr")].some((r) => r.textContent.includes("Revoked"))'), await notice());

    // ---------- Arabic ----------
    await js('document.getElementById("lang").value = "ar"; document.getElementById("lang").dispatchEvent(new Event("change")); true'); await sleep(400);
    const arabic = [await js('document.querySelector(\'[data-view="viewMaint"]\').textContent'), await js('document.querySelector("#mxCards span").textContent')];
    ok("arabic tab and cards", arabic[0] === "الصيانة" && arabic[1] === "الجاهزية خلال 30 يومًا", arabic);
    await js('document.getElementById("lang").value = "en"; document.getElementById("lang").dispatchEvent(new Event("change")); true');

    ok("no page errors", errors.length === 0, errors);
    ok("server had no errors", !/Error|error:/.test(serverOut.split("\n").filter((l) => !/ \d{3} \d+ms /.test(l)).join("\n")), serverOut.slice(-500));
  } catch (error) {
    fails.push("crashed: " + (error.stack || error));
  }
  clearInterval(globalThis.__answerLoop); try { ws.close(); } catch {}
  browser.kill(); server.kill(); await sleep(600);
  for (const d of [data, profile]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  console.log("PASS " + pass + " FAIL " + fails.length);
  fails.forEach((f) => console.log("  FAIL " + f));
  process.exit(fails.length ? 1 : 0);
})();
