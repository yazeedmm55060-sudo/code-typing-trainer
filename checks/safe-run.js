// Runs a trainer test without risking the trainee's typed work.
// Tests that drive the trainer start from zero progress, and the runner then rewrites
// workspace/parts-desk to match. This copies the folder first and puts it back afterwards.
// Usage: node build-source/safe-run.js <test.js> [args...]
const { spawnSync, execSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const root = path.join(__dirname, "..");
const work = path.join(root, "workspace", "parts-desk");
const [test, ...args] = process.argv.slice(2);
if (!test) {
  console.error("Usage: node build-source/safe-run.js <test.js> [args...]");
  process.exit(2);
}
const backup = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-backup-"));
const skip = (name) => name === "node_modules";
function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(entry.name)) continue;
    const a = path.join(from, entry.name), b = path.join(to, entry.name);
    if (entry.isDirectory()) copy(a, b); else fs.copyFileSync(a, b);
  }
}
function list(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !skip(e.name)).flatMap((e) => e.isDirectory() ? list(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]);
}
function stopWorkspaceServer() {
  // The workspace server keeps the database open; it restarts on the next Run.
  try { execSync('powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 4000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"', { stdio: "ignore" }); } catch {}
}
copy(work, backup);
console.log("workspace backed up:", list(backup).length, "files");
const result = spawnSync(process.execPath, [test, ...args], { stdio: "inherit", cwd: root });
stopWorkspaceServer();
for (const file of list(work)) if (!fs.existsSync(path.join(backup, file))) fs.rmSync(path.join(work, file), { force: true });
copy(backup, work);
const same = list(backup).every((file) => fs.readFileSync(path.join(backup, file)).equals(fs.readFileSync(path.join(work, file))));
console.log(same ? "workspace restored, identical" : "WORKSPACE RESTORE DIFFERS - backup kept at " + backup);
if (same) fs.rmSync(backup, { recursive: true, force: true });
process.exit(result.status ?? 1);
