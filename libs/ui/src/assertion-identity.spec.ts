/** Which facts of a result an author stated, and which come back by themselves. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assertion } from '@ezclassify/types';
import {
    compoundSchemeEngine,
    LEVEL,
    REGION,
} from '../test-fixtures/compound-scheme-engine';
import { schemeOnlyContext } from '../test-fixtures/context-doubles';
import { derivedAssertion } from './assertion-identity';
import { statedAssertions } from './components/composer/composer-controller';
import { wait } from './components/composer/composer-harness';
import { mockAssertion } from './engine-result-mock';
import { EzClassifyUI } from './ezclassify-ui';

const replaced = (confidence: Assertion['confidence']) =>
    mockAssertion({
        categoryId: LEVEL,
        conceptId: '2',
        confidence,
        source: 'replacement',
        sourceRule: 'level-one-became-two',
    });

describe('a value a rule wrote in place of a stated one', () => {
    it.each(['certain', 'inferred'] as const)(
        'is stated, with confidence %s',
        (confidence) => {
            const fact = replaced(confidence);
            expect(derivedAssertion(fact)).toBe(false);
            expect(statedAssertions([fact])).toEqual([fact]);
        },
    );

    it('leaves what a rule only added derived', () => {
        const added = { ...replaced('inferred'), source: 'infer' as const };
        expect(derivedAssertion(added)).toBe(true);
        expect(statedAssertions([added])).toEqual([]);
    });
});

describe('a field that holds one', () => {
    let root: HTMLDivElement;
    let ui: EzClassifyUI;
    beforeEach(() => {
        root = document.createElement('div');
        document.body.append(root);
        Element.prototype.scrollIntoView = vi.fn();
    });
    afterEach(() => {
        ui.destroy();
        document.body.innerHTML = '';
    });

    it('hands it back on the next edit and draws it as stated', async () => {
        const engine = compoundSchemeEngine();
        const asked: Assertion[][] = [];
        // The rule: level one becomes level two. It has nothing to act on once
        // it has, so only the facts handed back can keep level two.
        const settle: typeof engine.process = (input, call) => {
            asked.push([
                ...(typeof input === 'string' ? [] : input),
                ...(call?.assertions ?? []),
            ]);
            const read = engine.process(input, call);
            const facts = read.assertions.map((fact) =>
                fact.categoryId === LEVEL && fact.conceptId === '1'
                    ? replaced('inferred')
                    : fact,
            );
            if (!facts.some((fact) => fact.source === 'replacement'))
                return read;
            const next = engine.process(facts, call);
            return { ...read, ...next, assertions: facts };
        };
        root.innerHTML =
            '<input id="mark" value="E 1" data-ezclassify-controller="tags" data-ezclassify-marking />';
        ui = new EzClassifyUI(
            schemeOnlyContext({ ...engine, process: settle }),
            { root },
        );
        await wait(150);
        const level = () =>
            root.querySelector<HTMLElement>(
                `.proto-tag[data-category-id="${LEVEL}"]`,
            );
        expect(level()!.dataset.conceptId).toBe('2');
        expect(level()!.querySelector('button')).not.toBeNull();
        asked.length = 0;
        root.querySelector<HTMLElement>(
            `.proto-tag[data-category-id="${REGION}"] button`,
        )!.click();
        await wait(150);
        expect(asked.at(-1)).toContainEqual(
            expect.objectContaining({ categoryId: LEVEL, conceptId: '2' }),
        );
        expect(ui.store.get('mark').rendered).toBe('2');
    });
});
