"""hashstack — a curated agent stack you can keep or customize.

Stdlib only. Commands: init, status, enable, disable, doctor, update, secrets.
Nothing is changed without confirmation; `doctor` and `status` are read-only.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOME = Path.home()
CONFIG_DIR = HOME / ".config" / "hashstack"
CONFIG = CONFIG_DIR / "config.json"
OVERLAY = CONFIG_DIR / "overlay"
CORE = ROOT / "core" / "AGENTS.md"
MARK_BEGIN = "<!-- hashstack:begin -->"
MARK_END = "<!-- hashstack:end -->"

AGENTS = {
    "claude": {"home": HOME / ".claude", "bin": "claude", "rules": HOME / ".claude" / "CLAUDE.md"},
    "codex": {"home": HOME / ".codex", "bin": "codex", "rules": HOME / ".codex" / "AGENTS.md"},
    "gemini": {"home": HOME / ".gemini", "bin": "gemini", "rules": HOME / ".gemini" / "GEMINI.md"},
    "cursor": {"home": HOME / ".cursor", "bin": "cursor-agent", "rules": None},  # project-level rules only
}


# ---------------------------------------------------------------- helpers
def load_bundles() -> dict:
    with open(ROOT / "bundles" / "bundles.toml", "rb") as f:
        return tomllib.load(f)["bundles"]


def load_config() -> dict:
    if CONFIG.exists():
        return json.loads(CONFIG.read_text())
    return {"enabled": []}


def save_config(cfg: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG.write_text(json.dumps(cfg, indent=2) + "\n")


def detect_agents() -> dict[str, bool]:
    return {
        name: (spec["home"].is_dir() or shutil.which(spec["bin"]) is not None)
        for name, spec in AGENTS.items()
    }


def confirm(prompt: str, assume_yes: bool) -> bool:
    if assume_yes:
        print(f"{prompt} [y/N] y  (--yes)")
        return True
    try:
        return input(f"{prompt} [y/N] ").strip().lower() in ("y", "yes")
    except EOFError:
        return False


# ---------------------------------------------------------------- rule shims
def wire_rules(assume_yes: bool) -> None:
    """Make each detected agent load the hashstack core.

    Claude Code supports @path imports. Codex and Gemini read their rule
    file as plain markdown, so the core text is embedded between markers
    and refreshed on update.
    """
    detected = detect_agents()
    core_text = CORE.read_text()
    block = f"{MARK_BEGIN}\n{core_text}\n{MARK_END}\n"

    if detected["claude"]:
        f = AGENTS["claude"]["rules"]
        line = f"@{CORE}"
        existing = f.read_text() if f.exists() else ""
        if line in existing:
            print(f"ok      {f} already imports the core")
        elif confirm(f"Prepend core import to {f}?", assume_yes):
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(f"{line}\n\n{existing}")
            print(f"wired   {f}")

    for name in ("codex", "gemini"):
        if not detected[name]:
            continue
        f = AGENTS[name]["rules"]
        existing = f.read_text() if f.exists() else ""
        if MARK_BEGIN in existing:
            new = re.sub(
                re.escape(MARK_BEGIN) + r".*?" + re.escape(MARK_END) + r"\n?",
                block, existing, flags=re.S,
            )
            if new != existing and confirm(f"Refresh hashstack block in {f}?", assume_yes):
                f.write_text(new)
                print(f"updated {f}")
            else:
                print(f"ok      {f}")
        elif confirm(f"Prepend hashstack core block to {f}?", assume_yes):
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(block + "\n" + existing)
            print(f"wired   {f}")

    if detected["cursor"]:
        print("note    Cursor reads project-level rules; add AGENTS.md per project.")


# ---------------------------------------------------------------- installs
def run_install(entry: dict, assume_yes: bool) -> None:
    kind, source = entry["kind"], entry["source"]
    print(f"\n-> {source}  [{entry.get('credit', '')}]")
    if kind == "skills-cli":
        if not shutil.which("npx"):
            print("   needs Node.js (npx). Install Node, then rerun.")
            return
        if confirm(f"   Run `npx skills add {source}`?", assume_yes):
            subprocess.run(["npx", "-y", "skills", "add", source], check=False)
    elif kind == "claude-plugin":
        if not shutil.which("claude"):
            print("   needs Claude Code. See https://claude.com/claude-code")
            return
        if confirm(f"   Run `claude plugin install {source}`?", assume_yes):
            subprocess.run(["claude", "plugin", "install", source], check=False)
    else:  # manual
        print(f"   {entry.get('note', 'see credit link for install steps')}")


# ---------------------------------------------------------------- context bill
def context_bill() -> list[tuple[int, str]]:
    """Approximate always-on cost: frontmatter bytes of installed skills."""
    rows = []
    seen = set()
    for d in (HOME / ".claude" / "skills", HOME / ".agents" / "skills"):
        if not d.is_dir():
            continue
        for sk in sorted(d.iterdir()):
            f = sk / "SKILL.md"
            if sk.name in seen or not f.is_file():
                continue
            seen.add(sk.name)
            m = re.search(r"^---\n(.*?)\n---", f.read_text(errors="replace"), re.S)
            rows.append((len(m.group(1)) if m else 0, sk.name))
    return sorted(rows, reverse=True)


# ---------------------------------------------------------------- commands
def cmd_status(_args) -> None:
    cfg, bundles = load_config(), load_bundles()
    print("agents :", ", ".join(n for n, ok in detect_agents().items() if ok) or "none detected")
    print("enabled:", ", ".join(cfg["enabled"]) or "none")
    print("\nbundles:")
    for name, b in bundles.items():
        state = "ENABLED" if name in cfg["enabled"] else ("coming soon" if b.get("coming_soon") else "off")
        print(f"  {name:<10} {state:<12} {b['title']}")
    rows = context_bill()
    total = sum(n for n, _ in rows)
    print(f"\ncontext bill: ~{total} bytes (~{total // 4} tokens) of always-on skill descriptions")
    for n, name in rows[:5]:
        print(f"  {n:>6}  {name}")
    if len(rows) > 5:
        print(f"  ...and {len(rows) - 5} more (hashstack doctor shows all)")


def cmd_enable(args) -> None:
    cfg, bundles = load_config(), load_bundles()
    name = args.bundle
    if name not in bundles:
        sys.exit(f"unknown bundle: {name}. Available: {', '.join(bundles)}")
    b = bundles[name]
    if b.get("coming_soon"):
        sys.exit(f"{name} is not released yet: {b['description']}")
    for entry in b.get("installs", []):
        run_install(entry, args.yes)
    if name not in cfg["enabled"]:
        cfg["enabled"].append(name)
        save_config(cfg)
    print(f"\nenabled: {name}")


def cmd_disable(args) -> None:
    cfg = load_config()
    if args.bundle in cfg["enabled"]:
        cfg["enabled"].remove(args.bundle)
        save_config(cfg)
    print(f"disabled: {args.bundle} (installed skills are kept; remove with "
          f"`npx skills remove` or `claude plugin uninstall` if wanted)")


def cmd_init(args) -> None:
    print("hashstack init — a curated agent stack. Answer a few questions;")
    print("nothing installs without your confirmation.\n")
    detected = detect_agents()
    print("agents :", ", ".join(n for n, ok in detected.items() if ok) or "none")
    if not any(detected.values()):
        print("\nNo coding agent found. Install one first, e.g. Claude Code:")
        print("  https://claude.com/claude-code")
        sys.exit(1)

    wire_rules(args.yes)

    bundles = load_bundles()
    chosen = []
    for name, b in bundles.items():
        if b.get("coming_soon"):
            continue
        if confirm(f"\n{b['question']}\n  -> enable '{name}' ({b['title']})?", args.yes):
            chosen.append(name)
    for name in chosen:
        cmd_enable(argparse.Namespace(bundle=name, yes=args.yes))

    OVERLAY.mkdir(parents=True, exist_ok=True)
    print(f"\nDone. Personal rules/overrides go in {OVERLAY} — updates never touch it.")
    print("`hashstack status` shows your context bill; keep it lean.")


def cmd_doctor(_args) -> None:
    print("read-only checks:\n")
    for name, spec in AGENTS.items():
        ok = detect_agents()[name]
        print(f"  agent {name:<7} {'found' if ok else 'not found'}")
        f = spec["rules"]
        if ok and f and f.exists():
            t = f.read_text()
            wired = f"@{CORE}" in t or MARK_BEGIN in t
            print(f"        rules   {'wired' if wired else 'NOT wired (run hashstack init)'}")
    lock = HOME / ".agents" / ".skill-lock.json"
    print(f"  skills lockfile {'present' if lock.exists() else 'absent'} ({lock})")
    for n, name in context_bill():
        print(f"  {n:>6}  {name}")


def cmd_update(args) -> None:
    if (ROOT / ".git").is_dir() and confirm(f"git pull hashstack at {ROOT}?", args.yes):
        subprocess.run(["git", "-C", str(ROOT), "pull", "--ff-only"], check=False)
    wire_rules(args.yes)  # refresh embedded core blocks
    if shutil.which("npx") and confirm("Run `npx skills update`?", args.yes):
        subprocess.run(["npx", "-y", "skills", "update", "-y"], check=False)
    print("overlay untouched:", OVERLAY)


def cmd_secrets(_args) -> None:
    print("""hashstack coordinates secrets; it does not store them.

  CI secrets        gh secret set NAME            (GitHub Actions)
  local secrets     your OS keychain, or sops/age encrypted files
  SSH               ssh-keygen + ssh-copy-id; keys never leave ~/.ssh

Type values into hidden prompts of those tools — never paste a secret into
an AI chat; chats are transcripts.

An encrypted vault for deploy credentials (backup + new-machine restore)
is planned; it ships only after an independent security review.""")


def main(argv=None) -> None:
    p = argparse.ArgumentParser(prog="hashstack", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn, with_yes in [
        ("init", cmd_init, True), ("status", cmd_status, False),
        ("doctor", cmd_doctor, False), ("update", cmd_update, True),
        ("secrets", cmd_secrets, False),
    ]:
        sp = sub.add_parser(name)
        sp.set_defaults(fn=fn)
        if with_yes:
            sp.add_argument("--yes", "-y", action="store_true", help="skip confirmations")
    for name, fn in [("enable", cmd_enable), ("disable", cmd_disable)]:
        sp = sub.add_parser(name)
        sp.add_argument("bundle")
        sp.set_defaults(fn=fn)
        if name == "enable":
            sp.add_argument("--yes", "-y", action="store_true")
    args = p.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
