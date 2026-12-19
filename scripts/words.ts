#!/usr/bin/env node
/**
 * Render desktop/gpui/src/words.rs from src/words.ts, so the gpui app shows
 * the same labels as the CLI and the panel. One function per group, keyed by
 * the JSON value (`words::rules("setUp")`); a group of records becomes one
 * function per field (`words::secret_label("env")`); a template the app fills
 * in itself becomes one typed function (`words::figure_enabled(2, 3)`). CI
 * reruns this and fails on a diff.
 *
 *   node scripts/words.ts
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lowerArticle, WORDS } from "../src/words.ts";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../desktop/gpui/src/words.rs");
const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function fn(name: string, entries: [string, string][]): string {
  const arms = entries.map(([k, v]) => `        ${str(k)} => Some(${str(v)}),`).join("\n");
  return `pub fn ${name}(key: &str) -> Option<&'static str> {\n    match key {\n${arms}\n        _ => None,\n    }\n}\n`;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

// A group's strings. A group of records with a template in one of them (`attention`) is the CLI's to fill in.
const fns = Object.entries(WORDS).flatMap(([group, table]) => {
  const rows = Object.entries(table as Record<string, unknown>);
  const strings = rows.filter((r): r is [string, string] => typeof r[1] === "string");
  if (strings.length) return [fn(snake(group), strings)];
  const records = rows.filter((r): r is [string, Record<string, string>] => typeof r[1] === "object" && Object.values(r[1] as object).every((x) => typeof x === "string"));
  if (records.length < rows.length) return [];
  return Object.keys(records[0][1]).map((field) => fn(`${snake(group)}_${snake(field)}`, records.map(([k, v]) => [k, v[field]])));
});

// ---------------------------------------------------------------- templates

/** A value that reads as `{name}` in a template, whatever the template does with it. */
const hole = (name: string) => ({
  toString: () => `\u0001${name}\u0002`,
  toLocaleString: () => `\u0001thousands(${name})\u0002`,
  slice: (_: number, end: number) => `\u0001${name}:.${end}\u0002`,
});
type Kind = { rust: string; cases: (name: string) => [pattern: string, value: unknown][]; samples: unknown[] };
const KINDS = {
  text: { rust: "&str", cases: (n) => [["_", hole(n)]], samples: ["a {b}", "0123456789abcdef"] },
  maybeText: { rust: "Option<&str>", cases: (n) => [[`Some(${n})`, hole(n)], ["None", null]], samples: ["2026-12-15", null] },
  number: { rust: "u64", cases: (n) => [["_", hole(n)]], samples: [0, 12345] },
  /** A number a template treats apart when it is 0. */
  count: { rust: "u64", cases: (n) => [["0", 0], ["_", hole(n)]], samples: [0, 2] },
  flag: { rust: "bool", cases: () => [["true", true], ["false", false]], samples: [true, false] },
} satisfies Record<string, Kind>;

/** The templates the app fills in itself: each parameter's name and kind, in the template's order. Every other one is the CLI's, and the app shows the result. */
const TEMPLATES: Record<string, Record<string, Record<string, keyof typeof KINDS>>> = {
  row: { plugin: { name: "text" }, similar: { name: "text", more: "count" } },
  needLine: { bare: { label: "text" } },
  batch: { kept: { kept: "text", dropped: "text", why: "text" } },
  figure: {
    tokens: { value: "number", exact: "flag" },
    question: { category: "text" },
    compareTitle: { category: "text" },
    nothingFrom: { category: "text" },
    enabled: { on: "number", of: "number" },
    notBoth: { other: "text" },
    similar: { names: "text" },
    testedVersion: { commit: "text", checked: "maybeText" },
    removed: { date: "text" },
    truncated: { bytes: "number" },
  },
  profiles: { restoreNote: { when: "text" } },
};

/** Every combination of one entry per list. */
const product = <T>(lists: T[][]): T[][] => lists.reduce<T[][]>((all, list) => all.flatMap((xs) => list.map((x) => [...xs, x])), [[]]);

/** A template's text as a `format!`: its holes are captured by name, except the ones that call something. */
function format(text: string): string {
  const calls: string[] = [];
  const filled = text.replace(/[{}]/g, "$&$&").replace(/\u0001(.+?)\u0002/g, (_, x: string) => (x.includes("(") ? (calls.push(x), "{}") : `{${x}}`));
  return `format!(${[str(filled), ...calls].join(", ")})`;
}

const templates: string[] = [];
const checks: string[] = [];
for (const [group, table] of Object.entries(TEMPLATES)) {
  for (const [key, params] of Object.entries(table)) {
    const template = (WORDS as unknown as Record<string, Record<string, (...args: unknown[]) => string>>)[group][key];
    const name = `${snake(group)}_${snake(key)}`;
    const names = Object.keys(params);
    if (template.length !== names.length) throw new Error(`${group}.${key} takes ${template.length} values, not ${names.length}`);
    const kinds = names.map((n) => KINDS[params[n]] as Kind);
    const arms = product(kinds.map((k, i) => k.cases(names[i]))).map((arm) => [arm.map(([p]) => p), format(template(...arm.map(([, v]) => v)))] as const);
    const branching = names.filter((_, i) => kinds[i].cases("").length > 1);
    const of = (xs: readonly string[]) => names.flatMap((n, i) => (branching.includes(n) ? [xs[i]] : [])).join(", ");
    const tuple = (x: string) => (branching.length > 1 ? `(${x})` : x);
    const body = branching.length ? `match ${tuple(branching.join(", "))} {\n${arms.map(([ps, out]) => `        ${tuple(of(ps))} => ${out},`).join("\n")}\n    }` : arms[0][1];
    templates.push(`pub fn ${name}(${names.map((n, i) => `${n}: ${kinds[i].rust}`).join(", ")}) -> String {\n    ${body}\n}\n`);
    const rust = (kind: string, v: unknown) => (v === null ? "None" : typeof v !== "string" ? String(v) : kind.startsWith("Option") ? `Some(${str(v)})` : str(v));
    for (const args of product(kinds.map((k) => k.samples))) checks.push(`assert_eq!(${name}(${args.map((v, i) => rust(kinds[i].rust, v)).join(", ")}), ${str(template(...args))});`);
  }
}
for (const label of ["The Astryx CLI", "A key", "An app", "Anthropic", "npm"]) checks.push(`assert_eq!(lower_article(${str(label)}), ${str(lowerArticle(label))});`);

const article = `/// A requirement's label inside a sentence (\`lowerArticle\`): "The Astryx CLI" reads "the Astryx CLI".
pub fn lower_article(label: &str) -> String {
    for article in ["The ", "An ", "A "] {
        if let Some(rest) = label.strip_prefix(article) {
            return article.to_lowercase() + rest;
        }
    }
    label.to_owned()
}
`;
const tests = `#[cfg(test)]
mod tests {
    use super::*;

    /// What src/words.ts gives for the same values.
    #[test]
    fn templates_read_as_they_do_in_typescript() {
${checks.map((c) => `        ${c}`).join("\n")}
    }
}
`;

writeFileSync(OUT, `//! Generated by \`node scripts/words.ts\` from src/words.ts; do not edit by hand.\n\nuse crate::model::thousands;\n\n${[...fns, ...templates, article, tests].join("\n")}`);
