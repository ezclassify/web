/**
 * Contract tests for check-dependency-age.mjs, the third-party publish-date
 * quarantine.
 *
 * Hermetic: the guard is pointed at a throwaway lockfile whose `resolved` URLs
 * name a local http server standing in for a registry, so no test reaches the
 * network.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const guard = resolve(repositoryRoot, 'scripts/check-dependency-age.mjs');

const DAY_MS = 86_400_000;
const publishTimes: Record<string, Record<string, string>> = {};

/** Advisories the stand-in OSV answers with, keyed `name@version`. */
const advisories: Record<
    string,
    Array<{ id: string; withdrawn?: string }>
> = {};
let advisoryMode: 'ok' | 'down' | 'malformed' = 'ok';

let server: Server;
let registry: string;

function isoDaysAgo(days: number): string {
    return new Date(Date.now() - days * DAY_MS).toISOString();
}

beforeAll(async () => {
    server = createServer((req, res) => {
        if (req.method === 'POST' && req.url === '/v1/query') {
            let raw = '';
            req.on('data', (chunk) => (raw += chunk));
            req.on('end', () => {
                if (advisoryMode === 'down') {
                    res.writeHead(503).end('{}');
                    return;
                }
                if (advisoryMode === 'malformed') {
                    res.writeHead(200).end('not json');
                    return;
                }
                const query = JSON.parse(raw) as {
                    version: string;
                    package: { name: string; ecosystem: string };
                    page_token?: string;
                };
                const all =
                    query.package.ecosystem === 'npm'
                        ? (advisories[
                              `${query.package.name}@${query.version}`
                          ] ?? [])
                        : [];
                // Two per page, so a fix whose advisories span pages is read whole.
                const start = Number(query.page_token ?? 0);
                const vulns = all.slice(start, start + 2);
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(
                    JSON.stringify({
                        ...(vulns.length > 0 ? { vulns } : {}),
                        ...(start + 2 < all.length
                            ? { next_page_token: String(start + 2) }
                            : {}),
                    }),
                );
            });
            return;
        }
        const name = decodeURIComponent((req.url ?? '/').slice(1));
        const times = publishTimes[name];
        if (!times) {
            res.writeHead(404).end('{}');
            return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ name, time: times }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (address === null || typeof address === 'string')
        throw new Error('fake registry did not bind a port');
    registry = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await new Promise<void>((done, fail) =>
        server.close((err) => (err ? fail(err) : done())),
    );
});

/**
 * Write a lockfile naming the given packages and return its path. Each entry is
 * `[name, version]`; `resolved` points at the fake registry.
 */
function lockfileWith(entries: Array<[string, string]>): string {
    const dir = mkdtempSync(resolve(tmpdir(), 'ezclassify-dependency-age-'));
    const packages: Record<string, unknown> = {
        '': { name: 'fixture', version: '1.0.0' },
    };
    for (const [name, version] of entries) {
        packages[`node_modules/${name}`] = {
            version,
            resolved: `${registry}/${name}/-/${name}-${version}.tgz`,
        };
    }
    const path = resolve(dir, 'package-lock.json');
    writeFileSync(
        path,
        JSON.stringify({ name: 'fixture', lockfileVersion: 3, packages }),
    );
    return path;
}

/** Write a lockfile with the given `packages` entries and return its path. */
function lockfileAt(entries: Record<string, unknown>): string {
    const dir = mkdtempSync(resolve(tmpdir(), 'ezclassify-dependency-age-'));
    const path = resolve(dir, 'package-lock.json');
    writeFileSync(
        path,
        JSON.stringify({
            name: 'fixture',
            lockfileVersion: 3,
            packages: {
                '': { name: 'fixture', version: '1.0.0' },
                ...entries,
            },
        }),
    );
    return path;
}

/**
 * Run the guard against a lockfile.
 *
 * Asynchronous on purpose: the fake registry is served from this same process,
 * so a synchronous spawn would block the event loop and the guard's fetch would
 * never be answered.
 */
function run(
    lockfile: string,
    envOverrides: Record<string, string> = {},
): Promise<{ status: number; output: string }> {
    return new Promise((settle) => {
        execFile(
            process.execPath,
            [guard],
            {
                cwd: repositoryRoot,
                env: {
                    ...process.env,
                    EZCLASSIFY_DEPENDENCY_AGE_LOCKFILE: lockfile,
                    EZCLASSIFY_DEPENDENCY_AGE_REGISTRY: registry,
                    // Declares the fake registry as first-party by default so
                    // most tests can exercise the exemption without touching
                    // the host's npm config. The impostor-registry test
                    // overrides this to a registry the entry does NOT
                    // resolve from, which is the case the exemption must
                    // reject.
                    EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES: registry,
                    ...envOverrides,
                },
                encoding: 'utf8',
            },
            (error, stdout, stderr) => {
                const status =
                    error === null
                        ? 0
                        : ((error as { code?: number }).code ?? 1);
                settle({ status, output: `${stdout}${stderr}` });
            },
        );
    });
}

describe('third-party dependency quarantine guard', () => {
    it('accepts a third-party package published outside the window', async () => {
        publishTimes['settled-lib'] = { '1.2.3': isoDaysAgo(30) };
        const result = await run(lockfileWith([['settled-lib', '1.2.3']]));
        expect(result.status).toBe(0);
        expect(result.output).toContain('Dependency quarantine passed');
    });

    it('rejects a third-party package published inside the window', async () => {
        publishTimes['fresh-lib'] = { '9.9.9': isoDaysAgo(1) };
        const result = await run(lockfileWith([['fresh-lib', '9.9.9']]));
        expect(result.status).toBe(1);
        expect(result.output).toContain('fresh-lib@9.9.9');
        expect(result.output).toContain('published less than 7 day(s) ago');
    });

    it('exempts first-party packages, the case npm could not express', async () => {
        // The whole reason this guard exists instead of `min-release-age`:
        // a package we published seconds ago must still install.
        publishTimes['@ezclassify/rest-client'] = {
            '1.0.0': new Date().toISOString(),
        };
        const result = await run(
            lockfileWith([['@ezclassify/rest-client', '1.0.0']]),
        );
        expect(result.status).toBe(0);
        expect(result.output).toContain('Dependency quarantine passed');
    });

    it('does NOT exempt an @ezclassify/*-named package served from a non-first-party registry', async () => {
        // Exemption requires both a first-party package name and a trusted
        // registry origin. A matching name from an untrusted registry remains
        // subject to quarantine.
        publishTimes['@ezclassify/engine'] = {
            '9.9.9': new Date().toISOString(),
        };
        const result = await run(
            lockfileWith([['@ezclassify/engine', '9.9.9']]),
            // Declares a DIFFERENT registry as first-party, so the fake
            // server this entry resolves from is not on the allowlist.
            {
                EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES:
                    'https://npm.pkg.github.com',
            },
        );
        expect(result.status).toBe(1);
        expect(result.output).toContain('@ezclassify/engine@9.9.9');
        expect(result.output).toContain('published less than 7 day(s) ago');
    });

    it('exempts a first-party entry with no resolved URL without asking any registry', async () => {
        // `deps:relock` strips `resolved` from every first-party entry, so
        // this is the ordinary shape of one. It is taken to come from the
        // registry npm resolves the scope through, which the guard trusts,
        // so it is exempt without a request: the fake registry knows no
        // such package and would answer 404.
        const result = await run(
            lockfileAt({
                'node_modules/@ezclassify/types': { version: '1.0.0' },
            }),
        );
        expect(result.status).toBe(0);
        expect(result.output).toContain('Dependency quarantine passed');
    });

    it('exempts a first-party entry when public npm is the configured scope registry', async () => {
        // A normalized lock entry uses the configured first-party origin.
        // The fake default registry keeps a refusal observable without any
        // public npm request.
        publishTimes['@ezclassify/fresh'] = {
            '1.0.0': new Date().toISOString(),
        };
        const result = await run(
            lockfileAt({
                'node_modules/@ezclassify/fresh': { version: '1.0.0' },
            }),
            {
                EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES:
                    'https://registry.npmjs.org',
            },
        );
        expect(result.status).toBe(0);
        expect(result.output).toContain('Dependency quarantine passed');

        const pinned = await run(
            lockfileAt({
                'node_modules/@ezclassify/fresh': {
                    version: '1.0.0',
                    resolved:
                        'https://registry.npmjs.org/@ezclassify/fresh/-/fresh-1.0.0.tgz',
                },
            }),
            {
                EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES:
                    'https://registry.npmjs.org',
            },
        );
        expect(pinned.status).toBe(0);
        const npmDirectory = mkdtempSync(
            resolve(tmpdir(), 'ezclassify-npm-config-'),
        );
        const npm = resolve(npmDirectory, 'npm');
        writeFileSync(
            npm,
            `#!/bin/sh\nif [ "$3" = "@ezclassify:registry" ]; then echo undefined; else echo ${registry}; fi\n`,
        );
        chmodSync(npm, 0o755);
        const defaultRegistry = await run(
            lockfileAt({
                'node_modules/@ezclassify/fresh': {
                    version: '1.0.0',
                    resolved: `${registry}/@ezclassify/fresh/-/fresh-1.0.0.tgz`,
                },
            }),
            {
                EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES: '',
                PATH: `${npmDirectory}:${process.env.PATH}`,
            },
        );
        expect(defaultRegistry.status).toBe(0);
        expect(defaultRegistry.output).toContain(
            'Dependency quarantine passed',
        );
    });

    it('checks entries that carry no resolved URL', async () => {
        // `npm install --package-lock-only` (what `deps:relock` runs) omits
        // `resolved` on most entries. Treating a missing `resolved` as
        // "not a registry package" skipped the majority of the real tree.
        publishTimes['lock-only-lib'] = { '3.0.0': isoDaysAgo(1) };
        const dir = mkdtempSync(
            resolve(tmpdir(), 'ezclassify-dependency-age-'),
        );
        const path = resolve(dir, 'package-lock.json');
        writeFileSync(
            path,
            JSON.stringify({
                name: 'fixture',
                lockfileVersion: 3,
                packages: {
                    '': { name: 'fixture', version: '1.0.0' },
                    'libs/demo': { name: 'demo', version: '1.0.0' },
                    'libs/demo/node_modules/lock-only-lib': {
                        version: '3.0.0',
                    },
                },
            }),
        );
        const result = await run(path);
        expect(result.status).toBe(1);
        expect(result.output).toContain('lock-only-lib@3.0.0');
    });

    it('fails when the registry reports no publish date for a version', async () => {
        publishTimes['silent-lib'] = { '1.0.0': isoDaysAgo(30) };
        const result = await run(lockfileWith([['silent-lib', '2.0.0']]));
        expect(result.status).toBe(1);
        expect(result.output).toContain('no publish date for silent-lib@2.0.0');
    });

    it('fails loudly when the registry cannot be reached', async () => {
        // Points at a port nothing is listening on: an unreachable registry
        // must be an error, never a silent pass.
        const unreachable = lockfileWith([]);
        writeFileSync(
            unreachable,
            JSON.stringify({
                name: 'fixture',
                lockfileVersion: 3,
                packages: {
                    '': { name: 'fixture', version: '1.0.0' },
                    'node_modules/settled-lib': {
                        version: '1.2.3',
                        resolved:
                            'http://127.0.0.1:1/settled-lib/-/settled-lib-1.2.3.tgz',
                    },
                },
            }),
        );
        const result = await run(unreachable);
        expect(result.status).toBe(1);
        expect(result.output).toContain('Could not reach http://127.0.0.1:1');
    });

    it('still reports a real violation found alongside an unreachable package', async () => {
        // An unreachable entry listed first must not discard the genuine
        // violation from the reachable entry that follows it.
        publishTimes['fresh-lib'] = { '9.9.9': isoDaysAgo(1) };
        const dir = mkdtempSync(
            resolve(tmpdir(), 'ezclassify-dependency-age-'),
        );
        const path = resolve(dir, 'package-lock.json');
        writeFileSync(
            path,
            JSON.stringify({
                name: 'fixture',
                lockfileVersion: 3,
                packages: {
                    '': { name: 'fixture', version: '1.0.0' },
                    'node_modules/unreachable-lib': {
                        version: '1.0.0',
                        resolved:
                            'http://127.0.0.1:1/unreachable-lib/-/unreachable-lib-1.0.0.tgz',
                    },
                    'node_modules/fresh-lib': {
                        version: '9.9.9',
                        resolved: `${registry}/fresh-lib/-/fresh-lib-9.9.9.tgz`,
                    },
                },
            }),
        );
        const result = await run(path);
        expect(result.status).toBe(1);
        expect(result.output).toContain('Could not reach http://127.0.0.1:1');
        expect(result.output).toContain('fresh-lib@9.9.9');
        expect(result.output).toContain('published less than 7 day(s) ago');
    });

    describe('admission of a young version through the base lockfile', () => {
        const oldIntegrity = 'sha512-old';
        const newIntegrity = 'sha512-new';

        function entryFor(
            name: string,
            version: string,
            integrity: string,
        ): Record<string, unknown> {
            return {
                version,
                integrity,
                resolved: `${registry}/${name}/-/${name}-${version}.tgz`,
            };
        }

        /**
         * A throwaway repository whose first commit holds `baseEntries` and
         * whose second holds `headEntries`; the guard is told the first is the
         * base. With `baseEntries` null, no lockfile exists at the base.
         */
        function repository(
            baseEntries: Record<string, unknown> | null,
            headEntries: Record<string, unknown>,
        ): { lockfile: string; base: string } {
            const dir = mkdtempSync(
                resolve(tmpdir(), 'ezclassify-dependency-age-repo-'),
            );
            mkdirSync(dir, { recursive: true });
            const git = (...args: string[]) =>
                execFileSync(
                    'git',
                    [
                        '-C',
                        dir,
                        '-c',
                        'user.name=Test',
                        '-c',
                        'user.email=test@example.test',
                        '-c',
                        'commit.gpgsign=false',
                        ...args,
                    ],
                    { encoding: 'utf8' },
                ).trim();
            const lockfile = resolve(dir, 'package-lock.json');
            const write = (entries: Record<string, unknown>) =>
                writeFileSync(
                    lockfile,
                    JSON.stringify({
                        name: 'fixture',
                        lockfileVersion: 3,
                        packages: {
                            '': { name: 'fixture', version: '1.0.0' },
                            ...entries,
                        },
                    }),
                );
            git('init', '-q');
            if (baseEntries === null) {
                writeFileSync(resolve(dir, 'README'), 'base');
                git('add', '.');
            } else {
                write(baseEntries);
                git('add', 'package-lock.json');
            }
            git('commit', '-q', '-m', 'base');
            const base = git('rev-parse', 'HEAD');
            write(headEntries);
            git('add', '.');
            git('commit', '-q', '-m', 'head', '--allow-empty');
            return { lockfile, base };
        }

        function runAgainst(
            repo: { lockfile: string; base: string },
            env: Record<string, string> = {},
        ) {
            return run(repo.lockfile, {
                EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: repo.base,
                EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: registry,
                ...env,
            });
        }

        function reset(name: string): void {
            advisoryMode = 'ok';
            for (const key of Object.keys(advisories))
                if (key.startsWith(`${name}@`)) delete advisories[key];
            publishTimes[name] = {
                '1.0.0': isoDaysAgo(60),
                '1.0.1': isoDaysAgo(1),
            };
        }

        it('admits a young version that replaces an affected one and is itself clean, reading every advisory page', async () => {
            reset('fixed-lib');
            advisories['fixed-lib@1.0.0'] = [
                { id: 'GHSA-aaaa' },
                { id: 'GHSA-bbbb' },
                { id: 'GHSA-cccc' },
            ];
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/fixed-lib': entryFor(
                            'fixed-lib',
                            '1.0.0',
                            oldIntegrity,
                        ),
                    },
                    {
                        'node_modules/fixed-lib': entryFor(
                            'fixed-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.output).toContain(
                'security fix: fixed-lib@1.0.1 replaces 1.0.0 and clears GHSA-aaaa, GHSA-bbbb, GHSA-cccc',
            );
            expect(result.output).toContain('Admitted 1 security fix(es)');
            expect(result.status).toBe(0);
        });

        it('refuses a young version whose predecessor has no advisory', async () => {
            reset('quiet-lib');
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/quiet-lib': entryFor(
                            'quiet-lib',
                            '1.0.0',
                            oldIntegrity,
                        ),
                    },
                    {
                        'node_modules/quiet-lib': entryFor(
                            'quiet-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('quiet-lib@1.0.1');
            expect(result.output).toContain('published less than 7 day(s) ago');
        });

        it('refuses a young version that is still affected', async () => {
            reset('still-lib');
            advisories['still-lib@1.0.0'] = [{ id: 'GHSA-old' }];
            advisories['still-lib@1.0.1'] = [{ id: 'GHSA-still' }];
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/still-lib': entryFor(
                            'still-lib',
                            '1.0.0',
                            oldIntegrity,
                        ),
                    },
                    {
                        'node_modules/still-lib': entryFor(
                            'still-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('still-lib@1.0.1');
        });

        it('refuses a young package the base does not hold', async () => {
            reset('brand-new-lib');
            advisories['brand-new-lib@1.0.0'] = [{ id: 'GHSA-any' }];
            const result = await runAgainst(
                repository(
                    {},
                    {
                        'node_modules/brand-new-lib': entryFor(
                            'brand-new-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('brand-new-lib@1.0.1');
        });

        it('refuses when the base lockfile cannot be read or no base ref is given', async () => {
            reset('nobase-lib');
            advisories['nobase-lib@1.0.0'] = [{ id: 'GHSA-old' }];
            const head = {
                'node_modules/nobase-lib': entryFor(
                    'nobase-lib',
                    '1.0.1',
                    newIntegrity,
                ),
            };
            const unreadable = await runAgainst(repository(null, head));
            expect(unreadable.status).toBe(1);
            expect(unreadable.output).toContain('nobase-lib@1.0.1');

            const noRef = await runAgainst(
                repository(
                    {
                        'node_modules/nobase-lib': entryFor(
                            'nobase-lib',
                            '1.0.0',
                            oldIntegrity,
                        ),
                    },
                    head,
                ),
                { EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '', BASE_SHA: '' },
            );
            expect(noRef.status).toBe(1);
            expect(noRef.output).toContain('nobase-lib@1.0.1');
        });

        it('ignores withdrawn advisories on the predecessor', async () => {
            reset('withdrawn-lib');
            advisories['withdrawn-lib@1.0.0'] = [
                { id: 'GHSA-gone', withdrawn: '2026-01-01T00:00:00Z' },
            ];
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/withdrawn-lib': entryFor(
                            'withdrawn-lib',
                            '1.0.0',
                            oldIntegrity,
                        ),
                    },
                    {
                        'node_modules/withdrawn-lib': entryFor(
                            'withdrawn-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('withdrawn-lib@1.0.1');
        });

        it('refuses and names the package when the advisory source is down or malformed', async () => {
            reset('blind-lib');
            advisories['blind-lib@1.0.0'] = [{ id: 'GHSA-old' }];
            const repo = repository(
                {
                    'node_modules/blind-lib': entryFor(
                        'blind-lib',
                        '1.0.0',
                        oldIntegrity,
                    ),
                },
                {
                    'node_modules/blind-lib': entryFor(
                        'blind-lib',
                        '1.0.1',
                        newIntegrity,
                    ),
                },
            );
            for (const mode of ['down', 'malformed'] as const) {
                advisoryMode = mode;
                const result = await runAgainst(repo);
                expect(result.status).toBe(1);
                expect(result.output).toContain(
                    'blind-lib@1.0.1 is inside the window and the advisory source could not confirm a security fix',
                );
            }
            const unreachable = await runAgainst(repo, {
                EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: 'http://127.0.0.1:1',
            });
            expect(unreachable.status).toBe(1);
            expect(unreachable.output).toContain('could not confirm');
            advisoryMode = 'ok';
        });

        it('admits a young version the base already holds with the same integrity, without an advisory query', async () => {
            reset('held-lib');
            advisoryMode = 'down';
            const same = {
                'node_modules/held-lib': entryFor(
                    'held-lib',
                    '1.0.1',
                    newIntegrity,
                ),
            };
            const result = await runAgainst(repository(same, same));
            advisoryMode = 'ok';
            expect(result.status).toBe(0);
            expect(result.output).toContain('1 package(s) already locked');
        });

        it('refuses a young version the base holds with different integrity', async () => {
            reset('swapped-lib');
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/swapped-lib': entryFor(
                            'swapped-lib',
                            '1.0.1',
                            oldIntegrity,
                        ),
                    },
                    {
                        'node_modules/swapped-lib': entryFor(
                            'swapped-lib',
                            '1.0.1',
                            newIntegrity,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('swapped-lib@1.0.1');
        });
    });
});
