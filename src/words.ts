/**
 * Every label the CLI, its JSON, the panel and the gpui app show, from the
 * one vocabulary (specs/panel/words.md). Change the table there first, then
 * here; `node scripts/words.ts` renders desktop/gpui/src/words.rs from this.
 *
 * Pure data and pure functions of strings (the attention templates), no
 * imports: the panel's bundle and src/contract.ts read it.
 */
export const WORDS = {
  /** A skill on disk (`SkillRow.state`). */
  state: { enabled: "Enabled", disabled: "Disabled", reenabled: "Re-enabled by a plugin update", missing: "Broken link" },
  /** A category card's skill (`CardSkill.state`). */
  card: { enabled: "Enabled", disabled: "Disabled", outsideHashstack: "Installed outside hashstack", notInstalled: "Not installed" },
  /** Who put a skill there (`SkillRow.owner.kind`). */
  owner: { category: "A category", connector: "A connected app", plugin: "A Claude plugin", notChosen: "Installed by hashstack, not chosen now", yours: "Added by you" },
  /** An agent's rules (`agents[].rules`). */
  rules: { setUp: "Rules set up", notSetUp: "Rules not set up", missing: "No rules file", projectLevel: "Rules live in each project" },
  /** One label per agent id in the catalog (src/agents.ts). */
  agent: {
    claude: "Claude Code",
    codex: "Codex",
    agy: "Antigravity",
    gemini: "Gemini",
    grok: "Grok Build",
    copilot: "Copilot CLI",
    opencode: "OpenCode",
    amp: "Amp",
    qwen: "Qwen Code",
    droid: "Droid",
    kilo: "Kilo Code",
    goose: "Goose",
    cursor: "Cursor",
  },
  /** A category's current choice (`modeTitle`); a preset shows its own title. */
  mode: { off: "Off", ownMix: "Your own mix" },
  /** A conflict warning (`conflicts[].kind`). */
  conflict: { conflict: "These two conflict", plugin: "Conflicts with a Claude plugin", samePlace: "These two can't both be on" },
  /** A plan step's kind. */
  step: { enable: "Enable", disable: "Disable", swap: "Switch skills", install: "Install", plugin: "Claude plugin", manual: "Set up by hand", write: "Write", run: "Run", backup: "Back up", restore: "Restore", remove: "Remove" },
  /** The confirm title of each action's steps (`Steps.title`), by action id. */
  action: {
    "stack-apply": "Make the disk match your choices?",
    "skill-remove": "Remove this skill?",
    "skill-restore": "Restore this skill?",
    "skill-update": "Update this skill?",
    "skill-update-all": "Update every skill with an update?",
    "stack-manage": "Let hashstack look after this skill?",
    "plugin-update": "Update this Claude plugin?",
    "rules-refresh": "Refresh your agents' rules?",
    "rules-setup": "Set up rules for every agent?",
    "rules-profiles": "Make profiles from your rules?",
    backup: "Back up your rule and settings files?",
    "backup-restore": "Put back this backup?",
    "profile-use": "Switch profiles?",
    "profile-save": "Save this profile?",
    "profile-new": "Create this profile?",
    "profile-remove": "Remove this profile?",
    "projects-add": "Add this project folder?",
    "projects-remove": "Remove this project folder from the list?",
    try: "Try in one project?",
    "deploy-save": "Save this deploy target?",
    "deploy-remove": "Remove this deploy target?",
    "agent-install": "Install this agent?",
    "setup-done": "Finish setup?",
    "changes-apply": "Apply these changes?",
    "hashstack-update": "Update hashstack?",
  },
  /** Home's "Needs your attention" items (`Attention`), by kind: title and detail templates, and the fix's button label (words.md "Attention items"). */
  attention: {
    unfinishedApply: { title: "Apply didn't finish", detail: (steps: number) => `${steps} step${steps === 1 ? "" : "s"} left`, fix: "Finish it" },
    rulesNotSetUp: { title: (agent: string) => `${agent} doesn't have your rules yet`, detail: (agent: string) => `${agent} sessions start without hashstack's rules.`, fix: "Set up rules" },
    reenabledByPlugin: { title: (name: string) => `${name} was re-enabled by a plugin update`, detail: "You had disabled it; applying disables it again.", fix: "Disable again" },
    updateAvailable: { title: (skills: number) => `${skills} skill${skills === 1 ? " has" : "s have"} an update`, detail: "Each moves to its tested version.", fix: "Update all" },
    brokenLink: { title: (name: string) => `${name} is a broken link`, detail: (path: string) => `${path} points at a folder that isn't there.`, fix: "Remove" },
    installedTwice: { title: (name: string) => `${name} is installed twice`, detail: (paths: string[]) => `Copies in ${paths.join(", ")}.` },
    testedVersionMoved: { title: (choice: string) => `${choice} wasn't tested at this version`, detail: (category: string, source: string) => `${category}'s ${source} is pinned at a commit this choice wasn't checked at.` },
    configNotice: { title: "Your saved choices read as empty", detail: (notice: string) => notice },
  },
  /** A switch, as an unsaved change's label says it (words.md "States"). */
  verb: { enable: "Enable", disable: "Disable", enableAll: "Enable all", disableAll: "Disable all", turnOn: "Turn on", turnOff: "Turn off" },
  /** The always-on layers that aren't a category or a connector. */
  layer: { core: "hashstack's rules", overlay: "Your personal rules", own: "Your own skills" },
  /** One label per page, by route; a category's page is its own title. Home is also the link back to it. */
  page: {
    home: "Home",
    agents: "Agents and rules",
    skills: "All skills",
    plugins: "Claude plugins",
    connectors: "Connected apps",
    profiles: "Profiles and backups",
    deploy: "Deploy targets",
    updates: "Updates",
    health: "Health check",
    setup: "Setup",
  },
  /** The rail's group headings (mockup C2), and the mark of a category not released yet. */
  rail: { categories: "Categories", computer: "On this computer", upkeep: "Upkeep", later: "Later" },
  /** Controls the panel and the gpui app share: the top bar, the category page's own-mix choice, the Apply button. */
  ui: {
    search: "Search skills, actions and settings",
    unsavedChanges: "Unsaved changes",
    themeLight: "Switch to light theme",
    themeDark: "Switch to dark theme",
    pickMyOwn: "Pick my own",
    applyChanges: "Apply changes",
    cancel: "Cancel",
  },
  /** The skill details view: its fact labels, the one sentence about disabling (said here and nowhere else), and its buttons. */
  details: {
    status: "Status",
    source: "Comes from",
    licence: "Licence",
    testedVersion: "Tested version",
    tokens: "Loaded into every session",
    readers: "Read by",
    summary: "hashstack's summary",
    notConfirmed: "not confirmed",
    disabledNote: "A disabled skill is kept on disk where no agent reads it, so enabling it again is instant and works offline.",
    update: "Update",
    manage: "Let hashstack look after it",
    remove: "Remove",
    added: "In Unsaved changes",
    gone: "This skill isn't there any more.",
    close: "Close",
  },
  /** The details view's heading over a SKILL.md, by where the text was read (`SkillText.from`). */
  skillText: { disk: "SKILL.md, as installed", disabled: "SKILL.md, from the disabled copy", cache: "SKILL.md, at the tested version", fetched: "SKILL.md, at the tested version" },
  /** Figures the CLI and the clients write the same way. */
  figure: {
    /** A `Tokens` value: "about" when it is an estimate. */
    tokens: (value: number, exact: boolean) => `${exact ? "" : "about "}${value.toLocaleString("en")} tokens`,
    testedVersion: (commit: string, checked: string | null) => `${commit.slice(0, 7)}${checked ? `, checked ${checked}` : ""}`,
    truncated: (bytes: number) => `Cut here: the whole file is ${bytes.toLocaleString("en")} bytes.`,
  },
  /** Where a deploy target's secret is kept: a reference names the kind, then where. */
  secret: {
    env: { label: "Env variable", long: "environment variable", placeholder: "DEPLOY_TOKEN" },
    gh: { label: "GitHub secret", long: "GitHub Actions secret", placeholder: "DEPLOY_KEY" },
    keychain: { label: "Keychain", long: "OS keychain", placeholder: "service/account" },
    file: { label: "Key file", long: "key file", placeholder: "~/.ssh/id_ed25519" },
  },
} as const;

/** The one agent id union: the catalog's ids (D32). */
export type AgentName = keyof typeof WORDS.agent;
export type SecretKind = keyof typeof WORDS.secret;

/** What a secret reference (`env:NAME`, `gh:NAME`…) points at, in words. */
export const secretLabel = (ref: string): string =>
  (Object.entries(WORDS.secret) as [SecretKind, (typeof WORDS.secret)[SecretKind]][]).find(([kind]) => ref.startsWith(`${kind}:`))?.[1].long ?? "reference";
