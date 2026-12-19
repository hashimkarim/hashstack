/**
 * Scaffolding until the category page makes changes (W2 deletes this file):
 * a throwaway copy of the CLI whose panel also puts its unsaved-changes store
 * on `window.unsaved`, so the e2e can add the changes a page will. The copy is
 * this checkout's source plus that one line; nothing that ships has it.
 * Needs `npm ci` in web/.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ROOT } from "../../../tests/helpers.ts";

/** Builds the copy and returns its CLI's path, for HASHSTACK_CLI. */
export function seededPanel(): string {
  const dir = mkdtempSync(join(tmpdir(), "hs-seeded-"));
  for (const part of ["package.json", "src", "core", "stack", "web"])
    cpSync(join(ROOT, part), join(dir, part), { recursive: true, filter: (from) => basename(from) !== "node_modules" });
  writeFileSync(join(dir, ".git"), ""); // a checkout, as this one is: `update --check` asks git, not npm
  symlinkSync(join(ROOT, "web", "node_modules"), join(dir, "web", "node_modules"), "junction");
  appendFileSync(join(dir, "web", "src", "lib", "unsaved.ts"), "\nObject.assign(window, { unsaved })\n");
  execFileSync(process.execPath, [join(ROOT, "web", "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: join(dir, "web"), stdio: "pipe" });
  return join(dir, "src", "cli.ts");
}
