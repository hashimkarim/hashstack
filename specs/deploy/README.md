# Deploy: where things are built, where they run, and how they get there

`hashstack deploy` lists servers today. This adds what is missing between a
repository and a server: which computer builds it, which method puts it there,
and which secrets that needs. Agents ask hashstack instead of guessing.

## Next Agent Prompt

Slices 1 and 2 are built, on the `deploy` branch. Build in this order, TypeScript first and the Rust twin
in the same slice, and update this section before you end a pass. Private
server, app and repository names stay out of this repo.

- [x] 1. Methods on a server, and build environments (`deploy builds`)
- [x] 2. Apps and their environments (`deploy app`), and `deploy routes`
- [ ] 3. `deploy check`
- [ ] 4. Secrets: where each is kept, who uses it, is it there
- [ ] 5. `deploy status`: what is running now
- [ ] 6. The deploy skill, and toolkit skills offered to every agent
- [ ] 7. `deploy run`
- [ ] 8. Domains and HTTPS: `deploy domain`, and the last step of `deploy run`
- [ ] 9. Panel page

## The four things

| Thing | What it is | Examples |
|---|---|---|
| Server | A deploy target, as today, plus the methods it allows | A VPS that allows `dokploy` and `ssh-compose` |
| Build environment | Somewhere a build can run | GitHub's Linux, Windows or macOS; a self-hosted runner; this computer; the server itself |
| App | A repository, with one or more environments | `production`, `alpha`, `development` |
| Route | Build environment → method → server | GitHub Linux → `ssh-compose` → a VPS |

## Decisions

- **P1. A server allows several methods.** Having a control panel on it
  doesn't rule out SSH and Docker Compose. The methods are `dokploy`,
  `ssh-compose` and `ssh-files` (static files). Each can carry one detail: the
  target whose Dokploy manages this server, or the folder the apps are in.
  `publish` is the fourth and needs no server: a store or a registry.
- **P2. An app's environment uses one method at a time.** Two methods for the
  same app would run two copies that fight over a domain. When `deploy app add`
  changes the method or the server, it says what may be left behind there.
- **P3. Build and deploy are chosen apart.** The same image can be built on
  GitHub or on a runner. `deploy routes <app>` lists the combinations that fit
  and says why the others don't: wrong system, runner offline, a method the
  server doesn't allow, a private address GitHub can't reach.
- **P4. Build environments have names, not a list of their own:**
  `github:linux|windows|macos`, `here`, `server:<target>` and
  `runner:<label>`. A runner belongs to one repository, so only `deploy routes`,
  which has a repository, asks GitHub for them, whoever added them. If GitHub
  doesn't answer, it says so; it never says there is no runner. A server is a
  build environment only if its target says `--builds yes`, because a build can
  starve the apps on it.
- **P4a. An environment has a system it needs and a branch.** Linux and the
  repository's default branch, unless it says otherwise. hashstack's own
  runners take only the default branch and `v*` tags (runners R4).
- **P4b. `deploy routes` contacts GitHub and nothing else.** Whether a server
  answers is for `deploy check`, so `routes` says "should work", never "works".
- **P4c. A target or method that an app uses can't be removed** until the app is
  moved or removed.
- **P4d. The page's save keeps what its form doesn't show.** It replaces a target,
  so `--replace` keeps methods and `--builds` unless they are given.
- **P4e. `DEPLOY.md` has all of it,** since that is what agents read.
- **P5. hashstack connects toolkits and doesn't replace them.** A toolkit is a
  skill plus its own scripts, on this computer. An app names the one it uses.
- **P6. Secrets are tracked, not kept.** hashstack knows where each one is, what
  uses it, and if it is there. It stores no value and prints none. Where a
  command needs one itself, for a control panel's API, it reads it at that
  moment. Keeping values waits for a security review.
- **P7. `check` and `status` only read.** They change nothing on a server, and
  "couldn't tell" is never shown as "fine" or as zero.
- **P8. `status` is a snapshot, not monitoring.** It asks now: which version runs,
  is it healthy, when was it deployed, how full is the server. No history, no
  alerts and no graphs. A dashboard can read `--json`.
- **P9. `deploy run` asks before production.** Only an answer typed at a
  terminal counts, unless the user has turned that off for the app.
  Rolling back and repairing data stay with the user.
- **P10. No reference that runs a command.** Deploy targets will sync between
  computers, and such a reference would run code on all of them.

- **P11. A domain is part of the route.** An app's environment has an address,
  and a server says which public address it answers on and how it gets
  certificates. Its SSH address is not assumed to be the public one.
- **P12. DNS goes through Cloudflare first,** with a token kept where the user
  has it (P6). Every change is shown before it is made. hashstack only adds
  or changes the record for that app's own name. It never touches mail
  records, and asks before changing a record that already points elsewhere.
- **P13. The server gets the certificate, not hashstack.** Its proxy asks Let's
  Encrypt, as it does today. hashstack picks the resolver, waits, and checks
  that HTTPS answers with a valid certificate for the name.
- **P14. The way a certificate is proven has to fit the record.** The TLS
  challenge fails behind Cloudflare's proxy, and wildcards need the DNS
  challenge. `deploy check` says so before anything is changed. A DNS token on a
  server is limited to the zones that server needs, and is the user's choice.

## Commands

- `deploy add <server> [--method NAME[=DETAIL]]... [--builds yes|no]`; `--method
  none` clears them
- `deploy builds [--json]`
- `deploy app add <app> [--repo <owner/repo>] [--env <env>] [--build B] [--method M] [--on <server>] [--with <skill>] [--needs linux|windows|macos] [--branch B] [--url URL] [--secret NAME=REF]...`
- `deploy app list|show|remove`
- `deploy routes <app> [--env <env>] [--on <server>] [--json]`
- `deploy check <app|server>`
- `deploy status [<app|server>] [--json]`
- `deploy domain <app> --env <env>`: shows the DNS change, then makes it and
  waits for HTTPS
- `deploy run <app> --env <env>`

Every write has `--dry-run`. Apps live next to the servers, in
`~/.config/hashstack/deploy/apps.json`, mode 600, and never in the repository
being deployed.

## Proof before each push

Slices 1 to 6 are proven read-only against real servers. Slices 7 and 8 are proven
with a throwaway app and name, never ones in production.
