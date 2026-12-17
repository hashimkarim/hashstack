// The test suite's network guard: every process isolatedEnv() starts loads
// it (NODE_OPTIONS --import), and tests/fetch.test.ts loads it in its own.
// A socket to anything but loopback throws before it connects, so no test
// can reach the network, through src/fetch.ts or any other code. Local
// sockets (a path or a pipe) are allowed.
import net from "node:net";

const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3}|localhost)$/;
const connect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (...args) {
  // net.connect passes its normalised [options, callback] pair as one array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const opts = typeof first === "object" && first !== null ? first : typeof first === "number" || /^\d+$/.test(String(first)) ? { port: first, host: typeof args[1] === "string" ? args[1] : undefined } : { path: first };
  if (opts.path === undefined) {
    const host = String(opts.host ?? "localhost").replace(/^\[|\]$/g, "");
    if (!LOOPBACK.test(host)) throw new Error(`test network guard: a socket to ${host} would leave loopback`);
  }
  return connect.apply(this, args);
};
