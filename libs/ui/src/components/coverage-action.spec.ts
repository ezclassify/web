/**
 * The coverage action speaks in the scheme's own words for its whole and its
 * parts, and in the generic words when the scheme names none.
 */
import type { CheckCoverageResult, Vocabulary } from '@ezclassify/types';
import { afterEach, describe, expect, it } from 'vitest';
import type { FormsContext } from '../forms/types';
import { resetLocale, setLocale } from '../i18n';
import { syncCoverageAction } from './coverage-action';

const NOT_COVERED = {
    covered: false,
    rendered: 'L2',
    missingLabels: ['L2'],
    excessLabels: ['L9'],
} as unknown as CheckCoverageResult;

const COVERED = {
    covered: true,
    rendered: 'L1',
} as unknown as CheckCoverageResult;

const OWN_WORDS: Vocabulary = {
    whole: { singular: 'banner', plural: 'banners' },
    part: { singular: 'portion', plural: 'portions' },
};

afterEach(() => {
    document.body.replaceChildren();
    resetLocale();
});

function action(
    report: CheckCoverageResult,
    vocabulary?: Vocabulary,
): { label: string; text: string; source: string } {
    document.body.innerHTML = '<input id="doc" />';
    const ctx = {
        root: document,
        mounted: new WeakMap(),
        autocompleters: new WeakMap(),
    } as unknown as FormsContext;
    const field = document.getElementById('doc')!;
    syncCoverageAction(ctx, 'doc', field, 'L1', report, vocabulary);
    const root = document.querySelector('.ez-coverage-action')!;
    return {
        label:
            root
                .querySelector('.ez-coverage-action__trigger')
                ?.getAttribute('aria-label') ?? '',
        text: root.querySelector('.ez-coverage-action__text')!.textContent!,
        source:
            root.querySelector('.ez-coverage-action__source')?.textContent ??
            '',
    };
}

describe('coverage action wording', () => {
    it("uses the scheme's own words when parts are not covered", () => {
        const shown = action(NOT_COVERED, OWN_WORDS);
        expect(shown.label).toBe(
            'The banner marking does not cover every portion; review the suggested correction',
        );
        expect(shown.text).toBe(
            'The declared banner does not cover the portions. It is missing L2 and carries L9 beyond what the portions allow.',
        );
        expect(shown.source).toBe('banner-over-portions coverage');
    });

    it("uses the scheme's own words when parts are covered", () => {
        const shown = action(COVERED, OWN_WORDS);
        expect(shown.label).toBe('The banner marking covers every portion');
        expect(shown.text).toBe('The declared banner covers every portion.');
    });

    it('uses whole and part when the scheme names neither', () => {
        const shown = action(NOT_COVERED);
        expect(shown.text).toBe(
            'The declared whole does not cover the parts. It is missing L2 and carries L9 beyond what the parts allow.',
        );
        expect(shown.label).toBe(
            'The whole marking does not cover every part; review the suggested correction',
        );
        expect(shown.source).toBe('whole-over-parts coverage');
        expect(action(COVERED).text).toBe(
            'The declared whole covers every part.',
        );
    });

    it('takes the sentence from the locale table', () => {
        setLocale({
            'coverage.coveredText': 'Le {whole} couvre chaque {part}.',
        });
        expect(action(COVERED, OWN_WORDS).text).toBe(
            'Le banner couvre chaque portion.',
        );
    });

    it('takes the order and the joining words of a sentence with reasons from the locale table', () => {
        setLocale({
            'coverage.uncoveredReasons':
                '{reasons}: so the {whole} misses its {parts}',
            'coverage.reasonJoin': '; ',
            'coverage.missing': 'lacks {labels}',
            'coverage.excess': 'adds {labels}',
        });
        expect(action(NOT_COVERED, OWN_WORDS).text).toBe(
            'lacks L2; adds L9: so the banner misses its portions',
        );
    });
});
