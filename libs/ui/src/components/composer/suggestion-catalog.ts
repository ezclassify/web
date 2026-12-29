import type { Assertion, ConceptSuggestion } from '@ezclassify/types';

export function suggestionDepth(row: ConceptSuggestion): number | undefined {
    const depth = 'depth' in row ? row.depth : undefined;
    return typeof depth === 'number' &&
        Number.isSafeInteger(depth) &&
        depth >= 0
        ? depth
        : undefined;
}

const keyOf = (row: { conceptId: string; categoryId: string }) =>
    JSON.stringify([row.conceptId, row.categoryId]);

/** The key a catalog's live offerings are held under: the facts, unordered. */
export function liveKeyOf(live: readonly Assertion[]): string {
    return JSON.stringify(
        live.map((a) => [a.conceptId, a.categoryId, a.value]).sort(),
    );
}

/**
 * The picker catalog shared by text composers and immediate concept pickers.
 * Loading is explicit: constructing, invalidating, and reading it never query
 * the engine. An empty-own-value catalog keeps replacement choices reachable;
 * live offerings add concepts that become available only in the current value.
 */
export class SuggestionCatalog {
    private base: ConceptSuggestion[] = [];
    private offered: ConceptSuggestion[] | null = null;
    private readonly hierarchies = new Set<string>();
    private pending: Promise<void> | null = null;
    private version = 0;
    private liveSequence = 0;
    private livePending: Promise<void> | null = null;
    private liveKey: string | null = '[]';
    private disposed = false;
    private contextKey = '';

    /** The facts {@link offered} was last answered for. */
    private answeredKey: string | null = '[]';

    constructor(
        private readonly suggestions: (
            live?: readonly Assertion[],
        ) => Promise<ConceptSuggestion[]>,
        private readonly changed: () => void,
    ) {}

    /**
     * Steps follow the current answer alone. An empty answer closes a path. A
     * failed request gives no answer and cannot authorize clearing a value.
     */
    currentRows(): readonly ConceptSuggestion[] | null {
        if (this.liveKey === null) return null;
        return this.offered ?? (this.pending ? this.base : null);
    }

    /**
     * The base catalog, with the live answer's word on every row it also holds,
     * then the rows only the live answer has. What a row says, such as what
     * choosing it would also need, depends on the marking it was asked beside.
     * A live hierarchy replaces its category's initial choices as a unit.
     */
    rows(): ConceptSuggestion[] {
        if (this.offered === null) return [...this.base];
        const live = new Map(this.offered.map((row) => [keyOf(row), row]));
        const base = this.base
            .filter((row) => !this.hierarchies.has(row.categoryId))
            .map((row) => live.get(keyOf(row)) ?? row);
        const known = new Set(base.map(keyOf));
        return [
            ...base,
            ...this.offered.filter((row) => !known.has(keyOf(row))),
        ];
    }

    private rememberHierarchies(rows: readonly ConceptSuggestion[]): void {
        for (const row of rows) {
            if (suggestionDepth(row) !== undefined)
                this.hierarchies.add(row.categoryId);
        }
    }

    /** Load the base catalog once, sharing concurrent requests. */
    async load(contextKey = ''): Promise<void> {
        if (this.disposed) return;
        this.useContext(contextKey);
        if (!this.pending) {
            const version = this.version;
            this.pending = (async () => {
                try {
                    const rows = await this.suggestions();
                    if (this.disposed || version !== this.version) return;
                    this.base = rows;
                    this.rememberHierarchies(rows);
                } catch {
                    if (this.disposed || version !== this.version) return;
                    this.base = [];
                    this.pending = null;
                }
                this.changed();
            })();
        }
        await this.pending;
    }

    /**
     * Refresh live offerings explicitly; late results cannot replace newer
     * ones.
     */
    async refresh(live: readonly Assertion[]): Promise<void> {
        if (this.disposed) return;
        const key = liveKeyOf(live);
        if (key === this.liveKey) {
            await this.livePending;
            return;
        }
        this.liveKey = key;
        const sequence = ++this.liveSequence;
        this.livePending = (async () => {
            try {
                const rows = live.length ? await this.suggestions(live) : null;
                if (this.disposed || sequence !== this.liveSequence) return;
                this.offered = rows;
                this.answeredKey = key;
                if (rows) this.rememberHierarchies(rows);
                this.changed();
            } catch {
                if (sequence === this.liveSequence) this.liveKey = null;
            }
        })();
        await this.livePending;
    }

    /** Whether {@link rows} are what is offered beside `live`. */
    answers(live: readonly Assertion[]): boolean {
        return this.answeredKey === liveKeyOf(live);
    }

    /** Invalidate a changed binding without starting an engine request. */
    useContext(contextKey: string): boolean {
        if (contextKey === this.contextKey) return false;
        this.invalidate();
        this.contextKey = contextKey;
        return true;
    }

    /**
     * Invalidate live results after a value change, retaining replacement
     * choices.
     */
    invalidateLive(): void {
        this.liveSequence++;
        this.livePending = null;
        this.liveKey = null;
        this.answeredKey = null;
        this.offered = null;
    }

    /** Forget an old context without starting work for an inactive field. */
    invalidate(): void {
        this.version++;
        this.liveSequence++;
        this.livePending = null;
        this.base = [];
        this.offered = null;
        this.hierarchies.clear();
        this.liveKey = '[]';
        this.answeredKey = '[]';
        this.pending = null;
    }

    /** Prevent in-flight requests from publishing after teardown. */
    dispose(): void {
        this.disposed = true;
        this.invalidate();
    }
}
