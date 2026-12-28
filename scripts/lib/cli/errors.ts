// How a command stops. Only main (scripts/cli.ts) writes the message and ends the process.

export class CliError extends Error {
  readonly exitCode: number;
  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function fail(msg: string, code = 1): never { throw new CliError(msg, code); }

/** For a `catch`: a CliError goes on as it is, with its own code; anything else becomes one, with its message. */
export function failFrom(e: unknown, code = 1): never {
  if (e instanceof CliError) throw e;
  fail((e as Error).message, code);
}
