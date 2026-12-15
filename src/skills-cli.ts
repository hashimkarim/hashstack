/**
 * The skills CLI (vercel-labs/skills), pinned. Every `npx skills` call and
 * every reading of its output lives here.
 */

// Pinned like the skills themselves. Unpinned, npm quietly picks an older
// release on an older Node (22.18 got 1.5.18, which can't clone a pinned
// commit). 1.11.0 needs Node 22.20, hence the CLI's floor.
export const SKILLS_CLI = "skills@1.11.0";

/** What `add` takes to install from an exact commit. */
export const treeUrl = (repo: string, ref: string) => `https://github.com/${repo}/tree/${ref}`;

export type Listed = { name: string; description: string };

/**
 * The skills in `add <url> -l` output (`--json` can't be combined with `-l`).
 * Names sit four spaces in from the box rule, descriptions six. The CLI's own
 * "Found N skills" line is checked, so a format change fails loudly instead
 * of returning a short list.
 */
export function parseListing(text: string): Listed[] {
  const lines = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n/);
  const out: Listed[] = [];
  for (const line of lines) {
    const name = /^│ {4}(\S.*?)\s*$/.exec(line);
    const desc = /^│ {6}(\S.*?)\s*$/.exec(line);
    if (name) out.push({ name: name[1], description: "" });
    else if (desc && out.length) out[out.length - 1].description += (out[out.length - 1].description ? " " : "") + desc[1];
  }
  const found = /Found (\d+) skills?/.exec(lines.join("\n"));
  if (!found) throw new Error("skills listing: no \"Found N skills\" line; has the output format changed?");
  if (Number(found[1]) !== out.length) throw new Error(`skills listing: the CLI found ${found[1]} skills but ${out.length} were parsed`);
  return out;
}
