/**
 * Chip rendering pipeline for TagInput.
 *
 * One pill per value of the marking. The chips go in the order the field's
 * output writes their categories (`categoryOrder` from the scheme metadata),
 * and within a category in the order the engine returned them.
 *
 * A chip's style says who stated the fact. A solid chip is the author's; a fact
 * the engine derived (a default, an inference, a value taken from the whole) is
 * dashed and has no remove button, because removing it would only have the
 * engine derive it again. A fact the marking holds but does not write is drawn
 * faded. For a derived one, such as a member collapsed into its group's written
 * name or a default no output prints, the chip says why in its tooltip and its
 * accessible name: "Included by" the value it is written under, or that it is a
 * default the marking does not write. Which facts the marking writes, and why
 * one is left out, come from the engine's render assessments (see
 * written-facts.ts), never from concept ids. Text the engine could not read
 * follows the chips as flagged pills of its own.
 *
 * Values the marking writes in one word (see attached-phrases.ts) are one chip
 * with that word, where the first of them would stand, and leave together.
 */

import { markedLabel } from '../concept-marking';
import type {
    Assertion,
    AssertionReference,
    SchemePublicView,
} from '@ezclassify/types';
import { resolveMarkingColor } from '../color-resolver';
import { t } from '../i18n';
import type { UnwrittenFact } from '../written-facts';
import {
    getPublicFormatLayout,
    type FormatLayoutSource,
} from '../format-layout';
import {
    createTag,
    createUnreadTag,
    reconcileChildren,
} from './component-utils';
import { derivedAssertion } from '../assertion-identity';
import {
    attachedPhrases,
    phraseHolds,
    phraseLabel,
    type Phrase,
    type PhraseSource,
} from '../attached-phrases';

/** State and callbacks the chip rendering pipeline needs. */
export interface TagChipRenderContext {
    scheme: SchemePublicView;
    /** Scheme metadata carrying the projected render-format layouts. */
    schemeMeta: FormatLayoutSource;
    assertions: Assertion[];
    formatId: string;
    inputWrap: HTMLDivElement;
    filterInput: HTMLInputElement;
    getCategoryColor: (categoryId: string) => string;
    getCategoryTextColor: (categoryId: string) => string;
    categoryHueOffset?: (categoryId: string) => number | undefined;
    /**
     * Category that drives the scheme-default display color
     * (`render.color_from`). When set, a chip whose concept carries a mandated
     * color tints its accent with that color instead of the generic palette.
     */
    colorFrom?: string;
    /** When false, chips are not category-colored. Defaults to true. */
    colorCoding?: boolean;
    /**
     * Facts the rendered marking leaves out (its render assessment's
     * `omitted`).
     */
    unprinted?: readonly AssertionReference[];
    /**
     * Why the marking leaves out a fact it holds, by the engine's render
     * assessments (see written-facts.ts); undefined for a fact it writes. Every
     * fact is written when omitted.
     */
    unwritten?: (
        ref: Pick<AssertionReference, 'categoryId' | 'conceptId'>,
    ) => UnwrittenFact | undefined;
    /** What to say about a default the author's last edit left behind. */
    filledDefault?: (
        conceptId: string,
        categoryId: string,
    ) => string | undefined;
    /**
     * The order chips' categories go in, the order the field's output writes
     * them in. A category not named goes after those named; within a category
     * the chips keep the engine's order.
     */
    categoryOrder?: readonly string[];
    /** Author text the engine could not read, one entry per fragment. */
    unread?: readonly string[];
    onRemoveAssertion: (conceptId: string, categoryId: string) => void;
    onReprocess: () => void;
    onChipClick: (el: HTMLElement, index: number) => void;
    onChipKeydown: (e: KeyboardEvent, el: HTMLSpanElement) => void;
    onChipBlur: (el: HTMLElement) => void;
    /**
     * Called after a chip element is created, so the caller can attach its
     * concept dwell tooltip.
     */
    onChipCreated?: (
        el: HTMLElement,
        conceptId: string,
        categoryId: string,
        reason?: string,
        phrase?: Phrase,
    ) => void;
}

/** What one chip stands for: a value, or the values of a phrase. */
interface Chip {
    /** The value that identifies the chip to its keys and its ×. */
    readonly fact: Assertion;
    readonly facts: readonly Assertion[];
    readonly phrase?: Phrase;
}

/** One chip per value, except that a phrase's values share one. */
function chipsOf(assertions: readonly Assertion[], meta: PhraseSource): Chip[] {
    const attached = attachedPhrases(assertions, meta);
    const drawn = new Set<Phrase>();
    return assertions.flatMap((fact): Chip[] => {
        const phrase = attached.find((one) => phraseHolds(one, fact));
        if (!phrase) return [{ fact, facts: [fact] }];
        if (drawn.has(phrase)) return [];
        drawn.add(phrase);
        const facts = assertions.filter((a) => phraseHolds(phrase, a));
        return [
            {
                // A stated value, so that the keys see a chip they can remove.
                fact: facts.find((a) => !derivedAssertion(a)) ?? fact,
                facts,
                phrase,
            },
        ];
    });
}

/** What a screen reader calls a phrase's chip: its name, and its text once. */
function phraseName({ name }: Phrase, text: string): string {
    if (!name || name.toUpperCase().includes(text.toUpperCase()))
        return name ?? text;
    return t('aria.writtenAs')
        .replace('{name}', () => name)
        .replace('{text}', () => text);
}

/**
 * Build and reconcile chip elements inside the input wrap. Returns the ordered
 * list of tag elements.
 */
export function renderTagChips(ctx: TagChipRenderContext): HTMLElement[] {
    const { scheme, inputWrap, filterInput } = ctx;
    const rank = new Map(
        (ctx.categoryOrder ?? []).map((categoryId, i) => [categoryId, i]),
    );
    const last = rank.size;
    // A stable sort: within a category the engine's order stands, so a
    // collapsed member follows the group it is written under.
    const assertions = ctx.assertions
        .map((assertion, at) => ({ assertion, at }))
        .sort(
            (a, b) =>
                (rank.get(a.assertion.categoryId) ?? last) -
                    (rank.get(b.assertion.categoryId) ?? last) || a.at - b.at,
        )
        .map(({ assertion }) => assertion);

    if (!scheme.concepts || scheme.concepts.length === 0) {
        while (inputWrap.firstChild && inputWrap.firstChild !== filterInput) {
            inputWrap.removeChild(inputWrap.firstChild);
        }
        if (!inputWrap.contains(filterInput))
            inputWrap.appendChild(filterInput);
        return [];
    }

    const categoryNames = new Map(
        ctx.scheme.categories.map((category) => [category.id, category.label]),
    );
    const conceptMap = new Map(scheme.concepts.map((c) => [c.id, c]));
    const layout = getPublicFormatLayout(ctx.schemeMeta, ctx.formatId);
    const fmt = layout.format;
    // A value as this field writes it: the active format's concept view,
    // without the marking's separators or wrappers.
    const writtenLabel = (conceptId: string) => {
        const concept = conceptMap.get(conceptId);
        return markedLabel(
            concept,
            concept?.views?.[fmt.view ?? 'default'] ??
                concept?.views?.['default'] ??
                concept?.name ??
                conceptId,
            'viewsMarking',
        );
    };
    // Why the marking holds a derived fact it does not write, or undefined
    // for a fact the author stated or the marking writes.
    const unwrittenReason = (a: Assertion): string | undefined => {
        if (!derivedAssertion(a)) return undefined;
        const why = ctx.unwritten?.(a);
        if (!why) return undefined;
        if (why.into)
            return markedLabel(
                conceptMap.get(why.into.conceptId),
                t('flow.includedBy').replace('{choice}', () =>
                    writtenLabel(why.into!.conceptId),
                ),
                'membersMarking',
            );
        if (a.source === 'default') {
            const category = scheme.categories.find(
                (c) => c.id === a.categoryId,
            );
            const unwritten = t('tag.defaultUnwritten').replace(
                '{category}',
                () => category?.label ?? a.categoryId,
            );
            const filled = ctx.filledDefault?.(a.conceptId, a.categoryId);
            return filled
                ? [filled, unwritten].join(t('a11y.sentenceSeparator'))
                : unwritten;
        }
        return t('tag.unwritten');
    };

    const unprinted = new Set(
        (ctx.unprinted ?? []).map(
            (ref) => `${ref.categoryId}::${ref.conceptId}`,
        ),
    );
    const isUnprinted = (a: Assertion) =>
        unprinted.has(`${a.categoryId}::${a.conceptId}`);
    // Text nobody could read rides between the chips and the filter, rebuilt
    // on every render: it has no assertion identity to reconcile by.
    for (const stale of inputWrap.querySelectorAll(
        ':scope > .proto-tag--unread',
    ))
        stale.remove();
    const unreadEls = (ctx.unread ?? []).map((text) => createUnreadTag(text));
    // In place ahead of the filter, so the chips reconcile in front of them.
    if (inputWrap.contains(filterInput))
        for (const el of unreadEls) inputWrap.insertBefore(el, filterInput);

    const tagElsList: HTMLElement[] = [];
    const newEls = reconcileChildren<Chip>(
        inputWrap,
        chipsOf(assertions, ctx.schemeMeta),
        // The style is part of the key: a chip whose authorship or print
        // state changed is drawn again, not reused.
        ({ fact: a, facts, phrase }) =>
            `${ctx.formatId}::${facts
                .map((one) => `${one.conceptId}::${one.categoryId}`)
                .join('+')}::` +
            `${derivedAssertion(a) ? 'derived' : 'stated'}::` +
            `${facts.every(isUnprinted) ? 'unprinted' : 'printed'}::` +
            ((!phrase && unwrittenReason(a)) || ''),
        ({ fact: a, facts, phrase }) => {
            const concept = conceptMap.get(a.conceptId);
            const isInferred = derivedAssertion(a);
            const reason = phrase ? undefined : unwrittenReason(a);
            const isTextInput = !!(concept?.textInput && !isInferred);
            // Match the active format's concept view without adding marking
            // separators or wrappers to individual assertion chips. A chip
            // whose value is typed into it takes the concept's name instead,
            // as DecisionFlow's options do: its view is a template such as
            // "{value}", which says nothing beside the field holding the value.
            const label = phrase
                ? phraseLabel(phrase, ctx.formatId)
                : isTextInput
                  ? markedLabel(concept, concept!.name)
                  : writtenLabel(a.conceptId);
            const authority = resolveMarkingColor(
                { colorFrom: ctx.colorFrom },
                facts.map(({ conceptId, categoryId }) => ({
                    conceptId,
                    categoryId,
                    color: conceptMap.get(conceptId)?.color,
                })),
            );
            const colorCategory =
                phrase?.concepts[0].categoryId ?? a.categoryId;
            const color =
                authority?.background ?? ctx.getCategoryColor(colorCategory);
            // Follow the same authority-first precedence as `color` above: the
            // scheme's authored pair names a text color alongside its
            // background, and the chip is a filled pill where the two colors
            // must actually pair for contrast.
            const textColor =
                authority?.text ?? ctx.getCategoryTextColor(colorCategory);
            const editableOpts = isTextInput
                ? {
                      value: a.value ?? '',
                      placeholder: markedLabel(
                          concept,
                          concept!.textInput!.placeholder ?? concept!.name,
                      ),
                      config: concept!.textInput!,
                      onChange: (value: string) => {
                          const target = assertions.find(
                              (x) =>
                                  x.conceptId === a.conceptId &&
                                  x.categoryId === a.categoryId,
                          );
                          if (target) target.value = value;
                          ctx.onReprocess();
                      },
                  }
                : undefined;
            const el = createTag({
                label,
                fullName: phrase
                    ? phraseName(phrase, label)
                    : concept
                      ? markedLabel(concept, concept.name)
                      : label,
                conceptId: a.conceptId,
                categoryId: a.categoryId,
                categoryName: categoryNames.get(a.categoryId),
                color,
                textColor,
                inferred: isInferred,
                unprinted: facts.every(isUnprinted) || reason !== undefined,
                reason,
                colorCoding: ctx.colorCoding,
                onRemove: !isInferred
                    ? () => ctx.onRemoveAssertion(a.conceptId, a.categoryId)
                    : undefined,
                editable: editableOpts,
            });
            const hue =
                authority || ctx.colorCoding === false
                    ? undefined
                    : ctx.categoryHueOffset?.(colorCategory);
            if (hue !== undefined) {
                el.setAttribute('data-ez-themed-category', '');
                el.style.setProperty('--ez-category-hue-offset', String(hue));
            }
            el.tabIndex = -1;
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                ctx.onChipClick(el, tagElsList.indexOf(el));
            });
            el.addEventListener('keydown', (e) =>
                ctx.onChipKeydown(e, el as HTMLSpanElement),
            );
            el.addEventListener('blur', () => ctx.onChipBlur(el));
            ctx.onChipCreated?.(el, a.conceptId, a.categoryId, reason, phrase);
            return el;
        },
        undefined,
        [...unreadEls, filterInput],
    );

    tagElsList.push(...newEls);

    if (!inputWrap.contains(filterInput)) inputWrap.appendChild(filterInput);

    return tagElsList;
}
