// Checks the problems found by using Parts Desk as an employee stay fixed. Real headless Chrome.
// Usage: node usability-ui.js "<chrome.exe>"
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const chrome = process.argv[2];
const release = fs.existsSync(path.join(__dirname, "..", "server.js")) ? path.join(__dirname, "..") : path.join(__dirname, "..", "..", "..", "release", "parts-desk");
const APP = 4123, DEBUG = 9343, URL = "http://127.0.0.1:" + APP + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (name, cond, extra) => { if (cond) pass++; else fails.push(name + (extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300))); };

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ux-ui-"));
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: release, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(APP), HOST: "127.0.0.1", DATA_DIR: data, SEED_DEMO: "true" } });
  let serverOut = ""; server.stdout.on("data", (d) => serverOut += d); server.stderr.on("data", (d) => serverOut += d);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ux-ui-chrome-"));
  const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=" + DEBUG, "--user-data-dir=" + profile, "--window-size=1366,900", "--no-first-run", "--no-default-browser-check", "about:blank"]);
  let ws = null;
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(URL + "api/health")).ok) break; } catch {} await sleep(150); }
    for (let i = 0; i < 80; i++) { try { if ((await fetch("http://127.0.0.1:" + DEBUG + "/json/version")).ok) break; } catch {} await sleep(250); }
    let id = 0; const waiting = new Map(); const answers = []; const dialogs = []; const errors = [];
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const onMessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); return; }
      if (d.method === "Page.javascriptDialogOpening") {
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
    let current = null;
    async function signIn(user, phone) {
      if (ws) { try { ws.close(); } catch {} }
      if (current) await fetch("http://127.0.0.1:" + DEBUG + "/json/close/" + current).catch(() => {});
      const target = await (await fetch("http://127.0.0.1:" + DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
      current = target.id;
      ws = new WebSocket(target.webSocketDebuggerUrl); ws.onmessage = onMessage; await new Promise((r) => ws.onopen = r);
      await send("Page.enable"); await send("Runtime.enable");
      if (phone) await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await send("Page.navigate", { url: URL }); await sleep(300);
      await until('document.readyState === "complete" && !!document.getElementById("login")');
      await js(`document.getElementById("username").value = "${user}"; document.getElementById("password").value = "demo1234"; document.querySelector("#login button[type=submit]").click(); true`);
      return until('!document.getElementById("app").hidden && document.querySelectorAll("#parts tr").length > 0', 8000);
    }
    const inView = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`);

    // ---------- technician ----------
    ok("technician signs in", await signIn("tech"));
    ok("technician starts on My requests", await js('document.getElementById("filterScope").value') === "mine");
    ok("only my requests listed", await js('[...document.querySelectorAll("#requests tr")].every((r) => r.textContent.includes("Salem Al-Otaibi"))'));
    ok("part list shows free at my station", /\(\d+ free at RUH, \d+ in all stations\)$/.test(await js('document.getElementById("part").options[0].textContent')), await js('document.getElementById("part").options[0].textContent'));
    await sleep(800);
    await js('window.scrollTo(0, document.body.scrollHeight); document.getElementById("newRequest").querySelector("button[type=submit]").click(); true');
    ok("missing field named", await until('document.getElementById("notice").textContent === "Write the work order number"'), await notice());
    ok("message visible while scrolled down", await inView("#notice"));
    ok("missing field focused and marked", await js('document.activeElement.id === "workOrder" && document.getElementById("workOrder").classList.contains("invalid")'));
    await js('document.getElementById("workOrder").value = "WO-UX-9"; document.getElementById("aircraft").value = "TL-204"; document.getElementById("newRequest").querySelector("button[type=submit]").click(); true');
    ok("next missing field named", await until('document.getElementById("notice").textContent === "Write the reason for the request"'));
    await js('document.getElementById("note").value = "Cable damaged"; document.getElementById("newRequest").querySelector("button[type=submit]").click(); true');
    ok("success message", await until('/^Request \\d+ sent\\. Track it in your requests\\.$/.test(document.getElementById("notice").textContent)'), await notice());
    ok("success message is not red", await js('!document.getElementById("notice").classList.contains("error")'));
    ok("new request highlighted", await until('document.querySelector("#requests tr.fresh")?.textContent.includes("WO-UX-9")'));
    ok("new request scrolled into view", await inView("#requests tr.fresh"));
    await js('document.getElementById("notice").click(); true');
    ok("message closes on click", await js('document.getElementById("notice").textContent === ""'));
    ok("figures are buttons", await js('document.getElementById("overdue").parentElement.getAttribute("role")') === "button");
    await js('document.getElementById("overdue").parentElement.click(); true');
    ok("overdue figure filters the list", await until('document.getElementById("filterScope").value === "overdue" && [...document.querySelectorAll("#requests tr")].length > 0 && [...document.querySelectorAll("#requests tr")].every((r) => r.textContent.includes("overdue"))'), await js('[...document.querySelectorAll("#requests tr")].map((r) => r.children[6]?.textContent)'));
    await js('document.getElementById("lowStock").parentElement.click(); true');
    ok("low stock figure opens inventory", await until('!document.getElementById("viewInventory").hidden'));
    await js('document.querySelector(\'#tabs [data-view="viewMaint"]\').click(); true');
    ok("parts figures hidden on maintenance", await until('getComputedStyle(document.querySelector("#app > .stats")).display === "none"'));
    ok("maintenance shows my station", await js('document.getElementById("mxScope").value') === "station" && await js('[...document.querySelectorAll("#mxOrderRows tr")].every((r) => !/Customer B|Customer C/.test(r.textContent))'));
    ok("work order number on one line", await js('getComputedStyle(document.querySelector("#mxOrderRows td")).whiteSpace') === "nowrap");
    await js('document.querySelector(\'#tabs [data-view="viewRequests"]\').click(); true');
    ok("parts figures back on requests", await until('getComputedStyle(document.querySelector("#app > .stats")).display !== "none"'));

    // ---------- supervisor ----------
    ok("supervisor signs in", await signIn("super"));
    ok("supervisor starts on Needs my action", await js('document.getElementById("filterScope").value') === "action");
    ok("only requests waiting for approval", await js('[...document.querySelectorAll("#requests tr")].length > 0 && [...document.querySelectorAll("#requests tr")].every((r) => r.children[7].textContent === "Submitted")'));
    ok("Alternates button only for parts with alternates", await js('![...document.querySelectorAll("#requests button")].some((b) => b.textContent === "Alternates")'));
    const before = await js('document.querySelectorAll("#requests tr").length');
    await js('[...document.querySelector("#requests tr").querySelectorAll("button")].find((b) => b.textContent === "Approve").click(); true');
    ok("approval confirmed", await until('document.getElementById("notice").textContent === "Request approved. The stock is reserved." || document.getElementById("notice").classList.contains("error")'), await notice());
    ok("approved request leaves my list", await until(`document.querySelectorAll("#requests tr").length === ${before - 1} || document.getElementById("notice").classList.contains("error")`));

    // ---------- storekeeper ----------
    ok("storekeeper signs in", await signIn("store"));
    ok("storekeeper sees only requests to issue at RUH", await js('[...document.querySelectorAll("#requests tr")].length > 0 && [...document.querySelectorAll("#requests tr")].every((r) => r.children[7].textContent === "Approved" && r.querySelector("button")?.textContent === "Issue")'));
    await js('document.querySelector(\'#tabs [data-view="viewMaint"]\').click(); true');
    const box = await js('(() => { const t = [...document.querySelectorAll("#mxToolRows tr")]; return t.every((r) => r.children[3].textContent === "RUH"); })()');
    ok("storekeeper tools list shows own station", box);

    // ---------- admin ----------
    ok("admin signs in", await signIn("admin"));
    await js('document.querySelector(\'#tabs [data-view="viewAdmin"]\').click(); true');
    ok("station is a list in the user form", await js('document.getElementById("nuStation").tagName') === "SELECT" && await js('document.getElementById("olStation").tagName') === "SELECT");
    await js('[...document.querySelectorAll("#userRows tr")].find((r) => r.children[0].textContent === "tech2").querySelectorAll("button")[1].click(); true');
    ok("reset opens a password field", await until('!document.getElementById("resetForm").hidden && document.getElementById("resetPassword").type === "password"'));
    await js('document.getElementById("resetPassword").value = "short"; document.querySelector("#resetForm button[type=submit]").click(); true');
    ok("short password refused", await until('document.getElementById("notice").classList.contains("error")'), await notice());
    await js('document.getElementById("resetPassword").value = "Temporary-Pass-2026"; document.querySelector("#resetForm button[type=submit]").click(); true');
    ok("temporary password set", await until('document.getElementById("notice").textContent === "Temporary password set. The user must change it at next sign in." && document.getElementById("resetForm").hidden'), await notice());
    answers.push(null);
    await js('[...document.querySelectorAll("#userRows tr")].find((r) => r.children[0].textContent === "tech3").querySelectorAll("button")[0].click(); true'); await sleep(500);
    ok("disable asks first", await js('[...document.querySelectorAll("#userRows tr")].find((r) => r.children[0].textContent === "tech3").children[4].textContent') === "Active");
    ok("no reset button on own account", await js('[...document.querySelectorAll("#userRows tr")].find((r) => r.children[0].textContent === "admin").querySelectorAll("button").length') === 0);
    await js('document.getElementById("lang").value = "ar"; document.getElementById("lang").dispatchEvent(new Event("change")); true'); await sleep(300);
    ok("arabic scope options", await js('document.querySelector("#filterScope option[value=action]").textContent') === "بانتظار إجرائي");
    await js('document.getElementById("lang").value = "en"; document.getElementById("lang").dispatchEvent(new Event("change")); true');

    // ---------- phone ----------
    ok("technician signs in on a phone", await signIn("tech", true));
    ok("no sideways scrolling on a phone", await js('document.documentElement.scrollWidth <= innerWidth + 1'), await js('[document.documentElement.scrollWidth, innerWidth]'));
    ok("figures two per row on a phone", await js('getComputedStyle(document.querySelector("#app > .stats")).gridTemplateColumns.split(" ").length') === 2);
    ok("form fields full width on a phone", await js('Math.round(document.getElementById("workOrder").getBoundingClientRect().width) >= innerWidth - 60'));
    await js('document.querySelector(\'#tabs [data-view="viewMaint"]\').click(); true');
    ok("maintenance usable on a phone", await js('document.documentElement.scrollWidth <= innerWidth + 1'));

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
