/**
 * End-to-end tests for security fix selection in `npm run deps:relock` and in
 * the standalone `npm run deps:install` of `libs/ui-tools`.
 *
 * Each test copies the repository's own entry-point scripts, `check:*` scripts
 * and the scripts they call into a throwaway project, then runs the real npm
 * against a local server standing in for both the npm registry and OSV. The
 * lockfile npm writes is the evidence.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAY_MS = 86_400_000;
const OLD = 30;
const YOUNG = 2;

interface Published {
    /** Age in days. */
    age: number;
    dependencies?: Record<string, string>;
}

/** Registry stand-in: package name to version to its publication. */
let packages: Record<string, Record<string, Published>> = {};
/** OSV stand-in: `name@version` to the advisory records that affect it. */
let advisories: Record<string, Array<Record<string, unknown>>> = {};
/** Dist-tags beyond `latest`, per package. */
let distTags: Record<string, Record<string, string>> = {};
let advisoryDown = false;
let advisoryRequests: string[] = [];
/** The moment publication ages count back from, fixed per test. */
let now = Date.now();

let server: Server;
let origin: string;

/**
 * A real package tarball: one `package/package.json` entry in a gzipped tar, so
 * the install step has bytes to fetch and verify against the integrity the
 * packument states.
 */
function tarball(name: string, version: string): Buffer {
    const body = Buffer.from(JSON.stringify({ name, version }));
    const header = Buffer.alloc(512);
    header.write('package/package.json', 0, 'utf8');
    header.write('0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(
        `${body.length.toString(8).padStart(11, '0')}\0`,
        124,
        'ascii',
    );
    header.write('00000000000\0', 136, 'ascii');
    header.write('        ', 148, 'ascii');
    header.write('0', 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    const padding = Buffer.alloc((512 - (body.length % 512)) % 512);
    return gzipSync(Buffer.concat([header, body, padding, Buffer.alloc(1024)]));
}

function packument(name: string) {
    const versions: Record<string, unknown> = {};
    const time: Record<string, string> = {};
    for (const [version, published] of Object.entries(packages[name] ?? {})) {
        versions[version] = {
            name,
            version,
            dependencies: published.dependencies ?? {},
            dist: {
                tarball: `${origin}/${name}/-/${name}-${version}.tgz`,
                integrity: `sha512-${createHash('sha512').update(tarball(name, version)).digest('base64')}`,
            },
        };
        time[version] = new Date(now - published.age * DAY_MS).toISOString();
    }
    const latest = Object.keys(versions).at(-1) ?? '0.0.0';
    return {
        name,
        'dist-tags': { latest, ...(distTags[name] ?? {}) },
        versions,
        time,
    };
}

function readBody(request: import('node:http').IncomingMessage) {
    return new Promise<string>((done) => {
        let text = '';
        request.on('data', (chunk) => (text += chunk));
        request.on('end', () => done(text));
    });
}

beforeAll(async () => {
    server = createServer(async (request, response) => {
        const url = request.url ?? '/';
        const json = (status: number, body: unknown) =>
            response
                .writeHead(status, { 'content-type': 'application/json' })
                .end(JSON.stringify(body));
        if (url.startsWith('/v1/')) {
            advisoryRequests.push(url);
            if (advisoryDown) return json(500, {});
            const body =
                request.method === 'POST' ? await readBody(request) : '';
            const lookup = (query: {
                version: string;
                package: { name: string };
            }) => advisories[`${query.package.name}@${query.version}`] ?? [];
            if (url === '/v1/querybatch') {
                const { queries } = JSON.parse(body) as {
                    queries: Array<{
                        version: string;
                        package: { name: string };
                    }>;
                };
                return json(200, {
                    results: queries.map((query) => ({
                        vulns: lookup(query).map(({ id }) => ({ id })),
                    })),
                });
            }
            if (url === '/v1/query') {
                return json(200, { vulns: lookup(JSON.parse(body)) });
            }
            return json(404, {});
        }
        const tarballMatch = /^\/(.+)\/-\/.+-(\d+\.\d+\.\d+)\.tgz$/.exec(url);
        if (tarballMatch) {
            const [, tarballName, tarballVersion] = tarballMatch as unknown as [
                string,
                string,
                string,
            ];
            if (packages[tarballName]?.[tarballVersion] === undefined)
                return json(404, {});
            return void response
                .writeHead(200, { 'content-type': 'application/octet-stream' })
                .end(tarball(tarballName, tarballVersion));
        }
        const name = decodeURIComponent(url.slice(1));
        if (packages[name] === undefined) return json(404, {});
        return json(200, packument(name));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (address === null || typeof address === 'string') {
        throw new Error('stand-in server did not bind a port');
    }
    // The server listens on loopback only. 0.0.0.0 reaches it as a client
    // address and is not a spelling the portability check refuses as
    // machine-local, so the real check runs unchanged on the stand-in's URLs.
    origin = `http://0.0.0.0:${address.port}`;
});

afterAll(async () => {
    await new Promise<void>((done, fail) =>
        server.close((error) => (error ? fail(error) : done())),
    );
});

beforeEach(() => {
    packages = {};
    advisories = {};
    advisoryDown = false;
    distTags = {};
    advisoryRequests = [];
    now = Date.now();
});

const fixedIn = (name: string, id: string, fixed: string) => ({
    id,
    affected: [
        {
            package: { name, ecosystem: 'npm' },
            ranges: [
                {
                    type: 'SEMVER',
                    events: [{ introduced: '0' }, { fixed }],
                },
            ],
        },
    ],
});

const UI_TOOLS = 'libs/ui-tools';

/**
 * A throwaway project whose entry-point and `check:*` scripts, and the files
 * they call, are this repository's own. `libs/ui-tools` holds the standalone
 * package with its own `deps:install` and the same dependencies.
 */
function project(dependencies: Record<string, string>): string {
    const dir = mkdtempSync(resolve(tmpdir(), 'ezclassify-security-fix-'));
    const manifest = (path: string) =>
        JSON.parse(readFileSync(resolve(repositoryRoot, path), 'utf8')) as {
            scripts: Record<string, string>;
        };
    const pick = (
        scripts: Record<string, string>,
        names: string[],
    ): Record<string, string> =>
        Object.fromEntries(names.map((name) => [name, scripts[name]]));
    writeFileSync(
        resolve(dir, 'package.json'),
        JSON.stringify(
            {
                name: 'fixture',
                version: '1.0.0',
                scripts: pick(manifest('package.json').scripts, [
                    'deps:relock',
                    'check:lockfile-portable',
                    'check:dependency-age',
                ]),
                dependencies,
            },
            null,
            4,
        ) + '\n',
    );
    mkdirSync(resolve(dir, UI_TOOLS), { recursive: true });
    writeFileSync(
        resolve(dir, UI_TOOLS, 'package.json'),
        JSON.stringify(
            {
                name: 'fixture-ui-tools',
                version: '1.0.0',
                scripts: pick(manifest(`${UI_TOOLS}/package.json`).scripts, [
                    'deps:install',
                ]),
                dependencies,
            },
            null,
            4,
        ) + '\n',
    );
    for (const target of [dir, resolve(dir, UI_TOOLS)]) {
        copyFileSync(
            resolve(repositoryRoot, '.npmrc'),
            resolve(target, '.npmrc'),
        );
    }
    mkdirSync(resolve(dir, 'scripts'));
    for (const file of [
        'relock.mjs',
        'select-security-fixes.mjs',
        'check-dependency-age.mjs',
        'semver.mjs',
        'check-lockfile-portable.mjs',
    ]) {
        copyFileSync(
            resolve(repositoryRoot, 'scripts', file),
            resolve(dir, 'scripts', file),
        );
    }
    writeFileSync(resolve(dir, 'empty.npmrc'), '');
    writeFileSync(resolve(dir, 'empty-global.npmrc'), '');
    return dir;
}

/** An entry point: the package directory it runs in and its npm script. */
interface EntryPoint {
    name: string;
    directory: string;
    script: string;
}

const ROOT_ENTRY: EntryPoint = {
    name: 'deps:relock',
    directory: '.',
    script: 'deps:relock',
};
const UI_TOOLS_ENTRY: EntryPoint = {
    name: 'libs/ui-tools deps:install',
    directory: UI_TOOLS,
    script: 'deps:install',
};

/** Run the real entry point in `dir` against the stand-in. */
function relock(
    dir: string,
    entry: EntryPoint = ROOT_ENTRY,
    extraEnv: Record<string, string> = {},
): Promise<{ status: number; output: string }> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value === undefined || /^npm_/i.test(key)) continue;
        if (key.startsWith('EZCLASSIFY_')) continue;
        env[key] = value;
    }
    Object.assign(env, {
        PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
        npm_config_registry: `${origin}/`,
        npm_config_userconfig: resolve(dir, 'empty.npmrc'),
        npm_config_globalconfig: resolve(dir, 'empty-global.npmrc'),
        npm_config_cache: resolve(dir, '.npm-cache'),
        npm_config_audit: 'false',
        npm_config_fund: 'false',
        npm_config_update_notifier: 'false',
        EZCLASSIFY_DEPENDENCY_AGE_REGISTRY: origin,
        EZCLASSIFY_DEPENDENCY_AGE_ADVISORY_API: origin,
        EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES:
            'https://npm.pkg.github.com',
        EZCLASSIFY_DEPENDENCY_AGE_OVERALL_TIMEOUT_MS: '60000',
        BASE_SHA: '',
        GITHUB_EVENT_PATH: '',
        ...extraEnv,
    });
    return new Promise((settle) => {
        execFile(
            'npm',
            ['run', entry.script],
            {
                cwd: resolve(dir, entry.directory),
                env,
                encoding: 'utf8',
                timeout: 120_000,
            },
            (error, stdout, stderr) =>
                settle({
                    status:
                        error === null
                            ? 0
                            : typeof error.code === 'number'
                              ? error.code
                              : 1,
                    output: `${stdout}${stderr}`,
                }),
        );
    });
}

/** `name` to the versions the written lockfile locks. */
function locked(
    dir: string,
    entry: EntryPoint = ROOT_ENTRY,
): Record<string, string[]> {
    const lockfile = JSON.parse(
        readFileSync(
            resolve(dir, entry.directory, 'package-lock.json'),
            'utf8',
        ),
    ) as { packages: Record<string, { version?: string }> };
    const found: Record<string, string[]> = {};
    for (const [path, entry] of Object.entries(lockfile.packages)) {
        if (path === '' || entry.version === undefined) continue;
        const name = path.slice(path.lastIndexOf('node_modules/') + 13);
        (found[name] ??= []).push(entry.version);
    }
    return found;
}

describe.each([ROOT_ENTRY, UI_TOOLS_ENTRY])(
    '$name security fix selection',
    (entry) => {
        it('selects and admits the lowest young fix for a vulnerable transitive version, and no ordinary young release', async () => {
            packages = {
                mid: {
                    '1.0.0': { age: OLD, dependencies: { leaf: '^1.0.0' } },
                },
                leaf: {
                    '1.0.0': { age: OLD },
                    '1.0.1': { age: YOUNG },
                    '1.0.2': { age: YOUNG - 1 },
                },
                other: { '1.0.0': { age: OLD }, '1.0.1': { age: YOUNG } },
            };
            advisories['leaf@1.0.0'] = [
                fixedIn('leaf', 'GHSA-test-leaf', '1.0.1'),
            ];
            const dir = project({ mid: '^1.0.0', other: '^1.0.0' });
            const manifest = readFileSync(
                resolve(dir, entry.directory, 'package.json'),
                'utf8',
            );

            const result = await relock(dir, entry);

            expect(result.output).toContain(
                'Security fix selection: leaf@1.0.1 replaces 1.0.0; GHSA-test-leaf fixed in 1.0.1.',
            );
            expect(result.output).toContain(
                'Dependency quarantine security fix: leaf@1.0.1 replaces 1.0.0; GHSA-test-leaf fixed in 1.0.1.',
            );
            expect(result.output).toContain('Admitted 1 security fix(es)');
            expect(result.status, result.output).toBe(0);
            expect(locked(dir, entry)).toEqual({
                mid: ['1.0.0'],
                leaf: ['1.0.1'],
                other: ['1.0.0'],
            });
            expect(
                readFileSync(
                    resolve(dir, entry.directory, 'package.json'),
                    'utf8',
                ),
            ).toBe(manifest);
        }, 120_000);

        it('asks one batch query and selects nothing when no resolved version has an advisory', async () => {
            packages = {
                leaf: { '1.0.0': { age: OLD }, '1.0.1': { age: YOUNG } },
            };
            const dir = project({ leaf: '^1.0.0' });

            const result = await relock(dir, entry);

            expect(result.status, result.output).toBe(0);
            expect(result.output).toContain(
                'Security fix selection: no advisory affects the 1 resolved package version(s).',
            );
            expect(advisoryRequests).toEqual(['/v1/querybatch']);
            expect(locked(dir, entry)).toEqual({ leaf: ['1.0.0'] });
        }, 120_000);

        it('keeps the cutoff version when the young release is no proven fix', async () => {
            packages = {
                leaf: { '1.0.0': { age: OLD }, '1.0.1': { age: YOUNG } },
            };
            advisories['leaf@1.0.0'] = [
                {
                    id: 'GHSA-test-open',
                    affected: [
                        {
                            package: { name: 'leaf', ecosystem: 'npm' },
                            ranges: [
                                {
                                    type: 'SEMVER',
                                    events: [{ introduced: '0' }],
                                },
                            ],
                        },
                    ],
                },
            ];
            const dir = project({ leaf: '^1.0.0' });

            const result = await relock(dir, entry);

            expect(result.status, result.output).toBe(0);
            expect(result.output).toContain(
                'Security fix selection: leaf@1.0.0 has an advisory and no version inside the window is an admitted fix; it stays.',
            );
            expect(locked(dir, entry)).toEqual({ leaf: ['1.0.0'] });
        }, 120_000);

        it('puts the cutoff lockfile back when the fix brings in an ordinary young release', async () => {
            packages = {
                leaf: {
                    '1.0.0': { age: OLD },
                    '1.0.1': { age: YOUNG, dependencies: { sub: '^1.1.0' } },
                },
                sub: { '1.0.0': { age: OLD }, '1.1.0': { age: YOUNG } },
            };
            advisories['leaf@1.0.0'] = [
                fixedIn('leaf', 'GHSA-test-leaf', '1.0.1'),
            ];
            const dir = project({ leaf: '^1.0.0' });

            const result = await relock(dir, entry);

            expect(result.status, result.output).toBe(0);
            expect(result.output).toContain(
                'Security fix selection: leaf@1.0.1 not taken: the dependency age gate refused the result',
            );
            expect(result.output).toContain('sub@1.1.0 published');
            expect(locked(dir, entry)).toEqual({ leaf: ['1.0.0'] });
        }, 120_000);

        it('lets the cutoff resolve stand and says so when the advisory source is down', async () => {
            packages = {
                leaf: { '1.0.0': { age: OLD }, '1.0.1': { age: YOUNG } },
            };
            advisories['leaf@1.0.0'] = [
                fixedIn('leaf', 'GHSA-test-leaf', '1.0.1'),
            ];
            advisoryDown = true;
            const dir = project({ leaf: '^1.0.0' });

            const result = await relock(dir, entry);

            expect(result.status, result.output).toBe(0);
            expect(result.output).toMatch(
                /Security fix selection: the advisory source could not be read \(.*500.*\); the cutoff resolve stands\./,
            );
            expect(locked(dir, entry)).toEqual({ leaf: ['1.0.0'] });
        }, 120_000);
    },
);

describe('libs/ui-tools deps:install first-party pass', () => {
    it('resolves third-party packages under the cutoff and default tag, then adds first-party ones under dev', async () => {
        packages = {
            'leaf': { '1.0.0': { age: OLD }, '1.0.1': { age: YOUNG } },
            '@ezclassify/first': {
                '1.0.0': { age: OLD },
                '1.0.1': { age: 0 },
            },
        };
        distTags = { '@ezclassify/first': { latest: '1.0.0', dev: '1.0.1' } };
        const dir = project({
            'leaf': '^1.0.0',
            '@ezclassify/first': '^1.0.0',
        });
        const manifest = readFileSync(
            resolve(dir, UI_TOOLS, 'package.json'),
            'utf8',
        );

        const result = await relock(dir, UI_TOOLS_ENTRY, {
            EZCLASSIFY_DEPENDENCY_AGE_FIRST_PARTY_REGISTRIES: origin,
        });

        expect(result.status, result.output).toBe(0);
        expect(locked(dir, UI_TOOLS_ENTRY)).toEqual({
            'leaf': ['1.0.0'],
            '@ezclassify/first': ['1.0.1'],
        });
        expect(
            readFileSync(resolve(dir, UI_TOOLS, 'package.json'), 'utf8'),
        ).toBe(manifest);
    }, 120_000);
});
