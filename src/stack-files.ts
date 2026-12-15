/**
 * The stack files the package ships, read from disk: `stack/manifest.json`
 * and `stack/connectors.json`. manifest.ts validates them; this module only
 * reads them, so manifest.ts stays free of Node imports.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseConnectors, parseManifest, type Connector, type Manifest } from "./manifest.ts";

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
