import { readFileSync } from 'node:fs';

/** `package.json` is one level above both `src/` and `dist/`. */
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export const SERVER_VERSION = pkg.version;

/** Bumped only for breaking changes to the app-facing API; exposed by discovery. */
export const API_VERSIONS = ['1', '2', '3'] as const;
