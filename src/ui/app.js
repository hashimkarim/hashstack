// hashstack control panel. Reads `status --json` through the local server and
// asks it to run CLI commands; it never changes anything by itself.

const AGENT_NAMES = { claude: "Claude Code", codex: "Codex", gemini: "Gemini / Antigravity", cursor: "Cursor" };
const RULES_TEXT = { wired: "Rules wired", "not wired": "Rules not wired", missing: "No rules file", "project-level": "Project rules only" };

// The token arrives in the URL fragment once; keep it for reloads, then hide it.
const fromHash = new URLSearchParams(location.hash.slice(1)).get("t");
if (fromHash) {
  sessionStorage.setItem("hashstack-token", fromHash);
  history.replaceState(null, "", location.pathname);
}
const TOKEN = sessionStorage.getItem("hashstack-token");

const $ = (id) => document.getElementById(id);
const tokens = (bytes) => Math.round(bytes / 4);
const fmt = (n) => n.toLocaleString("en");
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

/** Build DOM without innerHTML, so manifest text can never become markup. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    // CSSOM, not a style attribute: the page's CSP forbids inline styles.
    else if (k === "style") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { ...init.headers, "x-hashstack-token": TOKEN ?? "" } });
  if (!res.ok) throw new Error((await res.text()).trim() || `HTTP ${res.status}`);
  return res;
}

function fatal(msg) {
  const el = $("fatal");
  el.textContent = msg;
  el.hidden = false;
}

// ------------------------------------------------------------ the stack column
/** Group always-on bytes by who put them there: core, overlay, each bundle or connector, or you. */
function layers(s) {
  const owner = new Map();
  for (const [list, kind] of [[s.bundles, "bundle"], [s.connectors, "connector"]]) {
    for (const b of list) for (const e of b.installs) for (const sk of e.skills) owner.set(sk.name, { kind, name: b.name, title: b.title });
  }
  const groups = new Map();
  const add = (key, label, kind, bytes, target) => {
    const g = groups.get(key) ?? { label, kind, bytes: 0, count: 0, target };
    g.bytes += bytes;
    g.count += 1;
    groups.set(key, g);
  };
  for (const sk of s.skills) {
    const o = owner.get(sk.name);
    if (o) add(`${o.kind}:${o.name}`, o.title, o.kind, sk.bytes, `${o.kind}-${o.name}`);
    else add("own", "Your own skills", "own", sk.bytes, null);
  }
  const out = [{ label: "Core rules", kind: "core", bytes: s.core.bytes, count: null }];
  if (s.core.overlayBytes) out.push({ label: "Your overlay", kind: "overlay", bytes: s.core.overlayBytes, count: null });
  return out.concat([...groups.values()].sort((a, b) => b.bytes - a.bytes));
}

function renderStack(s) {
  const ls = layers(s);
  const total = ls.reduce((n, l) => n + l.bytes, 0);
  $("total").replaceChildren(h("strong", {}, `≈ ${fmt(tokens(total))}`), " tokens");
  $("column").setAttribute("aria-label", `About ${fmt(tokens(total))} tokens loaded into every session`);
  // One bar, the core first: each layer is as wide as its share of the bill.
  // The legend below names them, biggest first after the core.
  $("bar").replaceChildren(...ls.map((l) => h("span", { class: l.kind, style: { flexGrow: String(l.bytes) }, title: `${l.label}: ≈ ${fmt(tokens(l.bytes))} tokens` })));
  $("column").replaceChildren(
    ...ls.map((l) => {
      const label = l.target ? h("a", { href: `#${l.target}` }, l.label) : l.label;
      const detail = l.count == null ? null : h("span", { class: "fine" }, ` ${l.count} skill${l.count === 1 ? "" : "s"}`);
      return h("li", { class: `layer ${l.kind}` },
        h("span", { class: "slab" }),
        h("span", { class: "name" }, label, detail),
        h("span", { class: "num" }, fmt(tokens(l.bytes))),
      );
    }),
  );
}

// ------------------------------------------------------------ agents
function renderAgents(s) {
  const files = new Map(s.rules.files.map((f) => [f.agent, f.path]));
  const found = s.agents.filter((a) => a.found);
  if (!found.length) {
    $("agents").replaceChildren(h("li", { class: "row" }, h("p", { class: "fine" }, "No coding agents found on this machine. Setup can install Claude Code, Codex or Antigravity.")));
    return;
  }
  $("agents").replaceChildren(...found.map((a) => {
    const ok = a.rules === "wired" || a.rules === "project-level";
    return h("li", { class: `row agent-line ${ok ? "ok" : "warn"}` },
      tile(a.name === "gemini" ? "agy" : a.name),
      h("div", { class: "row-text" },
        h("h3", {}, AGENT_NAMES[a.name] ?? a.name),
        h("code", { class: "path" }, files.get(a.name) ?? "Rules live in each project")),
      h("span", { class: "agent-state" }, RULES_TEXT[a.rules] ?? a.rules),
      ok ? null : h("button", { type: "button", class: "small", onclick: () => $("rewire").click() }, "Wire"));
  }));
}

// ------------------------------------------------------------ bundle and connector rows
const short = (ref) => (ref ? ref.slice(0, 7) : null);
const creditLink = (credit) => {
  const [who, url] = credit.split(" — ");
  return url ? h("a", { href: url, target: "_blank", rel: "noreferrer" }, who) : credit;
};

function copyable(text) {
  const btn = h("button", { type: "button", class: "copy", onclick: async () => {
    await navigator.clipboard.writeText(text);
    btn.textContent = "Copied";
    setTimeout(() => (btn.textContent = "Copy"), 1500);
  } }, "Copy");
  return h("div", { class: "copyable" }, h("code", {}, text), btn);
}

function installDetail(e) {
  if (e.kind === "skills-cli") {
    const present = e.skills.filter((sk) => sk.present).length;
    return h("div", { class: "install" },
      h("p", { class: "source" }, creditLink(e.credit), e.ref ? h("span", { class: "pin", title: e.ref }, ` pinned at ${short(e.ref)}`) : null),
      h("p", { class: "count" }, `${present} of ${e.skills.length} skills installed`),
      h("ul", { class: "skills" }, ...e.skills.map((sk) => h("li", { class: sk.present ? "present" : "absent", title: sk.present ? "installed" : "not installed" }, sk.name))),
    );
  }
  const step = e.kind === "claude-plugin" ? `claude plugin install ${e.source}` : null;
  return h("div", { class: "install manual" },
    h("p", { class: "source" }, creditLink(e.credit)),
    e.note ? h("p", { class: "note" }, e.note.replace(/`/g, "")) : null,
    step ? copyable(step) : null,
    h("p", { class: "fine" }, e.kind === "claude-plugin" ? "Installed through Claude Code's plugin system." : "Installed by hand: the page can't do this step for you."),
  );
}

const markVerb = (kind) => (kind === "connector" ? "Mark as connected" : "Mark as on");

function row(b, kind) {
  const autoInstalls = b.installs.filter((e) => e.kind !== "manual");
  const verbOn = kind === "connector" ? "Connect" : "Turn on";
  const verbOff = kind === "connector" ? "Disconnect" : "Turn off";
  const state = b.comingSoon ? "Coming soon" : b.on ? (kind === "connector" ? "Connected" : "On") : "";
  const action = b.comingSoon ? null : b.on
    ? h("button", { type: "button", class: "quiet", onclick: () => askOff(b, kind) }, verbOff)
    : h("button", { type: "button", onclick: () => askOn(b, kind) }, b.installs.some((e) => e.kind !== "manual") ? verbOn : markVerb(kind));
  return h("li", { class: `row ${b.on ? "on" : ""}`, id: `${kind}-${b.name}` },
    h("div", { class: "row-main" },
      h("div", { class: "row-text" },
        h("h3", {}, b.title, " ", h("span", { class: `state ${b.on ? "on" : ""}` }, state)),
        h("p", {}, b.description),
      ),
      action,
    ),
    h("details", {},
      h("summary", {}, autoInstalls.length ? "What it installs" : "How to install"),
      ...b.installs.map(installDetail),
    ),
  );
}

function renderRows(s) {
  $("bundles").replaceChildren(...s.bundles.map((b) => row(b, "bundle")));
  $("connectors").replaceChildren(...s.connectors.map((c) => row(c, "connector")));
}

// ------------------------------------------------------------ deploy targets
let deployRules = null;
const SOURCES = [
  { id: "env", label: "Env variable", long: "environment variable", placeholder: "DEPLOY_TOKEN" },
  { id: "gh", label: "GitHub secret", long: "GitHub Actions secret", placeholder: "DEPLOY_KEY" },
  { id: "keychain", label: "Keychain", long: "OS keychain", placeholder: "service/account" },
  { id: "file", label: "Key file", long: "key file", placeholder: "~/.ssh/id_ed25519" },
];
const sourceLabel = (ref) => SOURCES.find((x) => ref.startsWith(`${x.id}:`))?.long ?? "reference";

let knownTargets = [];
function renderDeploy(s) {
  deployRules = s.deployRules;
  knownTargets = s.deploy.map((d) => d.name);
  if (!s.deploy.length) {
    $("deploy").replaceChildren(h("p", { class: "empty" }, "No deploy targets yet. Add one so your agents stop asking where things deploy."));
    return;
  }
  $("deploy").replaceChildren(h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Target"), h("th", {}, "Where"), h("th", {}, "Secrets come from"), h("th", {}, h("span", { class: "visually-hidden" }, "Actions")))),
    h("tbody", {}, ...s.deploy.map((d) => h("tr", {},
      h("td", {}, h("code", {}, d.name), d.kind ? h("span", { class: "fine" }, ` ${d.kind}`) : null),
      h("td", {}, [d.host ? `${d.user ? `${d.user}@` : ""}${d.host}${d.port ? `:${d.port}` : ""}` : null, d.url].filter(Boolean).join(", ") || "not set"),
      h("td", {}, d.secrets.length ? d.secrets.map((x) => `${x.key} (${sourceLabel(x.ref)})`).join(", ") : "none"),
      h("td", { class: "row-actions" },
        h("button", { type: "button", class: "small", onclick: () => openTarget(d) }, "Edit"),
        h("button", { type: "button", class: "small", onclick: () => askRemoveTarget(d) }, "Remove"),
      ),
    ))),
  ));
}

function secretRow(key = "", ref = "") {
  const [src, ...rest] = ref.split(":");
  const source = SOURCES.some((x) => x.id === src) ? src : "env";
  const value = SOURCES.some((x) => x.id === src) ? rest.join(":") : "";
  const valueInput = h("input", { name: "secret-value", autocomplete: "off", spellcheck: "false", "aria-label": "Name or path", placeholder: SOURCES.find((x) => x.id === source).placeholder });
  valueInput.value = value;
  const select = h("select", { name: "secret-source", "aria-label": "Where it lives", onchange: () => (valueInput.placeholder = SOURCES.find((x) => x.id === select.value).placeholder) },
    ...SOURCES.map((x) => h("option", { value: x.id }, x.label)));
  select.value = source;
  const keyInput = h("input", { name: "secret-key", autocomplete: "off", spellcheck: "false", "aria-label": "Secret name", placeholder: "SSH_KEY" });
  keyInput.value = key;
  const li = h("li", {}, keyInput, select, valueInput,
    h("button", { type: "button", class: "small", "aria-label": "Remove this secret", onclick: () => li.remove() }, "Remove"));
  return li;
}

let editing = null;
function openTarget(d = null) {
  editing = d;
  const form = $("target-form");
  form.reset();
  $("target-title").textContent = d ? `Edit ${d.name}` : "Add deploy target";
  for (const k of ["name", "kind", "host", "user", "port", "url", "notes"]) form.elements[k].value = d?.[k] ?? "";
  form.elements.name.readOnly = Boolean(d);
  $("secret-rows").replaceChildren(...(d?.secrets ?? []).map((x) => secretRow(x.key, x.ref)));
  $("target-error").hidden = true;
  form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  $("target-dialog").showModal();
  (d ? form.elements.kind : form.elements.name).focus();
}

/** The CLI's own rules, sent by the server, so a pasted secret is refused before it leaves the page. */
function checkTarget(form) {
  const r = deployRules;
  const looksSecret = new RegExp(r.looksSecret);
  const fail = (el, msg) => ({ el, msg });
  const v = (k) => form.elements[k].value.trim();
  if (looksSecret.test(v("name"))) return fail(form.elements.name, "That name looks like a secret. Use a short label such as my-site.");
  if (!new RegExp(r.name).test(v("name"))) return fail(form.elements.name, "Use lowercase letters, digits, dots, dashes or underscores for the name.");
  for (const k of ["kind", "host", "user", "url", "notes"]) {
    if (looksSecret.test(v(k))) return fail(form.elements[k], `That ${k} looks like it contains a secret. Store a reference under Secrets instead.`);
  }
  if (v("port") && !(/^\d+$/.test(v("port")) && +v("port") >= 1 && +v("port") <= 65535)) return fail(form.elements.port, "Port is a number from 1 to 65535.");
  if (v("url")) {
    try {
      if (new URL(v("url")).password) return fail(form.elements.url, "Take the password out of the URL and add it as a secret reference.");
    } catch {}
  }
  const secrets = [];
  for (const li of $("secret-rows").children) {
    const [keyEl, srcEl, valEl] = li.querySelectorAll("input, select");
    const key = keyEl.value.trim();
    const ref = `${srcEl.value}:${valEl.value.trim()}`;
    if (!key && !valEl.value.trim()) continue;
    if (looksSecret.test(key)) return fail(keyEl, "That secret name looks like a secret itself. Use a label such as SSH_KEY.");
    if (!new RegExp(r.secretKey).test(key)) return fail(keyEl, "Secret names are letters, digits and underscores, like SSH_KEY.");
    if (looksSecret.test(valEl.value) || !r.refs.some((x) => new RegExp(x.pattern).test(ref))) {
      return fail(valEl, `${key}: that doesn't look like a name or path. Type where the secret lives, not the secret itself.`);
    }
    secrets.push({ key, ref });
  }
  return { target: { name: v("name"), kind: v("kind"), host: v("host"), user: v("user"), port: v("port"), url: v("url"), notes: v("notes"), secrets } };
}

$("target-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget;
  form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  const res = checkTarget(form);
  if (!res.msg && !editing && knownTargets.includes(res.target.name)) {
    res.el = form.elements.name;
    res.msg = `${res.target.name} already exists. Use Edit on its row to change it.`;
  }
  if (res.msg) {
    res.el.setAttribute("aria-invalid", "true");
    res.el.focus();
    $("target-error").textContent = res.msg;
    $("target-error").hidden = false;
    return;
  }
  $("target-dialog").close();
  run("deploy-save", null, { target: res.target });
});
$("target-form").addEventListener("input", (ev) => {
  ev.target.removeAttribute("aria-invalid");
  $("target-error").hidden = true;
});
$("target-cancel").addEventListener("click", () => $("target-dialog").close());
$("secret-add").addEventListener("click", () => {
  const li = secretRow();
  $("secret-rows").append(li);
  li.querySelector("input").focus();
});
$("deploy-add").addEventListener("click", () => openTarget());

async function askRemoveTarget(d) {
  const body = [h("p", {}, `Removes ${d.name} from your deploy targets. The secrets themselves are untouched; only the references go.`)];
  if (await confirmDialog(`Remove ${d.name}?`, body, "Remove")) run("deploy-remove", d.name);
}

// ------------------------------------------------------------ actions
function confirmDialog(title, body, okLabel) {
  const dlg = $("confirm");
  $("confirm-title").textContent = title;
  $("confirm-body").replaceChildren(...body);
  $("confirm-ok").textContent = okLabel;
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

async function askOn(b, kind) {
  const cmd = kind === "connector" ? "connect" : "enable";
  const auto = b.installs.some((e) => e.kind !== "manual");
  // With nothing to install automatically, the action only records it as on.
  const verb = auto ? (kind === "connector" ? "Connect" : "Turn on") : markVerb(kind);
  const body = [];
  for (const e of b.installs) {
    if (e.kind === "skills-cli") body.push(h("p", {}, `Installs ${e.skills.length} skills from ${e.source}${e.ref ? ` at ${short(e.ref)}` : ""} into ~/.agents/skills, for every agent.`));
    else if (e.kind === "claude-plugin") body.push(h("p", {}, `Runs claude plugin install ${e.source}.`));
  }
  const manual = b.installs.filter((e) => e.kind === "manual");
  if (manual.length) body.push(h("p", {}, auto
    ? `${manual.map((e) => e.source).join(", ")} can't be installed from here. Follow the steps under "How to install".`
    : `Nothing is installed from here. hashstack records it as on; follow the steps under "How to install" yourself.`));
  const title = auto ? `${verb} ${b.title}?` : `Mark ${b.title} as ${kind === "connector" ? "connected" : "on"}?`;
  if (await confirmDialog(title, body, verb)) run(cmd, b.name);
}

async function askOff(b, kind) {
  const cmd = kind === "connector" ? "disconnect" : "disable";
  const verb = kind === "connector" ? "Disconnect" : "Turn off";
  const body = [h("p", {}, "This removes it from your hashstack config. Installed skills stay until you remove them; the output will show the command to do that.")];
  if (await confirmDialog(`${verb} ${b.title}?`, body, verb)) run(cmd, b.name);
}

let running = false;
async function run(action, name, extra = {}) {
  if (running) return 1;
  running = true;
  document.body.classList.add("busy");
  const panel = $("activity");
  const log = $("activity-log");
  panel.hidden = false;
  document.body.classList.add("panel-open");
  panel.className = "activity";
  $("activity-title").textContent = "Running";
  $("activity-command").textContent = "";
  log.textContent = "";
  let exit = 1;
  try {
    const res = await api("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, name, ...extra }) });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.command) $("activity-command").textContent = msg.command;
        if (msg.out) {
          log.textContent += stripAnsi(msg.out);
          log.scrollTop = log.scrollHeight;
        }
        if (msg.exit != null) exit = msg.exit;
      }
    }
  } catch (err) {
    log.textContent += `\n${err.message}\n`;
  }
  $("activity-title").textContent = exit === 0 ? "Finished" : `Stopped with exit code ${exit}`;
  panel.classList.add(exit === 0 ? "ok" : "failed");
  running = false;
  document.body.classList.remove("busy");
  await load();
  return exit;
}

// ------------------------------------------------------------ rule profiles
function askName(title, okLabel, hint) {
  const input = h("input", { autocomplete: "off", spellcheck: "false", placeholder: "work", "aria-label": "Profile name" });
  const err = h("p", { class: "form-error", hidden: true });
  const done = confirmDialog(title, [h("p", {}, hint), input, err], okLabel);
  setTimeout(() => input.focus(), 0);
  return done.then((ok) => (ok ? input.value.trim() : null));
}
const PROFILE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

async function newProfile(empty) {
  const name = await askName(empty ? "New empty profile" : "Save current rules as a profile", empty ? "Create" : "Save",
    empty ? "A profile with no rule files. Switch to it, then wire or write the rules you want." : "Stores your current rule files under this name and makes it the active profile.");
  if (name == null) return;
  if (!PROFILE_RE.test(name)) return fatal("Profile names are lowercase letters, digits and dashes, like work or my-setup.");
  run(empty ? "profile-new" : "profile-save", name, empty ? { empty: true } : {});
}

// Pinned to the foot of the sidebar: the active profile, opening upward into
// the list and the profile actions.
function renderProfiles(s) {
  const { profiles, backups } = s.rules;
  const last = backups.at(-1);
  const wasOpen = $("profiles").querySelector("details")?.open ?? false;
  const close = (fn) => () => { $("profiles").querySelector("details").open = false; fn(); };
  $("profiles").replaceChildren(h("details", { class: "pmenu", open: wasOpen },
    h("summary", {},
      h("span", { class: "pname" }, profiles.active ?? "None yet"),
      h("span", { class: "pmeta" }, last ? `Backed up ${last.id.slice(0, 16).replace("T", " ")}` : "No backup yet")),
    h("div", { class: "pmenu-pop" },
      profiles.list.length
        ? h("ul", { class: "plist" }, ...profiles.list.map((p) => {
            const active = p.name === profiles.active;
            return h("li", { class: active ? "on" : "", title: p.agents.length ? `Rules for ${p.agents.map((a) => AGENT_NAMES[a]).join(", ")}` : "No rule files" },
              h("button", { type: "button", class: "pchoice", disabled: active, onclick: close(() => run("profile-use", p.name)) },
                h("span", { class: "pdot", "aria-hidden": "true" }), p.name),
              active ? h("span", { class: "fine" }, "Active") : h("button", { type: "button", class: "small quiet", "aria-label": `Remove ${p.name}`, title: "Remove", onclick: close(async () => {
                if (await confirmDialog(`Remove ${p.name}?`, [h("p", {}, "Deletes this saved set of rule files. Your live files and backups are untouched.")], "Remove")) run("profile-remove", p.name);
              }) }, "×"));
          }))
        : h("p", { class: "fine" }, "No profiles yet. Save your current rule files as one, then make more to switch between setups."),
      h("div", { class: "pmenu-actions" },
        h("button", { type: "button", class: "item", onclick: close(() => newProfile(false)) }, "Save current as profile"),
        h("button", { type: "button", class: "item", onclick: close(() => newProfile(true)) }, "New empty profile"),
        h("button", { type: "button", class: "item", onclick: close(() => run("backup")) }, last ? `Back up now (last ${last.files} file${last.files === 1 ? "" : "s"})` : "Back up now")))));
}

// ------------------------------------------------------------ tabs
const TABS = ["agents", "bundles", "connectors", "deploy"];
function showTab(name, focus = false) {
  if (!TABS.includes(name)) name = TABS[0];
  for (const t of TABS) {
    const on = t === name;
    $(`tab-${t}`).setAttribute("aria-selected", String(on));
    $(`tab-${t}`).tabIndex = on ? 0 : -1;
    $(`panel-${t}`).hidden = !on;
  }
  if (focus) $(`tab-${name}`).focus();
  try { localStorage.setItem("hashstack.tab", name); } catch {}
}
for (const t of TABS) $(`tab-${t}`).addEventListener("click", () => showTab(t));
$("tabs").addEventListener("keydown", (e) => {
  const i = TABS.findIndex((t) => $(`tab-${t}`).getAttribute("aria-selected") === "true");
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step) { e.preventDefault(); showTab(TABS[(i + step + TABS.length) % TABS.length], true); }
});
showTab((() => { try { return localStorage.getItem("hashstack.tab"); } catch { return null; } })());

function renderCounts(s) {
  const on = (list) => list.filter((x) => x.on).length;
  const found = s.agents.filter((a) => a.found);
  $("count-agents").textContent = `${found.filter((a) => a.rules === "wired" || a.rules === "project-level").length}/${found.length}`;
  $("count-bundles").textContent = `${on(s.bundles)}/${s.bundles.length}`;
  $("count-connectors").textContent = `${on(s.connectors)}/${s.connectors.length}`;
  $("count-deploy").textContent = String(knownTargets.length);
}

// ------------------------------------------------------------ first-run setup
// A guided pass over the same actions as the panel: agents, rules, bundles.
// It opens by itself only while the CLI says this machine isn't set up yet.
const STEPS = ["Agents", "Rules", "Bundles", "Ready"];
const RULE_FILES = { claude: "~/.claude/CLAUDE.md", codex: "~/.codex/AGENTS.md", gemini: "~/.gemini/GEMINI.md" };
// Lettered tiles, shown when a logo can't load (offline, or no mark yet).
const TILES = {
  claude: ["Cl", "#d97757"], codex: ["Cx", "#10a37f"], agy: ["Ag", "#4f7df3"], gemini: ["Ge", "#8e6cf0"],
  grok: ["Gk", "#52525b"], copilot: ["Co", "#2f81f7"], opencode: ["Oc", "#3f3f46"], amp: ["Am", "#e5484d"],
  qwen: ["Qw", "#6d5dfc"], droid: ["Dr", "#f97316"], kilo: ["Ki", "#14b8a6"], goose: ["Go", "#a16207"], cursor: ["Cu", "#27272a"],
};
let setupStep = null; // the open step's index, or null when closed
let lastState = null;
let agentList = null; // null while checking
let moreOpen = false;
const picked = new Set();

const SVG = "http://www.w3.org/2000/svg";
const ICONS = {
  check: "M20 6 9 17l-5-5",
  x: "M18 6 6 18M6 6l12 12",
  chevron: "m6 9 6 6 6-6",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5",
  external: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  minus: "M6 12h12",
};
function icon(name, cls = "icon") {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", cls);
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", ICONS[name]);
  s.append(p);
  return s;
}
// Logos come live from provider-icons (latest 1.x: IDs and asset paths are
// stable within a major), so new artwork shows up without a hashstack
// release. Images only: the CSP lets nothing else load from the CDN.
const ICON_CDN = "https://cdn.jsdelivr.net/npm/@agenticdriver/provider-icons@1/assets/";
const PROVIDER_ICON = {
  claude: "claudecode", codex: "codex", agy: "antigravity", gemini: "geminicli", grok: "grok", copilot: "githubcopilot",
  opencode: "opencode", amp: "amp", qwen: "qwen", droid: "factory", kilo: "kilo", goose: "goose", cursor: "cursor",
};
const iconStyle = new Map(); // provider id -> "color" | "mono" | "none", learned from what loads

function tile(id, size = "") {
  const [text, bg] = TILES[id] ?? [id.slice(0, 2), "#52525b"];
  const el = h("span", { class: `tile logo ${size}`, "aria-hidden": "true" });
  const letters = () => {
    el.className = `tile ${size}`;
    el.style.background = bg;
    el.replaceChildren(text);
  };
  const pid = PROVIDER_ICON[id];
  const known = pid ? iconStyle.get(pid) : "none";
  if (known === "none") return letters(), el;
  // Colour artwork first; marks without it have only the monochrome file.
  const style = known ?? "color";
  const img = h("img", { alt: "", decoding: "async", src: `${ICON_CDN}${pid}${style === "color" ? "-color" : ""}.svg` });
  if (style === "mono") el.classList.add("mono");
  img.addEventListener("load", () => {
    img.classList.add("loaded"); // hidden until then, so a missing variant never flashes a broken-image glyph
    iconStyle.set(pid, el.classList.contains("mono") ? "mono" : "color");
  });
  img.addEventListener("error", () => {
    if (!el.classList.contains("mono")) {
      el.classList.add("mono");
      img.src = `${ICON_CDN}${pid}.svg`;
    } else {
      iconStyle.set(pid, "none");
      letters();
    }
  });
  el.append(img);
  return el;
}
const btn = (label, onclick, kind = "secondary", ...extra) => h("button", { type: "button", class: `btn ${kind}`, onclick }, ...extra, label);
const badge = (cls, text) => h("span", { class: `badge ${cls}` }, h("span", { class: "dot" }), text);

async function loadAgents() {
  agentList = null;
  renderSetup();
  try {
    agentList = await (await api("/api/agents")).json();
  } catch (err) {
    agentList = { error: err.message };
  }
  renderSetup();
}

function openSetup() {
  setupStep = 0;
  $("setup").hidden = false;
  document.body.classList.add("setup-open");
  loadAgents();
}

async function closeSetup() {
  setupStep = null;
  $("setup").hidden = true;
  document.body.classList.remove("setup-open");
  // Recorded so the setup doesn't open again; Setup in the top bar reopens it.
  try {
    await (await api("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "setup-done" }) })).text();
  } catch {}
  load();
}

function go(step) {
  setupStep = step;
  if (step === 3) loadAgents(); // sign-in and rules may have changed since the first check
  else renderSetup();
  $("setup").scrollTo?.(0, 0);
}

function statusOf(a) {
  if (!a.installed) return ["off", "Not installed"];
  if (a.signedIn === true) return ["ok", "Signed in"];
  if (a.signedIn === false) return ["warn", "Not signed in"];
  return ["ok", "Installed"];
}

async function askInstall(a) {
  const host = new URL(a.install.match(/https:\/\/\S+/)[0]).host;
  const body = [
    h("p", {}, `Runs ${a.label}'s official installer from ${host}:`),
    h("pre", { class: "command" }, a.install),
    h("p", {}, "It installs into your home folder and may add that folder to your shell profile or user PATH. The script is run as its vendor publishes it; hashstack doesn't pin it."),
  ];
  if (!(await confirmDialog(`Install ${a.label}?`, body, "Install"))) return;
  await run("agent-install", a.id);
  await loadAgents();
}

function signInLine(a) {
  if (!a.installed || !a.signIn || a.signedIn === true) return null;
  const copy = h("button", { type: "button", class: "chip-copy", "aria-label": `Copy ${a.signIn}`, onclick: async () => {
    await navigator.clipboard.writeText(a.signIn);
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  } }, "Copy");
  return h("div", { class: "agent-extra" },
    h("span", {}, a.signedIn === false ? "Sign in from a terminal" : "Not signed in yet? Run in a terminal"),
    h("span", { class: "chip" }, h("code", {}, a.signIn), copy));
}

function agentRow(a) {
  const [cls, text] = statusOf(a);
  const action = a.installed
    ? h("a", { class: "btn ghost icon-only", href: a.docs, target: "_blank", rel: "noreferrer", "aria-label": `${a.label} docs`, title: "Docs" }, icon("external"))
    : a.install
      ? btn("Install", () => askInstall(a))
      : h("a", { class: "btn ghost", href: a.docs, target: "_blank", rel: "noreferrer" }, "Guide", icon("external"));
  return h("li", { class: `agent-row ${cls}` },
    tile(a.id),
    h("div", { class: "agent-main" }, h("span", { class: "agent-name" }, a.label), h("span", { class: "agent-blurb" }, a.blurb)),
    badge(cls, text),
    action,
    signInLine(a),
  );
}

function moreAgents(more) {
  const installed = more.filter((a) => a.installed).length;
  const toggle = h("button", { type: "button", class: `more-toggle ${moreOpen ? "open" : ""}`, "aria-expanded": String(moreOpen), onclick: () => { moreOpen = !moreOpen; renderSetup(); } },
    h("span", { class: "more-tiles" }, ...more.slice(0, 3).map((a) => tile(a.id, "xs"))),
    h("span", { class: "more-label" }, "More agents", h("span", { class: "more-count" }, installed ? ` · ${installed} installed` : ` · ${more.length}`)),
    icon("chevron", "icon chevron"),
  );
  const grid = moreOpen
    ? h("div", { class: "more-body" },
        h("ul", { class: "more-grid" }, ...more.map((a) => h("li", {},
          h("a", { class: `mini ${a.installed ? "ok" : ""}`, href: a.docs, target: "_blank", rel: "noreferrer", title: `${a.label}: ${a.installed ? "installed" : "install guide"}` },
            tile(a.id, "sm"),
            h("span", { class: "mini-name" }, a.label),
            a.installed ? h("span", { class: "mini-state" }, icon("check"), "Installed") : h("span", { class: "mini-state muted" }, "Guide", icon("external")),
          )))),
        h("p", { class: "more-note" }, "These install from their own guides. hashstack wires rules for Claude Code, Codex and Gemini/Antigravity so far."))
    : null;
  return h("div", { class: "more" }, toggle, grid);
}

function agentsStep() {
  const head = { title: "Connect your coding agents", intro: "hashstack sets up the agents you already use. Connect one or more, or continue without one and come back from Setup later." };
  if (!agentList) return { ...head, body: [h("ul", { class: "card list skeleton" }, ...[0, 1, 2].map(() => h("li", { class: "agent-row" }, h("span", { class: "tile ghost" }), h("div", { class: "agent-main" }, h("span", { class: "bar w40" }), h("span", { class: "bar w60" })))))], left: [], right: [] };
  if (agentList.error) return { ...head, body: [h("p", { class: "form-error" }, `Couldn't check your agents: ${agentList.error}`)], left: [], right: [btn("Check again", loadAgents)] };
  const featured = agentList.filter((a) => a.featured);
  const any = agentList.some((a) => a.installed);
  return {
    ...head,
    body: [h("ul", { class: "card list" }, ...featured.map(agentRow)), moreAgents(agentList.filter((a) => !a.featured))],
    left: [btn("Check again", loadAgents, "ghost", icon("refresh"))],
    right: [any ? btn("Continue", () => go(1), "primary", null) : btn("Continue without an agent", () => go(1), "primary")],
  };
}

let rulesMode = "merge";
function rulesStep() {
  // All three rule files, installed agent or not: a file written now is read
  // by its agent from the first run after it's installed.
  const { files, profiles } = lastState.rules;
  const rows = files.map((f) => {
    const a = lastState.agents.find((x) => x.name === f.agent);
    return { ...f, found: Boolean(a?.found), wired: a?.rules === "wired" };
  });
  const allWired = rows.every((r) => r.wired);
  const own = rows.filter((r) => r.own && !r.wired);
  const choose = own.length > 0 && !profiles.active;
  const list = h("ul", { class: "card list" }, ...rows.map((r) => h("li", { class: "agent-row" },
    tile(r.agent === "gemini" ? "agy" : r.agent),
    h("div", { class: "agent-main" }, h("span", { class: "agent-name" }, AGENT_NAMES[r.agent]), h("code", { class: "agent-blurb" }, r.path)),
    r.wired ? badge("ok", "Wired") : r.own ? badge("warn", "Has your rules") : r.found ? badge("warn", "Not wired") : badge("off", "Not installed yet"),
  )));
  const option = (mode, title, text) => h("li", {}, h("label", { class: `pick ${rulesMode === mode ? "selected" : ""}` },
    h("input", { type: "radio", name: "rules-mode", class: "visually-hidden", checked: rulesMode === mode, onchange: () => { rulesMode = mode; renderSetup(); } }),
    h("span", { class: "pick-check round" }, icon("check")),
    h("span", { class: "pick-text" }, h("span", { class: "pick-title" }, title), h("span", { class: "pick-question" }, text))));
  const body = [list];
  if (choose) {
    body.push(h("p", { class: "setup-note" }, `You already have your own rules in ${own.map((r) => r.path).join(", ")}. How should hashstack's sit with them?`));
    body.push(h("ul", { class: "picks two" },
      option("merge", "Merge", "hashstack's core goes at the top of each file; your rules stay below it."),
      option("profiles", "Separate profiles", "Your files become the profile my-setup; hashstack's rules get their own. Switch between them any time from the panel.")));
  } else if (profiles.active) {
    body.push(h("p", { class: "setup-note" }, `Profile ${profiles.active} is active, so its files are the ones wired.`));
  }
  body.push(h("p", { class: "setup-note muted" }, "Your agents' rule and settings files are backed up first, never sign-in tokens or history."));
  const wire = choose && rulesMode === "profiles"
    ? btn("Back up and make profiles", async () => { await run("rules-profiles"); renderSetup(); }, "primary")
    : btn(choose ? "Back up and merge" : "Back up and wire", async () => { await run("rules-merge"); renderSetup(); }, "primary");
  return {
    title: "Wire the core rules",
    intro: "The core rules load into every session. Agents you haven't installed yet get their file now, so they start with the rules.",
    body,
    left: [btn("Back", () => go(0), "ghost")],
    right: allWired ? [btn("Continue", () => go(2), "primary")] : [btn("Skip", () => go(2), "ghost"), wire],
  };
}

function bundlesStep() {
  const list = lastState.bundles.filter((b) => !b.comingSoon);
  const todo = list.filter((b) => !b.on && picked.has(b.name));
  return {
    title: "Pick bundles for your work",
    intro: "Each bundle is a pack of skills. Their descriptions load into every session, so turn on only what you do. You can change this any time.",
    body: [h("ul", { class: "picks" }, ...list.map((b) => {
      const sel = b.on || picked.has(b.name);
      const box = h("input", { type: "checkbox", class: "visually-hidden", checked: sel, disabled: b.on, onchange: () => { box.checked ? picked.add(b.name) : picked.delete(b.name); renderSetup(); } });
      const skills = b.installs.reduce((n, e) => n + e.skills.length, 0);
      const meta = [
        skills ? `${skills} skill${skills === 1 ? "" : "s"}` : null,
        b.installs.some((e) => e.kind === "claude-plugin") ? "Claude Code plugin" : null,
        b.installs.some((e) => e.kind === "manual") ? "manual install" : null,
      ].filter(Boolean).join(" · ");
      return h("li", {}, h("label", { class: `pick ${sel ? "selected" : ""} ${b.on ? "on" : ""}` },
        box,
        h("span", { class: "pick-check" }, icon("check")),
        h("span", { class: "pick-text" },
          h("span", { class: "pick-title" }, b.title, b.on ? badge("ok", "On") : null),
          h("span", { class: "pick-question" }, b.question),
          meta ? h("span", { class: "pick-meta" }, meta.charAt(0).toUpperCase() + meta.slice(1)) : null),
      ));
    }))],
    left: [btn("Back", () => go(1), "ghost")],
    right: todo.length
      ? [btn("Skip", () => go(3), "ghost"), btn(`Turn on ${todo.length} bundle${todo.length === 1 ? "" : "s"}`, async () => {
          for (const b of todo) if ((await run("enable", b.name)) === 0) picked.delete(b.name);
          renderSetup();
        }, "primary")]
      : [btn("Continue", () => go(3), "primary")],
  };
}

function check(state, text) {
  return h("li", { class: `check ${state === true ? "yes" : state === false ? "no" : "unknown"}` },
    h("span", { class: "check-icon" }, icon(state === true ? "check" : state === false ? "x" : "minus")), text);
}

function readyStep() {
  const title = "You're set";
  const back = btn("Back", () => go(2), "ghost");
  if (!agentList || agentList.error) return { title, intro: agentList ? `Couldn't check your agents: ${agentList.error}` : "Checking your setup…", body: [], left: [back], right: [] };
  const installed = agentList.filter((a) => a.installed);
  const on = lastState.bundles.filter((b) => b.on);
  const body = installed.length
    ? [h("ul", { class: "card list" }, ...installed.map((a) => h("li", { class: "ready-row" },
        tile(a.id),
        h("div", { class: "agent-main" },
          h("span", { class: "agent-name" }, a.label),
          h("ul", { class: "checks" },
            check(true, "Installed"),
            a.signedIn === null ? check(null, a.signIn ? `Sign-in unknown · run ${a.signIn}` : "Sign-in unknown") : check(a.signedIn, a.signedIn ? "Signed in" : `Run ${a.signIn} to sign in`),
            a.rules ? check(a.rules === "wired", a.rules === "wired" ? "Rules wired" : "Rules not wired") : check(null, "Rules not managed"),
          )))))]
    : [h("div", { class: "card empty-card" }, h("p", {}, "No agent connected yet."), h("p", { class: "muted" }, "After you install one, open Setup in the top bar to wire it."))];
  body.push(h("div", { class: "card summary" },
    h("span", { class: "muted" }, "Bundles"),
    on.length ? h("span", { class: "summary-tags" }, ...on.map((b) => h("span", { class: "tag" }, b.title))) : h("span", { class: "muted" }, "None yet")));
  return { title, intro: "Here's what's in place. Anything unchecked can be finished later from the panel.", body, left: [back], right: [btn("Finish", closeSetup, "primary")] };
}

function renderSetup() {
  if (setupStep == null || !lastState) return;
  $("setup-steps").replaceChildren(...STEPS.map((t, i) => h("li", { class: i === setupStep ? "current" : i < setupStep ? "done" : "", "aria-current": i === setupStep ? "step" : null }, h("span", { class: "seg" }), h("span", { class: "seg-label" }, t))));
  const step = [agentsStep, rulesStep, bundlesStep, readyStep][setupStep]();
  $("setup-kicker").textContent = `Step ${setupStep + 1} of ${STEPS.length}`;
  $("setup-title").textContent = step.title;
  $("setup-intro").textContent = step.intro;
  $("setup-body").replaceChildren(...step.body.filter(Boolean));
  $("setup-actions").replaceChildren(h("div", { class: "side" }, ...step.left.filter(Boolean)), h("div", { class: "side" }, ...step.right.filter(Boolean)));
}

$("setup-open").addEventListener("click", openSetup);
$("setup-skip").addEventListener("click", closeSetup);

// ------------------------------------------------------------ boot
let booted = false;
async function load() {
  try {
    const s = await (await api("/api/state")).json();
    lastState = s;
    renderAgents(s);
    renderStack(s);
    renderRows(s);
    renderDeploy(s);
    renderProfiles(s);
    renderCounts(s);
    if (!booted && !s.setup.done) openSetup();
    else renderSetup();
    booted = true;
  } catch (err) {
    fatal(TOKEN ? `Couldn't read your stack: ${err.message}` : "This page needs the link that `hashstack ui` printed. Open that link instead.");
  }
}

$("rewire").addEventListener("click", async () => {
  const body = [
    h("p", {}, "Refreshes the hashstack rules in each agent's rule file, after you edit your overlay or update hashstack:"),
    h("ul", {}, h("li", {}, h("code", {}, "~/.claude/CLAUDE.md"), " gets import lines at the top"), h("li", {}, h("code", {}, "~/.codex/AGENTS.md"), " and ", h("code", {}, "~/.gemini/GEMINI.md"), " get a marked block")),
    h("p", {}, "Only the hashstack lines change. If a file isn't wired yet, it is added at the top."),
  ];
  if (await confirmDialog("Rewire agent rules?", body, "Rewire")) run("rewire");
});
$("activity-close").addEventListener("click", () => {
  $("activity").hidden = true;
  document.body.classList.remove("panel-open");
});
load();
