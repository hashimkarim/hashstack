/**
 * The stack files the package ships, read from disk: `stack/manifest.json`,
 * `stack/connectors.json` and `stack/summaries.json`. manifest.ts validates
 * them; this module only reads them, so manifest.ts stays free of Node
 * imports.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseConnectors, parseManifest, parseSummaries, type Connector, type Manifest, type Summaries } from "./manifest.ts";

export function loadManifest(root: string): Manifest {
  const m = parseManifest(JSON.parse(readFileSync(join(root, "stack", "manifest.json"), "utf8")));
  if (Array.isArray(m)) throw new Error(`stack/manifest.json is invalid:\n  ${m.join("\n  ")}`);
  return m;
}

export function loadConnectors(root: string, manifest: Manifest): Record<string, Connector> {
  const c = parseConnectors(JSON.parse(readFileSync(join(root, "stack", "connectors.json"), "utf8")), manifest);
  if (Array.isArray(c)) throw new Error(`stack/connectors.json is invalid:\n  ${c.join("\n  ")}`);
  return c;
}

export function loadSummaries(root: string): Summaries {
  const s = parseSummaries(JSON.parse(readFileSync(join(root, "stack", "summaries.json"), "utf8")));
  if (Array.isArray(s)) throw new Error(`stack/summaries.json is invalid:\n  ${s.join("\n  ")}`);
  return s;
}
