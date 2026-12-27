/**
 * How the UI keeps a remote Context answering across composition moves.
 *
 * A remote Context answers its synchronous reads (`scheme.getScheme()`,
 * `guide.listGuideMeta()` and the rest) only once its `load()` has settled, and
 * again only after the next `load()` when an answer reports that the
 * composition behind it moved: until then those reads throw an error whose
 * `code` is `NOT_LOADED`. The UI reads them everywhere, so recovery lives at
 * one chokepoint: every Context the UI is handed is read through the
 * {@link RecoveringContext} for it, the same one for every reader on the page.
 *
 * - An operation's answer is passed on only once the Context answers its
 *   synchronous reads again: when the answer reported a move, the Context's
 *   `load()` runs first, once, joined by every caller.
 * - A synchronous read the Context refuses starts that load and answers what the
 *   same read answered last, so code already running never throws.
 * - Whoever subscribes hears when a load starts and how it settles; the UI uses
 *   that to show the Context's elements as it does during the first load and to
 *   mount them again from the new composition.
 *
 * A store is built over a scheme surface, not its Context, so every surface a
 * recovering Context hands out is found again from either of its objects
 * ({@link recoveringSurface}): the store reads through it and awaits the same
 * load before it reads the scheme.
 *
 * A question about a marking's own facts goes to a scheme surface without the
 * mark of a refused marking: the engine judges those facts again, so asking
 * before and after a refusal stays one request and shares its answer. A call
 * that makes an answer out of the facts is sent them as they are, so the answer
 * is refused with them: a rollup's contributors, and everything asked of the
 * access surface.
 *
 * A Context with no `load()`, such as a local one, answers synchronously
 * already and is read as it is.
 */

import type { ContextAdapter, RemoteContextAdapter } from '@ezclassify/types';

/**
 * The `code` a remote Context's synchronous read throws until its `load()` has
 * settled under the current composition.
 */
const NOT_LOADED = 'NOT_LOADED';

/** Whether an error is a remote Context refusing a read it has not loaded. */
export function isNotLoaded(err: unknown): boolean {
    return (
        err !== null &&
        typeof err === 'object' &&
        (err as { code?: unknown }).code === NOT_LOADED
    );
}

/**
 * The load a remote Context runs before its synchronous reads answer, started,
 * or undefined for a Context that has none to run.
 */
export function loadOf(context: unknown): Promise<void> | undefined {
    if (context === null || typeof context !== 'object') return undefined;
    const { load } = context as Partial<Pick<RemoteContextAdapter, 'load'>>;
    return typeof load === 'function' ? load.call(context) : undefined;
}

/**
 * How many loads may run back to back with no read answered between them. A
 * Context that refuses its reads right after every load it finishes would
 * otherwise be loaded again without end; past this the next refusal is reported
 * as a failed load instead.
 */
const LOADS_WITHOUT_AN_ANSWER = 3;

/** How a load a {@link Recovery} ran settled. */
export type RecoveryEvent =
    | { readonly kind: 'loading' }
    | { readonly kind: 'loaded' }
    | { readonly kind: 'failed'; readonly error: unknown };

/** One remote Context's load state, shared by every reader of it. */
export class Recovery {
    /** Whether a load has ever settled, so a refused read means a move. */
    private everLoaded = false;
    private running: Promise<void> | null = null;
    private readonly listeners = new Set<(event: RecoveryEvent) => void>();
    /** What each synchronous read answered last, by read and arguments. */
    private readonly lastAnswers = new Map<string, unknown>();
    /** Loads finished since a synchronous read last answered. */
    private loadsWithoutAnswer = 0;

    /** @param adapter - The Context as the host handed it over */
    constructor(private readonly adapter: ContextAdapter) {}

    /** Whether a load is running now. */
    get loading(): boolean {
        return this.running !== null;
    }

    /**
     * Resolve once the Context answers its synchronous reads: at once when it
     * already does, otherwise through {@link load}.
     */
    ensure(): Promise<void> {
        if (this.running) return this.running;
        if (this.everLoaded && !this.refusesReads()) return Promise.resolve();
        return this.load();
    }

    /**
     * Run the Context's `load()`, or join the one already running. Its own
     * bound is the only one: a load that does not settle in time rejects.
     */
    load(): Promise<void> {
        if (this.running) return this.running;
        if (this.loadsWithoutAnswer >= LOADS_WITHOUT_AN_ANSWER) {
            const error = new Error(
                '[@ezclassify/ui] The Context refused its reads after every load.',
            );
            this.emit({ kind: 'failed', error });
            return Promise.reject(error);
        }
        const started = loadOf(this.adapter) ?? Promise.resolve();
        this.emit({ kind: 'loading' });
        const run: Promise<void> = started.then(
            () => {
                this.running = null;
                this.loadsWithoutAnswer += 1;
                this.everLoaded = true;
                this.lastAnswers.clear();
                this.emit({ kind: 'loaded' });
            },
            (error: unknown) => {
                this.running = null;
                this.emit({ kind: 'failed', error });
                throw error;
            },
        );
        this.running = run;
        return run;
    }

    /**
     * Hear when a load starts and how it settles.
     *
     * @returns Stops hearing
     */
    subscribe(listener: (event: RecoveryEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Start loading again when an answer has cost the Context its load. Only a
     * Context that has loaded before can lose it to a move; until then the
     * first load is its readers' to await.
     */
    check(): void {
        if (this.running || !this.everLoaded || !this.refusesReads()) return;
        void this.load().catch(() => undefined);
    }

    /** Remember what a read answered, so a refused repeat can answer it. */
    remember(key: string, answer: unknown): void {
        this.loadsWithoutAnswer = 0;
        if (this.everLoaded) this.lastAnswers.set(key, answer);
    }

    /**
     * What a read answered last, when the Context refused it: the refusal
     * starts the load that makes it answer again.
     *
     * @throws The refusal itself when the read never answered
     */
    answerRefused(key: string, refusal: unknown): unknown {
        // Loaded again only when the Context itself has lost its load, so a
        // read that refuses for its own reason cannot start load after load.
        this.check();
        if (this.lastAnswers.has(key)) return this.lastAnswers.get(key);
        throw refusal;
    }

    /** Whether the Context refuses its synchronous reads now. */
    refusesReads(): boolean {
        try {
            this.adapter.scheme.getSchemeMeta();
            this.loadsWithoutAnswer = 0;
            return false;
        } catch (err) {
            return isNotLoaded(err);
        }
    }

    private emit(event: RecoveryEvent): void {
        for (const listener of [...this.listeners]) listener(event);
    }
}

/**
 * Resolve once every remote Context in what a component was handed answers its
 * synchronous reads: a Context, or `{ contexts }` keyed by name. One that
 * answers already, and anything that is not a Context, costs no wait, so a
 * component EzClassifyUI mounts still mounts in the same turn.
 *
 * @param source - What a component's `init()` was handed
 */
export function whenLoaded(source: unknown): Promise<void> | undefined {
    if (source === null || typeof source !== 'object') return undefined;
    const contexts = (source as { contexts?: unknown }).contexts;
    const all =
        contexts && typeof contexts === 'object'
            ? Object.values(contexts as Record<string, unknown>)
            : [source];
    const waits: Promise<void>[] = [];
    for (const context of all) {
        if (
            context === null ||
            typeof context !== 'object' ||
            typeof (context as { load?: unknown }).load !== 'function'
        ) {
            continue;
        }
        const { recovery } = recoveringContext(context as ContextAdapter);
        if (recovery?.refusesReads()) waits.push(recovery.ensure());
    }
    return waits.length > 0
        ? Promise.all(waits).then(() => undefined)
        : undefined;
}

/** A surface of a remote Context, read through its Context's recovery. */
interface RecoveringSurface {
    readonly surface: object;
    readonly recovery: Recovery;
}

/**
 * Every surface a {@link RecoveringContext} hands out, under the surface itself
 * and under the Context's own object it reads through. A store is built over a
 * scheme surface rather than its Context, so this is how it finds the Context
 * to load, whether the host handed it the surface or the Context's own.
 */
const surfaces = new WeakMap<object, RecoveringSurface>();

/**
 * A scheme surface read through the recovery of the Context it belongs to, with
 * that recovery, once anything on the page reads that Context: an
 * `EzClassifyUI`, a component, a framework root or `contextStoreBuckets`.
 * Anything else, a local engine among it, is returned as it is, with no
 * recovery.
 *
 * @param surface - A scheme surface, as the host handed it over or as a
 *   recovering Context handed it out
 */
export function recoveringSurface<T extends object>(
    surface: T,
): { readonly surface: T; readonly recovery: Recovery | undefined } {
    const known = surfaces.get(surface);
    return known
        ? { surface: known.surface as T, recovery: known.recovery }
        : { surface, recovery: undefined };
}

/** A Context read through its {@link Recovery}. */
export interface RecoveringContext {
    /** The Context every reader on the page uses. */
    readonly context: ContextAdapter;
    /** Its load state, or undefined for a Context with no `load()`. */
    readonly recovery: Recovery | undefined;
}

const recovering = new WeakMap<ContextAdapter, RecoveringContext>();
const unwrapped = new WeakMap<object, ContextAdapter>();

/**
 * The one {@link RecoveringContext} for a Context the host handed over: the same
 * for every reader on the page, so a load any of them starts is the one all of
 * them wait for.
 *
 * @param adapter - The Context as the host handed it over, or one this returned
 *   already
 */
export function recoveringContext(adapter: ContextAdapter): RecoveringContext {
    const host = unwrapped.get(adapter) ?? adapter;
    const known = recovering.get(host);
    if (known) return known;
    if (typeof (host as { load?: unknown }).load !== 'function') {
        const plain: RecoveringContext = { context: host, recovery: undefined };
        recovering.set(host, plain);
        return plain;
    }
    const recovery = new Recovery(host);
    const context = readThrough(host, recovery, 'context');
    unwrapped.set(context, host);
    const entry: RecoveringContext = { context, recovery };
    recovering.set(host, entry);
    // Read once so a store over the host's own `scheme` finds this Context
    // before any other reader has touched it.
    void context.scheme;
    return entry;
}

/**
 * The Context the host handed over, behind a {@link recoveringContext} one.
 *
 * @param context - A Context, read through recovery or not
 */
export function hostContext(context: ContextAdapter): ContextAdapter {
    return unwrapped.get(context) ?? context;
}

/** Members that hand out further surfaces to read through. */
const SURFACES = new Set(['scheme', 'guide', 'access']);

/**
 * `target` with every method read through `recovery`, and every surface it
 * hands out (`scheme`, `guide`, `access`, each view `schemes.get` returns) read
 * the same way.
 */
function readThrough<T extends object>(
    target: T,
    recovery: Recovery,
    path: string,
): T {
    const handedOut = new Map<string, object>();
    // One wrapper per method, so a method read twice is the same function.
    const methods = new Map<string, (...args: unknown[]) => unknown>();
    return new Proxy(target, {
        get(object, property) {
            const value = Reflect.get(object, property, object) as unknown;
            if (typeof property !== 'string') return value;
            if (
                value !== null &&
                typeof value === 'object' &&
                (SURFACES.has(property) || property === 'schemes')
            ) {
                let surface = handedOut.get(property);
                if (!surface) {
                    surface = readThrough(
                        value,
                        recovery,
                        `${path}.${property}`,
                    );
                    handedOut.set(property, surface);
                    register(value, surface, recovery);
                }
                return surface;
            }
            if (typeof value !== 'function') return value;
            const known = methods.get(property);
            if (known) return known;
            const asksScheme = isSchemePath(path);
            const method = (...given: unknown[]): unknown => {
                const args = !asksScheme
                    ? given
                    : property === 'aggregateAssertions'
                      ? [
                            given[0],
                            ...(withoutRefusedMarks(
                                given.slice(1),
                            ) as unknown[]),
                        ]
                      : (withoutRefusedMarks(given) as unknown[]);
                const key = `${path}.${property}(${safeKey(args)})`;
                let answer: unknown;
                try {
                    // Read again on every call: a spy or a host may have put
                    // another function in its place since it was first read.
                    const current = Reflect.get(object, property, object) as (
                        ...a: unknown[]
                    ) => unknown;
                    answer = current.apply(object, args);
                } catch (err) {
                    if (!isNotLoaded(err)) throw err;
                    return recovery.answerRefused(key, err);
                }
                if (isPromiseLike(answer)) {
                    // The answer goes to its caller untouched, in the same
                    // turn it would have; when it reported a move, the load
                    // starts beside it, and reads meanwhile answer what they
                    // answered last.
                    answer.then(
                        () => recovery.check(),
                        () => recovery.check(),
                    );
                    return answer;
                }
                if (path.endsWith('.schemes') && property === 'get') {
                    return viewFor(handedOut, answer, recovery, path, args);
                }
                recovery.remember(key, answer);
                return answer;
            };
            methods.set(property, method);
            return method;
        },
    });
}

/**
 * Whether `path` is a scheme surface: `scheme`, or a view `schemes.get`
 * returns.
 */
function isSchemePath(path: string): boolean {
    return path === 'context.scheme' || path.startsWith('context.schemes.get:');
}

/**
 * `value` with no assertion in it marked refused. What holds no mark is
 * returned as it is, and nothing the caller holds is changed.
 */
function withoutRefusedMarks(value: unknown): unknown {
    if (Array.isArray(value)) {
        const items: unknown[] = value;
        const read = items.map(withoutRefusedMarks);
        return read.some((item, i) => item !== items[i]) ? read : value;
    }
    // Only plain objects carry assertions; an abort signal is passed on whole.
    if (
        value === null ||
        typeof value !== 'object' ||
        Object.getPrototypeOf(value) !== Object.prototype
    ) {
        return value;
    }
    const members = Object.entries(value);
    const read = members
        .filter(([key]) => !(key === 'refused' && 'categoryId' in value))
        .map(([key, member]) => [key, withoutRefusedMarks(member)] as const);
    return read.length < members.length ||
        read.some(([key, member]) => member !== Reflect.get(value, key))
        ? Object.fromEntries(read)
        : value;
}

/** The read-through view `schemes.get(key)` hands out, one per key. */
function viewFor(
    handedOut: Map<string, object>,
    view: unknown,
    recovery: Recovery,
    path: string,
    args: unknown[],
): unknown {
    if (view === null || typeof view !== 'object') return view;
    const name = `get:${String(args[0])}`;
    let surface = handedOut.get(name);
    if (!surface) {
        surface = readThrough(view, recovery, `${path}.${name}`);
        handedOut.set(name, surface);
        register(view, surface, recovery);
    }
    return surface;
}

/** Let {@link recoveringSurface} find a surface by either of its objects. */
function register(own: object, surface: object, recovery: Recovery): void {
    const entry: RecoveringSurface = { surface, recovery };
    surfaces.set(surface, entry);
    // A surface of a Context read through two recoveries keeps the first.
    if (!surfaces.has(own)) surfaces.set(own, entry);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
        value !== null &&
        (typeof value === 'object' || typeof value === 'function') &&
        typeof (value as { then?: unknown }).then === 'function'
    );
}

/**
 * A key for a read's arguments; reads whose arguments do not serialize share
 * one.
 */
function safeKey(args: unknown[]): string {
    try {
        return JSON.stringify(args) ?? '';
    } catch {
        return '?';
    }
}
