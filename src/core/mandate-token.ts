/**
 * The mandate token (B382 review F3): `SDLC_MANDATE_TOKEN` is read once when the CLI starts (`run()` in
 * src/cli/index.ts) and deleted from `process.env`, so no process the CLI starts from `run()` afterwards (the judge,
 * verify checks, MCP runs, git and others) inherits it. `sdlc hook` does not go through `run()` (D171).
 * `mandate move` and `mandate drop` read the taken value.
 */

const NAME = 'SDLC_MANDATE_TOKEN';

let taken: string | undefined;
let started = false;

/** Reads the token once into this module and removes it from the environment. Later calls do nothing. */
export function takeMandateToken(): void {
  if (started) return;
  started = true;
  taken = process.env[NAME];
  delete process.env[NAME];
}

/** The token the CLI took at start, if any. */
export function mandateToken(): string | undefined {
  return taken;
}
