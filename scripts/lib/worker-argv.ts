/** `execArgv` of a worker that loads the core: it starts with the caches of scripts/ts-cache.mjs on, as the CLI does. */
export const CORE_WORKER_ARGV: string[] = ['--import', new URL('../ts-cache.mjs', import.meta.url).href];
