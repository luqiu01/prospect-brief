/* ---------- sign-in, workspaces and server storage ---------- */
S.auth = { enabled: false, user: null, workspaces: [], ws: local.get("pb2.ws", null), needed: false, mode: "login", busy: false, error: "", info: "", migrate: null, loading: false };
const api = (path, opts = {}) => fetch(path, Object.assign({ credentials: "same-origin" }, opts, { headers: Object.assign({ "content-type": "application/json", "x-pb-client": "1" }, S.auth.ws ? { "x-workspace-id": S.auth.ws } : {}, opts.headers || {}) }));
async function apiJson(path, opts) {
  const r = await api(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: j.code || "server", message: j.error || `Error ${r.status}`, status: r.status };
  return j;
}

async function initAuth() {
  S.auth.enabled = true; S.auth.loading = true;
  try {
    const j = await apiJson("api/auth", { method: "GET" });
    if (j.user) await afterSignIn(j); else { S.auth.needed = true; }
  } catch (_) { S.auth.error = "Couldn't reach the sign-in service."; S.auth.needed = true; }
  S.auth.loading = false; render();
}

async function afterSignIn(j) {
  S.auth.user = j.user; S.auth.workspaces = j.workspaces || []; S.auth.needed = false;
  if (!S.auth.workspaces.some((w) => w.id === S.auth.ws)) S.auth.ws = (S.auth.workspaces[0] || {}).id || null;
  local.set("pb2.ws", S.auth.ws);
  await loadWorkspace();
}

/** Load this workspace from the server. The browser's own data is kept aside for an optional import. */
async function loadWorkspace() {
  if (!S.auth.ws) return;
  S.auth.loading = true; render();
  try {
    const [c, p] = await Promise.all([apiJson("api/data?entity=companies", { method: "GET" }), apiJson("api/data?entity=playbooks", { method: "GET" })]);
    const localAccts = (local.get("pb2.accounts", []) || []).filter((a) => !a.sample && !a.demo);
    const localPbs = (local.get("pb2.playbooks", []) || []).filter((x) => x.origin !== "example");
    S.store = "server";
    S.accounts = c.records || [];
    if ((p.records || []).length) { S.playbooks = p.records; if (!S.playbooks.some((x) => x.id === S.activePb)) S.activePb = (S.playbooks.find((x) => x.status === "active") || S.playbooks[0]).id; }
    else { const seed = S.playbooks.filter((x) => x.origin === "example").slice(0, 1); if (!seed.length) seed.push(seatwisePlaybook(clone(DEFAULT_PROFILE))); S.playbooks = seed; S.activePb = seed[0].id; serverSavePlaybooks(); }
    const migrated = local.get("pb2.migrated", {});
    S.auth.migrate = !migrated[S.auth.ws] && (localAccts.length || localPbs.length) ? { accounts: localAccts, playbooks: localPbs } : null;
  } catch (e) { S.auth.error = errText(e); }
  S.auth.loading = false; render();
}

const saveQ = new Map();
let saveTimer;
function serverSave(a) {
  saveQ.set(a.id, a);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSaves, 500);
}
async function flushSaves() {
  const list = [...saveQ.values()]; saveQ.clear();
  if (!list.length) return;
  const records = list.map((a) => { const s = scoresOf(a); return Object.assign({}, a, { _scores: { fit: s.fit, intent: s.intent, coverage: s.coverage, rec: s.recommendation.key } }); });
  try {
    const j = await apiJson("api/data", { method: "POST", body: JSON.stringify({ action: "upsert", entity: "companies", records }) });
    const bad = (j.companies || []).filter((x) => x.status === "failed");
    if (bad.length) toast(`Couldn't save ${bad.length}: ${bad[0].error}`);
  } catch (e) { toast(`Not saved: ${errText(e)}`); for (const a of list) saveQ.set(a.id, a); }
}
function serverDelete(id) { apiJson("api/data", { method: "POST", body: JSON.stringify({ action: "delete", entity: "companies", ids: [id] }) }).catch((e) => toast(errText(e))); }
let pbSaveTimer;
function serverSavePlaybooks() { clearTimeout(pbSaveTimer); pbSaveTimer = setTimeout(() => apiJson("api/data", { method: "POST", body: JSON.stringify({ action: "upsert", entity: "playbooks", records: S.playbooks }) }).catch((e) => toast(`Playbooks not saved: ${errText(e)}`)), 600); }

async function runMigration() {
  const m = S.auth.migrate; if (!m) return;
  S.auth.busy = true; render();
  try {
    const j = await apiJson("api/data", { method: "POST", body: JSON.stringify({ action: "import", confirm: true, accounts: m.accounts, playbooks: m.playbooks }) });
    const ok = (j.companies || []).filter((x) => x.status === "saved").length, fail = (j.companies || []).filter((x) => x.status === "failed");
    const migrated = local.get("pb2.migrated", {}); migrated[S.auth.ws] = Date.now(); local.set("pb2.migrated", migrated);
    S.auth.migrate = null;
    toast(`Imported ${ok} account${ok === 1 ? "" : "s"}${fail.length ? `, ${fail.length} failed (${fail[0].error})` : ""}`);
    await loadWorkspace();
  } catch (e) { toast(errText(e)); }
  S.auth.busy = false; render();
}

function migrateBanner() {
  const m = S.auth.migrate;
  if (!m) return "";
  return `<div class="banner"><span>This browser has ${m.accounts.length} account${m.accounts.length === 1 ? "" : "s"} and ${m.playbooks.length} playbook${m.playbooks.length === 1 ? "" : "s"} from before you signed in. Import them into ${esc((S.auth.workspaces.find((w) => w.id === S.auth.ws) || {}).name || "this workspace")}?</span><span class="row"><button class="btn sm" data-act="migrate" ${S.auth.busy ? "disabled" : ""}>Import</button><button class="btn sec sm" data-act="migrateNo">Not now</button></span></div>`;
}

function vLogin() {
  const a = S.auth;
  return `<div style="max-width:420px;margin:8vh auto 0"><h1>${a.mode === "signup" ? "Create your account" : "Sign in"}</h1><p class="lede">Your accounts, playbooks and research are saved to your workspace and available on any device.</p>
  <form class="panel" id="loginForm" style="margin-top:18px" autocomplete="on">
    <div class="f"><label for="li-email">Email</label><input id="li-email" type="email" autocomplete="email" required></div>
    <div class="f"><label for="li-pw">Password</label><input id="li-pw" type="password" autocomplete="${a.mode === "signup" ? "new-password" : "current-password"}" minlength="8" required><p class="hint">At least 8 characters.</p></div>
    <button class="btn" type="submit" style="width:100%" ${a.busy ? "disabled" : ""}>${a.busy ? "One moment…" : a.mode === "signup" ? "Create account" : "Sign in"}</button>
    ${a.error ? `<p class="err">${esc(a.error)}</p>` : ""}${a.info ? `<p class="hint">${esc(a.info)}</p>` : ""}
    <p class="hint" style="margin-top:14px">${a.mode === "signup" ? 'Have an account? <a href="#login" data-act="authMode" data-v="login">Sign in</a>' : 'New here? <a href="#login" data-act="authMode" data-v="signup">Create an account</a>'}</p>
  </form>
  <div class="panel" style="margin-top:14px"><b>Just looking?</b><p class="muted" style="margin:4px 0 10px">The demo uses fictional companies and contacts, makes no paid API calls and saves nothing to a workspace.</p><button class="btn sec" data-act="startDemo">Explore the demo</button></div></div>`;
}

function vSettings() {
  const a = S.auth;
  const store = S.store === "server" ? "Saved to your workspace (Supabase)" : S.store === "db" ? "Saved to your Claude account" : "Saved in this browser only";
  return `<div class="top"><div><h1>Settings</h1><p class="lede">Your account, workspace and where data is stored.</p></div></div>
  ${migrateBanner()}
  <div class="pb"><div><h2>Account</h2><p>${a.enabled ? "Signed-in mode." : "This server doesn't have sign-in set up."}</p></div><div>
    ${a.user ? `<p style="margin:0 0 10px">Signed in as <b>${esc(a.user.email)}</b></p><button class="btn sec" data-act="logout">Sign out</button>` : a.enabled ? `<button class="btn" data-act="goLogin">Sign in</button>` : `<p class="muted" style="margin:0">Single-user mode. ${S.server && S.server.accessRequired ? "Paid features use the access code below." : ""}</p>`}</div></div>
  ${a.user ? `<div class="pb"><div><h2>Workspace</h2><p>Everyone in a workspace sees the same accounts. Data never crosses workspaces.</p></div><div>
    <div class="f"><label for="wsSel">Current workspace</label><select id="wsSel">${a.workspaces.map((w) => `<option value="${w.id}" ${w.id === a.ws ? "selected" : ""}>${esc(w.name)} (${esc(w.role)})</option>`).join("")}</select></div>
    <div class="row"><input id="wsName" placeholder="New workspace name" style="max-width:260px"><button class="btn sec" data-act="wsCreate">Create workspace</button></div></div></div>` : ""}
  <div class="pb"><div><h2>Storage</h2><p>Where this page keeps your work.</p></div><div><p style="margin:0">${store}.</p>${S.demoMode ? '<p class="hint">You are in the public demo. Nothing is saved to a workspace.</p>' : ""}</div></div>
  ${S.server && S.server.accessRequired && !a.user ? `<div class="pb"><div><h2>Server access</h2><p>Single-user mode access code.</p></div><div><div class="f"><label for="acc">Access code</label><input id="acc" type="password" value="${esc(access())}"></div></div></div>` : ""}
  <div class="pb"><div><h2>Demo</h2><p>Fictional data, no paid calls.</p></div><div>${S.demoMode ? '<button class="btn sec" data-act="endDemo">Leave the demo</button>' : '<button class="btn sec" data-act="startDemo">Open the guided demo</button>'}</div></div>`;
}

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "loginForm") return;
  e.preventDefault();
  const a = S.auth;
  a.busy = true; a.error = ""; a.info = ""; render();
  try {
    const j = await apiJson("api/auth", { method: "POST", body: JSON.stringify({ action: a.mode, email: $("#li-email").value.trim(), password: $("#li-pw").value }) });
    if (j.confirm) a.info = j.message; else { await afterSignIn(j); go("overview"); }
  } catch (err) { a.error = errText(err); }
  a.busy = false; render();
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const k = b.dataset.act;
  if (k === "authMode") { e.preventDefault(); S.auth.mode = b.dataset.v; S.auth.error = ""; render(); }
  else if (k === "logout") { await apiJson("api/auth", { method: "POST", body: JSON.stringify({ action: "logout" }) }).catch(() => {}); S.auth.user = null; S.auth.needed = true; S.store = "local"; S.accounts = []; go("login"); }
  else if (k === "goLogin") { S.auth.needed = true; go("login"); }
  else if (k === "migrate") runMigration();
  else if (k === "startDemo") { S.demoMode = true; S.store = "demo"; S.auth.needed = false; S.accounts = []; S.prefs.hideSamples = false; S.playbooks = [seatwisePlaybook(clone(DEFAULT_PROFILE))]; S.activePb = S.playbooks[0].id; go("overview"); setEngine(); }
  else if (k === "endDemo") { location.hash = ""; location.reload(); }
  else if (k === "migrateNo") { S.auth.migrate = null; render(); }
  else if (k === "wsCreate") { const n = ($("#wsName") || {}).value; if (!n) return; try { const j = await apiJson("api/auth", { method: "POST", body: JSON.stringify({ action: "create_workspace", name: n }) }); S.auth.workspaces = j.workspaces; toast("Workspace created"); render(); } catch (err) { toast(errText(err)); } }
});
document.addEventListener("change", async (e) => {
  if (e.target.id === "wsSel") { S.auth.ws = e.target.value; local.set("pb2.ws", S.auth.ws); S.accounts = []; await loadWorkspace(); toast("Switched workspace"); }
});
