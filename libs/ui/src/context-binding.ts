/**
 * The Contexts one `EzClassifyUI` instance marks with, and how an element in
 * its tree picks one of them.
 *
 * A page that marks under one rule set hands the instance that Context:
 *
 * ```ts
 * new EzClassifyUI(context);
 * ```
 *
 * A page that marks under several hands them over by key, and markup names the
 * key on the nearest ancestor of the elements it governs:
 *
 * ```ts
 * new EzClassifyUI({ contexts: { capco, cui } });
 * ```
 *
 * ```html
 * <body data-ezclassify-context="capco">
 *     <section data-ezclassify-context="cui">…</section>
 * </body>
 * ```
 *
 * There is no implicit default. With several Contexts an element that no
 * ancestor assigns to one is refused, because guessing would validate it
 * against a rule set the host never chose. With one Context the attribute has
 * nothing to choose between, so an element that carries one is refused too.
 *
 * Inside a Context, `data-ezclassify-scheme` names one of the schemes the
 * Context holds by its Context-local selector (the key `describeSchemes`
 * reports and REST `?scheme=` takes). Without it an element marks in the
 * Context's primary scheme, and naming the primary's selector is the same as
 * naming nothing. An element marks in whichever scheme it selects: the primary
 * through `context.scheme`, any other through `context.schemes.get(selector)`.
 *
 * Both attributes are read from the element itself and its ancestors up to the
 * instance root, never beyond it: markup above the root belongs to whatever
 * scope encloses it.
 *
 * Every element that marks resolves to a {@link BucketKey}, the pair (Context
 * key, scheme selector). Rollups group by it and never merge across it, so the
 * same scheme under two Contexts stays two buckets. In a key the only Context
 * of a single-Context instance and the primary scheme of any Context are both
 * the empty string, so a page that names neither has the one bucket a store
 * over one engine holds.
 */

import {
    isContextAdapter,
    type ContextAdapter,
    type ContextSchemeDescriptor,
    type ContextSchemeEngineAdapter,
} from '@ezclassify/types';
import {
    recoveringContext,
    type Recovery,
    type RecoveryEvent,
} from './context-recovery';
import {
    bucketKey,
    bucketParts,
    SOLE_BUCKET,
    type BucketKey,
} from './store/store-shared';
import type { EzClassifyStoreBuckets } from './store/ezclassify-store';

export { bucketKey, bucketParts, type BucketKey } from './store/store-shared';

/** Attribute naming the Context key an element and its subtree mark with. */
export const CONTEXT_ATTR = 'data-ezclassify-context';

/** Attribute naming the Context-local scheme selector for a subtree. */
export const SCHEME_ATTR = 'data-ezclassify-scheme';

/** Several Contexts for one instance, each under the key markup names it by. */
export interface EzClassifyContextMap {
    readonly contexts: Readonly<Record<string, ContextAdapter>>;
}

/** What an `EzClassifyUI` is initialized with: one Context, or several by key. */
export type EzClassifyContexts = ContextAdapter | EzClassifyContextMap;

/**
 * Key of the one Context an instance initialized with a single Context holds.
 * Markup never names it.
 */
export const SINGLE_CONTEXT_KEY = '';

/** Selector of a Context's primary scheme in a {@link BucketKey}. */
export const PRIMARY_SCHEME_SELECTOR = '';

/** Separates the two halves of a bucket key; never valid in a Context key. */
const BUCKET_SEPARATOR = '\u001f';

/** The Context and scheme an element marks with. */
export interface ResolvedContext {
    /** The Context's key on the instance ({@link SINGLE_CONTEXT_KEY} for one). */
    readonly contextKey: string;
    /** The Context itself. */
    readonly context: ContextAdapter;
    /**
     * Context-local selector of the scheme, or {@link PRIMARY_SCHEME_SELECTOR}
     * for the primary scheme, however the markup reached it.
     */
    readonly schemeSelector: string;
    /** Whether that scheme is the Context's primary scheme. */
    readonly primary: boolean;
    /** The bucket the element rolls up into. */
    readonly bucket: BucketKey;
}

/**
 * Why an element's Context or scheme did not resolve.
 *
 * - `context-unresolved`: no Context, an unknown key, a key on a single-Context
 *   instance, or a Context whose `load()` failed.
 * - `scheme-unresolved`: the selector names no scheme the Context holds, or the
 *   Context could not list its schemes.
 * - `scheme-pending`: the Context has not listed its schemes yet. The runtime
 *   reads the element again once it has.
 */
export type ContextResolutionCode =
    'context-unresolved' | 'scheme-unresolved' | 'scheme-pending';

/**
 * An element whose Context or scheme cannot be resolved. The element is a host
 * error: it is left unenhanced and never treated as absent from a rollup.
 */
export class ContextResolutionError extends Error {
    override readonly name = 'ContextResolutionError';

    /**
     * @param code - Why it did not resolve
     * @param message - What is wrong, and how the markup fixes it
     * @param element - The element that could not be resolved
     */
    constructor(
        readonly code: ContextResolutionCode,
        message: string,
        readonly element: Element | null,
    ) {
        super(message);
    }
}

/**
 * How long to wait before each automatic retry of a Context whose load failed.
 * A runtime restarting or a short outage comes back without the page being
 * reloaded; a Context that does not exist is not polled forever. Reading one of
 * its elements still retries at once after these run out.
 */
const RETRY_DELAYS_MS = [1_000, 5_000, 30_000] as const;

/** Hears a remote Context of a {@link ContextSet} start loading and settle. */
export type ContextSetListener = (key: string, event: RecoveryEvent) => void;

/** What loading one Context and its scheme list produced. */
type SchemeList =
    | { readonly state: 'pending' }
    | { readonly state: 'loading' }
    | { readonly state: 'loaded'; readonly schemes: ContextSchemeDescriptor[] }
    | { readonly state: 'failed'; readonly reason: string }
    | { readonly state: 'unloaded'; readonly reason: string };

/**
 * The Contexts of one instance, with the scheme lists their selectors resolve
 * against.
 */
export class ContextSet {
    /** Whether the instance was given one Context rather than a keyed map. */
    readonly single: boolean;
    private readonly byKey: ReadonlyMap<string, ContextAdapter>;
    private readonly schemeLists = new Map<string, SchemeList>();
    /** Each remote Context's load state; absent for a Context with none. */
    private readonly recoveries = new Map<string, Recovery>();
    /** Retries already made of each Context whose load failed. */
    private readonly retries = new Map<string, number>();
    private readonly retryTimers = new Map<
        string,
        ReturnType<typeof setTimeout>
    >();
    private readonly listeners = new Set<ContextSetListener>();
    private readonly unsubscribes: Array<() => void> = [];
    private closed = false;

    private constructor(single: boolean, byKey: Map<string, ContextAdapter>) {
        this.single = single;
        // Every reader on the page reads a Context through the same
        // recovering one, so a load any of them starts is the one they all
        // wait for.
        const read = new Map<string, ContextAdapter>();
        for (const [key, context] of byKey) {
            const { context: through, recovery } = recoveringContext(context);
            read.set(key, through);
            if (recovery) this.recoveries.set(key, recovery);
            this.schemeLists.set(key, { state: 'pending' });
        }
        this.byKey = read;
    }

    /**
     * Read what the host initialized the instance with.
     *
     * @param source - One Context, or `{ contexts }` keyed by markup name
     * @throws TypeError when `source` is neither, a key is empty or holds the
     *   bucket separator, or a value is not a Context
     */
    static from(source: EzClassifyContexts): ContextSet {
        if (source && typeof source === 'object' && isContext(source)) {
            return new ContextSet(
                true,
                new Map([[SINGLE_CONTEXT_KEY, source]]),
            );
        }
        if (
            !source ||
            typeof source !== 'object' ||
            !('contexts' in source) ||
            !source.contexts ||
            typeof source.contexts !== 'object'
        ) {
            throw new TypeError(
                '[@ezclassify/ui] EzClassifyUI takes a Context, or { contexts: { <key>: Context, ... } } for several.',
            );
        }
        const byKey = new Map<string, ContextAdapter>();
        for (const [key, context] of Object.entries(source.contexts)) {
            if (key.trim() === '' || key.includes(BUCKET_SEPARATOR)) {
                throw new TypeError(
                    `[@ezclassify/ui] Context key ${JSON.stringify(key)} cannot be named in markup; use a non-empty key.`,
                );
            }
            if (
                !context ||
                typeof context !== 'object' ||
                !isContext(context)
            ) {
                throw new TypeError(
                    `[@ezclassify/ui] contexts.${key} is not a Context.`,
                );
            }
            byKey.set(key, context);
        }
        if (byKey.size === 0) {
            throw new TypeError(
                '[@ezclassify/ui] { contexts } names no Context.',
            );
        }
        return new ContextSet(false, byKey);
    }

    /** The keys markup can name, in the order the host gave them. */
    get keys(): readonly string[] {
        return [...this.byKey.keys()];
    }

    /** Every Context with its key. */
    entries(): IterableIterator<[string, ContextAdapter]> {
        return this.byKey.entries();
    }

    /**
     * The Context under a key.
     *
     * @param key - A key the host gave, or {@link SINGLE_CONTEXT_KEY}
     */
    get(key: string): ContextAdapter | undefined {
        return this.byKey.get(key);
    }

    /**
     * Load each Context and learn which schemes it holds, so its synchronous
     * reads answer and declared selectors resolve. A remote Context's `load()`
     * is awaited first: its synchronous reads throw until it settles.
     *
     * Afterwards each remote Context is watched. When an answer reports that
     * its composition moved, it loads again; while it does, its elements
     * resolve as `scheme-pending`, and {@link subscribe} hears it start and
     * settle. A Context whose load fails is reported for every element in it
     * and loaded again, a bounded number of times by itself and whenever one of
     * its elements is read; one that cannot list its schemes is reported for
     * any element that declares a selector in it. Either report names the
     * reason.
     *
     * @returns Whether a remote Context is still loading, and what settles when
     *   every Context has loaded and listed its schemes; `done` is undefined
     *   when everything answered synchronously
     */
    load(): { readonly loading: boolean; readonly done?: Promise<void> } {
        const waits: Promise<void>[] = [];
        let loading = false;
        for (const [key, context] of this.byKey) {
            if (this.schemeLists.get(key)?.state !== 'pending') continue;
            const recovery = this.recoveries.get(key);
            if (recovery) {
                loading = true;
                // Watched once the first load has settled: that one is the
                // caller's to await, and every later one is a reload.
                waits.push(
                    this.loadContext(key, context, recovery).then(() =>
                        this.watch(key, recovery),
                    ),
                );
                continue;
            }
            const listing = this.list(key, context);
            if (listing) waits.push(listing);
        }
        if (waits.length === 0) return { loading };
        return {
            loading,
            done: Promise.all(waits).then(() => undefined),
        };
    }

    /**
     * Hear a remote Context start loading again after a move or a failure, and
     * settle.
     *
     * @returns Stops hearing
     */
    subscribe(listener: ContextSetListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Stop watching every Context and cancel pending retries. */
    close(): void {
        this.closed = true;
        for (const stop of this.unsubscribes.splice(0)) stop();
        for (const timer of this.retryTimers.values()) clearTimeout(timer);
        this.retryTimers.clear();
        this.listeners.clear();
    }

    /**
     * Load a Context whose load failed again now, unless a load of it is
     * already running. An element read in it is what asks.
     */
    retry(key: string): void {
        const recovery = this.recoveries.get(key);
        const context = this.byKey.get(key);
        if (!recovery || !context || recovery.loading || this.closed) return;
        if (this.schemeLists.get(key)?.state !== 'unloaded') return;
        void this.loadContext(key, context, recovery);
    }

    /** Run one Context's load and record what it produced. */
    private loadContext(
        key: string,
        context: ContextAdapter,
        recovery: Recovery,
    ): Promise<void> {
        this.schemeLists.set(key, { state: 'loading' });
        return recovery.ensure().then(
            () => this.list(key, context),
            (err: unknown) => {
                this.schemeLists.set(key, unloaded(err));
                this.scheduleRetry(key);
            },
        );
    }

    /**
     * Follow a remote Context's own loads: one started after a move by any
     * reader on the page, and how each settles.
     */
    private watch(key: string, recovery: Recovery): void {
        if (this.closed) return;
        this.unsubscribes.push(
            recovery.subscribe((event) => this.observe(key, event)),
        );
    }

    private observe(key: string, event: RecoveryEvent): void {
        if (this.closed) return;
        if (event.kind === 'loading') {
            // Its elements stay resolvable while it reloads: they are already
            // mounted, and they read what they read last until it settles.
            if (this.schemeLists.get(key)?.state === 'unloaded') {
                this.schemeLists.set(key, { state: 'loading' });
            }
            this.notify(key, event);
            return;
        }
        if (event.kind === 'failed') {
            this.schemeLists.set(key, unloaded(event.error));
            this.notify(key, event);
            return;
        }
        this.retries.delete(key);
        const context = this.byKey.get(key)!;
        // The composition moved, so the scheme list may have too.
        void Promise.resolve(this.list(key, context)).then(() => {
            if (!this.closed) this.notify(key, event);
        });
    }

    /** Load a failed Context again after the next retry delay, if any is left. */
    private scheduleRetry(key: string): void {
        const made = this.retries.get(key) ?? 0;
        const delay = RETRY_DELAYS_MS[made];
        if (delay === undefined || this.retryTimers.has(key)) return;
        this.retries.set(key, made + 1);
        this.retryTimers.set(
            key,
            setTimeout(() => {
                this.retryTimers.delete(key);
                this.retry(key);
            }, delay),
        );
    }

    private notify(key: string, event: RecoveryEvent): void {
        for (const listener of [...this.listeners]) listener(key, event);
    }

    /**
     * Record one Context's scheme list, at once when it answers synchronously
     * and through the returned promise otherwise.
     */
    private list(key: string, context: ContextAdapter): Promise<void> | void {
        let answer:
            ContextSchemeDescriptor[] | Promise<ContextSchemeDescriptor[]>;
        try {
            answer = context.describeSchemes();
        } catch (err) {
            this.schemeLists.set(key, failed(err));
            return;
        }
        if (Array.isArray(answer)) {
            this.schemeLists.set(key, loaded(answer));
            return;
        }
        return Promise.resolve(answer).then(
            (schemes) => {
                this.schemeLists.set(key, loaded(schemes));
            },
            (err: unknown) => {
                this.schemeLists.set(key, failed(err));
            },
        );
    }

    /**
     * The Context key an element declares, from itself or the nearest ancestor
     * up to `root`.
     *
     * @param el - The element
     * @param root - The instance root; nothing above it is read
     */
    declaredContextKey(el: Element, root: Element): string | null {
        return declaredWithin(el, root, CONTEXT_ATTR);
    }

    /**
     * The scheme selector an element declares, from itself or the nearest
     * ancestor up to `root`.
     *
     * @param el - The element
     * @param root - The instance root; nothing above it is read
     */
    declaredSchemeSelector(el: Element, root: Element): string | null {
        return declaredWithin(el, root, SCHEME_ATTR);
    }

    /**
     * The Context and scheme an element marks with.
     *
     * @param el - The element
     * @param root - The instance root
     * @throws ContextResolutionError when no Context or no scheme resolves
     */
    resolve(el: Element, root: Element): ResolvedContext {
        const contextKey = this.resolveContextKey(el, root);
        const context = this.byKey.get(contextKey)!;
        const list = this.schemeLists.get(contextKey)!;
        const label = this.single ? 'the Context' : `Context '${contextKey}'`;
        // A Context loading answers no synchronous read yet; its elements
        // are read again once it has.
        if (list.state === 'loading') {
            throw new ContextResolutionError(
                'scheme-pending',
                `${label} is loading.`,
                el,
            );
        }
        // A Context that did not load answers no synchronous read, so nothing
        // in it can mark, its primary scheme included. Reading one of its
        // elements is what tries it again.
        if (list.state === 'unloaded') {
            this.retry(contextKey);
            throw new ContextResolutionError(
                'context-unresolved',
                `${label} could not load (${list.reason}).`,
                el,
            );
        }
        const declared = this.declaredSchemeSelector(el, root);
        if (declared === null) {
            return primaryOf(contextKey, context);
        }
        if (list.state === 'pending') {
            throw new ContextResolutionError(
                'scheme-pending',
                `${SCHEME_ATTR}="${declared}" cannot be read yet: ${label} has not reported its schemes.`,
                el,
            );
        }
        if (list.state === 'failed') {
            throw new ContextResolutionError(
                'scheme-unresolved',
                `${SCHEME_ATTR}="${declared}" cannot be read: ${label} could not list its schemes (${list.reason}).`,
                el,
            );
        }
        const selected = list.schemes.find((s) => s.selector === declared);
        if (!selected) {
            throw new ContextResolutionError(
                'scheme-unresolved',
                `${SCHEME_ATTR}="${declared}" names no scheme ${label} holds. ` +
                    `It holds: ${list.schemes.map((s) => s.selector).join(', ') || 'none'}.`,
                el,
            );
        }
        if (selected.roles.includes('primary')) {
            return primaryOf(contextKey, context);
        }
        return {
            contextKey,
            context,
            schemeSelector: selected.selector,
            primary: false,
            bucket: bucketKey(contextKey, selected.selector),
        };
    }

    /**
     * The Context a view that lists its level's buckets mounts with. Such a
     * view filters by its own attributes and reads no marking itself: each line
     * is written by its own bucket's Context. So it needs no Context from
     * markup, and with none the first Context supplies only what the view draws
     * around the lines. Markup that does name one is read as usual.
     *
     * @param el - The view
     * @param root - The instance root
     * @throws ContextResolutionError when markup names a Context that does not
     *   resolve
     */
    resolveBucketList(el: Element, root: Element): ResolvedContext {
        if (this.single || this.declaredContextKey(el, root) !== null)
            return this.resolve(el, root);
        const [contextKey, context] = this.byKey.entries().next().value as [
            string,
            ContextAdapter,
        ];
        return primaryOf(contextKey, context);
    }

    /**
     * The buckets a Context key and a scheme selector name, `null` naming any.
     * A selector naming a Context's primary scheme names its primary bucket.
     * Selectors other than the primary are known only once the Context's scheme
     * list has loaded.
     *
     * @param contextKey - A Context key, or null for every Context
     * @param schemeSelector - A Context-local selector, or null for every
     *   scheme of the Context
     */
    bucketsNamed(
        contextKey: string | null,
        schemeSelector: string | null,
    ): BucketKey[] {
        const named: BucketKey[] = [];
        for (const key of this.byKey.keys()) {
            if (contextKey !== null && contextKey !== key) continue;
            const list = this.schemeLists.get(key);
            const schemes = list?.state === 'loaded' ? list.schemes : [];
            const primary = schemes.find((s) => s.roles.includes('primary'));
            if (
                schemeSelector === null ||
                schemeSelector === PRIMARY_SCHEME_SELECTOR ||
                schemeSelector === primary?.selector
            ) {
                named.push(bucketKey(key, PRIMARY_SCHEME_SELECTOR));
            }
            for (const scheme of schemes) {
                if (scheme === primary || scheme.roles.includes('primary'))
                    continue;
                if (
                    schemeSelector === null ||
                    schemeSelector === scheme.selector
                )
                    named.push(bucketKey(key, scheme.selector));
            }
        }
        return named;
    }

    private resolveContextKey(el: Element, root: Element): string {
        const declared = this.declaredContextKey(el, root);
        if (this.single) {
            if (declared !== null) {
                throw new ContextResolutionError(
                    'context-unresolved',
                    `${CONTEXT_ATTR}="${declared}" has nothing to select: this EzClassifyUI was given one Context. ` +
                        'Remove the attribute, or initialize with { contexts: { ... } }.',
                    el,
                );
            }
            return SINGLE_CONTEXT_KEY;
        }
        const keys = this.keys.map((k) => `'${k}'`).join(', ');
        if (declared === null) {
            throw new ContextResolutionError(
                'context-unresolved',
                `No ${CONTEXT_ATTR} on this element or an ancestor, and this EzClassifyUI holds several Contexts (${keys}). ` +
                    `Name one with ${CONTEXT_ATTR} on the element or an enclosing element.`,
                el,
            );
        }
        if (!this.byKey.has(declared)) {
            throw new ContextResolutionError(
                'context-unresolved',
                `${CONTEXT_ATTR}="${declared}" names no Context this EzClassifyUI holds (${keys}).`,
                el,
            );
        }
        return declared;
    }
}

/**
 * The scheme operations for a resolved element: the Context's primary view, or
 * the view `schemes.get` gives for the selected scheme. The selector picks the
 * view; operations on it take none.
 *
 * {@link ContextSet.resolve} has already checked the selector against the
 * schemes the Context lists, so a local Context that still refuses the view is
 * a fault in the Context. It is reported as `scheme-unresolved`, never answered
 * with the primary.
 *
 * @param resolved - What {@link ContextSet.resolve} returned for the element
 * @param element - The element, carried on the error
 * @throws ContextResolutionError when the Context refuses the scheme
 */
export function schemeEngineOf(
    resolved: ResolvedContext,
    element: Element | null = null,
): ContextSchemeEngineAdapter {
    if (resolved.primary) return resolved.context.scheme;
    return viewOf(resolved.context, resolved.schemeSelector, element);
}

/**
 * The Context surfaces a scheme-bound Context leaves out. A Context's guides
 * and access policy each target a scheme of their own, and the component
 * surface does not say which, so a component bound to one of the Context's
 * other schemes gets neither. A guide's rollup copied into a field read in
 * another scheme would be another scheme's marking, and the access handbook
 * would list rules that field's marking may not be judged by.
 */
const UNBOUND_SURFACES: ReadonlySet<PropertyKey> = new Set(['guide', 'access']);

/** Contexts bound to one of their non-primary schemes, per selector. */
const schemeBoundContexts = new WeakMap<
    ContextAdapter,
    Map<string, ContextAdapter>
>();

/**
 * The Context a component on a resolved element marks with: the element's
 * Context, whose `scheme` is the scheme the element selects. A component reads
 * and writes through `context.scheme`, so a field under
 * `data-ezclassify-scheme` is parsed, rendered and offered choices by that
 * scheme rather than the primary. It has no guide or access surface (see
 * {@link UNBOUND_SURFACES}); everything else is the Context's own. The bound
 * Context is built once per Context and selector.
 *
 * @param resolved - What {@link ContextSet.resolve} returned for the element
 * @param element - The element, carried on the error
 * @throws ContextResolutionError when the Context refuses the scheme
 */
export function contextForScheme(
    resolved: ResolvedContext,
    element: Element | null = null,
): ContextAdapter {
    if (resolved.primary) return resolved.context;
    const { context, schemeSelector } = resolved;
    let bound = schemeBoundContexts.get(context);
    if (!bound) {
        bound = new Map();
        schemeBoundContexts.set(context, bound);
    }
    const known = bound.get(schemeSelector);
    if (known) return known;
    const scheme = viewOf(context, schemeSelector, element);
    // The Context may hold `scheme` as a frozen property, which a proxy over
    // it could not answer differently, so the proxy stands over an empty
    // object and forwards everything else to the Context.
    const view = new Proxy({} as ContextAdapter, {
        get(_, property) {
            if (property === 'scheme') return scheme;
            if (UNBOUND_SURFACES.has(property)) return undefined;
            const value = Reflect.get(context, property, context);
            return typeof value === 'function' ? value.bind(context) : value;
        },
        has(_, property) {
            if (UNBOUND_SURFACES.has(property)) return false;
            return Reflect.has(context, property);
        },
    });
    bound.set(schemeSelector, view);
    return view;
}

/**
 * The buckets of a store over the Contexts an `EzClassifyUI` is given, each
 * read by the scheme its key names: a Context's primary scheme through
 * `context.scheme`, another scheme it holds through
 * `context.schemes.get(selector)`. A framework root that builds its own store
 * hands it this, so the store reads every bucket the way the runtime resolves
 * it, including a field marked in a Context's second scheme.
 *
 * With one Context the default bucket is its primary scheme, as in a store over
 * that scheme alone. With several there is no default bucket: a marking markup
 * assigns to no Context is refused rather than read by whichever Context comes
 * first.
 *
 * @param source - One Context, or the Contexts by the key markup names them
 *   with
 * @param options - `format`: the format whole markings are written in, in every
 *   bucket. Omitted, a bucket names none and the store writes in its scheme's
 *   default format, so one Context sends what a store over its scheme alone
 *   sends
 * @returns The store's bucket resolver
 * @throws TypeError when `source` is neither a Context nor a map of Contexts
 */
export function contextStoreBuckets(
    source: EzClassifyContexts,
    options?: { format?: string },
): EzClassifyStoreBuckets {
    const set = ContextSet.from(source);
    const format = options?.format;
    return {
        ...(set.single ? { defaultBucket: SOLE_BUCKET } : {}),
        resolve: (bucket) => {
            const { contextKey, schemeSelector } = bucketParts(bucket);
            const context = set.get(contextKey);
            if (!context) {
                throw new ContextResolutionError(
                    'context-unresolved',
                    `No Context '${contextKey}' among the Contexts this store reads.`,
                    null,
                );
            }
            const engine =
                schemeSelector === PRIMARY_SCHEME_SELECTOR
                    ? context.scheme
                    : viewOf(context, schemeSelector, null);
            return format ? { engine, format } : { engine };
        },
    };
}

/**
 * The view a Context gives for one of its non-primary schemes, never the
 * primary in its place. A local Context holds the composition and refuses a
 * selector it lacks, which is reported as `scheme-unresolved`. A remote Context
 * does not check: the view it returns sends the selector with each request and
 * the server answers one it lacks with `scheme_not_found`, so that refusal
 * arrives from the operation. {@link ContextSet.resolve} reads the Context's
 * list first, so markup naming an unlisted selector is a host error either
 * way.
 */
function viewOf(
    context: ContextAdapter,
    selector: string,
    element: Element | null,
): ContextSchemeEngineAdapter {
    try {
        return context.schemes.get(selector);
    } catch (err) {
        throw new ContextResolutionError(
            'scheme-unresolved',
            `${SCHEME_ATTR}="${selector}" has no scheme view in its Context (${err instanceof Error ? err.message : String(err)}).`,
            element,
        );
    }
}

/** The primary scheme of a Context, resolved. */
function primaryOf(
    contextKey: string,
    context: ContextAdapter,
): ResolvedContext {
    return {
        contextKey,
        context,
        schemeSelector: PRIMARY_SCHEME_SELECTOR,
        primary: true,
        bucket: bucketKey(contextKey, PRIMARY_SCHEME_SELECTOR),
    };
}

/** Whether a value carries the composed Context surface. */
function isContext(value: object): value is ContextAdapter {
    return isContextAdapter(value as ContextAdapter);
}

/** The value of `attr` on `el` or its nearest ancestor up to `root`. */
function declaredWithin(
    el: Element,
    root: Element,
    attr: string,
): string | null {
    for (let at: Element | null = el; at; at = at.parentElement) {
        const value = at.getAttribute(attr);
        if (value !== null) return value;
        if (at === root) break;
    }
    return null;
}

function loaded(schemes: ContextSchemeDescriptor[]): SchemeList {
    return { state: 'loaded', schemes };
}

function unloaded(err: unknown): SchemeList {
    return {
        state: 'unloaded',
        reason: err instanceof Error ? err.message : String(err),
    };
}

function failed(err: unknown): SchemeList {
    return {
        state: 'failed',
        reason: err instanceof Error ? err.message : String(err),
    };
}
