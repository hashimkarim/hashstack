# 10 Security review, then release

Pairing tokens and keys are credentials, so nothing from slice 03 on ships
before this.

**Do:** an independent review of the hub, pairing, scopes and the
other-people rule, by a reviewer who didn't build them, with attempts to:
reach the hub from a computer that isn't paired; replay a code or a request;
raise a grant; approve one's own request, or more than one holds; manage
someone's computer without an approval; send forged edit counts; read a
token or key from disk as another user; make the hub write outside
`~/.config/hashstack/sync/` or touch Claude's settings.

**Done when:** each finding is fixed with a test that fails without the fix,
the README's suites are green on CI, and the user says the word for a
release.
