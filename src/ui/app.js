// hashstack control panel. Reads `status --json` through the local server and
// asks it to run CLI commands; it never changes anything by itself.

const AGENT_NAMES = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", cursor: "Cursor" };
const RULES_TEXT = { wired: "rules wired", "not wired": "rules not wired", missing: "no rules file", "project-level": "project rules only" };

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
  // Bottom-up, like the stack it is: the core sits at the base. Each layer is
  // as tall as its share of the bill, with its label beside it.
  $("column").replaceChildren(
    ...ls.map((l) => {
      const label = l.target ? h("a", { href: `#${l.target}` }, l.label) : l.label;
      const detail = l.count == null ? null : h("span", { class: "fine" }, ` ${l.count} skill${l.count === 1 ? "" : "s"}`);
      return h("li", { class: `layer ${l.kind}`, style: { flexGrow: String(l.bytes) } },
        h("span", { class: "slab", title: `${l.label}: ≈ ${fmt(tokens(l.bytes))} tokens` }),
        h("span", { class: "name" }, label, detail),
        h("span", { class: "num" }, fmt(tokens(l.bytes))),
      );
    }),
  );
}

// ------------------------------------------------------------ agents
function renderAgents(s) {
  $("agents").replaceChildren(
    ...s.agents
      .filter((a) => a.found)
      .map((a) => h("li", { class: a.rules === "wired" || a.rules === "project-level" ? "ok" : "warn" }, h("span", { class: "agent" }, AGENT_NAMES[a.name] ?? a.name), " ", h("span", { class: "rules" }, RULES_TEXT[a.rules] ?? a.rules))),
  );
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
  const state = b.comingSoon ? "Coming soon" : b.on ? (kind === "connector" ? "Connected" : "On") : "Off";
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
function renderDeploy(s) {
  if (!s.deploy.length) {
    $("deploy").replaceChildren(h("p", { class: "empty" }, "No deploy targets yet. Add one in a terminal: ", h("code", {}, "hashstack deploy add <name> --host … --secret KEY=env:VAR")));
    return;
  }
  $("deploy").replaceChildren(h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Target"), h("th", {}, "Where"), h("th", {}, "Secrets come from"))),
    h("tbody", {}, ...s.deploy.map((d) => h("tr", {},
      h("td", {}, h("code", {}, d.name), d.kind ? h("span", { class: "fine" }, ` ${d.kind}`) : null),
      h("td", {}, [d.user && d.host ? `${d.user}@${d.host}` : d.host, d.url].filter(Boolean).join(", ") || "not set"),
      h("td", {}, d.secrets.length ? d.secrets.map((x) => `${x.key} (${x.via})`).join(", ") : "none"),
    ))),
  ));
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
async function run(action, name) {
  if (running) return;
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
    const res = await api("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, name }) });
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
}

// ------------------------------------------------------------ boot
async function load() {
  try {
    const s = await (await api("/api/state")).json();
    renderAgents(s);
    renderStack(s);
    renderRows(s);
    renderDeploy(s);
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
