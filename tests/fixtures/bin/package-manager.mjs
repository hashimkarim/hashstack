// The shared body of the fake npm and uv (npm.mjs, uv.mjs). Every call is
// appended to $HASHSTACK_FAKE_LOG as one JSON line. An install answers as
// $HASHSTACK_FAKE_INSTALL says:
//   ok (default)  writes the program $HASHSTACK_FAKE_INSTALL_BIN into
//                 $HASHSTACK_FAKE_INSTALL_DIR and exits 0
//   offpath       exits 0 and writes nothing, as when the install folder isn't on PATH
//   fail          prints a few stderr lines and exits 1
//   eacces        prints npm's EACCES error and exits 243
// The program it writes runs installed.mjs, which logs its own calls too.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function packageManager(name) {
  const argv = process.argv.slice(2);
  const log = process.env.HASHSTACK_FAKE_LOG;
  if (log) appendFileSync(log, JSON.stringify({ argv: [name, ...argv] }) + "\n");
  const mode = process.env.HASHSTACK_FAKE_INSTALL ?? "ok";
  if (mode === "fail") {
    console.error(`${name}: resolving the package\n${name}: network error\n${name}: could not install`);
    process.exit(1);
  }
  if (mode === "eacces") {
    console.error("npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/lib/node_modules/@astryxdesign\nnpm error errno -13");
    process.exit(243);
  }
  if (mode === "ok") {
    const bin = process.env.HASHSTACK_FAKE_INSTALL_BIN;
    const dir = process.env.HASHSTACK_FAKE_INSTALL_DIR;
    if (!bin || !dir) { console.error(`fake ${name}: set HASHSTACK_FAKE_INSTALL_BIN and HASHSTACK_FAKE_INSTALL_DIR`); process.exit(2); }
    mkdirSync(dir, { recursive: true });
    const script = join(dirname(fileURLToPath(import.meta.url)), "installed.mjs");
    if (process.platform === "win32") writeFileSync(join(dir, `${bin}.cmd`), `@"${process.execPath}" "${script}" ${bin} %*\r\n`);
    else writeFileSync(join(dir, bin), `#!/bin/sh\nexec "${process.execPath}" "${script}" ${bin} "$@"\n`, { mode: 0o755 });
  }
}
