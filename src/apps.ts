/**
 * Apps: which repository goes where, and how (specs/deploy/README.md). Kept
 * beside the deploy targets, never in the repository being deployed. An app
 * has environments; each has one build place, one method and one server.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseJson } from "./store.ts";

export type System = "linux" | "windows" | "macos";
/** `on` is missing for `publish` only. `branch`: the repository's default one if missing. `with`: the skill to follow. */
export type AppEnv = { build: string; needs: System; method: string; on?: string; with?: string; branch?: string; url?: string; secrets: Record<string, string> };
export type App = { repo: string; environments: Record<string, AppEnv> };
export type Apps = Record<string, App>;

export const appsFile = (dir: string) => join(dir, "apps.json");
export function loadApps(dir: string): Apps {
  const path = appsFile(dir);
  return existsSync(path) ? parseJson(readFileSync(path, "utf8"), path) : {};
}
export function saveApps(dir: string, apps: Apps) {
  const path = appsFile(dir), part = `${path}.${process.pid}.part`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(part, JSON.stringify(apps, null, 2) + "\n", { mode: 0o600 });
  chmodSync(part, 0o600);
  renameSync(part, path);
}

export const routeOf = (e: { build: string; method: string; on?: string }) => [e.build, e.method, ...(e.on ? [e.on] : [])].join(" → ");
const sorted = <T>(o: Record<string, T>) => Object.keys(o).sort().map((k) => [k, o[k]] as const);

export function renderApp(name: string, app: App): string {
  const lines = [`## ${name}`, "", `- repository: ${app.repo}`];
  for (const [env, e] of sorted(app.environments)) {
    lines.push(`- ${env}: ${routeOf(e)}`, `  - builds on ${e.needs}, from ${e.branch ? `the branch ${e.branch}` : "the default branch"}`);
    if (e.with) lines.push(`  - follow the skill ${e.with}`);
    if (e.url) lines.push(`  - url: ${e.url}`);
    for (const [k, ref] of sorted(e.secrets)) lines.push(`  - secret ${k}: ${ref}`);
  }
  return lines.join("\n");
}
/** What DEPLOY.md says after the targets; nothing while there are no apps. */
export const renderApps = (apps: Apps) =>
  Object.keys(apps).length
    ? ["# Apps", "", "How each app is built and where it goes: build → method → server.", "`hashstack deploy routes <app>` says which other ways work, and why others don't.", "",
        ...sorted(apps).flatMap(([name, app]) => [renderApp(name, app), ""])].join("\n")
    : "";

/** The environments, as "shop production", that `uses` says yes to. */
export const usedBy = (apps: Apps, uses: (e: AppEnv) => boolean) =>
  sorted(apps).flatMap(([name, app]) => sorted(app.environments).filter(([, e]) => uses(e)).map(([env]) => `${name} ${env}`));
