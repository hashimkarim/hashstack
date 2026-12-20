// The Rust command line in place of src/cli.ts (tests/helpers.ts, HASHSTACK_TEST_BIN):
// this process becomes the binary, told which Node started it and where the checkout is.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const bin = process.env.HASHSTACK_TEST_BIN;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.removeAllListeners("warning");
process.on("warning", () => {});
process.execve(bin, [bin, ...process.argv.slice(2)], { ...process.env, HASHSTACK_NODE: process.execPath, HASHSTACK_ROOT: process.env.HASHSTACK_ROOT ?? root });
