#!/usr/bin/env node
/**
 * Bespoke badge generator — hashstack house style.
 *
 * Emits light/dark SVG badge pairs matching assets/header-*.svg: outline
 * pill, monospace text, a colored status dot or a simple-icons logo.
 * Badges are build artifacts: when a fact changes, edit BADGES and rerun:
 *   node scripts/badges.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/stack-files.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets", "badges");

type Row = { name: string; label: string; message: string; light: string; dark: string; icon?: string };
const BADGES: Row[] = [
  { name: "license", label: "license", message: "MIT", light: "#0969DA", dark: "#58A6FF" },
  { name: "node", label: "node", message: ">=22.20", light: "#1A7F37", dark: "#3FB950", icon: "nodedotjs" },
  { name: "deps", label: "deps", message: "0", light: "#B35134", dark: "#E8926F" },
  // Counted from the manifest, coming-soon categories included, so it can't drift.
  { name: "categories", label: "categories", message: String(Object.keys(loadManifest(ROOT).categories).length), light: "#8250DF", dark: "#A371F7" },
];

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const CHAR_W = 6.7; // approx advance of 11px monospace
const H = 22, R = 10.5, PAD = 10, ICON = 12;
const THEMES = {
  light: { stroke: "#d0d7de", label: "#57606a" },
  dark: { stroke: "#30363d", label: "#848d97" },
} as const;

async function iconPath(slug: string): Promise<string> {
  const res = await fetch(`https://cdn.simpleicons.org/${slug}`, {
    headers: { "User-Agent": "hashstack-badge-gen" },
  });
  if (!res.ok) throw new Error(`icon ${slug}: HTTP ${res.status}`);
  const m = (await res.text()).match(/<path[^>]*\bd="([^"]+)"/);
  if (!m) throw new Error(`no path in simple-icons svg for ${slug}`);
  return m[1];
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function badge(row: Row, theme: keyof typeof THEMES, logoD?: string): string {
  const t = THEMES[theme];
  const color = row[theme];
  let x = PAD;
  let iconSvg: string;
  if (logoD) {
    iconSvg = `<g transform="translate(${x},5) scale(${(ICON / 24).toFixed(4)})"><path d="${logoD}" fill="${color}"/></g>`;
    x += ICON + 6;
  } else {
    iconSvg = `<circle cx="${x + 3.5}" cy="${H / 2}" r="3.5" fill="${color}"/>`;
    x += 7 + 7;
  }
  const labelSvg = `<text x="${x}" y="15" font-family="${MONO}" font-size="11" fill="${t.label}">${esc(row.label)}</text>`;
  x += row.label.length * CHAR_W + 8;
  const msgSvg = `<text x="${x}" y="15" font-family="${MONO}" font-size="11" font-weight="600" fill="${color}">${esc(row.message)}</text>`;
  const w = Math.round(x + row.message.length * CHAR_W + PAD);
  return (
    `<svg width="${w}" height="${H}" viewBox="0 0 ${w} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(row.label)}: ${esc(row.message)}">` +
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${H - 1}" rx="${R}" fill="none" stroke="${t.stroke}"/>` +
    `${iconSvg}${labelSvg}${msgSvg}</svg>\n`
  );
}

mkdirSync(OUT, { recursive: true });
for (const row of BADGES) {
  const logoD = row.icon ? await iconPath(row.icon) : undefined;
  for (const theme of ["light", "dark"] as const) {
    const file = join(OUT, `${row.name}-${theme}.svg`);
    writeFileSync(file, badge(row, theme, logoD));
    console.log(`wrote ${file}`);
  }
}
