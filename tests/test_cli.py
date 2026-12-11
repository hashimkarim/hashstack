import json
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run(*args):
    return subprocess.run([sys.executable, "-m", "hashstack", *args],
                          cwd=ROOT, capture_output=True, text=True)


def test_manifest_parses_and_entries_are_complete():
    with open(ROOT / "bundles" / "bundles.toml", "rb") as f:
        bundles = tomllib.load(f)["bundles"]
    assert bundles
    for name, b in bundles.items():
        assert b["title"] and b["description"] and b["question"]
        for e in b.get("installs", []):
            assert e["kind"] in ("skills-cli", "claude-plugin", "manual")
            assert e["source"] and e["credit"]
            if e["kind"] == "manual":
                assert e.get("note")


def test_status_runs_readonly():
    r = run("status")
    assert r.returncode == 0
    assert "bundles:" in r.stdout and "context bill" in r.stdout


def test_unknown_bundle_fails():
    r = run("enable", "definitely-not-a-bundle")
    assert r.returncode == 1
    assert "unknown bundle" in r.stderr
