// A stand-in for the three git commands `hashstack update --check` runs on a
// clone, so no test reaches a real remote. `rev-parse HEAD` prints
// $HASHSTACK_FAKE_GIT_HEAD; `ls-remote origin HEAD` prints
// $HASHSTACK_FAKE_GIT_REMOTE, or fails as offline when it is unset;
// `merge-base --is-ancestor <sha> HEAD` exits 0 only for a sha listed in
// $HASHSTACK_FAKE_GIT_KNOWN (comma-separated). Anything else fails, so a
// pull can never run. Every call is appended to $HASHSTACK_FAKE_LOG as one JSON line.
import { appendFileSync } from "node:fs";

let argv = process.argv.slice(2);
if (process.env.HASHSTACK_FAKE_LOG) appendFileSync(process.env.HASHSTACK_FAKE_LOG, JSON.stringify({ argv: ["git", ...argv] }) + "\n");
if (argv[0] === "-C") argv = argv.slice(2);
const fail = (msg) => { console.error(msg); process.exit(1); };
const [cmd, ...rest] = argv;
const is = (...want) => want.every((w, i) => rest[i] === w) && rest.length === want.length;

if (cmd === "rev-parse" && is("HEAD")) console.log(process.env.HASHSTACK_FAKE_GIT_HEAD ?? fail("fake git: no HEAD"));
else if (cmd === "ls-remote" && is("origin", "HEAD")) {
  if (!process.env.HASHSTACK_FAKE_GIT_REMOTE) fail("fatal: unable to access the remote (fake git: offline)");
  console.log(`${process.env.HASHSTACK_FAKE_GIT_REMOTE}\tHEAD`);
} else if (cmd === "merge-base" && rest[0] === "--is-ancestor" && rest[2] === "HEAD") {
  process.exit((process.env.HASHSTACK_FAKE_GIT_KNOWN ?? "").split(",").includes(rest[1]) ? 0 : 1);
} else fail(`fake git: unsupported command ${argv.join(" ")}`);
