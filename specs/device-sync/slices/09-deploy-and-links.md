# 09 Deploy profiles as an item; join links

**Deploy profiles (D7):** `deploy:<name>` becomes an item a computer may
follow. Only the profile's fields and secret *references* travel. A reference
that doesn't resolve on the receiving computer is shown as "not found here",
never guessed. The file stays mode 600.

**Join links:** the native app registers `hashstack://join?code=...` on
each OS it ships for. A link only fills in the code. The person still sees
who they're joining and what it allows, and confirms. The web panel shows the
code as text and a QR code.

**Tests:** no secret value is ever read or sent (a test with a planted
`env:` value checks the bytes on the wire); a link with a bad or used code
shows the error and changes nothing.

**Delegated:** QR rendering (no new dependency in the TypeScript CLI).
