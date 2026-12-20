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

/** Records the stand-in OSV answers a version query with, keyed `name@version`. */
const advisories: Record<string, Array<Record<string, unknown>>> = {};
/** Full records served by `GET /v1/vulns/{id}`. */
const details: Record<string, unknown> = {};
let advisoryMode: 'ok' | 'down' | 'malformed' = 'ok';
/** When set, answers every query with this body instead of the table. */
let queryOverride: ((pageToken?: string) => unknown) | null = null;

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
                if (queryOverride !== null) {
                    res.writeHead(200, { 'content-type': 'application/json' });
                    res.end(JSON.stringify(queryOverride(query.page_token)));
                    return;
                }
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
        if (req.method === 'GET' && req.url?.startsWith('/v1/vulns/')) {
            const id = decodeURIComponent(req.url.slice('/v1/vulns/'.length));
            if (advisoryMode === 'down' || !(id in details)) {
                res.writeHead(advisoryMode === 'down' ? 503 : 404).end('{}');
                return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(details[id]));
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
        const OLD = 'sha512-old';
        const NEW = 'sha512-new';
        type Event = { introduced: string } | { fixed: string };
        type Lock = Record<string, unknown>;

        function entryFor(
            name: string,
            version: string,
            integrity: string,
            origin: string = registry,
        ): Lock {
            return {
                version,
                integrity,
                resolved: `${origin}/${name}/-/${name}-${version}.tgz`,
            };
        }

        /** An OSV affected entry for `name` on npm with one SEMVER range. */
        function affected(
            name: string,
            events: Event[],
            extra: Record<string, unknown> = {},
        ): Record<string, unknown> {
            return {
                package: { name, ecosystem: 'npm' },
                ranges: [{ type: 'SEMVER', events }],
                ...extra,
            };
        }

        function advisory(
            id: string,
            entries: Array<Record<string, unknown>>,
            extra: Record<string, unknown> = {},
        ): Record<string, unknown> {
            return { id, affected: entries, ...extra };
        }

        const git = (dir: string, ...args: string[]) =>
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

        const writeLock = (dir: string, entries: Lock | null) =>
            writeFileSync(
                resolve(dir, 'package-lock.json'),
                JSON.stringify({
                    name: 'fixture',
                    lockfileVersion: 3,
                    packages: {
                        '': { name: 'fixture', version: '1.0.0' },
                        ...(entries ?? {}),
                    },
                }),
            );

        /**
         * A throwaway repository whose first commit holds `baseEntries` and
         * whose second holds `headEntries`. With `baseEntries` null, the base
         * has no lockfile at all.
         */
        function repository(
            baseEntries: Lock | null,
            headEntries: Lock,
        ): { dir: string; lockfile: string; base: string } {
            const dir = mkdtempSync(
                resolve(tmpdir(), 'ezclassify-dependency-age-repo-'),
            );
            git(dir, 'init', '-q');
            if (baseEntries === null) {
                writeFileSync(resolve(dir, 'README'), 'base');
            } else {
                writeLock(dir, baseEntries);
            }
            git(dir, 'add', '.');
            git(dir, 'commit', '-q', '-m', 'base');
            const base = git(dir, 'rev-parse', 'HEAD');
            writeLock(dir, headEntries);
            git(dir, 'add', '.');
            git(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
            return { dir, lockfile: resolve(dir, 'package-lock.json'), base };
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
            queryOverride = null;
            for (const key of Object.keys(advisories))
                if (key.startsWith(`${name}@`)) delete advisories[key];
            publishTimes[name] = {
                '1.0.0': isoDaysAgo(60),
                '1.0.1': isoDaysAgo(1),
            };
        }

        /** The ordinary replacement: 1.0.0 on the base, 1.0.1 at the head. */
        function upgrade(name: string) {
            return repository(
                { [`node_modules/${name}`]: entryFor(name, '1.0.0', OLD) },
                { [`node_modules/${name}`]: entryFor(name, '1.0.1', NEW) },
            );
        }

        async function refused(name: string, plain = true) {
            const result = await runAgainst(upgrade(name));
            expect(result.status).toBe(1);
            expect(result.output).toContain(`${name}@1.0.1`);
            if (plain) {
                expect(result.output).toContain(
                    'published less than 7 day(s) ago',
                );
                expect(result.output).not.toContain('could not confirm');
            }
            return result;
        }

        const zeroTo = (fixed: string): Event[] => [
            { introduced: '0' },
            { fixed },
        ];

        it('admits a fix, completing a record without affected from its detail and reading every page', async () => {
            reset('fixed-lib');
            advisories['fixed-lib@1.0.0'] = [
                advisory('GHSA-aaaa', [affected('fixed-lib', zeroTo('1.0.1'))]),
                advisory('GHSA-bbbb', [affected('fixed-lib', zeroTo('1.0.1'))]),
                { id: 'GHSA-cccc' },
            ];
            details['GHSA-cccc'] = advisory('GHSA-cccc', [
                affected('fixed-lib', zeroTo('1.0.1')),
            ]);
            const result = await runAgainst(upgrade('fixed-lib'));
            expect(result.output).toContain(
                'security fix: fixed-lib@1.0.1 replaces 1.0.0; GHSA-aaaa fixed in 1.0.1, GHSA-bbbb fixed in 1.0.1, GHSA-cccc fixed in 1.0.1.',
            );
            expect(result.output).toContain('Admitted 1 security fix(es)');
            expect(result.status).toBe(0);
        });

        it('refuses a predecessor with no advisory', async () => {
            reset('quiet-lib');
            await refused('quiet-lib');
        });

        it('refuses a candidate that has an advisory of its own', async () => {
            reset('still-lib');
            advisories['still-lib@1.0.0'] = [
                advisory('GHSA-old', [affected('still-lib', zeroTo('1.0.1'))]),
            ];
            advisories['still-lib@1.0.1'] = [
                advisory('GHSA-new', [affected('still-lib', zeroTo('2.0.0'))]),
            ];
            await refused('still-lib');
        });

        it('credits only the fix that closes the interval holding the replaced version', async () => {
            reset('twice-lib');
            // 1.0.0 sits in the second interval, closed at 1.0.5 which is above
            // the candidate; the first interval's earlier fix is a different one.
            advisories['twice-lib@1.0.0'] = [
                advisory('GHSA-two', [
                    affected('twice-lib', [
                        { introduced: '0' },
                        { fixed: '0.9.0' },
                        { introduced: '1.0.0' },
                        { fixed: '1.0.5' },
                    ]),
                ]),
            ];
            await refused('twice-lib');

            reset('twice-lib');
            advisories['twice-lib@1.0.0'] = [
                advisory('GHSA-two', [
                    affected('twice-lib', [
                        { introduced: '0' },
                        { fixed: '0.9.0' },
                        { introduced: '1.0.0' },
                        { fixed: '1.0.1' },
                    ]),
                ]),
            ];
            const ok = await runAgainst(upgrade('twice-lib'));
            expect(ok.status).toBe(0);
            expect(ok.output).toContain('GHSA-two fixed in 1.0.1');
        });

        it('refuses when the candidate is inside another entry of the advisory', async () => {
            reset('wide-lib');
            advisories['wide-lib@1.0.0'] = [
                advisory('GHSA-wide', [
                    affected('wide-lib', zeroTo('1.0.1')),
                    affected('wide-lib', [{ introduced: '1.0.1' }]),
                ]),
            ];
            await refused('wide-lib');
        });

        it('refuses when the candidate is listed in the versions of an entry', async () => {
            reset('listed-lib');
            advisories['listed-lib@1.0.0'] = [
                advisory('GHSA-listed', [
                    affected('listed-lib', zeroTo('1.0.1'), {
                        versions: ['1.0.0', '1.0.1'],
                    }),
                ]),
            ];
            await refused('listed-lib');
        });

        it('refuses an advisory with a range it cannot evaluate', async () => {
            reset('odd-lib');
            advisories['odd-lib@1.0.0'] = [
                advisory('GHSA-odd', [
                    affected('odd-lib', [
                        { introduced: 'not-a-version' },
                        { fixed: '1.0.1' },
                    ]),
                ]),
            ];
            await refused('odd-lib');
        });

        it('refuses a fix given only by last_affected, an open interval, or a versions list', async () => {
            for (const [name, entry] of [
                [
                    'lastaff-lib',
                    {
                        package: { name: 'lastaff-lib', ecosystem: 'npm' },
                        ranges: [
                            {
                                type: 'SEMVER',
                                events: [
                                    { introduced: '0' },
                                    { last_affected: '1.0.0' },
                                ],
                            },
                        ],
                    },
                ],
                ['open-lib', affected('open-lib', [{ introduced: '0' }])],
                [
                    'vers-lib',
                    {
                        package: { name: 'vers-lib', ecosystem: 'npm' },
                        versions: ['1.0.0'],
                    },
                ],
            ] as const) {
                reset(name);
                advisories[`${name}@1.0.0`] = [advisory('GHSA-x', [entry])];
                await refused(name);
            }
        });

        it('ignores an advisory that names another package or does not contain the replaced version, but needs one that does', async () => {
            reset('other-lib');
            advisories['other-lib@1.0.0'] = [
                advisory('GHSA-elsewhere', [
                    affected('someone-else', zeroTo('9.0.0')),
                ]),
                advisory('GHSA-later', [
                    affected('other-lib', [
                        { introduced: '5.0.0' },
                        { fixed: '6.0.0' },
                    ]),
                ]),
            ];
            await refused('other-lib');
        });

        it('drops withdrawn records, on the query and on the detail', async () => {
            reset('withdrawn-lib');
            advisories['withdrawn-lib@1.0.0'] = [
                advisory(
                    'GHSA-gone',
                    [affected('withdrawn-lib', zeroTo('1.0.1'))],
                    { withdrawn: '2026-01-01T00:00:00Z' },
                ),
                { id: 'GHSA-detail-gone' },
            ];
            details['GHSA-detail-gone'] = advisory(
                'GHSA-detail-gone',
                [affected('withdrawn-lib', zeroTo('1.0.1'))],
                { withdrawn: '2026-01-01T00:00:00Z' },
            );
            await refused('withdrawn-lib');
        });

        it('refuses a detail whose id differs or whose affected list is malformed', async () => {
            reset('detail-lib');
            advisories['detail-lib@1.0.0'] = [{ id: 'GHSA-detail' }];
            details['GHSA-detail'] = advisory('GHSA-other', [
                affected('detail-lib', zeroTo('1.0.1')),
            ]);
            const mismatched = await refused('detail-lib', false);
            expect(mismatched.output).toContain(
                'could not confirm a security fix',
            );

            details['GHSA-detail'] = { id: 'GHSA-detail', affected: 'nope' };
            const malformed = await refused('detail-lib', false);
            expect(malformed.output).toContain(
                'could not confirm a security fix',
            );
        });

        const malformedResponses: Record<string, (token?: string) => unknown> =
            {
                'array envelope': () => [],
                'non-array vulnerability list': () => ({ vulns: 'x' }),
                'record without an id': () => ({
                    vulns: [{ summary: 'no id' }],
                }),
                'non-date withdrawal': () => ({
                    vulns: [{ ...advisory('GHSA-w', []), withdrawn: 7 }],
                }),
                'non-string page token': () => ({
                    vulns: [],
                    next_page_token: 5,
                }),
                'unbounded pagination': (token) => ({
                    vulns: [],
                    next_page_token: `${Number(token ?? 0) + 1}`,
                }),
            };
        it.each(Object.entries(malformedResponses))(
            'refuses a malformed advisory response (%s) and names the package',
            async (_, response) => {
                reset('envelope-lib');
                queryOverride = response;
                try {
                    const result = await runAgainst(upgrade('envelope-lib'));
                    expect(result.status).toBe(1);
                    expect(result.output).toContain(
                        'envelope-lib@1.0.1 is inside the window and the advisory source could not confirm a security fix',
                    );
                } finally {
                    queryOverride = null;
                }
            },
        );

        it('refuses and names the package when the advisory source is down, malformed or unreachable', async () => {
            reset('blind-lib');
            advisories['blind-lib@1.0.0'] = [
                advisory('GHSA-old', [affected('blind-lib', zeroTo('1.0.1'))]),
            ];
            const repo = upgrade('blind-lib');
            for (const mode of ['down', 'malformed'] as const) {
                advisoryMode = mode;
                const result = await runAgainst(repo);
                expect(result.status).toBe(1);
                expect(result.output).toContain(
                    'blind-lib@1.0.1 is inside the window and the advisory source could not confirm a security fix',
                );
            }
            advisoryMode = 'ok';
            const unreachable = await runAgainst(repo, {
                EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: 'http://127.0.0.1:1',
            });
            expect(unreachable.status).toBe(1);
            expect(unreachable.output).toContain('could not confirm');
        });

        it('refuses a new package, and a base that is unreadable or not given', async () => {
            reset('brand-new-lib');
            advisories['brand-new-lib@1.0.0'] = [
                advisory('GHSA-any', [
                    affected('brand-new-lib', zeroTo('1.0.1')),
                ]),
            ];
            const head = {
                'node_modules/brand-new-lib': entryFor(
                    'brand-new-lib',
                    '1.0.1',
                    NEW,
                ),
            };
            for (const repo of [repository({}, head), repository(null, head)]) {
                const result = await runAgainst(repo);
                expect(result.status).toBe(1);
                expect(result.output).toContain('brand-new-lib@1.0.1');
            }
            const noRef = await runAgainst(upgrade('brand-new-lib'), {
                EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '',
                BASE_SHA: '',
            });
            expect(noRef.status).toBe(1);
            expect(noRef.output).toContain('no base commit could be read');
        });

        it('compares only versions the same registry origin held on the base', async () => {
            reset('origin-lib');
            advisories['origin-lib@1.0.0'] = [
                advisory('GHSA-o', [affected('origin-lib', zeroTo('1.0.1'))]),
            ];
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/origin-lib': entryFor(
                            'origin-lib',
                            '1.0.0',
                            OLD,
                            'https://elsewhere.example.test',
                        ),
                    },
                    {
                        'node_modules/origin-lib': entryFor(
                            'origin-lib',
                            '1.0.1',
                            NEW,
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('origin-lib@1.0.1');
        });

        it('requires the candidate to carry an integrity', async () => {
            reset('bare-lib');
            advisories['bare-lib@1.0.0'] = [
                advisory('GHSA-b', [affected('bare-lib', zeroTo('1.0.1'))]),
            ];
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/bare-lib': entryFor(
                            'bare-lib',
                            '1.0.0',
                            OLD,
                        ),
                    },
                    {
                        'node_modules/bare-lib': {
                            version: '1.0.1',
                            resolved: `${registry}/bare-lib/-/bare-lib-1.0.1.tgz`,
                        },
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('bare-lib@1.0.1');
        });

        it('admits a young version the base already holds with the same integrity, without an advisory query', async () => {
            reset('held-lib');
            advisoryMode = 'down';
            const same = {
                'node_modules/held-lib': entryFor('held-lib', '1.0.1', NEW),
            };
            const result = await runAgainst(repository(same, same));
            advisoryMode = 'ok';
            expect(result.status).toBe(0);
            expect(result.output).toContain('1 package(s) already locked');
        });

        it('treats the same name and version with another integrity or origin as a different artifact', async () => {
            reset('swapped-lib');
            for (const changed of [
                entryFor('swapped-lib', '1.0.1', 'sha512-other'),
                entryFor(
                    'swapped-lib',
                    '1.0.1',
                    OLD,
                    'https://elsewhere.example.test',
                ),
            ]) {
                const result = await runAgainst(
                    repository(
                        {
                            'node_modules/swapped-lib': entryFor(
                                'swapped-lib',
                                '1.0.1',
                                OLD,
                                registry,
                            ),
                        },
                        { 'node_modules/swapped-lib': changed },
                    ),
                );
                expect(result.status).toBe(1);
            }
        });

        it('checks every artifact of one name and version, not just the first', async () => {
            reset('twin-lib');
            const result = await runAgainst(
                repository(
                    {
                        'node_modules/twin-lib': entryFor(
                            'twin-lib',
                            '1.0.1',
                            OLD,
                        ),
                    },
                    {
                        'node_modules/twin-lib': entryFor(
                            'twin-lib',
                            '1.0.1',
                            OLD,
                        ),
                        'node_modules/a/node_modules/twin-lib': entryFor(
                            'twin-lib',
                            '1.0.1',
                            'sha512-different',
                        ),
                    },
                ),
            );
            expect(result.status).toBe(1);
            expect(result.output).toContain('twin-lib@1.0.1');
        });

        const gitOnly = (
            name: string,
            extra: Record<string, unknown> = {},
        ) => ({
            package: { name, ecosystem: 'npm' },
            ranges: [
                {
                    type: 'GIT',
                    repo: 'https://example.test/repo.git',
                    events: [{ introduced: '0' }, { fixed: 'abcdef0' }],
                },
            ],
            ...extra,
        });

        it('keeps the window for an entry with only GIT evidence, even beside an advisory that proves a fix', async () => {
            reset('gitonly-lib');
            advisories['gitonly-lib@1.0.0'] = [
                advisory('GHSA-proven', [
                    affected('gitonly-lib', zeroTo('1.0.1')),
                ]),
                advisory('GHSA-git', [gitOnly('gitonly-lib')]),
            ];
            await refused('gitonly-lib');
        });

        it('lets a package-less, other-package or GIT-range supplemental entry sit beside explicit fix evidence', async () => {
            reset('beside-lib');
            advisories['beside-lib@1.0.0'] = [
                advisory('GHSA-beside', [
                    {
                        ranges: [
                            { type: 'GIT', events: [{ introduced: '0' }] },
                        ],
                    },
                    gitOnly('another-lib'),
                    {
                        ...affected('beside-lib', zeroTo('1.0.1')),
                        ranges: [
                            {
                                type: 'GIT',
                                events: [{ introduced: '0' }, { fixed: 'abc' }],
                            },
                            { type: 'SEMVER', events: zeroTo('1.0.1') },
                        ],
                    },
                ]),
            ];
            const result = await runAgainst(upgrade('beside-lib'));
            expect(result.output).toContain('GHSA-beside fixed in 1.0.1');
            expect(result.status).toBe(0);
        });

        it('settles a GIT-only entry by its versions list', async () => {
            reset('listed-git-lib');
            advisories['listed-git-lib@1.0.0'] = [
                advisory('GHSA-proven', [
                    affected('listed-git-lib', zeroTo('1.0.1')),
                ]),
                advisory('GHSA-elsewhere', [
                    gitOnly('listed-git-lib', { versions: ['0.1.0'] }),
                ]),
            ];
            const notApplying = await runAgainst(upgrade('listed-git-lib'));
            expect(notApplying.status).toBe(0);

            advisories['listed-git-lib@1.0.0'] = [
                advisory('GHSA-listed', [
                    gitOnly('listed-git-lib', { versions: ['1.0.0'] }),
                ]),
            ];
            await refused('listed-git-lib');
        });

        it('compares versions lists as semantic versions and refuses one it cannot read', async () => {
            reset('equal-lib');
            advisories['equal-lib@1.0.0'] = [
                advisory('GHSA-eq', [
                    affected('equal-lib', zeroTo('1.0.1'), {
                        versions: ['1.0.1+build.7'],
                    }),
                ]),
            ];
            await refused('equal-lib');

            reset('garbage-lib');
            advisories['garbage-lib@1.0.0'] = [
                advisory('GHSA-garbage', [
                    affected('garbage-lib', zeroTo('1.0.1'), {
                        versions: ['not-a-version'],
                    }),
                ]),
            ];
            await refused('garbage-lib');
        });

        it('keeps the window for a package from another origin and does not ask the advisory source', async () => {
            reset('mirror-lib');
            advisories['mirror-lib@1.0.0'] = [
                advisory('GHSA-m', [affected('mirror-lib', zeroTo('1.0.1'))]),
            ];
            advisoryMode = 'down';
            // The public origin is somewhere else, so this registry is a mirror.
            const result = await runAgainst(upgrade('mirror-lib'), {
                EZCLASSIFY_DEPENDENCY_AGE_REGISTRY: 'http://127.0.0.1:2',
            });
            advisoryMode = 'ok';
            expect(result.status).toBe(1);
            expect(result.output).toContain('mirror-lib@1.0.1');
            expect(result.output).toContain('published less than 7 day(s) ago');
            expect(result.output).not.toContain('could not confirm');
        });

        describe('base lockfile from a file', () => {
            function baseFile(entries: Lock): string {
                const dir = mkdtempSync(resolve(tmpdir(), 'ezclassify-base-'));
                writeLock(dir, entries);
                return resolve(dir, 'package-lock.json');
            }
            const head = (name: string) => ({
                [`node_modules/${name}`]: entryFor(name, '1.0.1', NEW),
            });

            it('judges a fix against the replaced version the file holds', async () => {
                reset('file-lib');
                advisories['file-lib@1.0.0'] = [
                    advisory('GHSA-file', [
                        affected('file-lib', zeroTo('1.0.1')),
                    ]),
                ];
                const repo = repository(null, head('file-lib'));
                const result = await runAgainst(repo, {
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '',
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_LOCKFILE: baseFile({
                        'node_modules/file-lib': entryFor(
                            'file-lib',
                            '1.0.0',
                            OLD,
                        ),
                    }),
                });
                expect(result.output).toContain('GHSA-file fixed in 1.0.1');
                expect(result.status).toBe(0);
            });

            it('admits nothing merely because the file holds the same artifact, and nothing from an unreadable file', async () => {
                reset('same-file-lib');
                const repo = repository(null, head('same-file-lib'));
                const same = await runAgainst(repo, {
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '',
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_LOCKFILE: baseFile(
                        head('same-file-lib'),
                    ),
                });
                expect(same.status).toBe(1);
                expect(same.output).toContain('same-file-lib@1.0.1');

                const missing = await runAgainst(repo, {
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '',
                    EZCLASSIFY_DEPENDENCY_AGE_BASE_LOCKFILE:
                        '/nonexistent/package-lock.json',
                });
                expect(missing.status).toBe(1);
                expect(missing.output).toContain('could not be read');
            });
        });

        describe('base from the CI event', () => {
            function eventFile(body: unknown): string {
                const dir = mkdtempSync(resolve(tmpdir(), 'ezclassify-event-'));
                const file = resolve(dir, 'event.json');
                writeFileSync(file, JSON.stringify(body));
                return file;
            }

            function fixable(name: string) {
                reset(name);
                advisories[`${name}@1.0.0`] = [
                    advisory('GHSA-ev', [affected(name, zeroTo('1.0.1'))]),
                ];
            }

            const noRef = {
                EZCLASSIFY_DEPENDENCY_AGE_BASE_REF: '',
                BASE_SHA: '',
            };

            /**
             * An origin whose lockfile moved on after the base commit (the base
             * branch advanced to hold the candidate) and a shallow clone of the
             * head that lacks the base commit.
             */
            function withAdvancedBase(name: string) {
                fixable(name);
                const origin = upgrade(name);
                const headSha = git(origin.dir, 'rev-parse', 'HEAD');
                git(
                    origin.dir,
                    'checkout',
                    '-q',
                    '-b',
                    'advanced',
                    origin.base,
                );
                writeLock(origin.dir, {
                    [`node_modules/${name}`]: entryFor(name, '1.0.1', NEW),
                });
                git(origin.dir, 'commit', '-q', '-am', 'advance');
                git(origin.dir, 'checkout', '-q', headSha);
                const clone = mkdtempSync(
                    resolve(tmpdir(), 'ezclassify-dependency-age-clone-'),
                );
                execFileSync(
                    'git',
                    ['clone', '-q', '--depth=1', `file://${origin.dir}`, clone],
                    { encoding: 'utf8' },
                );
                return {
                    origin,
                    clone: resolve(clone, 'package-lock.json'),
                    baseSha: origin.base,
                };
            }

            it('compares against the pull request event commit, fetched by hash, after the base branch advanced', async () => {
                const { clone, baseSha } = withAdvancedBase('event-lib');
                const event = eventFile({
                    pull_request: { base: { sha: baseSha } },
                });
                const result = await run(clone, {
                    ...noRef,
                    EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: registry,
                    GITHUB_EVENT_PATH: event,
                    GITHUB_BASE_REF: 'advanced',
                });
                expect(result.output).toContain('GHSA-ev fixed in 1.0.1');
                expect(result.status).toBe(0);
            });

            it('uses the exact event commit where the checkout already has it, never the base branch tip', async () => {
                const { origin, baseSha } = withAdvancedBase('tip-lib');
                const result = await run(origin.lockfile, {
                    ...noRef,
                    EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: registry,
                    GITHUB_EVENT_PATH: eventFile({ before: baseSha }),
                    GITHUB_BASE_REF: 'advanced',
                });
                expect(result.output).toContain('GHSA-ev fixed in 1.0.1');
                expect(result.status).toBe(0);
            });

            it('admits nothing for an all-zero, malformed or unfetchable event commit', async () => {
                const { clone, baseSha } = withAdvancedBase('gone-lib');
                for (const body of [
                    { before: '0'.repeat(40) },
                    { before: 'not-a-sha' },
                    { pull_request: { base: { sha: 'a'.repeat(40) } } },
                    // A pull request event's `before` is the previous head, never its base.
                    { pull_request: { number: 1 }, before: baseSha },
                ]) {
                    const result = await run(clone, {
                        ...noRef,
                        EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: registry,
                        GITHUB_EVENT_PATH: eventFile(body),
                    });
                    expect(result.status).toBe(1);
                    expect(result.output).toContain(
                        'no base commit could be read',
                    );
                    expect(result.output).toContain('gone-lib@1.0.1');
                }
            });
        });
    });
});
