// A program the fake npm or uv installed (package-manager.mjs). Logs each
// call to $HASHSTACK_FAKE_LOG; exits with $HASHSTACK_FAKE_THEN_EXIT (default 0).
import { appendFileSync } from "node:fs";

const [name, ...argv] = process.argv.slice(2);
if (process.env.HASHSTACK_FAKE_LOG) appendFileSync(process.env.HASHSTACK_FAKE_LOG, JSON.stringify({ argv: [name, ...argv] }) + "\n");
const code = Number(process.env.HASHSTACK_FAKE_THEN_EXIT ?? 0);
if (code) console.error(`${name}: download failed`);
process.exit(code);
