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
  /** What a list says about a skill beside its state and owner (`ListedRow.stateLabel`, `.indicators`, `.ownerLabel`). */
  row: {
    plugin: (name: string) => `Claude plugin ${name}`,
    disabledByHand: "Disabled by hand",
    updateAvailable: "Update available",
    installedTwice: "Installed twice",
    similar: (name: string, more: number) => `Similar to ${name}${more ? ` and ${more} more` : ""}`,
  },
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
  /** A conflict's fix button label when it names one of the conflicting refs. */
  conflictFix: { keep: (ref: string) => `Keep ${ref}` },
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
    "hook-install": "Tell running agent sessions when your skills change?",
    "hook-uninstall": "Stop telling running agent sessions when your skills change?",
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
    needMissing: {
      title: (label: string) => `Needs ${label}`,
      detail: (old?: { version: string; min: string }) => (old ? `${old.version} is installed; this needs ${old.min} or newer.` : "It isn't installed."),
      fix: "How to install",
      /** The fix when apply can install it (a recipe whose package manager is on PATH). */
      install: "Install it",
      /** Added to the detail when it has a recipe but its package manager isn't on PATH. */
      needsManager: (manager: string) => `Installing it needs ${manager} on your PATH.`,
    },
    pluginConflict: { title: (name: string) => `${name} is loaded twice in Claude`, detail: (plugin: string, choice: string) => `The Claude plugin ${plugin} provides the same skill as your ${choice} choice.`, fix: "Disable the plugin" },
    disabledByHand: { title: (name: string) => `${name} is disabled by hand`, detail: (choice: string) => `${choice} still includes it.`, fix: "Enable" },
  },
  /** A requirement's state (`NeedResult.state`): "Needs <label>, <words>"; `desktopPath` is a `cantCheck` reason (words.md "Needs"). */
  need: {
    met: "which you have",
    notFound: "which isn't installed",
    cantCheck: "check this yourself",
    desktopPath: "This app may not see your terminal's PATH; check this in a terminal",
  },
  /** A need as one sentence (`NeedResult.line`; words.md "Needs"). `label` is a requirement's, made mid-sentence with `lowerArticle`. */
  needLine: {
    bare: (label: string) => `Needs ${label}`,
    met: (label: string) => `Needs ${label}, which you have`,
    notFound: (label: string) => `Needs ${label}, which isn't installed`,
    tooOld: (label: string, version: string) => `Needs ${label}; you have ${version}`,
    installs: (label: string) => `Needs ${label}, which hashstack installs when you apply`,
    cantCheck: (label: string) => `Needs ${label}: check this yourself`,
    desktopPath: (label: string) => `Needs ${label}. This app may not see your terminal's PATH; check this in a terminal.`,
  },
  /** Why an install step failed (src/apply.ts; words.md "Install steps"). */
  tool: {
    noManager: (manager: string) => `${manager} isn't on your PATH`,
    failed: (command: string, code: number, tail: string) => `${command} exited with code ${code}${tail ? `: ${tail}` : ""}`,
    npmAccess: "npm can't write to its global folder (EACCES). Point npm's prefix at a folder you own (https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally); hashstack never uses sudo",
    notOnPath: (bin: string, docs: string | undefined) => `installed, but ${bin} isn't on your PATH: npm's global bin folder or uv's tool folder may be missing from it${docs ? ` (${docs})` : ""}`,
  },
  /** The Health check page (W6e), and `health --json`'s text outside the attention items: why there are no Claude plugin facts (`plugins.reason`). */
  health: {
    lede: "This page only reads. Fixes are on",
    again: "Check again",
    checks: "Checks",
    needs: "What skills and apps need",
    needsNote: "Amber is missing for something you turned on. The rest matters only if you turn that skill or app on.",
    for: "For",
    ok: "OK",
    notOk: "Needs a look",
    pluginsUnavailable: "`claude plugin list` didn't answer, so plugin conflicts and plugin skill costs aren't known; they need `claude` on your PATH",
  },
  /** Updates (W6e). hashstack's own version is asked for only on a press (D22). */
  updates: {
    lede: "Each update shows its steps first. Edits you made to a skill are lost when it updates.",
    self: "hashstack",
    unchecked: "hashstack looks online for a newer version only when you press the button.",
    check: "Check for updates",
    asking: "Checking…",
    newer: "A newer version is available. Updating also refreshes your rules and applies your choices.",
    newerPackage: "A newer version is available. Update it the way you installed it.",
    current: "You have the newest version.",
    have: "Installed",
    latest: "newest",
    skills: "Skills",
    reading: "Reading your skills…",
    tested: "the tested version is",
    none: "Every skill is at its tested version.",
    update: "Update",
    updateAll: "Update all skills",
  },
  /** What a switch shows beside it. */
  switch: { on: "On", off: "Off" },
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
  /** Home (W1b): headings, the ruler's words and the attention list's states (words.md "UI labels"). */
  home: {
    loaded: "Loaded into every session",
    attention: "Needs your attention",
    agents: "Agents",
    allAgents: "All agents",
    tokens: "tokens",
    skill: "skill",
    coreNote: "In every agent",
    overlayNote: "Added after them",
    notCounted: "What isn't counted",
    notCountedText: "MCP servers and anything else in your rule files aren't counted.",
    checking: "Checking…",
    nothing: "Nothing needs you.",
    couldntCheck: "Couldn't check",
    more: "more",
    noAgents: "No agents found.",
    comingLater: "Coming later",
    profile: "Profile",
  },
  /** Controls the panel and the gpui app share: the top bar, the category page's own-mix choice, the Apply button. */
  ui: {
    search: "Search skills, actions and settings",
    unsavedChanges: "Unsaved changes",
    themeLight: "Switch to light theme",
    themeDark: "Switch to dark theme",
    pickMyOwn: "Pick my own",
    applyChanges: "Apply changes",
    cancel: "Cancel",
    cancelAll: "Cancel all",
    nothingWritten: "Nothing is written until you apply.",
    choicesOnly: "This saves your choices; no skill is installed, enabled or disabled.",
    keepThisOne: "Keep this one",
  },
  /** A same-folder pair an Enable resolved (`Steps.kept`), after `conflict.samePlace` in an Apply's steps, with the CLI's reason. */
  batch: {
    kept: (kept: string, dropped: string, why: string) => `${kept} will be on and ${dropped} off. ${why}`,
  },
  /** A category's page (W2) and its Compare dialog. */
  category: {
    compare: "Compare choices",
    recommended: "Recommended",
    inUse: "In use until you apply",
    unsaved: "Unsaved",
    skills: "Skills",
    skillsNote: "Open a skill to read it before you enable it.",
    howTo: "How to set it up",
    everything: "Everything this source offers",
    reading: "Reading what this source offers…",
    unread: "Couldn't read what this source offers.",
    nothingElse: "Nothing else.",
    ownMixSay: "Enable and disable skills one by one in the list below.",
    alsoKnow: "Also worth knowing",
    gives: "What it gives you",
    needs: "Needs",
    tested: "Last tested",
    notes: "Notes",
    nothingExtra: "Nothing extra",
    notKnown: "Not known yet",
  },
  /** All skills (W4b): its filters, table and removed skills. */
  skills: {
    about: "Every skill your agents can see on this computer, including ones you added yourself and ones from Claude plugins.",
    search: "Search skills",
    show: "Show",
    everything: "Everything",
    folder: "Folder",
    everyFolder: "Every folder",
    global: "Global",
    sort: "Sort",
    byTokens: "Most tokens first",
    byName: "Name",
    name: "Skill",
    source: "Comes from",
    tokens: "Tokens",
    status: "Status",
    none: "No skill matches.",
    failed: "Couldn't list your skills",
    removed: "Removed skills",
    restore: "Restore",
  },
  /** The skill details view: its fact labels, the one sentence about disabling (said here and nowhere else), and its buttons. */
  details: {
    status: "Status",
    source: "Comes from",
    licence: "Licence",
    testedVersion: "Tested version",
    tokens: "Loaded into every session",
    onceEnabled: "once enabled",
    readers: "Read by",
    summary: "hashstack's summary",
    notConfirmed: "not confirmed",
    disabledNote: "A disabled skill is kept on disk where no agent reads it, so enabling it again is instant and works offline.",
    update: "Update",
    manage: "Let hashstack look after it",
    remove: "Remove",
    added: "In Unsaved changes",
    reading: "Reading its SKILL.md",
    unreadable: "Nothing to show",
    gone: "This skill isn't there any more.",
    close: "Close",
  },
  /** The details view's heading over a SKILL.md, by where the text was read (`SkillText.from`). */
  skillmd: { disk: "SKILL.md, as installed", disabled: "SKILL.md, from the disabled copy", cache: "SKILL.md, at the tested version", fetched: "SKILL.md, at the tested version" },
  /** Figures the CLI and the clients write the same way. */
  figure: {
    /** A `Tokens` value: "about" when it is an estimate. */
    tokens: (value: number, exact: boolean) => `${exact ? "" : "about "}${value.toLocaleString("en")} tokens`,
    question: (category: string) => `What do you want from ${category}?`,
    compareTitle: (category: string) => `Compare ${category} choices`,
    nothingFrom: (category: string) => `Nothing from ${category} is loaded.`,
    enabled: (on: number, of: number) => `${on} of ${of} enabled`,
    notBoth: (other: string) => `This and ${other} can't both be on.`,
    similar: (names: string) => `Similar to ${names}`,
    testedVersion: (commit: string, checked: string | null) => `${commit.slice(0, 7)}${checked ? `, checked ${checked}` : ""}`,
    removed: (date: string) => `Removed ${date}. A backup is kept.`,
    truncated: (bytes: number) => `Cut here: the whole file is ${bytes.toLocaleString("en")} bytes.`,
  },
  /** Agents and rules (W6a): an agent's sign-in words, the rules block and the installers. `signIn` is followed by the command. */
  agents: {
    lede: "hashstack writes its rules into each agent's rule file. Your personal rules go right after them; updates never change yours. Refresh rules sets them up for every agent listed here.",
    refresh: "Refresh rules",
    current: "Every agent here already has the current rules.",
    noRulesFile: "hashstack has no rules file for it",
    signedIn: "Signed in.",
    signedOut: "Signed out: run",
    toSignIn: "to sign in.",
    notOnPath: "Its program isn't on your PATH.",
    rules: "The rules",
    read: "Read",
    hide: "Hide",
    file: "The file:",
    everyAgent: "the same for every agent",
    afterThem: "added after hashstack's rules; press Read to see which file to edit",
    noPersonal: "None yet. Write your own in the file below, then refresh the rules.",
    noCore: "The file isn't there yet; refreshing the rules writes it.",
    notInstalled: "Set up their rules before you install them",
    writesFor: "Writes the rule file for",
    notInstalledNote: "so the rules load from the first run. Your files are backed up first.",
    setUp: "Set up rules",
    ownRules: "Keep your own rules apart",
    ownRulesNote: "Some of your rule files already hold rules of your own. Save them as one profile and give hashstack's rules another; you can switch at any time.",
    makeProfiles: "Make profiles",
    more: "More agents you can install",
    install: "Install",
    guide: "Install guide",
  },
  /** First-run setup (W6d): its steps' titles and texts, and its buttons. A category's row asks the manifest's own question. */
  setup: {
    lede: "Five short steps, and you can skip any of them. Before anything on your computer changes, you see what will happen and say yes.",
    skipAll: "Skip setup",
    skip: "Skip this step",
    back: "Back",
    next: "Continue",
    finish: "Finish",
    keeps: "What you chose stays in Unsaved changes until you apply it.",
    agents: "Your agents",
    agentsSay: "hashstack works with the coding agents you already use. Install one here, or carry on and add one later.",
    rules: "Rules",
    rulesSay: "Rules are instructions your agents read at the start of every session. hashstack adds its own to the top of each agent's rule file. Anything you wrote there stays, and your files are backed up first. Set up rules shows you the steps and asks.",
    notInstalled: "Not installed yet. Set up rules writes its file anyway, so it starts with the rules.",
    shared: "Antigravity reads this file too.",
    categories: "What you work on",
    categoriesSay: "Turn on what fits your work, or just continue. Each one gives your agents skills: instructions for one kind of job. Nothing is installed before the last step, and you can change this later.",
    otherChoices: "Other choices",
    hideChoices: "Hide choices",
    apps: "Connected apps",
    appsSay: "Optional. Turn one on if you use it, or continue.",
    ready: "Ready",
    readySay: "This is how things will be. Apply changes shows every step first, and nothing is installed until you say yes.",
    doneSay: "This is how things are. Setup stays in the menu if you want to come back.",
    none: "None",
  },
  /** Claude plugins (W4c). `oneByOne` is followed by the CLI's reason (`PluginListed.disableRefused`). */
  plugins: {
    lede: "Plugins installed in Claude Code. Disabling one stops its skills loading in Claude. A switch goes to Unsaved changes; Update shows its steps, then asks Claude for a newer version.",
    version: "Version",
    noSkills: "No skills",
    oneByOne: "Its skills one by one:",
    unknown: "Claude didn't say whether it is enabled, so it can't be switched here.",
    none: "Claude Code has no plugins installed.",
  },
  /** Connected apps (W4c). */
  apps: {
    lede: "Apps that plug into your agents. A switch goes to Unsaved changes, and its steps show before anything happens.",
    byHand: "hashstack installs nothing for this one. Set it up yourself, then turn it on to record that you did.",
  },
  /** Deploy targets (W6c): the page, the form, and what a refused field says (never its value). */
  deploy: {
    lede: "Where your projects deploy, for your agents to read. hashstack itself deploys nothing, and stores only where to find a secret, never the secret.",
    none: "No deploy targets yet. Add one so your agents stop asking where things deploy.",
    add: "Add target",
    edit: "Edit",
    save: "Save target",
    noAddress: "No address yet",
    removeNote: "Agents stop seeing this target. No secret is stored here, so none is deleted.",
    secretsGo: "Where secrets go",
    secretsGoNote: "Put each secret in the tool that keeps it: GitHub Actions secrets (gh secret set), your OS keychain, or ~/.ssh for keys. Then write here where it is. Never paste a secret into an AI chat.",
    formNote: "Write down where things deploy and where each secret lives, never the secrets themselves. Only the name is required.",
    name: "Name",
    kind: "Kind",
    host: "Host",
    user: "User",
    port: "Port",
    url: "URL",
    notes: "Notes",
    kindHint: "vps, static, container",
    notesHint: "How deploys work here, for your agents",
    secrets: "Secrets",
    secretsNote: "Type a name or a path, never the secret itself: hashstack can't tell a plain password from a name.",
    secretName: "Secret name",
    secretWhere: "Where it lives",
    secretAt: "Name or path",
    addSecret: "Add a secret",
    removeSecret: "Remove this secret",
    pointer: "The first save also adds one line to your personal rules, so agents know where to look, and refreshes the rules. You see every step before it is written.",
    looksSecret: "That looks like a secret. Under Secrets, write where it lives instead.",
    badName: "A name is lowercase letters, digits, dots, dashes and underscores, and starts with a letter or digit.",
    taken: "There is already a target with this name. Use Edit in its row to change it.",
    badPort: "A port is a number from 1 to 65535.",
    urlPassword: "Take the password out of the URL and add it as a secret instead.",
    badSecretName: "A secret's name is letters, digits and underscores, like SSH_KEY.",
    sameSecretName: "Two secrets have this name.",
    badSecretAt: "That isn't where this kind of secret lives. Type a name or path like the example, not the secret.",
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
/** A requirement's label inside a sentence: "The Astryx CLI" reads "the Astryx CLI". */
export const lowerArticle = (label: string): string => label.replace(/^(The|An?) /, (a) => a.toLowerCase());

export type SecretKind = keyof typeof WORDS.secret;

/** What a secret reference (`env:NAME`, `gh:NAME`…) points at, in words. */
export const secretLabel = (ref: string): string =>
  (Object.entries(WORDS.secret) as [SecretKind, (typeof WORDS.secret)[SecretKind]][]).find(([kind]) => ref.startsWith(`${kind}:`))?.[1].long ?? "reference";
