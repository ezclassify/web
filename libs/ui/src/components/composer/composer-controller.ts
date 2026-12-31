/**
 * ComposerController: the one headless controller behind every field's picker.
 *
 * TagInput, MarkedInput, MarkedTextArea and MarkingField share one answer to
 * "what does Enter do", "what does blur store" and "what does the list show for
 * this text", so the four cannot drift apart. A field supplies a
 * {@link ComposerPort} (how to read text through its engine binding and how to
 * store a result) and forwards its input's events; everything the user sees and
 * every value that gets stored comes from here.
 *
 * THE MODEL. The draft is what the user typed, held verbatim. On every
 * keystroke the whole draft is read through the engine's tolerant parser, and
 * that reading is the result row: exactly what a commit would store. The list
 * completes the token under the caret; it never commits on its own.
 *
 * THE COMMIT TABLE (enforced by `composer-contract.spec.ts` across all four
 * fields):
 *
 * | Action                                   | Effect                                       |
 * | ---------------------------------------- | -------------------------------------------- |
 * | Enter, Tab, click or tap on a suggestion | replace the caret token with it, re-read the |
 * |                                          | draft, leave no row active                   |
 * | Enter with no active row                 | commit the result                            |
 * | Blur                                     | commit the result, close                     |
 * | Tab with no active row                   | nothing here; focus leaves, so blur commits  |
 * | Enter, Tab, click or tap on Browse       | open that category without editing           |
 * | Escape inside a category                 | return to the category list                  |
 * | Escape in the category list              | close the list, keep the draft               |
 * | Escape with the list closed              | revert the draft to the committed value      |
 *
 * Commit stores the reading only when it accounts for every character typed.
 * Anything else keeps the draft visible, marks it invalid and stores nothing:
 * the raw string is never stored and typed text is never dropped silently.
 *
 * DRAFT SHAPES. A field whose input is the whole marking (MarkingField and the
 * inline editor behind MarkedInput and MarkedTextArea) reads its text alone. A
 * field whose input only adds to a committed set (TagInput's filter beside its
 * chips) reads its text over a base assertion set. Structural edits (remove,
 * replace in a single-choice category, a rule fix) are made on assertions and
 * written back in the draft's own shape: re-rendered text for a whole-marking
 * draft, a new base for an additive one. Either way the fragments the parser
 * could not read are carried along, never dropped.
 */

import type {
    Assertion,
    Change,
    Fix,
    AssertionReference,
    ConceptSuggestion,
    ConceptView,
    ValidationError,
    Warning,
} from '@ezclassify/types';
import { markedLabel, markedSpelling } from '../../concept-marking';
import { liveKeyOf, SuggestionCatalog } from './suggestion-catalog';
import { COMPACT_CHOICE_THRESHOLD } from '../choice-list';
import { requirementHint } from '../choice-options';
import { inferredFact, takenFromWhole } from '../../assertion-identity';
import { t } from '../../i18n';
import { fixAssertions, ruleErrorsFrom } from '../rule-errors';
import {
    caretToken,
    spliceToken,
    type CaretToken,
    type TextRange,
} from './composer-text';
import {
    closestSpelling,
    normalizeSpelling,
    rankOne,
    rankSuggestions,
    reachesAny,
    spellingsOf,
    type RankedSuggestion,
} from './composer-ranking';

/** One span of the draft the parser could not account for. */
export interface ComposerFragment extends TextRange {
    readonly text: string;
}

/** A departure from canonical that the parser read through. */
export interface ComposerCorrection extends TextRange {
    readonly original: string;
    readonly replacement: string;
    readonly reason: string;
}

/**
 * The engine's reading of a draft: the result row, and what a commit stores.
 * Offsets in `unmatched` and `corrections` are relative to the draft text.
 */
export interface ComposerReading {
    readonly assertions: Assertion[];
    /** The marking as written; the draft's own text when the write was refused. */
    readonly rendered: string;
    /** An additive draft's settled facts alone, to show beside unread text. */
    readonly renderedFacts?: string;
    /**
     * Why the engine could not write this marking, when it could not. A refused
     * write is the engine's marker, which never reaches the draft or the
     * field.
     */
    readonly refusal?: readonly string[];
    /** Every character of the draft was accounted for (or the draft is empty). */
    readonly complete: boolean;
    readonly unmatched: readonly ComposerFragment[];
    readonly corrections: readonly ComposerCorrection[];
    readonly valid: boolean;
    readonly errors: readonly ValidationError[];
    readonly warnings: readonly Warning[];
    readonly proposedFixes: readonly Fix[];
    /**
     * Every fix the engine applied to reach this reading: what reading the
     * draft text corrected (case, separator, order, spelling) and what a rule
     * repaired. A commit hands them to the field's status mark with the value.
     */
    readonly appliedFixes: readonly Change[];
    /** The facts the marking holds without writing them. */
    readonly omitted?: readonly AssertionReference[];
}

/**
 * Only the engine can prove the replacement. A rule fix or a local guess must
 * never authorize an automatic edit.
 */
function spellingFix(reading: ComposerReading): Fix | undefined {
    if (
        reading.complete ||
        reading.unmatched.length !== 1 ||
        reading.proposedFixes.length !== 1
    )
        return;
    const [fix] = reading.proposedFixes;
    if (fix.removes.length || !fix.adds.length || !fix.rendered) return;
    const unmatched = reading.errors.find((e) => e.kind === 'unmatched-token');
    if (!unmatched) return;
    // A verified split has no single-word hint. The engine proves the
    // complete replacement, and the field rechecks it before changing text.
    const hint = unmatched.didYouMean;
    if (!hint) return fix.adds.length > 1 ? fix : undefined;
    return fix.adds.length === 1 &&
        hint.length === 1 &&
        hint[0].categoryId === fix.adds[0].categoryId &&
        hint[0].conceptId === fix.adds[0].conceptId
        ? fix
        : undefined;
}

/** What writing an assertion set gave: its text, or why there is none. */
export type ComposerWrite = Pick<ComposerReading, 'rendered' | 'refusal'>;

/** A category as the composer needs it. */
export interface ComposerCategory {
    readonly id: string;
    readonly label: string;
    readonly single: boolean;
    readonly required: boolean;
    /**
     * The label of the scope the category belongs to, for a field that edits
     * several scopes; absent for a field of one.
     */
    readonly scope?: string;
}

/** The committed value a field holds right now. */
export interface ComposerCommitted {
    readonly assertions: readonly Assertion[];
    readonly rendered: string;
}

/**
 * What a field provides. Every engine call goes through here, so the controller
 * never learns whether the engine is in-process or remote.
 */
export interface ComposerPort {
    /**
     * Read `text` as a marking through the tolerant parser. `base`, when the
     * draft is additive, is the assertion set the text adds to.
     */
    read(
        text: string,
        base: readonly Assertion[] | null,
    ): Promise<ComposerReading>;
    /** Render an assertion set in the field's format. */
    render(assertions: readonly Assertion[]): Promise<ComposerReading>;
    /**
     * The text an assertion set is written as in the field's format, as it is:
     * a set that breaks a rule is written with everything in it (no repair), so
     * reading the text back reports the rule. A part read in its whole is
     * written with the values the engine takes from that whole in hand, which a
     * format needs to write a word that stands for them. Without it, a pick is
     * written as `render` gives it.
     */
    write?(assertions: readonly Assertion[]): Promise<ComposerWrite>;
    /**
     * Every concept the field offers, in engine order. Asked once with no
     * `live` assertions, and again for each new draft with them: a scheme can
     * offer a category only once something in the draft calls for it (the teams
     * on a sharing list, say).
     */
    suggestions(live?: readonly Assertion[]): Promise<ConceptSuggestion[]>;
    /**
     * Suggestions for `query` that a conflict with the marking rules out right
     * now. Optional; without it no row is shown as gated.
     */
    gated?(
        query: string,
        live: readonly Assertion[],
    ): Promise<ConceptSuggestion[]>;
    /** The value the field currently stores. */
    committed(): ComposerCommitted;
    /**
     * The user entered the committed value again (the draft was emptied, or one
     * input replaced all of it) and committed the same text. Nothing is stored,
     * but what the field recorded about how its value came about (the fixes
     * behind it) no longer describes it: the field starts that record over.
     * Optional; a field without such a record ignores it.
     */
    reentered?(): void;
    /**
     * A commit stored nothing because the draft is the committed value. A field
     * whose last publish of that value to the page was rejected sends it again
     * here. Optional.
     */
    kept?(): void;
    /** Store a complete reading, or return false if its final write is refused. */
    store(
        reading: ComposerReading,
        commit: ComposerCommit,
    ): Promise<void | false>;
    /** The active format's separators, which bound tokens. */
    separators(): readonly string[];
    /**
     * The separators among them that join a part to the value it is a part of.
     * Optional; without it no word is a part of the one before it.
     */
    partSeparators?(): readonly string[];
    /**
     * The categories this field edits, in its active format's declared order,
     * then scheme order for categories the format omits. Includes only the
     * bound category, if any, and none another surface owns.
     */
    categories(): readonly ComposerCategory[];
    /** Extra spellings a user may type for a concept (scheme aliases). */
    aliases?(conceptId: string): readonly string[];
    /** Add a concept as the user's own choice (single-choice replaces). */
    add(assertions: readonly Assertion[], ref: AssertionReference): Assertion[];
    /**
     * Remove a concept and whatever goes with it: what the scheme says depends
     * on it, and the values the marking writes in one word with it. `held` is
     * what the marking holds, derived facts included, when `assertions` leaves
     * some out.
     */
    remove(
        assertions: readonly Assertion[],
        ref: AssertionReference,
        held?: readonly Assertion[],
    ): Assertion[];
    /**
     * The values `held` writes in one word, each with that word as the field
     * shows it. Optional; without it every value stands alone.
     */
    attached?(held: readonly Assertion[]): readonly AttachedText[];
    /**
     * A short name for a concept id, for change marks and for what an option
     * would also need when the engine does not spell it.
     */
    conceptName?(conceptId: string): string;
    /**
     * The phrases `typed` asks for beside `live` (see attached-phrases.ts).
     * Optional.
     */
    phrases?(
        typed: string,
        live: readonly Assertion[],
    ): readonly PhraseChoice[];
    /**
     * What to say when storing `reading` leaves a category to a default the
     * marking does not write (see filled-defaults.ts). Optional.
     */
    defaultNotes?(reading: ComposerReading): readonly string[];
    /** Reference markings for the concept's name and view values. */
    conceptMarks?(conceptId: string): ConceptView | undefined;
    /**
     * A row for an assertion the catalog does not offer (a concept the engine
     * filled in from a category the surface does not suggest), so every fact in
     * the result shows as a checked row.
     */
    suggestionFor?(assertion: Assertion): ConceptSuggestion | undefined;
}

/** Values one word stands for, and the word. */
export interface AttachedText {
    readonly concepts: readonly AssertionReference[];
    readonly text: string;
}

/** A phrase the typed text names, as a row lists it. */
export interface PhraseChoice extends AttachedText {
    readonly name?: string;
    /** Its name, its definition and the values it stands for. */
    readonly description: string;
}

/** Whether the draft is the whole marking or an addition to a base set. */
export type ComposerDraftShape = 'whole' | 'additive';

/** How an input changed the draft's text, as the view saw it. */
export type ComposerTextEdit = 'paste' | 'replace-all' | 'undo' | 'redo';

/** What an accepted concept row does to the draft. */
export type ComposerRowAction = 'add' | 'remove' | 'replace' | 'confirm';

/**
 * A row in the list. Every navigable row has a stable id. A Browse row opens a
 * large category. Its checked choices stay in the overview, and a search still
 * finds all of its choices.
 */
export type ComposerRow =
    | {
          readonly kind: 'concept';
          readonly id: string;
          readonly suggestion: ConceptSuggestion;
          readonly ranked?: RankedSuggestion;
          /** In the marking the result row shows (aria-selected). */
          readonly checked: boolean;
          readonly inferred: boolean;
          readonly action: ComposerRowAction;
          /** For a replace, the label of the concept it replaces. */
          readonly replaces?: string;
          /** For a remove, the word that goes when the row is one value of it. */
          readonly removes?: string;
          /** A conflict with the marking rules it out; not selectable. */
          readonly gated: boolean;
          readonly gatedReason?: string;
          /**
           * What choosing it would also need, in the engine's words. The row stays
           * selectable; once chosen, what is missing is a validation error with its
           * fix.
           */
          readonly hint?: string;
      }
    | {
          readonly kind: 'correction';
          readonly id: string;
          readonly fragment: ComposerFragment;
          readonly suggestion: ConceptSuggestion;
      }
    | {
          readonly kind: 'fix';
          readonly id: string;
          readonly fix: Fix;
          readonly label: string;
      }
    | {
          readonly kind: 'browse';
          readonly id: string;
          readonly categoryId: string;
          readonly label: string;
          readonly count: number;
      }
    | {
          /** Values the marking writes in one word, chosen together. */
          readonly kind: 'phrase';
          readonly id: string;
          readonly phrase: PhraseChoice;
          /** The draft holds it. */
          readonly checked: boolean;
      }
    | { readonly kind: 'more'; readonly id: string; readonly count: number };

/** A labeled run of rows: a category in browse, or corrections. */
export interface ComposerGroup {
    readonly id: string;
    readonly label: string;
    /** The label of the scope a category's group belongs to, if it names one. */
    readonly scope?: string;
    readonly rows: ComposerRow[];
}

/** A category the result still needs (required) or the rules suggest. */
export interface ComposerNeed {
    readonly categoryId: string;
    readonly label: string;
    readonly kind: 'required' | 'suggested';
}

/** One fact's change between the committed value and the result. */
export interface ComposerChange {
    readonly kind: 'added' | 'removed' | 'reordered';
    readonly label: string;
}

/** Why the last commit stored nothing. */
export interface ComposerProblem {
    readonly fragment: string;
    readonly suggestion?: string;
    /**
     * The scheme rule the draft breaks when every character was read but the
     * reading is still not one complete marking (two values in a single-choice
     * category, say). Its message says more than "not recognized" would.
     */
    readonly rule?: string;
}

/**
 * The message that best explains a draft with no single complete reading: the
 * first engine error, or, when it reports none, that it does not read as one
 * marking.
 */
export function ruleMessageOf(reading: ComposerReading): string {
    return (
        ruleErrorsFrom(reading.errors, []).messages[0] ??
        t('composer.noReading')
    );
}

/** Everything a view renders, recomputed on every change. */
export interface ComposerSnapshot {
    readonly open: boolean;
    readonly text: string;
    readonly caret: number;
    readonly token: CaretToken;
    /** The reading of the current text, or null while none has landed. */
    readonly reading: ComposerReading | null;
    /** True when `reading` belongs to an older text than `text`. */
    readonly stale: boolean;
    /**
     * True while the last check of the text failed and no later check has
     * landed: whatever `reading` shows may not describe `text`. A failure stays
     * until a check of the then-current text answers, so a result for older
     * text never looks like a checked one.
     */
    readonly unverified: boolean;
    /**
     * True after an action the user took (a pick, a fix, a removal, a commit)
     * could not be applied because the runtime call it needed failed. The
     * committed value is unchanged and the draft is kept, so the action can be
     * tried again. Cleared by the next action that lands, the next edit, and
     * once the draft is back at the committed value with the list closed.
     */
    readonly actionFailed: boolean;
    /** True while a request to read the current `text` is in flight. */
    readonly checking: boolean;
    readonly mode: 'ranked' | 'browse';
    readonly groups: ComposerGroup[];
    /** Navigable rows in display order; `activeIndex` indexes this. */
    readonly rows: ComposerRow[];
    /** Gated rows, shown after the list and never navigable. */
    readonly gatedRows: ComposerRow[];
    readonly activeIndex: number;
    readonly needs: ComposerNeed[];
    /**
     * Available categories in declared order, independent of the current
     * filter.
     */
    readonly categories: readonly ComposerCategory[];
    readonly scope: string | null;
    readonly changes: ComposerChange[];
    /** Categories the draft leaves to an unwritten default, one line each. */
    readonly notes: readonly string[];
    readonly invalid: boolean;
    readonly problem: ComposerProblem | null;
    readonly dirty: boolean;
}

/**
 * Outcome of a commit. 'invalid': the draft does not read as a complete
 * marking, so nothing was stored and the draft stays with the reason. 'failed':
 * the draft was complete but the runtime call that stores it failed, so nothing
 * was stored and the draft stays for another try.
 */
export type CommitOutcome = 'stored' | 'unchanged' | 'invalid' | 'failed';

/** Whether a commit outcome ends the edit: the draft is the committed value. */
export function commitSettled(outcome: CommitOutcome): boolean {
    return outcome === 'stored' || outcome === 'unchanged';
}

/** Controller options. */
export interface ComposerOptions {
    readonly port: ComposerPort;
    readonly shape: ComposerDraftShape;
    /** Visible ranked rows before the "more" row. Default 8. */
    readonly cap?: number;
    /** Polite announcements for the field's live region. */
    readonly announce?: (text: string) => void;
    /** An existing mark can require a separate, explicit removal action. */
    readonly emptyCommitProblem?: string;
}

type Listener = (snapshot: ComposerSnapshot, spellingEdit: boolean) => void;

interface RowLookup {
    categories: readonly ComposerCategory[];
    heldByKey: Map<string, Assertion>;
    statedByCategory: Map<string, Assertion>;
    singleCategories: Set<string>;
    labelsByKey: Map<string, string>;
    /** The word a held value is written in with others, by its key. */
    attachedText: Map<string, string>;
}

const EMPTY_TOKEN: CaretToken = { start: 0, end: 0, query: '' };

/** Row ids are DOM ids, so anything outside a safe set is escaped. */
function idPart(value: string): string {
    // Every character outside [A-Za-z0-9-], "_" included, becomes "_<hex>_",
    // so two different values can never produce the same id.
    return value.replace(
        /[^A-Za-z0-9-]/g,
        (c) => `_${c.charCodeAt(0).toString(16)}_`,
    );
}

/**
 * True when an unread fragment is the token still being typed: it overlaps a
 * non-empty caret token. Such a fragment is in progress, not a mistake.
 */
export function isTypingFragment(
    fragment: TextRange,
    token: CaretToken,
): boolean {
    return (
        token.query.length > 0 &&
        fragment.start < token.end &&
        fragment.end > token.start
    );
}

function keyOf(a: { conceptId: string; categoryId: string }): string {
    return `${a.categoryId}\u0000${a.conceptId}`;
}

function factKeyOf(a: Assertion): string {
    return `${keyOf(a)}\u0000${a.value ?? ''}`;
}

/** A completion the engine was asked about; its reading once it is proven. */
interface Completion {
    readonly key: string;
    reading?: ComposerReading;
    rowId?: string;
}

/** A close spelling for a word the parser could not read. */
interface SpellingGuess {
    readonly fragment: ComposerFragment;
    readonly suggestion: ConceptSuggestion;
}

/** Rows a typed token may complete to: choices that begin with what was typed. */
type NamedRow = Extract<ComposerRow, { kind: 'concept' | 'phrase' }>;

/**
 * The one spelling the typed token begins, with every row written that way (a
 * concept can belong to several categories). Null when it begins none, or more
 * than one: a choice that is unavailable now counts, since it may be the one
 * the author means.
 */
function namedBy(
    rows: readonly ComposerRow[],
): { text: string; rows: readonly NamedRow[] } | null {
    const named: NamedRow[] = [];
    let text: string | undefined;
    for (const row of rows) {
        let spelling: string;
        if (row.kind === 'phrase') spelling = row.phrase.text;
        else if (
            row.kind === 'concept' &&
            (row.ranked?.tier === 'exact' || row.ranked?.tier === 'prefix')
        )
            spelling = row.suggestion.label;
        else continue;
        text ??= spelling;
        if (normalizeSpelling(spelling) !== normalizeSpelling(text))
            return null;
        named.push(row);
    }
    return text === undefined ? null : { text, rows: named };
}

/**
 * The row a finished token reads as: the only one whose values are new in
 * `after`, which still holds everything the author had stated `before`.
 */
function completedRow(
    rows: readonly NamedRow[],
    before: ComposerReading,
    after: ComposerReading,
): NamedRow | null {
    const had = new Set(statedAssertions(before.assertions).map(keyOf));
    const has = new Set(statedAssertions(after.assertions).map(keyOf));
    if ([...had].some((key) => !has.has(key))) return null;
    const reads = rows.filter((row) => {
        if (row.kind === 'concept' && row.gated) return false;
        const keys = (
            row.kind === 'phrase' ? row.phrase.concepts : [row.suggestion]
        ).map(keyOf);
        return (
            keys.every((key) => has.has(key)) &&
            keys.some((key) => !had.has(key))
        );
    });
    const phrases = reads.filter((row) => row.kind === 'phrase');
    const one = phrases.length > 0 ? phrases : reads;
    return one.length === 1 ? one[0] : null;
}

/**
 * The text an edit has to carry over because `reading` states nothing for it.
 *
 * Text with several readings and none settled states no fact, and the engine
 * does not list it as unmatched. An edit that carried only the unmatched
 * fragments would drop it without a word.
 *
 * @param text - The text that was read
 */
function unreadText(
    reading: ComposerReading,
    text: string,
): readonly ComposerFragment[] {
    const { complete, unmatched, assertions } = reading;
    if (!complete && (unmatched.length === 0 || assertions.length === 0))
        return [{ start: 0, end: text.length, text }];
    // Pieces with nothing but a separator between them were typed as one run,
    // so they are carried as one, separator included.
    const runs: ComposerFragment[] = [];
    for (const piece of unmatched) {
        const last = runs.at(-1);
        if (last && !/[\p{L}\p{N}]/u.test(text.slice(last.end, piece.start))) {
            runs[runs.length - 1] = {
                start: last.start,
                end: piece.end,
                text: text.slice(last.start, piece.end),
            };
        } else runs.push(piece);
    }
    return runs;
}

/**
 * The assertions a user stated, and the replacements rules wrote for them,
 * without what the engine inferred, filled in by default or took from the whole
 * the marking is a part of. A re-render hands the engine only these, so it
 * derives the rest again instead of pinning a stale inference or writing the
 * whole's list into a part that stood for it.
 */
export function statedAssertions(
    assertions: readonly Assertion[],
): Assertion[] {
    return assertions.filter(
        (a) => !inferredFact(a) && a.source !== 'default' && !takenFromWhole(a),
    );
}

/**
 * Whether a marking is blank: no text, and nothing in it an author stated or
 * stored data supplied. A blank marking is a form nobody has filled in yet, so
 * a field shows no findings on it (see `ComponentBase.refreshParts`), even
 * where the engine would report what it lacks.
 */
export function isBlankMarking(marking: {
    readonly assertions: readonly Assertion[];
    readonly rendered: string;
}): boolean {
    return (
        !marking.rendered.trim() &&
        statedAssertions(marking.assertions).length === 0
    );
}

/**
 * Whether marks that now state `after` replace marks that stated `before`
 * rather than only adding to them: some mark of `before` states something that
 * no mark of `after` still states along with the rest of that mark. This is the
 * rule {@link ComposerCommit.replaces} follows, and the fields apply it to the
 * edits that do not commit through a composer: a tag removed with its ×, a
 * pressed fix, text written straight into a marked field. A field that holds
 * one marking passes one mark on each side. MarkedTextArea passes one per
 * paragraph, so adding, moving or extending a paragraph's mark replaces
 * nothing.
 *
 * @param before - What each mark stated when the field last recorded its fixes
 * @param after - What each mark states now
 * @returns True when something `before` stated is no longer held
 */
export function replacesMarks(
    before: readonly (readonly Assertion[])[],
    after: readonly (readonly Assertion[])[],
): boolean {
    const held = after.map(
        (mark) => new Set(statedAssertions(mark).map(keyOf)),
    );
    // A mark read again unchanged is the common case; only a mark with no
    // exact match needs the containment scan.
    const exact = new Set(held.map(markKey));
    return before.some((mark) => {
        const stated = new Set(statedAssertions(mark).map(keyOf));
        if (stated.size === 0 || exact.has(markKey(stated))) return false;
        return !held.some((keys) => [...stated].every((k) => keys.has(k)));
    });
}

/**
 * {@link replacesMarks} for a field that holds one marking.
 *
 * @param before - What the field stated when it last recorded its fixes
 * @param after - What it states now
 * @returns True when something `before` stated is no longer held
 */
export function replacesStated(
    before: readonly Assertion[],
    after: readonly Assertion[],
): boolean {
    return replacesMarks([before], [after]);
}

function markKey(keys: ReadonlySet<string>): string {
    return [...keys].sort().join('\u0001');
}

/** What a commit does to the value it stores over. */
export interface ComposerCommit {
    /**
     * The stored reading replaces the committed value rather than only adding
     * to it: every whole-marking draft, and an additive draft that drops
     * something the field held (a pasted marking that starts over, a chip
     * removed in the draft). What was said about the replaced value, such as
     * the fixes behind it, no longer describes the field.
     */
    readonly replaces: boolean;
}

/** See the module comment. */
export class ComposerController {
    private readonly port: ComposerPort;
    /** Whether the draft is the whole marking or text added over a base. */
    readonly shape: ComposerDraftShape;
    private readonly announceText: (text: string) => void;
    private readonly emptyCommitProblem?: string;
    private cap: number;

    private _open = false;
    private text = '';
    private caret = 0;
    private base: Assertion[] | null = null;
    /**
     * An additive draft's base was changed by the user (a remove, replace, fix
     * or paste). Until then the base is simply the committed set, and follows
     * it when the field's value changes from outside.
     */
    private baseEdited = false;
    /**
     * The committed text a whole-marking draft was last reset to. Dirty means
     * the user changed the draft since, not that it differs from whatever is
     * committed now: a value that changes from outside under an untouched draft
     * must replace the draft, not be treated as the user's edit.
     */
    private baselineText = '';
    private reading: ComposerReading | null = null;
    /**
     * What the current reading was read from: the text plus the versions of the
     * value it builds on. A reading is only good for the key it was made for.
     * Text alone is not enough: a chip removed, or a value changed from
     * outside, under an unchanged text makes the old reading wrong.
     */
    private readingKey = '';
    /**
     * The key of the read that failed, until a read lands or the draft is
     * thrown away. Only the newest request records one: an older request that
     * fails after a newer one started says nothing about the current text.
     */
    private failedKey: string | null = null;
    /**
     * The request under way: its sequence number and the key of the text it
     * reads. It is the current request only while no newer read, reset or
     * adopted reading bumped {@link readSeq}.
     */
    private inFlight: { seq: number; key: string } | null = null;
    /**
     * The reading came from a structural edit (a rule fix), not from the text,
     * so the draft is dirty even when its text matches the stored rendering:
     * the edit may change what the rendering cannot show.
     */
    private structural = false;
    /**
     * A whole-marking draft was entered again since it was last reset to the
     * committed value: the draft was emptied, or one input replaced all of it.
     * Not a sign of a change (see isDirty, which compares text only); it tells
     * a commit of the same text that the user stated the value anew, so what
     * the field recorded about how the old value came about no longer applies
     * (see ComposerPort.reentered).
     */
    private reentered = false;
    /** An undo took a re-entry back; a redo onto the same text restores it. */
    private undoneReentry = false;
    /**
     * Bumped when an action starts, the text changes, or the draft is reset, so
     * a runtime call that fails after something newer happened says nothing
     * about the draft it returns to.
     */
    private actionSeq = 0;
    /** Bumped whenever the committed value changes. */
    private committedVersion = 0;
    /** Bumped whenever an additive draft's edited base changes. */
    private baseVersion = 0;
    /**
     * Bumped when something a reading depends on besides the draft changed,
     * such as the parts a whole must cover.
     */
    private contextVersion = 0;
    private readSeq = 0;
    /** The commit in flight, so a second commit waits for it. */
    private commitChain: Promise<unknown> = Promise.resolve();
    /** Bumped on every reset to the committed value (a revert, a commit). */
    private resets = 0;
    private pendingRead: Promise<void> | null = null;
    /** Every row the list can offer: the base catalog, then `contextual`. */
    private catalog: ConceptSuggestion[] = [];
    private readonly suggestionCatalog = new SuggestionCatalog(
        (live) => this.port.suggestions(live),
        () => {
            const previous = this.snapshotCache;
            const active = previous?.rows[this.activeIndex];
            this.catalog = this.suggestionCatalog.rows();
            this.reconcileScope();
            // A completion was the only choice among the old rows, so it is
            // decided again among the new ones.
            if (!this.navigated) {
                this.activeIndex = -1;
                this.arm();
            }
            this.emit(
                previous?.mode === 'browse' &&
                    (active?.kind === 'concept' || active?.kind === 'browse')
                    ? active
                    : undefined,
            );
        },
    );
    /**
     * Rows this open has listed beyond the catalog (a concept only the draft
     * held). A removed one stays listed, unchecked, so it can be added back.
     */
    private listed = new Map<string, ConceptSuggestion>();
    private gatedByKey = new Map<string, ConceptSuggestion>();
    private gatedSeq = 0;
    /** Whether every choice the typed text could begin has been answered for. */
    private choicesKnown = false;
    private choicesPending: Promise<void> = Promise.resolve();
    /** Whether the engine offers a phrase beside what a draft states. */
    private phraseOffers = new Map<string, boolean>();
    private activeIndex = -1;
    /** The last completion asked about, and its reading once it is proven. */
    private completion: Completion | null = null;
    private completing: Promise<void> = Promise.resolve();
    /** Whether each close spelling of the current draft holds, once known. */
    private guesses = new Map<
        string,
        { holds?: boolean; readonly proof: Promise<boolean> }
    >();
    /** The user moved the active row; arming must not override it. */
    private navigated = false;
    /** An accept just landed: nothing is armed until the user types again. */
    private disarmed = false;
    /**
     * Just opened and not yet typed in or moved within: the list browses
     * instead of completing whatever word the caret happens to sit after.
     */
    private browsing = false;
    /**
     * Where the space a pick left after its insertion sits, or -1. Cleared by
     * any edit that is not a separator typed straight after it.
     */
    private softSpaceAt = -1;
    private showMore = false;
    private scope: string | null = null;
    private invalid = false;
    private problem: ComposerProblem | null = null;
    /** See {@link ComposerSnapshot.actionFailed}. */
    private actionFailed = false;
    private busy: Promise<unknown> = Promise.resolve();
    private readonly listeners = new Set<Listener>();
    private snapshotCache: ComposerSnapshot | null = null;

    constructor(options: ComposerOptions) {
        this.port = options.port;
        this.shape = options.shape;
        this.cap = options.cap ?? 8;
        this.announceText = options.announce ?? (() => {});
        this.emptyCommitProblem = options.emptyCommitProblem;
        this.resetToCommitted();
    }

    // --- Subscription ------------------------------------------------------

    /** Subscribe to snapshots; returns the unsubscribe. */
    subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** The current snapshot. */
    snapshot(): ComposerSnapshot {
        if (!this.snapshotCache) this.snapshotCache = this.buildSnapshot();
        return this.snapshotCache;
    }

    private emit(
        active?:
            | { kind: 'concept'; suggestion: ConceptSuggestion }
            | { kind: 'browse'; categoryId: string },
        spellingEdit = false,
    ): void {
        this.snapshotCache = null;
        let snap = this.snapshot();
        if (active) {
            this.activeIndex = snap.rows.findIndex((row) =>
                active.kind === 'browse'
                    ? row.kind === 'browse' &&
                      row.categoryId === active.categoryId
                    : row.kind === 'concept' &&
                      keyOf(row.suggestion) === keyOf(active.suggestion),
            );
            snap = { ...snap, activeIndex: this.activeIndex };
            this.snapshotCache = snap;
        }
        for (const listener of this.listeners) listener(snap, spellingEdit);
    }

    /** Emit a list that gained rows, with the same row active. */
    private emitKeepingActive(): void {
        const id = this.activeRow()?.id;
        this.snapshotCache = null;
        if (id !== undefined)
            this.activeIndex = this.buildRows(
                this.currentToken(),
            ).rows.findIndex((row) => row.id === id);
        this.emit();
    }

    // --- Lifecycle ---------------------------------------------------------

    get isOpen(): boolean {
        return this._open;
    }

    /** Set how many ranked rows show before the "more" row. */
    setCap(cap: number): void {
        if (cap === this.cap) return;
        this.cap = cap;
        this.emit();
    }

    /**
     * Open the list: loads the catalog once, reads the draft if needed.
     *
     * @param browse - Start by browsing (an explicit open: a press, ArrowDown,
     *   an editor opening) rather than completing the word the caret happens to
     *   sit after. An open caused by typing passes false: the user is
     *   completing that word.
     */
    async open(browse = true): Promise<void> {
        if (!this._open) {
            this._open = true;
            this.showMore = false;
            this.browsing = browse;
            this.emit();
        }
        await this.loadCatalog();
        // Opening on the paste must not supersede the paste's pending read.
        if (this.inFlight?.key === this.readKey()) await this.pendingRead;
        if (this.readingKey !== this.readKey() || !this.reading) {
            await this.read();
        } else {
            this.arm();
            this.emit();
        }
    }

    /** Close the list. The draft is untouched. */
    close(): void {
        if (!this._open) return;
        this._open = false;
        // A failed action on a draft that is back at the committed value has
        // nothing left to refer to once the list closes. A draft still
        // holding an unstored change keeps it, so the user knows why.
        if (!this.isDirty()) this.actionFailed = false;
        this.listed.clear();
        this.activeIndex = -1;
        this.navigated = false;
        this.scope = null;
        this.showMore = false;
        this.emit();
    }

    /** Discard an editing session without committing its draft. */
    discard(): void {
        this.close();
        this.resetToCommitted();
        this.emit();
    }

    /** Forget the cached catalog, for a field whose scheme or scope changed. */
    invalidateCatalog(): void {
        this.suggestionCatalog.invalidate();
        this.gatedSeq++;
        this.gatedByKey.clear();
        // A new map, so a late answer for the old one is dropped.
        this.phraseOffers = new Map();
        this.catalog = [];
        this.scope = null;
    }

    /**
     * Categories stay reachable when a query or category filter narrows the
     * list.
     */
    private browseCategories(
        declared = this.port.categories(),
    ): ComposerCategory[] {
        const available = new Map<string, string>();
        for (const s of [...this.catalog, ...this.uncatalogued()]) {
            if (s.gated || this.gatedByKey.has(keyOf(s))) continue;
            if (!available.has(s.categoryId))
                available.set(s.categoryId, s.group || s.categoryId);
        }
        const categories: ComposerCategory[] = [];
        for (const c of declared) {
            if (available.delete(c.id)) categories.push(c);
        }
        for (const [id, label] of available) {
            categories.push({ id, label, single: false, required: false });
        }
        return categories;
    }

    private reconcileScope(): void {
        if (
            this.scope &&
            !this.browseCategories().some((c) => c.id === this.scope)
        )
            this.scope = null;
    }

    /**
     * Ask what the field offers with the draft's assertions, when they changed.
     * A category the scheme only offers because of something in the draft lists
     * all of its concepts, not just the ones already in it.
     */
    private async refreshOffered(): Promise<void> {
        await this.suggestionCatalog.refresh(
            statedAssertions(this.liveAssertions()),
        );
    }

    /**
     * The field's committed value changed from outside (a setValue, a favorite,
     * a sibling view): a draft that matched the old value follows it; a dirty
     * draft is left alone.
     */
    syncCommitted(): void {
        this.committedVersion++;
        if (this.isDirty()) {
            // The draft stays, but what it builds on moved: read it again so
            // the result row describes what a commit would now store.
            if (this.reading) void this.read();
            return;
        }
        this.resetToCommitted();
        this.emit();
    }

    /**
     * Something the draft is read against changed, not the draft itself (the
     * parts a whole must cover): read it again so the result row and the fix
     * rows describe what a commit would now meet. Nothing to do while the
     * composer is closed on a clean draft; the next open reads fresh.
     */
    refreshContext(): Promise<void> {
        this.contextVersion++;
        this.invalidateCatalog();
        if (!this._open && !this.isDirty()) return Promise.resolve();
        return this.loadCatalog().then(() => this.read());
    }

    private resetToCommitted(): void {
        this.resets++;
        this.actionSeq++;
        this.structural = false;
        this.reentered = false;
        this.undoneReentry = false;
        this.pasteUndo = undefined;
        this.actionFailed = false;
        // Any read still in flight was for the draft being thrown away.
        this.readSeq++;
        this.pendingRead = null;
        this.committedVersion++;
        const committed = this.port.committed();
        if (this.shape === 'whole') {
            this.text = committed.rendered;
            this.baselineText = committed.rendered;
            this.base = null;
        } else {
            this.text = '';
            this.base = [...committed.assertions];
        }
        this.baseEdited = false;
        this.caret = this.text.length;
        this.reading = null;
        this.readingKey = '';
        this.failedKey = null;
        this.invalid = false;
        this.problem = null;
        this.activeIndex = -1;
        this.navigated = false;
        this.disarmed = false;
        this.showMore = false;
        // Nothing is being typed any more: the list browses the categories,
        // not a search for the last word of the stored marking.
        this.browsing = true;
        // Still open (the phone sheet after a fix or Done-less commit): read
        // the stored value at once, so the result row and the list describe
        // it instead of the draft they replaced.
        if (this._open) void this.read();
    }

    // --- Text --------------------------------------------------------------

    /**
     * The input's text or caret changed. A text change clears any active row
     * the user picked and re-reads the draft; a caret move only re-targets the
     * token.
     *
     * @param edit - How the input changed the text, when the view knows:
     *   'paste' for a whole marking pasted into its field, 'replace-all' for
     *   one input that replaced a selection covering all of the text (typing or
     *   pasting over it, the same text included), 'undo' and 'redo' for the
     *   platform's undo and redo
     * @param preview - Show a verified replacement for typed text until commit
     */
    input(
        text: string,
        caret: number,
        edit?: ComposerTextEdit,
        preview = false,
    ): Promise<void> {
        ({ text, caret } = this.attachSeparator(text, caret));
        const textChanged = text !== this.text;
        const caretMoved = caret !== this.caret;
        if (this.shape === 'whole') {
            const onBaseline = text.trim() === this.baselineText.trim();
            if (
                edit === 'paste' ||
                edit === 'replace-all' ||
                (textChanged && !text.trim())
            ) {
                this.reentered = true;
                this.undoneReentry = false;
            } else if (edit === 'undo' && onBaseline && this.reentered) {
                // An undo that lands back on the committed text took the
                // re-entry back with whatever else it undid; a redo that
                // lands there again puts it back.
                this.reentered = false;
                this.undoneReentry = true;
            } else if (edit === 'redo' && onBaseline && this.undoneReentry) {
                this.reentered = true;
                this.undoneReentry = false;
            } else if (textChanged && edit !== 'undo' && edit !== 'redo') {
                this.undoneReentry = false;
            }
        }
        const undoingCorrection = edit === 'undo' && this.canUndoSpelling();
        if (textChanged) {
            this.actionSeq++;
            this.pasteUndo = undefined;
        }
        const previousQuery =
            !textChanged && caretMoved ? this.currentToken().query : '';
        this.text = text;
        this.caret = caret;
        // Only typing ends browsing: a click or caret move into a finished
        // word is not a request to complete it.
        if (textChanged) this.browsing = false;
        if (!textChanged && edit !== 'paste') {
            if (caretMoved) {
                // A new caret position completes a different token, so the
                // old active row no longer means anything.
                this.activeIndex = -1;
                this.navigated = false;
                this.showMore = false;
                if (this.currentToken().query !== previousQuery)
                    this.refreshGated();
                this.arm();
            }
            this.emit();
            return Promise.resolve();
        }
        this.activeIndex = -1;
        this.navigated = false;
        this.disarmed = false;
        this.showMore = false;
        this.actionFailed = false;
        if (this.invalid) {
            this.invalid = false;
            this.problem = null;
        }
        // The read starts first so the snapshot already says it is in flight.
        const run = this.read(
            edit === 'paste' ? 'paste' : preview ? 'preview' : undefined,
        );
        this.emit(undefined, undoingCorrection);
        return run;
    }

    /**
     * Start the draft over from `text` alone: for an additive draft the base
     * set is dropped, so the text stands for the whole value (a pasted
     * marking). The result row shows what that stores before anything is.
     */
    startOver(text: string): Promise<void> {
        if (this.shape === 'additive') {
            this.base = [];
            this.baseEdited = true;
            this.baseVersion++;
        }
        this.text = '';
        return this.input(text, text.length);
    }

    /** Remove a chosen fact from the draft, carrying every unread fragment. */
    async remove(ref: AssertionReference): Promise<void> {
        await this.settle();
        const seq = this.beginAction();
        const reading =
            this.readingKey === this.readKey() ? this.reading : null;
        if (!reading) {
            // The draft could not be read, so there is nothing to remove the
            // concept from: the removal did not happen, and the user hears so.
            if (this.isUnverified()) this.failAction(seq);
            return;
        }
        const stated = statedAssertions(reading.assertions);
        await this.rewrite(
            this.port.remove(stated, ref, reading.assertions),
            unreadText(reading, this.text),
            seq,
        );
    }

    /**
     * The reading of the draft as it stands now, when it reads completely: what
     * a commit would store. Null while the draft is unread, stale or
     * incomplete, so a caller never mistakes typed text for a marking.
     */
    completeReading(): ComposerReading | null {
        if (!this.reading || this.readingKey !== this.readKey()) return null;
        return this.reading.complete ? this.reading : null;
    }

    /** The current draft text. */
    get draftText(): string {
        return this.text;
    }

    /** Caret offset the view should restore after a controller edit. */
    get draftCaret(): number {
        return this.caret;
    }

    /** The base an additive read builds on: the edited base, or committed. */
    private currentBase(): Assertion[] | null {
        if (this.shape === 'whole') return null;
        return this.baseEdited
            ? (this.base ?? [])
            : [...this.port.committed().assertions];
    }

    /** The key a reading of the draft as it stands now would carry. */
    private readKey(): string {
        const base = this.baseEdited ? `e${this.baseVersion}` : 'c';
        return `${this.committedVersion}\u0000${this.contextVersion}\u0000${base}\u0000${this.text}`;
    }

    private pasteUndo?: { original: string; key: string };

    /** An automatic edit can restore the baseline and still have its own undo. */
    canUndoSpelling(): boolean {
        return this.pasteUndo?.key === this.readKey();
    }

    /** Undo the last automatic edit while its draft is still current. */
    undoSpelling(): boolean {
        if (this.pasteUndo?.key !== this.readKey()) return false;
        const { original } = this.pasteUndo;
        void this.input(original, original.length, 'undo');
        return true;
    }

    private async read(mode?: 'paste' | 'preview'): Promise<void> {
        // Reading the text again replaces a structural edit's reading.
        this.structural = false;
        const text = this.text;
        let key = this.readKey();
        const base = this.currentBase();
        const seq = ++this.readSeq;
        this.inFlight = { seq, key };
        const run = (async () => {
            let reading: ComposerReading;
            let correction: string | undefined;
            try {
                reading = await this.port.read(text, base);
                const fix = mode && spellingFix(reading);
                if (
                    fix &&
                    (await this.correctsInPlace(fix, reading, text, base)) &&
                    seq === this.readSeq &&
                    key === this.readKey()
                ) {
                    // Resolve this exact draft before displaying or storing it.
                    // Another keystroke or a change of context cancels the edit.
                    const next = await this.port.read(fix.rendered, base);
                    if (seq !== this.readSeq || key !== this.readKey()) return;
                    if (
                        next.complete &&
                        next.valid &&
                        next.rendered === fix.rendered &&
                        !next.refusal
                    ) {
                        // A typed draft keeps its text and caret. The result
                        // row and commit both use the verified reading.
                        reading = next;
                        if (mode === 'paste') {
                            this.text = fix.rendered;
                            this.caret = this.text.length;
                            key = this.readKey();
                            this.pasteUndo = { original: text, key };
                            correction = fix.message;
                        }
                    }
                }
            } catch {
                // A transient failure (network, abort) keeps the last reading
                // rather than blanking the result row for one keystroke, and
                // says so: the reading no longer describes the text. A request
                // that was replaced by a newer one says nothing about it.
                if (seq === this.readSeq) {
                    this.inFlight = null;
                    // A reading already made for exactly this text still
                    // describes it: nothing is out of date.
                    if (this.readingKey !== key) {
                        const already = this.isUnverified();
                        this.failedKey = key;
                        this.emit();
                        // Once per failure, not on every keystroke that fails.
                        if (!already)
                            this.announceText(t('composer.unverified'));
                    } else this.emit();
                }
                return;
            }
            if (seq !== this.readSeq) return;
            this.inFlight = null;
            this.reading = reading;
            this.readingKey = key;
            this.failedKey = null;
            this.guesses.clear();
            this.refreshGated();
            this.arm();
            this.emit(undefined, correction !== undefined);
            if (correction) this.announceText(correction);
            else this.announceReading();
            void this.refreshOffered();
        })();
        this.pendingRead = run;
        await run;
        if (this.pendingRead === run) this.pendingRead = null;
    }

    /**
     * An action could not be applied because a runtime call failed: the draft
     * and its reading stay as they were, and the field says so. Said on every
     * failure, so a retry that fails again is heard again. A failure that lands
     * after the draft moved on (an edit, a revert, a newer action) is dropped:
     * it says nothing about the draft now on screen.
     *
     * @param seq - The {@link actionSeq} the action started at
     */
    private failAction(seq: number): void {
        if (seq !== this.actionSeq) return;
        this.actionFailed = true;
        this.emit();
        this.announceText(t('composer.actionFailed'));
    }

    /** Start an action; returns the sequence a failure must still match. */
    private beginAction(): number {
        return ++this.actionSeq;
    }

    /** Whether the last check failed and no reading describes the text. */
    private isUnverified(): boolean {
        return this.failedKey !== null && this.readingKey !== this.readKey();
    }

    /** Wait until the reading belongs to the current text. */
    async settle(): Promise<void> {
        await this.busy;
        await this.settleReads();
        // Only a draft with unread text has any.
        await Promise.all([...this.guesses.values()].map((g) => g.proof));
    }

    /**
     * Wait for reads only. Used from inside an activation, which is itself what
     * `busy` waits on.
     */
    private async settleReads(): Promise<void> {
        while (this.pendingRead) {
            const pending = this.pendingRead;
            await pending;
            if (this.pendingRead === pending) this.pendingRead = null;
        }
        if (this.readingKey !== this.readKey()) await this.read();
    }

    private async loadCatalog(): Promise<void> {
        await this.suggestionCatalog.load();
    }

    private refreshGated(): void {
        const query = this.currentToken().query;
        const gated = this.port.gated;
        const seq = ++this.gatedSeq;
        this.choicesKnown = false;
        const live = this.reading?.assertions ?? [];
        const unavailable = async () => {
            if (!gated || !query) {
                if (this.gatedByKey.size > 0) this.gatedByKey = new Map();
                return;
            }
            const rows = await gated.call(this.port, query, live);
            if (seq !== this.gatedSeq) return;
            const next = new Map<string, ConceptSuggestion>();
            for (const row of rows) if (row.gated) next.set(keyOf(row), row);
            this.gatedByKey = next;
            this.reconcileScope();
            this.emit();
        };
        this.choicesPending = Promise.all([
            unavailable(),
            this.refreshPhrases(query),
        ])
            .then(() => {
                if (seq !== this.gatedSeq) return;
                this.choicesKnown = true;
                this.arm();
                if (this.activeIndex >= 0) this.emit();
            })
            // Not an answer: nothing is completed without knowing the choices.
            .catch(() => {});
    }

    /**
     * Ask whether the engine offers the phrases the typed text names. It offers
     * one value at a time, so a phrase is offered when its last value is,
     * beside the others: a rule can forbid a phrase the scheme still
     * publishes.
     */
    private async refreshPhrases(query: string): Promise<void> {
        const offers = this.phraseOffers;
        for (const phrase of this.phrasesTyped(query)) {
            const key = this.offerKey(phrase);
            if (offers.has(key)) continue;
            offers.set(key, false);
            const last = phrase.concepts[phrase.concepts.length - 1];
            try {
                const rows = await this.port.suggestions(
                    this.besideLast(phrase),
                );
                if (offers !== this.phraseOffers) return;
                if (!rows.some((r) => !r.gated && keyOf(r) === keyOf(last)))
                    continue;
                offers.set(key, true);
                this.emit();
            } catch {
                // Not an answer: the next keystroke may ask again.
                offers.delete(key);
            }
        }
    }

    private phrasesTyped(query: string): readonly PhraseChoice[] {
        if (!query || this.scope) return [];
        return this.port.phrases?.(query, this.liveAssertions()) ?? [];
    }

    /** What the draft states, with every value of the phrase but its last. */
    private besideLast({ concepts }: PhraseChoice): Assertion[] {
        const last = concepts[concepts.length - 1];
        const stated = statedAssertions(this.liveAssertions()).filter(
            (a) => keyOf(a) !== keyOf(last),
        );
        return concepts
            .slice(0, -1)
            .reduce((held, ref) => this.port.add(held, ref), stated);
    }

    private offerKey(phrase: PhraseChoice): string {
        return `${phrase.concepts.map(keyOf).join()}|${liveKeyOf(this.besideLast(phrase))}`;
    }

    /** The rows for phrases the typed text names and the engine offers. */
    private phraseRows(query: string): ComposerRow[] {
        return this.phrasesTyped(query)
            .filter((phrase) => this.phraseOffers.get(this.offerKey(phrase)))
            .map((phrase) => ({
                kind: 'phrase' as const,
                id: `phrase-${phrase.concepts.map(keyOf).join()}`,
                phrase,
                checked: phrase.concepts.every((ref) =>
                    this.liveAssertions().some((a) => keyOf(a) === keyOf(ref)),
                ),
            }));
    }

    // --- Rows --------------------------------------------------------------

    private aliasesOf = (s: ConceptSuggestion): readonly string[] =>
        this.port.aliases?.(s.conceptId) ?? [];

    private currentToken(completing = false): CaretToken {
        if (!this.text) return EMPTY_TOKEN;
        if (this.browsing && !completing) {
            return { start: this.caret, end: this.caret, query: '' };
        }
        const token = caretToken(
            this.text,
            this.caret,
            this.port.separators(),
            (q) =>
                reachesAny(q, this.catalog, this.aliasesOf) ||
                // A phrase is one token, however many words it has: a match on
                // its last word alone would leave the others behind.
                this.phrasesTyped(q).length > 0,
        );
        // Navigation over recognized text inside the draft keeps the full
        // catalog available. Only an unread fragment there needs completion.
        if (
            (this.browsing || this.hasTextAfterCaret()) &&
            !this.tokenUnread(token)
        ) {
            return { start: this.caret, end: this.caret, query: '' };
        }
        return token;
    }

    private conceptRow(
        suggestion: ConceptSuggestion,
        lookup: RowLookup,
        ranked?: RankedSuggestion,
    ): ComposerRow {
        const key = keyOf(suggestion);
        const held = lookup.heldByKey.get(key);
        const inferred = inferredFact(held);
        const checked = !!held;
        let action: ComposerRowAction = 'add';
        let replaces: string | undefined;
        // The token under the caret spells this concept exactly: the row is
        // what the user is typing, not something already chosen, so taking it
        // completes the spelling rather than removing it.
        const typed = ranked?.tier === 'exact' && checked;
        if (checked && !typed) {
            action = inferred ? 'confirm' : 'remove';
        } else if (checked) {
            action = 'add';
        } else if (lookup.singleCategories.has(suggestion.categoryId)) {
            const other = lookup.statedByCategory.get(suggestion.categoryId);
            if (other) {
                action = 'replace';
                replaces =
                    lookup.labelsByKey.get(keyOf(other)) ??
                    this.port.conceptName?.(other.conceptId) ??
                    other.conceptId;
            }
        }
        const gatedRow = this.gatedByKey.get(key);
        const gated = !!(gatedRow ?? suggestion.gated);
        const hint = checked
            ? undefined
            : requirementHint(gatedRow ?? suggestion, (id) =>
                  this.port.conceptMarks?.(id),
              );
        return {
            kind: 'concept',
            id: `c-${idPart(suggestion.categoryId)}-${idPart(suggestion.conceptId)}`,
            suggestion: gatedRow ? { ...suggestion, ...gatedRow } : suggestion,
            ranked,
            checked,
            inferred,
            action,
            replaces,
            removes:
                action === 'remove' ? lookup.attachedText.get(key) : undefined,
            gated,
            gatedReason: gated ? t('composer.unavailable') : undefined,
            hint,
        };
    }

    /** Corrections and rule fixes, offered first while anything is wrong. */
    private correctionRows(token: CaretToken): ComposerRow[] {
        const reading = this.reading;
        if (!reading || this.readingKey !== this.readKey()) return [];
        const rows: ComposerRow[] = [];
        const { fixes } = ruleErrorsFrom(reading.errors, reading.proposedFixes);
        const provenSpelling = spellingFix(reading);
        if (provenSpelling && isTypingFragment(reading.unmatched[0], token))
            return [];
        for (const fragment of provenSpelling ? [] : reading.unmatched) {
            // The token under the caret is still being typed; the list
            // completes it, so it is not a mistake yet.
            if (isTypingFragment(fragment, token)) continue;
            for (const guess of this.guessesFor(fragment)) {
                // Offered once the engine reads it. The list is painted again
                // then.
                if (this._open) void this.proveGuess(guess);
                if (!this.guesses.get(this.guessKey(guess))?.holds) continue;
                rows.push({
                    kind: 'correction',
                    id: `dym-${guess.fragment.start}`,
                    ...guess,
                });
            }
        }
        fixes.forEach(({ fix, label }, i) => {
            rows.push({ kind: 'fix', id: `fix-${i}`, fix, label });
        });
        return rows;
    }

    /**
     * The pieces of an unread fragment worth a "did you mean": the fragment
     * itself when one spelling is close to all of it, otherwise each of its
     * words. The parser often reports two misspelled words as one span.
     */
    private correctable(fragment: ComposerFragment): ComposerFragment[] {
        const whole = fragment.text.trim();
        if (!/\s/.test(whole)) return [fragment];
        if (closestSpelling(whole, this.catalog, this.aliasesOf)) {
            return [fragment];
        }
        const parts: ComposerFragment[] = [];
        const word = /\S+/g;
        for (
            let m = word.exec(fragment.text);
            m;
            m = word.exec(fragment.text)
        ) {
            parts.push({
                start: fragment.start + m.index,
                end: fragment.start + m.index + m[0].length,
                text: m[0],
            });
        }
        return parts;
    }

    /** The close spellings for an unread fragment, none of them proven. */
    private guessesFor(fragment: ComposerFragment): SpellingGuess[] {
        return this.correctable(fragment).flatMap((part) => {
            const close = closestSpelling(
                part.text,
                this.catalog,
                this.aliasesOf,
            );
            return close
                ? [{ fragment: part, suggestion: close.suggestion }]
                : [];
        });
    }

    private guessKey({ fragment, suggestion }: SpellingGuess): string {
        return `${this.readKey()}\u0000${fragment.start}\u0000${keyOf(suggestion)}`;
    }

    /**
     * Ask the engine what the draft reads as with a close spelling in the
     * word's place. A guess it does not bear out is never offered.
     */
    private proveGuess(guess: SpellingGuess): Promise<boolean> {
        const key = this.guessKey(guess);
        const held = this.guesses.get(key);
        if (held) return held.proof;
        const reading = this.reading!;
        const { text } = spliceToken(
            this.text,
            guess.fragment,
            guess.suggestion.label,
            this.port.separators(),
        );
        const proof = this.port
            .read(text.trimEnd(), this.currentBase())
            .then((after) => {
                const holds = this.guessHolds(guess, reading, after, text);
                const known = this.guesses.get(key);
                if (!known) return holds;
                known.holds = holds;
                if (holds) this.emitKeepingActive();
                return holds;
            })
            .catch(() => {
                // Not an answer: the next look at the draft may ask again.
                this.guesses.delete(key);
                return false;
            });
        this.guesses.set(key, { proof });
        return proof;
    }

    /**
     * Whether a corrected word states its value where it was typed, beside
     * everything the draft already stated, and leaves no text unread that was
     * read before. A part still unread under the word, or a word still unread
     * that it is itself a part of, says the guess is the wrong word.
     */
    private guessHolds(
        { fragment, suggestion }: SpellingGuess,
        before: ComposerReading,
        after: ComposerReading,
        text: string,
    ): boolean {
        if (after.refusal) return false;
        const stated = statedAssertions(before.assertions);
        const held = new Set(statedAssertions(after.assertions).map(keyOf));
        const key = keyOf(suggestion);
        // A value the engine supplied for a part below it is not one the
        // author wrote.
        const written = stated.some(
            (a) => keyOf(a) === key && a.source !== 'repair',
        );
        if (written || !held.has(key)) return false;
        if (stated.some((a) => !held.has(keyOf(a)))) return false;
        const at = {
            start: fragment.start,
            end: fragment.start + suggestion.label.length,
        };
        return (
            after.unmatched.every(
                (piece) =>
                    (piece.end <= at.start || piece.start >= at.end) &&
                    before.unmatched.some((was) =>
                        was.text.includes(piece.text.trim()),
                    ),
            ) &&
            !this.joinedToUnread(at, after.unmatched, text) &&
            this.staysInPlace([suggestion], after, before, text, at)
        );
    }

    /**
     * Whether a range is written as a part of an unread word, or has an unread
     * part of its own.
     */
    private joinedToUnread(
        at: TextRange,
        unread: readonly TextRange[],
        text: string,
    ): boolean {
        return (this.port.partSeparators?.() ?? []).some((separator) => {
            const left = at.start - separator.length;
            const right = at.end + separator.length;
            return (
                (text.slice(0, at.start).endsWith(separator) &&
                    unread.some((f) => f.start < left && f.end >= left)) ||
                (text.startsWith(separator, at.end) &&
                    unread.some((f) => f.end > right && f.start <= right))
            );
        });
    }

    /**
     * The token a pick takes the place of. A row found by searching for the
     * token is what it was typed for, and so is a browsed one the token begins.
     * Any other pick is a choice of its own, and what was typed stays. So does
     * a part of a word nobody could read.
     */
    private pickedToken(
        row: Extract<ComposerRow, { kind: 'concept' | 'phrase' }>,
    ): CaretToken {
        const token = this.currentToken(true);
        if (!token.query) return token;
        const unread = this.reading?.unmatched ?? [];
        if (this.joinedToUnread(token, unread, this.text)) return EMPTY_TOKEN;
        if (row.kind === 'phrase' || row.ranked) return token;
        const tier = rankOne(
            token.query,
            row.suggestion,
            this.aliasesOf(row.suggestion),
        )?.tier;
        return this.tokenUnread(token) &&
            (tier === 'exact' || tier === 'prefix')
            ? token
            : EMPTY_TOKEN;
    }

    private buildRows(token: CaretToken): {
        mode: 'ranked' | 'browse';
        groups: ComposerGroup[];
        rows: ComposerRow[];
        gatedRows: ComposerRow[];
        labelsByKey: ReadonlyMap<string, string>;
        categories: readonly ComposerCategory[];
    } {
        const lookup = this.rowLookup();
        const categories = this.browseCategories(lookup.categories);
        const inScope = (s: ConceptSuggestion) =>
            !this.scope || s.categoryId === this.scope;
        const offered = this.correctionRows(token);
        const groups: ComposerGroup[] = [];
        // The ways to fix an engine error, under the same heading the field's
        // error area gives them, then spelling corrections.
        const corrections = offered.filter((r) => r.kind === 'correction');
        const fixes = offered.filter((r) => r.kind === 'fix');
        // The ways to fix an engine error lead: they are what the user most
        // likely wants, and on a phone with the keyboard up the first rows
        // may be all that shows.
        if (fixes.length > 0) {
            groups.push({
                id: 'fixes',
                label: t('fix.heading'),
                rows: fixes,
            });
        }
        if (corrections.length > 0) {
            groups.push({
                id: 'corrections',
                label: t('composer.corrections'),
                rows: corrections,
            });
        }
        const gatedRows: ComposerRow[] = [];
        let mode: 'ranked' | 'browse';
        const search = token.query
            ? this.searchRows(token.query, lookup)
            : null;
        // A search that finds nothing in a draft that reads completely is no
        // miss worth reporting: the word under the caret is simply the last
        // one of a whole marking. The list browses instead.
        const missed =
            search !== null &&
            search.available.length === 0 &&
            search.extra.length === 0 &&
            this.readsCompletely();
        if (search && !missed) {
            mode = 'ranked';
            gatedRows.push(...search.gated);
            const { available, extra } = search;
            const overflow = [...available.slice(this.cap), ...extra];
            const shown = this.showMore
                ? [...available, ...extra]
                : available.slice(0, this.cap);
            const rows = [...shown];
            if (!this.showMore && overflow.length > 0) {
                rows.push({
                    kind: 'more',
                    id: 'more',
                    count: overflow.length,
                });
            }
            groups.push({ id: 'matches', label: '', rows });
        } else {
            mode = 'browse';
            const rank = new Map<string, number>();
            const labels = new Map<string, string>();
            const scopes = new Map<string, string>();
            categories.forEach((c, index) => {
                const id = c.id;
                rank.set(id, index);
                labels.set(id, c.label);
                if (c.scope) scopes.set(id, c.scope);
            });
            const byGroup = new Map<string, ComposerRow[]>();
            const order: string[] = [];
            // One row per concept per category, whichever source offers it.
            const seen = new Set<string>();
            for (const s of [...this.catalog, ...this.uncatalogued()].filter(
                inScope,
            )) {
                if (seen.has(keyOf(s))) continue;
                seen.add(keyOf(s));
                const row = this.conceptRow(s, lookup);
                if (row.kind === 'concept' && row.gated) {
                    gatedRows.push(row);
                    continue;
                }
                if (!byGroup.has(s.categoryId)) {
                    byGroup.set(s.categoryId, []);
                    order.push(s.categoryId);
                    if (!labels.has(s.categoryId))
                        labels.set(s.categoryId, s.group || s.categoryId);
                }
                byGroup.get(s.categoryId)!.push(row);
            }
            // After a separator, omit filled single-choice categories unless the
            // author explicitly browses one to replace its value.
            const filled = this.startsNewPart(token)
                ? this.filledSingleChoice(lookup.singleCategories)
                : new Set<string>();
            order.sort(
                (a, b) =>
                    (rank.get(a) ?? Number.MAX_SAFE_INTEGER) -
                    (rank.get(b) ?? Number.MAX_SAFE_INTEGER),
            );
            for (const id of order) {
                if (filled.has(id) && this.scope !== id) continue;
                const label = labels.get(id)!;
                const choices = byGroup.get(id)!;
                let rows = choices;
                if (!this.scope && choices.length > COMPACT_CHOICE_THRESHOLD) {
                    rows = choices.filter(
                        (r) => r.kind === 'concept' && r.checked,
                    );
                    if (rows.length < choices.length) {
                        rows.unshift({
                            kind: 'browse',
                            id: `browse-${idPart(id)}`,
                            categoryId: id,
                            label,
                            count: choices.length,
                        });
                    }
                }
                groups.push({
                    id: `g-${idPart(id)}`,
                    label,
                    scope: scopes.get(id),
                    rows,
                });
            }
        }
        const rows = groups.flatMap((g) => g.rows);
        return {
            mode,
            groups,
            rows,
            gatedRows,
            labelsByKey: lookup.labelsByKey,
            categories,
        };
    }

    /**
     * A separator typed straight after the space a pick left attaches to the
     * word before it: "CONFIDENTIAL //" reads "CONFIDENTIAL//". The space was
     * only there to let the next word be typed; the user chose a separator
     * instead.
     */
    private attachSeparator(
        text: string,
        caret: number,
    ): { text: string; caret: number } {
        // A caret move alone keeps the space in play.
        if (text === this.text) return { text, caret };
        const at = this.softSpaceAt;
        this.softSpaceAt = -1;
        if (at < 0 || this.text[at] !== ' ') return { text, caret };
        const typed = text.length - this.text.length;
        const inserted = text.slice(at + 1, at + 1 + typed);
        const unchanged =
            typed > 0 &&
            caret === at + 1 + typed &&
            text.slice(0, at + 1) === this.text.slice(0, at + 1) &&
            text.slice(at + 1 + typed) === this.text.slice(at + 1);
        const separator = this.port
            .separators()
            .map((sep) => sep.trim())
            .some((sep) => sep !== '' && inserted.startsWith(sep[0]));
        if (!unchanged || !separator) return { text, caret };
        return {
            text: text.slice(0, at) + text.slice(at + 1),
            caret: caret - 1,
        };
    }

    /** The catalog's rows for a search, split the way the list shows them. */
    private rowLookup(): RowLookup {
        const heldByKey = new Map<string, Assertion>();
        const statedByCategory = new Map<string, Assertion>();
        for (const assertion of this.liveAssertions()) {
            // A value taken from the whole is not held by this marking: its
            // row stays an ordinary one the user may add.
            if (takenFromWhole(assertion)) continue;
            const key = keyOf(assertion);
            if (!heldByKey.has(key)) heldByKey.set(key, assertion);
            if (
                !inferredFact(assertion) &&
                assertion.source !== 'default' &&
                !statedByCategory.has(assertion.categoryId)
            ) {
                statedByCategory.set(assertion.categoryId, assertion);
            }
        }
        const attachedText = new Map<string, string>();
        for (const { concepts, text } of this.port.attached?.(
            this.liveAssertions(),
        ) ?? [])
            for (const ref of concepts) attachedText.set(keyOf(ref), text);
        const categories = this.port.categories();
        const singleCategories = new Set(
            categories
                .filter((category) => category.single)
                .map((category) => category.id),
        );
        const labelsByKey = new Map<string, string>();
        for (const suggestion of this.catalog) {
            const key = keyOf(suggestion);
            if (!labelsByKey.has(key))
                labelsByKey.set(key, this.displayLabel(suggestion));
        }
        return {
            categories,
            heldByKey,
            statedByCategory,
            singleCategories,
            labelsByKey,
            attachedText,
        };
    }

    private searchRows(
        query: string,
        lookup: RowLookup,
    ): {
        available: ComposerRow[];
        extra: ComposerRow[];
        gated: ComposerRow[];
    } {
        const inScope = (s: ConceptSuggestion) =>
            !this.scope || s.categoryId === this.scope;
        const ranked = rankSuggestions(
            query,
            this.catalog.filter(inScope),
            this.aliasesOf,
        );
        // Whole words name a phrase, so it leads the values that only begin so.
        const available: ComposerRow[] = this.phraseRows(query);
        const extra: ComposerRow[] = [];
        const gated: ComposerRow[] = [];
        for (const r of [...ranked.primary, ...ranked.more]) {
            const row = this.conceptRow(r.suggestion, lookup, r);
            if (row.kind === 'concept' && row.gated) gated.push(row);
            else if (r.tier === 'substring') extra.push(row);
            else available.push(row);
        }
        return { available, extra, gated };
    }

    /** The current draft has a current reading, and it reads completely. */
    private readsCompletely(): boolean {
        return (
            !!this.reading &&
            this.readingKey === this.readKey() &&
            this.reading.complete
        );
    }

    /**
     * Whether the caret sits right after a separator with nothing typed yet:
     * the user is starting the next part of the marking.
     */
    private startsNewPart(token: CaretToken): boolean {
        if (token.query || this.hasTextAfterCaret()) return false;
        const before = this.text.slice(0, this.caret).trimEnd();
        return this.port
            .separators()
            .some((sep) => sep.trim() !== '' && before.endsWith(sep.trim()));
    }

    private hasTextAfterCaret(): boolean {
        return this.text.slice(this.caret).trim().length > 0;
    }

    /** Single-choice categories the current reading already holds a value in. */
    private filledSingleChoice(
        singleCategories: ReadonlySet<string>,
    ): Set<string> {
        const live = this.reading?.assertions ?? this.currentBase() ?? [];
        const out = new Set<string>();
        for (const a of live) {
            if (inferredFact(a)) continue;
            if (singleCategories.has(a.categoryId)) out.add(a.categoryId);
        }
        return out;
    }

    /** Facts in the result that the catalog has no row for. */
    private uncatalogued(): ConceptSuggestion[] {
        const reading = this.reading;
        if (!reading || !this.port.suggestionFor) return [];
        const known = new Set(this.catalog.map(keyOf));
        // Only the categories this field edits: a field bound to one
        // category does not list what the engine put in another.
        const edited = new Set(this.port.categories().map((c) => c.id));
        for (const a of this.liveAssertions()) {
            if (takenFromWhole(a)) continue;
            if (known.has(keyOf(a)) || !edited.has(a.categoryId)) continue;
            if (this.listed.has(keyOf(a))) continue;
            const s = this.port.suggestionFor(a);
            if (s) this.listed.set(keyOf(a), s);
        }
        // Listed once, listed for the rest of this open: a concept the user
        // just removed stays where it was, unchecked. One the catalog has
        // since come to offer (asked again for the draft) is its row, not a
        // second one.
        return [...this.listed.values()].filter((s) => !known.has(keyOf(s)));
    }

    /** The resulting draft facts, for checking picker rows. */
    private liveAssertions(): Assertion[] {
        return this.reading?.assertions ?? this.currentBase() ?? [];
    }

    /**
     * Arm the completion of a token the parser cannot read yet, so Tab and
     * Enter finish it. Only one the author has already named: what was typed
     * begins one spelling and no other, and the draft with that spelling in the
     * token's place reads completely, with the choice there. Anything less
     * stays the author's text, and the author may still pick a row.
     *
     * A token that already reads as a concept is finished, so Enter must commit
     * it rather than swap it for a longer neighbor.
     */
    private arm(): void {
        // Nothing is armed behind a closed list: Enter must never accept a row
        // the user cannot see.
        if (!this._open) return;
        if (this.navigated || this.disarmed || this.activeIndex >= 0) return;
        const token = this.currentToken();
        if (!token.query || this.readingKey !== this.readKey()) return;
        if (!this.tokenUnread(token)) return;
        const live = statedAssertions(this.liveAssertions());
        if (!this.choicesKnown || !this.suggestionCatalog.answers(live)) return;
        const { available, gated } = this.searchRows(
            token.query,
            this.rowLookup(),
        );
        const named = namedBy([...available, ...gated]);
        if (!named) return;
        const { text, caret } = spliceToken(
            this.text,
            token,
            named.text,
            this.port.separators(),
        );
        const key = `${this.readKey()}\u0000${text}`;
        if (this.completion?.key !== key) {
            this.proveCompletion(key, text);
            return;
        }
        const { reading } = this.completion;
        if (!reading) return;
        const row = completedRow(named.rows, this.reading!, reading);
        const at = { start: token.start, end: caret };
        if (!row) return;
        const refs =
            row.kind === 'phrase' ? row.phrase.concepts : [row.suggestion];
        if (!this.staysInPlace(refs, reading, this.reading!, this.text, at))
            return;
        this.completion.rowId = row.id;
        this.activeIndex = this.buildRows(token).rows.findIndex(
            (r) => r.id === row.id,
        );
    }

    /**
     * The reading that proved `row` as the completion of the draft on screen:
     * taking the row leaves what it states, and nothing else.
     */
    private provenBy(row: ComposerRow): ComposerReading | undefined {
        const proof = this.completion;
        return proof?.rowId === row.id &&
            proof.key.startsWith(`${this.readKey()}\u0000`)
            ? proof.reading
            : undefined;
    }

    /**
     * Whether a finished token reads where the author typed it. A reader that
     * had to move it, or to change the separator typed before it, found a value
     * of some other place in the marking. Putting a list in order moves only
     * its own values, so a token right after a value of its own category stays.
     * Text elsewhere may still be unread.
     */
    private staysInPlace(
        refs: readonly { categoryId: string }[],
        reading: ComposerReading,
        typedReading: ComposerReading,
        text: string,
        at: TextRange,
    ): boolean {
        const before = text.slice(0, at.start);
        // The word typed before it, without the separator between them.
        const previous = before.replace(/[^\p{L}\p{N}]+$/u, '');
        const between = before.slice(previous.length).trim();
        const touches = ({ start, end }: TextRange) =>
            start <= at.end &&
            (end > previous.length || start >= previous.length);
        const repairs = reading.corrections.filter(touches);
        if (repairs.some((c) => c.reason === 'separator' && c.original.trim()))
            return false;
        const moves = repairs.filter((c) => c.reason === 'order');
        if (moves.length === 0) return true;
        if (!moves.some((c) => c.replacement.includes(between))) return false;
        const typed = normalizeSpelling(previous);
        const stated = new Set(
            statedAssertions(typedReading.assertions).map(keyOf),
        );
        return this.catalog.some(
            (s) =>
                stated.has(keyOf(s)) &&
                refs.some((ref) => ref.categoryId === s.categoryId) &&
                spellingsOf(s, this.aliasesOf(s)).some((spelling) =>
                    typed.endsWith(normalizeSpelling(spelling.text)),
                ),
        );
    }

    /**
     * Whether a proven spelling belongs where the misspelled word was typed.
     * The engine proves the whole marking, wherever that puts the word; a word
     * typed under one value and written as another's is the author's to fix.
     */
    private async correctsInPlace(
        fix: Fix,
        reading: ComposerReading,
        text: string,
        base: readonly Assertion[] | null,
    ): Promise<boolean> {
        const [word] = reading.unmatched;
        await this.loadCatalog();
        const typed = normalizeSpelling(word.text);
        const added = fix.adds
            .map((ref) => this.catalog.find((s) => keyOf(s) === keyOf(ref)))
            .filter((s) => s !== undefined);
        // A run of words without separators starts with one of them.
        const suggestion =
            fix.adds.length === 1
                ? added[0]
                : added.find((s) =>
                      typed.startsWith(normalizeSpelling(s.label)),
                  );
        if (!suggestion) return false;
        // A spelling mends letters. A word more or less than the author typed
        // would drop or invent one.
        const words = (s: string) => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
        if (
            fix.adds.length === 1 &&
            words(word.text) !== words(suggestion.label)
        )
            return false;
        const end = word.start + suggestion.label.length;
        const placed = await this.port.read(
            text.slice(0, word.start) + suggestion.label + text.slice(word.end),
            base,
        );
        return (
            placed.unmatched.length === 0 &&
            this.staysInPlace([suggestion], placed, reading, text, {
                start: word.start,
                end,
            })
        );
    }

    /** Read the draft with its token finished, and arm the row it reads as. */
    private proveCompletion(key: string, text: string): void {
        const proof: Completion = { key };
        this.completion = proof;
        this.completing = this.port
            .read(text.trimEnd(), this.currentBase())
            .then((reading) => {
                if (this.completion !== proof || reading.refusal) return;
                // With other text unread there is no telling where the token
                // stands in the marking.
                if (reading.unmatched.length > 0) return;
                proof.reading = reading;
                this.arm();
                this.emit();
            })
            // Not an answer: the text stays as typed until the next one.
            .catch(() => {
                if (this.completion === proof) this.completion = null;
            });
    }

    private tokenUnread(token: CaretToken): boolean {
        const reading = this.reading;
        if (!reading) return true;
        return reading.unmatched.some((f) => isTypingFragment(f, token));
    }

    // --- Needs and changes --------------------------------------------------

    private defaultNotes(): readonly string[] {
        return this.reading?.complete
            ? (this.port.defaultNotes?.(this.reading) ?? [])
            : [];
    }

    private needs(): ComposerNeed[] {
        const reading = this.reading;
        if (!reading) return [];
        const present = new Set(reading.assertions.map((a) => a.categoryId));
        const flagged = new Set(
            reading.errors.map((error) => error.categoryId),
        );
        const categories = this.port.categories();
        const categoryById = new Map(
            categories.map((category) => [category.id, category]),
        );
        const out: ComposerNeed[] = [];
        const seen = new Set<string>();
        for (const category of categories) {
            if (present.has(category.id)) continue;
            // A required category the engine left empty is a need when the
            // engine also judged the result invalid; the engine is the judge
            // of validity, the scheme's declared `required` names the gap.
            if (
                flagged.has(category.id) ||
                (category.required && !reading.valid)
            ) {
                out.push({
                    categoryId: category.id,
                    label: category.label,
                    kind: 'required',
                });
                seen.add(category.id);
            }
        }
        for (const w of reading.warnings) {
            if (!w.categoryId || seen.has(w.categoryId)) continue;
            if (present.has(w.categoryId)) continue;
            const category = categoryById.get(w.categoryId);
            if (!category) continue;
            out.push({
                categoryId: category.id,
                label: category.label,
                kind: 'suggested',
            });
            seen.add(category.id);
        }
        return out;
    }

    private changes(
        labelsByKey: ReadonlyMap<string, string>,
    ): ComposerChange[] {
        const reading = this.reading;
        if (!reading || !reading.complete) return [];
        const labelOf = (assertion: Assertion) =>
            labelsByKey.get(keyOf(assertion)) ??
            this.port.conceptName?.(assertion.conceptId) ??
            assertion.conceptId;
        const committed = this.port.committed().assertions;
        const before = new Set(committed.map(keyOf));
        const after = new Set(reading.assertions.map(keyOf));
        const out: ComposerChange[] = [];
        for (const a of reading.assertions) {
            if (!before.has(keyOf(a))) {
                out.push({
                    kind: 'added',
                    label: labelOf(a),
                });
            }
        }
        for (const a of committed) {
            if (!after.has(keyOf(a))) {
                out.push({
                    kind: 'removed',
                    label: labelOf(a),
                });
            }
        }
        if (reading.corrections.some((c) => c.reason === 'order')) {
            out.push({ kind: 'reordered', label: '' });
        }
        return out;
    }

    /**
     * True when the user changed the draft since it last matched the committed
     * value.
     */
    isDirty(): boolean {
        if (this.shape === 'whole') {
            if (this.structural) return true;
            return this.text.trim() !== this.baselineText.trim();
        }
        if (this.text.trim().length > 0) return true;
        if (!this.baseEdited) return false;
        const committed = statedAssertions(this.port.committed().assertions);
        const base = statedAssertions(this.base ?? []);
        if (base.length !== committed.length) return true;
        const byKey = new Map(committed.map((one) => [keyOf(one), one]));
        return base.some((one) => {
            const previous = byKey.get(keyOf(one));
            return (
                !previous ||
                one.value !== previous.value ||
                one.source !== previous.source ||
                one.confidence !== previous.confidence
            );
        });
    }

    // --- Snapshot ------------------------------------------------------------

    private buildSnapshot(): ComposerSnapshot {
        const token = this.currentToken();
        const built = this.buildRows(token);
        const activeIndex =
            this.activeIndex < built.rows.length ? this.activeIndex : -1;
        return {
            open: this._open,
            text: this.text,
            caret: this.caret,
            token,
            reading: this.reading,
            stale: this.readingKey !== this.readKey(),
            unverified: this.isUnverified(),
            actionFailed: this.actionFailed,
            checking:
                this.inFlight !== null &&
                this.inFlight.seq === this.readSeq &&
                this.inFlight.key === this.readKey(),
            mode: built.mode,
            groups: built.groups,
            rows: built.rows,
            gatedRows: built.gatedRows,
            activeIndex,
            needs: this.needs(),
            categories: built.categories,
            scope: this.scope,
            changes: this.changes(built.labelsByKey),
            notes: this.defaultNotes(),
            invalid: this.invalid,
            problem: this.problem,
            dirty: this.isDirty(),
        };
    }

    // --- Navigation ----------------------------------------------------------

    /**
     * Move the active row; -1 means none. Stops on the last row going down; one
     * step up from the first row leaves no row active.
     */
    move(delta: number): void {
        const rows = this.snapshot().rows;
        if (rows.length === 0) return;
        let next = this.activeIndex + delta;
        if (next >= rows.length) next = rows.length - 1;
        // A page up stops on the first row; only a single step up from it
        // leaves the list with no active row.
        if (next < 0) next = delta < -1 && this.activeIndex > 0 ? 0 : -1;
        this.activeIndex = next;
        this.navigated = true;
        this.emit();
    }

    /** Make a row active (pointer hover does not; this is for keyboard). */
    setActive(index: number): void {
        this.activeIndex = index;
        this.navigated = true;
        this.emit();
    }

    /**
     * Browse one category or all of them, preserving the draft and stored
     * value.
     */
    scopeTo(categoryId: string | null): void {
        const previous = this.scope;
        this.scope = categoryId;
        this.browsing = true;
        this.showMore = false;
        this.activeIndex = -1;
        this.navigated = false;
        this.emit(
            !categoryId && previous
                ? { kind: 'browse', categoryId: previous }
                : undefined,
        );
        if (categoryId) this.announceReading();
    }

    /** The row the keyboard would act on, if any. */
    activeRow(): ComposerRow | null {
        const snap = this.snapshot();
        return snap.activeIndex >= 0 ? snap.rows[snap.activeIndex] : null;
    }

    // --- The commit table ------------------------------------------------------

    /**
     * Enter: accept the active row, or commit the result when none is active.
     * Waits for the reading of the current text first, so a fast Enter never
     * acts on the previous keystroke's list.
     */
    async enter(): Promise<CommitOutcome | 'accepted'> {
        await this.settle();
        if (this._open) {
            await this.refreshOffered();
            await this.choicesPending;
            await this.completing;
        }
        const row = this._open ? this.activeRow() : null;
        if (row) {
            await this.activate(row);
            return 'accepted';
        }
        return this.commit();
    }

    /**
     * Tab: accept the active row and report true, or report false so focus
     * leaves the field (its blur then commits). Synchronous by design: the
     * caller must decide on the keydown whether to keep focus.
     */
    tab(): boolean {
        const row = this.activeRow();
        if (!row || !this._open) return false;
        if (row.kind === 'concept' && row.gated) return false;
        void this.activate(row);
        return true;
    }

    /**
     * Escape leaves a category before closing the list. A press with the list
     * already closed reverts a dirty or invalid draft to the committed value.
     * Returns false when there was nothing to do, so the key can reach an
     * enclosing dialog.
     */
    escape(): boolean {
        if (this._open) {
            if (this.scope) this.scopeTo(null);
            else this.close();
            return true;
        }
        if (this.isDirty() || this.invalid) {
            this.resetToCommitted();
            this.emit();
            this.announceText(t('a11y.composer.reverted'));
            return true;
        }
        // The same text entered again changes nothing on screen, but Escape
        // still cancels it: a later commit keeps the record of fixes.
        this.reentered = false;
        this.undoneReentry = false;
        return false;
    }

    /** Blur: the same commit as Enter with no active row, then close. */
    async blur(): Promise<CommitOutcome> {
        const outcome = await this.commit();
        this.close();
        return outcome;
    }

    /**
     * Act on a row (keyboard accept, click or tap). A fix row sets the draft to
     * the marking the fix leaves and commits it through the ordinary commit,
     * once the activation has settled (a commit waits for activations).
     */
    activate(row: ComposerRow): Promise<void> {
        const run = this.busy.then(() => this.activateNow(row));
        this.busy = run.catch(() => {});
        return run.then(async (fixed) => {
            if (fixed) await this.commit();
        });
    }

    /** @returns Whether a fix was applied, and so has a marking to commit. */
    private async activateNow(row: ComposerRow): Promise<boolean> {
        switch (row.kind) {
            case 'browse':
                this.scopeTo(row.categoryId);
                return false;
            case 'more':
                this.showMore = true;
                this.activeIndex = -1;
                this.emit();
                return false;
            case 'correction': {
                const next = spliceToken(
                    this.text,
                    row.fragment,
                    row.suggestion.label,
                    this.port.separators(),
                );
                // A correction fixes text elsewhere in the draft; the caret
                // stays where the user was typing, shifted by the edit.
                const caret =
                    this.caret >= row.fragment.end
                        ? this.caret + (next.text.length - this.text.length)
                        : next.caret;
                await this.replaceDraft(next.text, caret);
                this.announceText(
                    t('a11y.composer.corrected')
                        .replace('{from}', row.fragment.text)
                        .replace('{to}', () =>
                            this.displayLabel(row.suggestion),
                        ),
                );
                return false;
            }
            case 'fix':
                return this.applyFix(row);
            case 'concept':
                if (row.gated) return false;
                await this.acceptConcept(row);
                return false;
            case 'phrase':
                await this.acceptPhrase(row);
                return false;
        }
    }

    /**
     * A rule fix is a structural edit, the same one the field's error list
     * makes: the fix's kept and added concepts become the stated marking
     * (fixAssertions), rendered through the port. Its rendering is not read
     * back as typed text, which would state everything the rendering shows
     * (inferred and defaulted concepts included) and carry back committed
     * concepts the rendering cannot show.
     */
    private async applyFix(
        row: Extract<ComposerRow, { kind: 'fix' }>,
    ): Promise<boolean> {
        const assertions = fixAssertions(row.fix);
        const seq = this.beginAction();
        if (this.shape === 'additive') {
            // The fix stands for the whole value: it becomes the chips.
            if (!(await this.rewrite(assertions, [], seq))) return false;
        } else {
            let reading: ComposerReading;
            try {
                reading = await this.port.render(assertions);
            } catch {
                this.failAction(seq);
                return false;
            }
            if (seq !== this.actionSeq) return false;
            if (reading.refusal) {
                this.refuseEdit(reading.refusal);
                return false;
            }
            // The whole value was replaced, not typed: nothing to search.
            this.browsing = true;
            this.adoptReading(reading.rendered, reading);
        }
        this.announceText(row.label);
        return true;
    }

    /**
     * Make `text` the draft with `reading` as its reading, without reading the
     * text again: the reading came from a structural edit, not from text.
     */
    private adoptReading(text: string, reading: ComposerReading): void {
        this.text = text;
        this.caret = text.length;
        this.softSpaceAt = -1;
        this.activeIndex = -1;
        this.navigated = false;
        this.disarmed = true;
        this.showMore = false;
        this.invalid = false;
        this.problem = null;
        this.actionFailed = false;
        // A read still in flight belongs to an older draft.
        this.readSeq++;
        this.reading = reading;
        this.readingKey = this.readKey();
        this.failedKey = null;
        this.structural = true;
        void this.refreshOffered();
        this.refreshGated();
        this.emit();
    }

    private async acceptConcept(
        row: Extract<ComposerRow, { kind: 'concept' }>,
    ): Promise<void> {
        const token = this.pickedToken(row);
        const s = row.suggestion;
        const ref = { conceptId: s.conceptId, categoryId: s.categoryId };
        const proven = this.provenBy(row);
        // A pick is a structural edit, like a fix: the concept is added to
        // (or removed from) what the draft reads as, and the draft becomes
        // that marking as the format writes it, separators and anything the
        // engine infers included. The text is never spliced. The token the pick
        // completes is not part of what the draft reads as.
        const settled = token.query
            ? spliceToken(this.text, token, '', this.port.separators()).text
            : this.text;
        const seq = this.beginAction();
        let baseline: ComposerReading;
        try {
            baseline = await this.port.read(
                settled.trimEnd(),
                this.currentBase(),
            );
        } catch {
            this.failAction(seq);
            return;
        }
        if (seq !== this.actionSeq) return;
        // Apply the edit to the value the engine returned.
        const stated = statedAssertions(baseline.assertions);
        const next = proven
            ? statedAssertions(proven.assertions)
            : row.action === 'remove'
              ? this.port.remove(stated, ref, baseline.assertions)
              : this.port.add(stated, ref);
        // Text the draft could not read stays, after the marking.
        const unread = proven ? [] : unreadText(baseline, settled);
        if (!(await this.rewrite(next, unread, seq))) return;
        const said =
            row.action === 'remove'
                ? t('a11y.suggestionRemoved').replace(
                      '{label}',
                      () => row.removes ?? this.displayLabel(s),
                  )
                : row.action === 'replace'
                  ? t('a11y.composer.replaced')
                        .replace('{label}', () => this.displayLabel(s))
                        .replace('{old}', row.replaces ?? '')
                  : t(
                        row.action === 'confirm'
                            ? 'a11y.composer.confirmed'
                            : 'a11y.suggestionAdded',
                    ).replace('{label}', () => this.displayLabel(s));
        this.announceText(
            [said, ...this.defaultNotes()].join(t('a11y.sentenceSeparator')),
        );
    }

    /** Put a phrase's values in the draft, in place of the text that named it. */
    private async acceptPhrase(
        row: Extract<ComposerRow, { kind: 'phrase' }>,
    ): Promise<void> {
        const { phrase } = row;
        const proven = this.provenBy(row);
        const token = this.pickedToken(row);
        const rest = token.query
            ? spliceToken(this.text, token, '', this.port.separators()).text
            : this.text;
        const seq = this.beginAction();
        let baseline: ComposerReading;
        try {
            baseline = await this.port.read(rest.trimEnd(), this.currentBase());
        } catch {
            this.failAction(seq);
            return;
        }
        if (seq !== this.actionSeq) return;
        const next = proven
            ? statedAssertions(proven.assertions)
            : phrase.concepts.reduce(
                  (held, ref) => this.port.add(held, ref),
                  statedAssertions(baseline.assertions),
              );
        const unread = proven ? [] : unreadText(baseline, rest);
        if (!(await this.rewrite(next, unread, seq))) return;
        this.announceText(
            t('a11y.suggestionAdded').replace('{label}', () => phrase.text),
        );
    }

    /**
     * Write an assertion set back into the draft in the draft's own shape,
     * carrying every fragment the parser could not read.
     *
     * @param seq - The {@link actionSeq} of the action doing the rewrite
     * @returns False when the draft stands as it was: the set could not be
     *   written, or the draft moved on while it was
     */
    private async rewrite(
        assertions: Assertion[],
        leftovers: readonly ComposerFragment[],
        seq: number,
    ): Promise<boolean> {
        const carried = leftovers.map((f) => f.text.trim()).filter(Boolean);
        if (this.shape === 'additive') {
            const text = carried.join(' ');
            if (
                !(await this.carriesUnread(
                    text,
                    assertions,
                    assertions,
                    carried,
                    seq,
                ))
            )
                return false;
            // The draft was rewritten, not typed: the list browses rather
            // than search for the last word of the marking.
            this.browsing = true;
            this.base = assertions;
            this.baseEdited = true;
            this.baseVersion++;
            await this.replaceDraft(text, text.length);
            return true;
        }
        // The draft states what the user stated, written as the format
        // writes it: not what the engine infers from it (the default team a sharing
        // list starts with, say), which the reading shows under "Saves as"
        // and which re-reading would pin as stated, and not a repair of a
        // rule the set breaks, which the reading reports instead.
        let written: ComposerWrite;
        try {
            written = this.port.write
                ? await this.port.write(assertions)
                : await this.port.render(assertions);
        } catch {
            this.failAction(seq);
            return false;
        }
        if (seq !== this.actionSeq) return false;
        if (written.refusal) {
            this.refuseEdit(written.refusal);
            return false;
        }
        // Exactly the marking, then anything unread: no trailing separator
        // or space. Typing goes on from there as it would anywhere.
        const text = [written.rendered, ...carried].filter(Boolean).join(' ');
        if (!(await this.carriesUnread(text, null, assertions, carried, seq)))
            return false;
        this.browsing = true;
        await this.replaceDraft(text, text.length);
        return true;
    }

    /**
     * Whether text the parser could not read is still unread where a rewrite
     * puts it. A piece read as a value in its new place would state something
     * the author did not, so the draft stays as it was and names the piece.
     */
    private async carriesUnread(
        text: string,
        base: Assertion[] | null,
        assertions: readonly Assertion[],
        carried: readonly string[],
        seq: number,
    ): Promise<boolean> {
        if (carried.length === 0) return true;
        let moved: ComposerReading;
        try {
            moved = await this.port.read(text, base);
        } catch {
            this.failAction(seq);
            return false;
        }
        if (seq !== this.actionSeq) return false;
        const known = new Set(assertions.map(factKeyOf));
        const invented = statedAssertions(moved.assertions).some(
            (a) => !known.has(factKeyOf(a)),
        );
        if (!invented) return true;
        this.refuseEdit([
            t('composer.unreadFirst').replace('{text}', () =>
                carried.join(' '),
            ),
        ]);
        return false;
    }

    /**
     * A pick or a fix the engine cannot write: the draft stays as it was and
     * says why, the way a commit that stores nothing does.
     */
    private refuseEdit(refusal: readonly string[]): void {
        this.invalid = true;
        this.problem = {
            fragment: this.text.trim(),
            rule: refusal.join(' '),
        };
        this.emit();
        this.announceText(
            t('a11y.composer.notSaved').replace(
                '{problem}',
                this.problemText(this.problem),
            ),
        );
    }

    private async replaceDraft(text: string, caret: number): Promise<void> {
        this.text = text;
        this.caret = caret;
        // The space a pick leaves after what it inserted, so the next word
        // can be typed straight away (see attachSeparator).
        this.softSpaceAt =
            caret > 0 && text[caret - 1] === ' ' ? caret - 1 : -1;
        this.activeIndex = -1;
        this.navigated = false;
        this.disarmed = true;
        this.showMore = false;
        this.invalid = false;
        this.problem = null;
        this.actionFailed = false;
        const run = this.read();
        this.emit();
        await run;
    }

    /**
     * The one commit function. Stores the reading when it accounts for the
     * whole draft; otherwise keeps the draft, marks it invalid and stores
     * nothing.
     */
    commit(): Promise<CommitOutcome> {
        // One commit at a time. A second (the blur timer and an outside press
        // can both ask) runs after the first and finds nothing left to store,
        // instead of storing the same reading twice.
        const run = this.commitChain.then(() => this.commitNow());
        this.commitChain = run.catch(() => {});
        return run;
    }

    private async commitNow(): Promise<CommitOutcome> {
        await this.settle();
        if (!this.isDirty()) {
            this.pasteUndo = undefined;
            // The user typed or pasted the committed value over itself: the
            // same text, stated anew. Nothing is stored; the field starts its
            // record of how the value came about over.
            if (this.reentered) {
                this.reentered = false;
                this.port.reentered?.();
            }
            this.port.kept?.();
            // Nothing to store, but the text may still differ from what is
            // stored by its spacing (a pick leaves a separator after the
            // concept it added). The field's text after a commit is the stored
            // marking's rendering and nothing else.
            const settled = this.shape === 'whole' ? this.baselineText : '';
            if (this.text !== settled) {
                this.resetToCommitted();
                this.emit();
            } else if (this.invalid || this.actionFailed) {
                this.invalid = false;
                this.problem = null;
                this.actionFailed = false;
                this.emit();
            }
            return 'unchanged';
        }
        // A read that failed leaves the reading of an older draft in place.
        // Storing it would drop what was typed since, so nothing is stored.
        const current = this.readingKey === this.readKey();
        const reading = current ? this.reading : null;
        const seq = this.actionSeq;
        const emptyProblem =
            this.emptyCommitProblem &&
            (!this.text.trim() ||
                (reading?.complete && !reading.rendered.trim()))
                ? { fragment: '', rule: this.emptyCommitProblem }
                : null;
        if (emptyProblem || !reading || !reading.complete) {
            const problem =
                emptyProblem ??
                (current
                    ? await this.describeProblem(reading)
                    : {
                          fragment: this.text.trim(),
                          rule: t('composer.unverified'),
                      });
            // Typed on or reverted meanwhile: the problem is not this draft's.
            return seq === this.actionSeq
                ? this.refuseCommit(problem)
                : 'invalid';
        }
        const stored = this.text;
        const resets = this.resets;
        const action = this.beginAction();
        let result: void | false;
        try {
            result = await this.port.store(reading, {
                replaces: this.replacesCommitted(),
            });
        } catch {
            // Nothing was stored. A draft the user reverted during the store
            // is the committed value again; any other stays, with the reason,
            // so the user can try again.
            if (this.resets !== resets) return 'unchanged';
            this.failAction(action);
            return 'failed';
        }
        if (result === false)
            return this.refuseCommit({
                fragment: this.text.trim(),
                rule: t('composer.readFailed'),
            });
        if (this.text === stored || this.resets !== resets) {
            // Nothing typed during the store, or the user reverted during it:
            // either way the draft becomes the value just stored.
            this.resetToCommitted();
        } else {
            // The user kept typing while the store ran. What was stored is now
            // the committed value; the newer text stays as the draft over it.
            this.committedVersion++;
            const committed = this.port.committed();
            if (this.shape === 'whole') {
                this.baselineText = committed.rendered;
            } else {
                this.base = [...committed.assertions];
                this.baseEdited = false;
            }
            this.invalid = false;
            this.problem = null;
            void this.read();
        }
        this.emit();
        const rendered = this.port.committed().rendered;
        this.announceText(
            reading.refusal
                ? t('a11y.composer.notSaved').replace(
                      '{problem}',
                      reading.refusal.join(' '),
                  )
                : rendered
                  ? t('a11y.composer.set').replace('{rendered}', rendered)
                  : t('a11y.composer.cleared'),
        );
        return 'stored';
    }

    /**
     * Whether storing the draft replaces the committed value (see
     * ComposerCommit): always for a whole marking; for an additive draft, when
     * its base no longer holds everything the field stores.
     */
    private replacesCommitted(): boolean {
        if (this.shape === 'whole') return true;
        if (!this.baseEdited) return false;
        return replacesStated(
            this.port.committed().assertions,
            this.base ?? [],
        );
    }

    private async describeProblem(
        reading: ComposerReading | null,
    ): Promise<ComposerProblem> {
        const first = reading?.unmatched.find((f) => f.text.trim());
        const fragment = first?.text.trim() ?? this.text.trim();
        if (!first)
            return reading
                ? { fragment, rule: ruleMessageOf(reading) }
                : { fragment };
        // The first piece with a spelling that holds names the suggestion.
        for (const guess of this.guessesFor(first)) {
            if (await this.proveGuess(guess))
                return {
                    fragment,
                    suggestion: this.displayLabel(guess.suggestion),
                };
        }
        return { fragment };
    }

    /** Human text for a problem, shared by the note and the announcement. */
    private refuseCommit(problem: ComposerProblem): 'invalid' {
        this.invalid = true;
        this.problem = problem;
        this.emit();
        this.announceText(
            t('a11y.composer.notSaved').replace(
                '{problem}',
                this.problemText(problem),
            ),
        );
        return 'invalid';
    }

    /** Keep annotations on labels separate from draft insertion text. */
    displayLabel(suggestion: ConceptSuggestion, alternative?: string): string {
        const concept = this.port.conceptMarks?.(suggestion.conceptId);
        return alternative !== undefined && alternative === suggestion.name
            ? markedLabel(concept, alternative)
            : markedSpelling(concept, alternative ?? suggestion.label);
    }

    problemText(problem: ComposerProblem): string {
        if (problem.rule) return problem.rule;
        const base = t('composer.notRecognized').replace(
            '{text}',
            problem.fragment,
        );
        return problem.suggestion
            ? `${base} ${t('composer.didYouMean').replace('{label}', problem.suggestion)}`
            : base;
    }

    private announceTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * While the list is open, say how many rows match and what the draft reads
     * as. Debounced so typing produces one announcement per pause, not one per
     * keystroke.
     */
    private announceReading(): void {
        if (!this._open) return;
        if (this.announceTimer) clearTimeout(this.announceTimer);
        this.announceTimer = setTimeout(() => {
            this.announceTimer = null;
            if (!this._open) return;
            const snap = this.snapshot();
            const count = snap.rows.filter(
                (r) =>
                    r.kind === 'concept' ||
                    r.kind === 'phrase' ||
                    r.kind === 'browse',
            ).length;
            const parts = [
                count === 1
                    ? t('a11y.composer.countOne')
                    : t('a11y.composer.count').replace(
                          '{count}',
                          String(count),
                      ),
            ];
            const reading = snap.reading;
            if (reading?.refusal) {
                parts.push(...reading.refusal);
            } else if (reading && reading.complete && reading.rendered) {
                parts.push(
                    t('a11y.composer.savesAs').replace(
                        '{rendered}',
                        reading.rendered,
                    ),
                );
            } else if (reading && reading.unmatched.length > 0) {
                const token = snap.token;
                const flagged = reading.unmatched.find(
                    (f) => !isTypingFragment(f, token),
                );
                if (flagged) {
                    parts.push(
                        t('composer.notRecognized').replace(
                            '{text}',
                            flagged.text.trim(),
                        ),
                    );
                }
            }
            this.announceText(parts.join(t('a11y.sentenceSeparator')));
        }, 350);
    }

    /** Stop timers; the field is going away. */
    dispose(): void {
        this.suggestionCatalog.dispose();
        if (this.announceTimer) clearTimeout(this.announceTimer);
        this.announceTimer = null;
        this.listeners.clear();
        this.readSeq++;
        this.gatedSeq++;
    }
}
