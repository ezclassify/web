/**
 * Values a scheme writes as one word, such as a region and a level that share
 * one abbreviation.
 *
 * A format view lists them as `phrases`. While a marking holds exactly the
 * values of one of them, they are attached: the text is one span, the tag field
 * shows one chip, and removing one value removes the others. The remaining
 * values would otherwise be a different, valid marking nobody asked for.
 */
import type {
    Assertion,
    AssertionReference,
    FormatPhrase,
} from '@ezclassify/types';
import { derivedAssertion, takenFromWhole } from './assertion-identity';
import { normalizeSpelling } from './components/composer/composer-ranking';
import { t } from './i18n';

/** The scheme metadata a phrase lookup reads. */
export interface PhraseSource {
    formats?: readonly {
        readonly id: string;
        readonly phrases?: readonly FormatPhrase[];
    }[];
}

/** One phrase of a scheme, gathered from every format that lists it. */
export interface Phrase {
    readonly concepts: readonly AssertionReference[];
    /** How each format writes it, keyed by format id. */
    readonly texts: ReadonlyMap<string, string>;
    readonly name?: string;
    readonly definition?: string;
}

/** The key for a value in its category; one concept can be in several. */
export function referenceKey(
    ref: Pick<AssertionReference, 'categoryId' | 'conceptId'>,
): string {
    return JSON.stringify([ref.categoryId, ref.conceptId]);
}

const phrasesByFormats = new WeakMap<object, readonly Phrase[]>();

/**
 * Every phrase the scheme publishes, the longest first. Attachment belongs to
 * the scheme rather than to one format: a format that lists no phrases still
 * shows and removes these values together.
 */
export function schemePhrases(meta: PhraseSource): readonly Phrase[] {
    const formats = meta.formats;
    if (!formats) return [];
    const cached = phrasesByFormats.get(formats);
    if (cached) return cached;
    const found = new Map<
        string,
        { row: FormatPhrase; texts: Map<string, string> }
    >();
    for (const format of formats) {
        for (const row of format.phrases ?? []) {
            const key = row.concepts.map(referenceKey).sort().join();
            const known = found.get(key);
            if (!known) {
                found.set(key, {
                    row,
                    texts: new Map([[format.id, row.text]]),
                });
                continue;
            }
            if (!known.texts.has(format.id))
                known.texts.set(format.id, row.text);
            // Only some formats may carry the name and definition.
            if (!known.row.name && row.name) known.row = row;
        }
    }
    const phrases = [...found.values()]
        .map(({ row, texts }): Phrase => ({
            concepts: row.concepts,
            texts,
            name: row.name,
            definition: row.definition,
        }))
        .sort((a, b) => b.concepts.length - a.concepts.length);
    phrasesByFormats.set(formats, phrases);
    return phrases;
}

/** Whether a phrase holds this value in this category. */
export function phraseHolds(
    phrase: Phrase,
    ref: Pick<AssertionReference, 'categoryId' | 'conceptId'>,
): boolean {
    return phrase.concepts.some(
        (value) =>
            value.categoryId === ref.categoryId &&
            value.conceptId === ref.conceptId,
    );
}

/**
 * The phrases attached in a marking: it holds all of a phrase's values and no
 * other value in their categories, the test the engine writes the phrase by. No
 * two of them share a value.
 */
export function attachedPhrases(
    assertions: readonly Assertion[],
    meta: PhraseSource,
): Phrase[] {
    const phrases = schemePhrases(meta);
    if (phrases.length === 0) return [];
    const held = new Map<string, Set<string>>();
    for (const assertion of assertions) {
        if (takenFromWhole(assertion)) continue;
        const values = held.get(assertion.categoryId) ?? new Set<string>();
        // A captured value makes the fact more than the phrase's bare concept.
        values.add(JSON.stringify([assertion.conceptId, assertion.value]));
        held.set(assertion.categoryId, values);
    }
    const taken = new Set<string>();
    return phrases.filter((phrase) => {
        const wanted = new Map<string, number>();
        for (const { categoryId } of phrase.concepts)
            wanted.set(categoryId, (wanted.get(categoryId) ?? 0) + 1);
        const attached =
            [...wanted].every(
                ([categoryId, count]) =>
                    !taken.has(categoryId) &&
                    held.get(categoryId)?.size === count,
            ) &&
            phrase.concepts.every(({ categoryId, conceptId }) =>
                held
                    .get(categoryId)!
                    .has(JSON.stringify([conceptId, undefined])),
            );
        if (attached) for (const id of wanted.keys()) taken.add(id);
        return attached;
    });
}

/** The attached phrase that holds a value, if there is one. */
export function attachedPhraseOf(
    assertions: readonly Assertion[],
    ref: Pick<AssertionReference, 'categoryId' | 'conceptId'>,
    meta: PhraseSource,
): Phrase | undefined {
    return attachedPhrases(assertions, meta).find((phrase) =>
        phraseHolds(phrase, ref),
    );
}

/** What a field calls a phrase: its text in the field's format, else its name. */
export function phraseLabel(phrase: Phrase, formatId: string): string {
    return (
        phrase.texts.get(formatId) ??
        phrase.name ??
        [...phrase.texts.values()][0] ??
        ''
    );
}

/**
 * The texts to look for a phrase by in a marking: this format's own first, then
 * the other formats' for one that lists none.
 */
export function phraseTexts(phrase: Phrase, formatId: string): string[] {
    const own = phrase.texts.get(formatId);
    const others = [...phrase.texts.values()].sort(
        (a, b) => b.length - a.length,
    );
    return own === undefined ? others : [own];
}

/**
 * Whether typed text is asking for a phrase: it is one of the phrase's texts,
 * or it begins one, or the phrase's name, with at least the whole first word.
 * Anything shorter lists nothing, so an author who is typing a value of another
 * kind is not shown phrases by accident.
 */
export function phraseMatches(phrase: Phrase, typed: string): boolean {
    const query = normalizeSpelling(typed);
    if (!query) return false;
    const texts = [...phrase.texts.values()].map(normalizeSpelling);
    if (texts.includes(query)) return true;
    // A name may open with its own mark in parentheses, which nobody types.
    const name = normalizeSpelling(phrase.name ?? '').replace(
        /^\([^)]*\)\s*/,
        '',
    );
    const firstWord = query.split(' ')[0];
    return [...texts, name].some(
        (spelling) =>
            spelling.startsWith(query) && spelling.split(' ')[0] === firstWord,
    );
}

/**
 * The phrases typed text asks for, without those that would displace another
 * value the author stated in one of their categories.
 */
export function phrasesTyped(
    typed: string,
    held: readonly Assertion[],
    meta: PhraseSource,
): Phrase[] {
    return schemePhrases(meta).filter(
        (phrase) =>
            phraseMatches(phrase, typed) &&
            !held.some(
                (a) =>
                    !derivedAssertion(a) &&
                    !phraseHolds(phrase, a) &&
                    phrase.concepts.some(
                        (ref) => ref.categoryId === a.categoryId,
                    ),
            ),
    );
}

/** What unticking one value of an attached phrase says it takes. */
export function removalNoteText(text: string): string {
    return t('composer.action.removeAttached').replace('{text}', () => text);
}

/** What emptying one category takes with it. */
export interface ClearedPhrase {
    /** The marking's facts without the rest of the phrase. */
    readonly assertions: Assertion[];
    /** The categories the rest of the phrase was in. */
    readonly categories: string[];
}

/**
 * A control that owns one category stores only that category. When it empties
 * one that held part of an attached phrase, the other values leave as well.
 * Choosing a different value there is a swap, which keeps them.
 *
 * @param held - The marking's facts before the edit
 * @param categoryId - The category the control owns
 * @param next - What the control now holds in that category
 */
export function clearedWithCategory(
    held: readonly Assertion[],
    categoryId: string,
    next: readonly Assertion[],
    meta: PhraseSource | undefined,
): ClearedPhrase {
    const phrase =
        meta &&
        attachedPhrases(held, meta).find(({ concepts }) =>
            concepts.some((value) => value.categoryId === categoryId),
        );
    // A default the engine filled in is not the author's new choice.
    const chosen = next.some(
        (a) =>
            a.categoryId === categoryId &&
            (!derivedAssertion(a) || (phrase && phraseHolds(phrase, a))),
    );
    if (!phrase || chosen) return { assertions: [...held], categories: [] };
    const rest = phrase.concepts.filter(
        (value) => value.categoryId !== categoryId,
    );
    const gone = new Set(rest.map(referenceKey));
    return {
        assertions: held.filter((a) => !gone.has(referenceKey(a))),
        categories: [...new Set(rest.map((value) => value.categoryId))],
    };
}
