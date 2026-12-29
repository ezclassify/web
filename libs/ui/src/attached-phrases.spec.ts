/**
 * Values a scheme writes in one word leave a marking together, in every control
 * that can remove one, and stay when one of them is only swapped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assertion } from '@ezclassify/types';
import {
    compoundContext,
    compoundSchemeEngine,
    LEVEL,
    REGION,
    SHARE,
    type CompoundSchemeOptions,
} from '../test-fixtures/compound-scheme-engine';
import { mockAssertion } from './engine-result-mock';
import {
    attachedPhrases,
    clearedWithCategory,
    phraseLabel,
} from './attached-phrases';
import { removeAttachedAssertions } from './components/assertion-removal';
import {
    openSurface,
    press,
    rows,
    rowFor,
    wait,
} from './components/composer/composer-harness';
import { EzClassifyUI } from './ezclassify-ui';
import { publishFacetSelection } from './facet-binding';

const fact = (categoryId: string, conceptId: string, more = {}): Assertion =>
    mockAssertion({ categoryId, conceptId, ...more });
const north = fact(REGION, 'N');
const one = fact(LEVEL, '1');
const engine = compoundSchemeEngine();
const meta = engine.getSchemeMeta();
const values = (facts: readonly Assertion[]) =>
    facts.map((a) => `${a.categoryId}:${a.conceptId}`).sort();

describe('attachment', () => {
    const names = (facts: Assertion[]) =>
        attachedPhrases(facts, meta).map((p) => p.name);

    it('needs exactly the values of the phrase in their categories', () => {
        expect(names([north, one])).toEqual(['North One']);
        expect(names([one, north, fact(SHARE, 'E')])).toEqual(['North One']);
        expect(names([north])).toEqual([]);
        expect(names([north, fact(REGION, 'E'), one])).toEqual([]);
        // The same concept in another category is not part of the phrase.
        expect(names([fact(SHARE, 'N'), one])).toEqual([]);
    });

    it('does not count a value read from the whole or one with typed text', () => {
        expect(names([{ ...north, source: 'whole' }, one])).toEqual([]);
        expect(names([{ ...north, value: 'x' }, one])).toEqual([]);
    });

    it('belongs to the scheme, with its name where a format has no text', () => {
        const silent = compoundSchemeEngine({
            silentFormat: 'long',
        }).getSchemeMeta();
        const [phrase] = attachedPhrases([north, one], silent);
        expect(phraseLabel(phrase, 'short')).toBe('N1');
        expect(phraseLabel(phrase, 'long')).toBe('North One');
    });

    it('takes the phrase on a removal and nothing more', () => {
        const shared = fact(SHARE, 'N');
        const remove = (facts: Assertion[], ref: Assertion) =>
            values(
                removeAttachedAssertions(
                    facts,
                    ref.conceptId,
                    ref.categoryId,
                    engine.getScheme(),
                    meta,
                ),
            );
        expect(remove([north, one, shared], one)).toEqual(['share:N']);
        expect(remove([north, one, shared], north)).toEqual(['share:N']);
        expect(remove([north, one, shared], shared)).toEqual([
            'level:1',
            'region:N',
        ]);
        expect(remove([north, fact(LEVEL, '2')], north)).toEqual(['level:2']);
    });

    it('clears the rest with an emptied category, not with a changed one', () => {
        const home = fact(REGION, 'H', { source: 'default' });
        const clear = (next: Assertion[]) =>
            clearedWithCategory([north, one], REGION, next, meta).categories;
        expect(clear([])).toEqual([LEVEL]);
        expect(clear([home])).toEqual([LEVEL]);
        expect(clear([fact(REGION, 'E')])).toEqual([]);
        expect(clear([north])).toEqual([]);
    });
});

describe('controls', () => {
    let root: HTMLDivElement;
    let ui: EzClassifyUI | null;

    beforeEach(() => {
        root = document.createElement('div');
        document.body.append(root);
        Element.prototype.scrollIntoView = vi.fn();
        ui = null;
    });
    afterEach(() => {
        ui?.destroy();
        document.body.innerHTML = '';
    });

    async function mount(html: string, options?: CompoundSchemeOptions) {
        root.innerHTML = html;
        ui = new EzClassifyUI(compoundContext(options), { root });
        await wait();
    }
    const field = (kind: string, attributes = '') =>
        `<input id="mark" value="N1" data-ezclassify-controller="${kind}" data-ezclassify-marking ${attributes} />`;
    const held = () => values(ui!.store.get('mark').assertions);
    const text = () => ui!.store.get('mark').rendered;
    const choice = (categoryId: string, conceptId: string) =>
        [
            ...root.querySelectorAll<HTMLElement>(
                `[data-concept-id="${conceptId}"]`,
            ),
        ].find(
            (el) =>
                el.dataset.categoryId === categoryId &&
                el.matches('button, input, [role]'),
        )!;
    const row = (label: string, group: string) => {
        const heading = [
            ...openSurface()!.querySelectorAll<HTMLElement>('[role="group"]'),
        ].find((el) => el.textContent?.includes(group));
        return [
            ...(heading?.querySelectorAll<HTMLElement>('[role="option"]') ??
                []),
        ].find(
            (el) =>
                el.querySelector('.ez-composer__short')?.textContent === label,
        )!;
    };
    async function open(): Promise<HTMLInputElement> {
        const input =
            root.querySelector<HTMLInputElement>('[role="combobox"]')!;
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        return input;
    }

    describe('a text field', () => {
        it.each([
            ['Level', '1'],
            ['Issuing Region', 'N'],
        ])(
            'says what unticking a value takes, and takes it (%s)',
            async (group, label) => {
                await mount(field('marking'));
                const input = await open();
                const notes = rows()
                    .filter((r) => r.getAttribute('aria-selected') === 'true')
                    .map((r) => r.textContent);
                expect(notes).toHaveLength(2);
                for (const note of notes) expect(note).toContain('removes N1');
                row(label, group).click();
                await wait();
                expect(input.value).toBe('');
                expect(document.body.textContent).toContain('N1 removed');
            },
        );

        it('names the phrase as the field writes it', async () => {
            await mount(
                field('marking', 'data-ezclassify-format="long"').replace(
                    'N1',
                    'NORTH ONE',
                ),
            );
            await open();
            expect(row('ONE', 'Level').textContent).toContain(
                'removes NORTH ONE',
            );
        });

        it('swaps the level and keeps the region', async () => {
            await mount(field('marking'));
            const input = await open();
            row('2', 'Level').click();
            await wait();
            expect(input.value).toBe('N 2');
            press(input, 'Enter');
            await wait(150);
            expect(held()).toEqual(['level:2', 'region:N']);
        });

        it('forms the phrase from its values in either order', async () => {
            await mount(field('marking').replace('N1', '1'));
            const input = await open();
            row('N', 'Issuing Region').click();
            await wait();
            expect(input.value).toBe('N1');
        });

        it('lets a value that is not attached go alone', async () => {
            await mount(field('marking').replace('N1', 'N 2'));
            const input = await open();
            expect(row('N', 'Issuing Region').textContent).toContain(
                'removes it',
            );
            row('N', 'Issuing Region').click();
            await wait();
            expect(input.value).toBe('2');
        });

        it('stops attaching once a category holds a second value', async () => {
            await mount(field('marking'), { manyRegions: true });
            await open();
            row('E', 'Issuing Region').click();
            await wait();
            expect(row('1', 'Level').textContent).toContain('removes it');
        });
    });

    it('removes both from a selector, whose chosen buttons say so', async () => {
        await mount(field('selector'));
        const level = choice(LEVEL, '1');
        expect(level.textContent).toContain('removes N1');
        expect(choice(REGION, 'N').textContent).toContain('removes N1');
        level.click();
        await wait(150);
        expect(held()).toEqual([]);
    });

    it('swaps in a selector', async () => {
        await mount(field('selector'));
        choice(LEVEL, '3').click();
        await wait(150);
        expect(held()).toEqual(['level:3', 'region:N']);
        expect(text()).toBe('MAX');
        expect(choice(REGION, 'N').textContent).toContain('removes MAX');
    });

    it('swaps a level in the guided flow and keeps the region', async () => {
        await mount(field('decisionflow'));
        const step = [
            ...root.querySelectorAll<HTMLElement>('[role="tab"], button'),
        ].find((el) => /Level/.test(el.getAttribute('aria-label') ?? ''));
        step?.click();
        await wait();
        choice(LEVEL, '2').click();
        await wait(200);
        expect(held()).toEqual(['level:2', 'region:N']);
    });

    it('removes both from a guided step of several choices', async () => {
        await mount(field('decisionflow'), { manyRegions: true });
        const region = choice(REGION, 'N');
        expect(region.getAttribute('role')).toBe('checkbox');
        expect(region.textContent).toContain('removes N1');
        region.click();
        await wait(200);
        expect(held()).toEqual([]);
    });

    describe('controls that each own one category', () => {
        const page = (region: string, level: string) =>
            `<input type="hidden" id="mark" value="N1" data-ezclassify-marking />${region}${level}`;
        const facet = (id: string, kind: string, category: string) =>
            `<input id="${id}" data-ezclassify-controller="${kind}" data-ezclassify-facet-of="mark" data-ezclassify-category="${category}" />`;

        it('clears both from either picker and says so on both', async () => {
            await mount(
                page(
                    facet('r', 'selector', REGION),
                    facet('l', 'selector', LEVEL),
                ),
            );
            expect(held()).toEqual(['level:1', 'region:N']);
            expect(choice(LEVEL, '1').textContent).toContain('removes N1');
            expect(choice(REGION, 'N').textContent).toContain('removes N1');
            choice(REGION, 'N').click();
            await wait(200);
            expect(held()).toEqual([]);
        });

        it('keeps the region when the level picker swaps', async () => {
            await mount(
                page(
                    facet('r', 'selector', REGION),
                    facet('l', 'selector', LEVEL),
                ),
            );
            choice(LEVEL, '2').click();
            await wait(200);
            expect(held()).toEqual(['level:2', 'region:N']);
            // The other picker's value stands alone now.
            expect(choice(REGION, 'N').textContent).not.toContain('removes');
            choice(REGION, 'N').click();
            await wait(200);
            expect(held()).toEqual(['level:2', 'region:H']);
        });

        it('clears both when a dropdown value awaits its text', async () => {
            await mount(
                page(
                    facet('r', 'select', REGION),
                    facet('l', 'selector', LEVEL),
                ),
                { typedRegion: true },
            );
            expect(held()).toEqual(['level:1', 'region:N']);
            const select = root.querySelector('select')!;
            select.value = 'X';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(200);
            // Until the text is typed the region is empty, and the level alone
            // would be a mark of the home region.
            expect(held()).toEqual([]);
            expect(select.value).toBe('X');
        });

        it('clears both from a checklist', async () => {
            await mount(
                page(
                    facet('r', 'checklist', REGION),
                    facet('l', 'selector', LEVEL),
                ),
                { manyRegions: true },
            );
            const box = root.querySelector<HTMLInputElement>(
                'input[type="checkbox"][data-concept-id="N"]',
            )!;
            expect(
                box.closest('.category-checklist-item')!.textContent,
            ).toContain('removes N1');
            box.click();
            await wait(200);
            expect(held()).toEqual([]);
        });

        it('clears both from a tag field', async () => {
            await mount(
                page(facet('r', 'tags', REGION), facet('l', 'selector', LEVEL)),
            );
            root.querySelector<HTMLElement>('.proto-tag-remove')!.click();
            await wait(200);
            expect(held()).toEqual([]);
        });

        it('clears both from a native select', async () => {
            await mount(
                page(
                    `<select id="r" data-ezclassify-facet-of="mark" data-ezclassify-category="${REGION}"><option value="">None</option></select>`,
                    facet('l', 'selector', LEVEL),
                ),
            );
            const select = root.querySelector('select')!;
            expect(select.value).toBe('N');
            select.value = '';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(200);
            expect(held()).toEqual([]);
        });

        it('clears or swaps through publishFacetSelection', async () => {
            await mount(page('', ''));
            await publishFacetSelection(ui!.store, 'mark', LEVEL, ['2']);
            expect(held()).toEqual(['level:2', 'region:N']);
            await publishFacetSelection(ui!.store, 'mark', LEVEL, ['1']);
            expect(text()).toBe('N1');
            await publishFacetSelection(ui!.store, 'mark', LEVEL, []);
            expect(held()).toEqual([]);
        });
    });

    describe('what a phrase looks like', () => {
        const spans = (selector = '.marking-field-token') =>
            [...root.querySelectorAll<HTMLElement>(selector)].map(
                (el) => el.textContent,
            );
        const hint =
            'North One\nA mark the north region issues at level one.\n' +
            'Issuing Region: North\nLevel: One';

        it('is one span with one tooltip in the short format', async () => {
            await mount(field('marking'));
            const [token, ...rest] = root.querySelectorAll<HTMLElement>(
                '.marking-field-token',
            );
            expect(rest).toEqual([]);
            expect(token.textContent).toBe('N1');
            expect(token.title).toBe(hint);
            // The level drives the scheme's color, whichever value is first.
            expect(token.style.getPropertyValue('--ez-token-underline')).toBe(
                '#1f6f43',
            );
        });

        it('is one span with the same tooltip in the long format', async () => {
            await mount(
                field('marking', 'data-ezclassify-format="long"').replace(
                    'N1',
                    'NORTH ONE',
                ),
            );
            expect(spans()).toEqual(['NORTH ONE']);
            expect(
                root.querySelector<HTMLElement>('.marking-field-token')!.title,
            ).toBe(hint);
        });

        it('leaves the same concept in another category its own', async () => {
            await mount(field('marking').replace('N1', 'N1//N, E'));
            expect(spans()).toEqual(['N1', 'N', 'E']);
            expect(
                [
                    ...root.querySelectorAll<HTMLElement>(
                        '.marking-field-token',
                    ),
                ][1].title,
            ).toMatch(/^Shared With: North/);
        });

        it('stays two spans for values that are not attached', async () => {
            await mount(field('marking').replace('N1', 'N 2'));
            expect(spans()).toEqual(['N', '2']);
        });

        it('is one span in marked text', async () => {
            await mount(
                '<input id="mark" value="(N1//N) Notes" data-ezclassify-controller="marked-input" />',
            );
            const words = [
                ...root.querySelectorAll<HTMLElement>(
                    '[data-ez-segment-concept]',
                ),
            ];
            expect(words.map((el) => el.textContent)).toEqual(['N1', 'N']);
            expect(words[0].title).toBe(hint);
        });

        const chips = () => [
            ...root.querySelectorAll<HTMLElement>('.proto-tag'),
        ];

        it('is one chip with one stop, named and written', async () => {
            await mount(field('tags').replace('N1', 'MAX//E'));
            expect(
                chips().map(
                    (c) => c.querySelector('.proto-tag-label')!.textContent,
                ),
            ).toEqual(['MAX', 'E']);
            const [max] = chips();
            expect(max.getAttribute('aria-label')).toBe('(X) MAX NORTH THREE');
            expect(max.title).toContain('Issuing Region: North\nLevel: Three');
            expect(max.querySelectorAll('button')).toHaveLength(1);
        });

        it('says the text when the name does not hold it', async () => {
            await mount(field('tags'));
            expect(chips()[0].getAttribute('aria-label')).toBe(
                'North One, written N1',
            );
        });

        it.each(['×', 'Backspace', 'Delete'])(
            'leaves whole by %s',
            async (key) => {
                await mount(field('tags').replace('N1', 'N1//W'));
                const [chip] = chips();
                if (key === '×') chip.querySelector('button')!.click();
                else {
                    chip.click();
                    press(chip, key);
                }
                await wait(150);
                expect(held()).toEqual(['share:W']);
            },
        );

        it('uses the name where the format does not write it', async () => {
            await mount(
                field('tags', 'data-ezclassify-format="long"').replace(
                    'N1',
                    'NORTH ONE',
                ),
                { silentFormat: 'long' },
            );
            expect(
                chips()[0].querySelector('.proto-tag-label')!.textContent,
            ).toBe('North One');
        });
    });

    describe('typing', () => {
        const type = async (
            value: string,
            options: Parameters<typeof mount>[1] = {},
            html = field('marking').replace('N1', ''),
        ) => {
            await mount(html, options);
            const input =
                root.querySelector<HTMLInputElement>('[role="combobox"]')!;
            input.focus();
            input.value = value;
            input.setSelectionRange(value.length, value.length);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(300);
            return input;
        };
        const phraseRows = () =>
            [
                ...document.querySelectorAll<HTMLElement>(
                    '.ez-composer__row[data-kind="phrase"]',
                ),
            ].map(
                (row) => row.querySelector('.ez-composer__short')!.textContent,
            );

        it.each([
            ['MAX', ['MAX']],
            ['max nor', ['MAX']],
            ['n1', ['N1']],
            ['NORTH', ['N1']],
            ['NORTH ONE', ['N1']],
        ])('lists the phrase %s asks for', async (value, rows) => {
            await type(value);
            expect(phraseRows()).toEqual(rows);
        });

        it.each(['', 'M', 'MA', 'N', 'NOR', '(X)', 'THREE', '3'])(
            'lists none for "%s"',
            async (value) => {
                await type(value);
                expect(phraseRows()).toEqual([]);
            },
        );

        it('lists none beside another value of its categories', async () => {
            await type('E 2 MAX');
            expect(phraseRows()).toEqual([]);
        });

        it('lists none the engine does not offer', async () => {
            await type('MAX NOR', {
                forbids: (held, choice) =>
                    choice.conceptId === '3' &&
                    held.some(
                        (a) => a.categoryId === REGION && a.conceptId === 'N',
                    ),
            });
            expect(phraseRows()).toEqual([]);
        });

        it('puts all its values in place of all the typed words', async () => {
            const input = await type('MAX NOR');
            const row = document.querySelector<HTMLElement>(
                '.ez-composer__row[data-kind="phrase"]',
            )!;
            expect(row.title).toContain('Issuing Region: North\nLevel: Three');
            row.click();
            await wait(200);
            expect(input.value).toBe('MAX');
            press(input, 'Enter');
            await wait(200);
            expect(held()).toEqual(['level:3', 'region:N']);
        });

        it('completes the only phrase a word begins with Enter', async () => {
            const input = await type('MAX NOR');
            press(input, 'Enter');
            await wait(200);
            expect(input.value).toBe('MAX');
        });

        it('is not listed in a field that writes one category', async () => {
            await type(
                'MAX',
                {},
                `<input type="hidden" id="mark" value="" data-ezclassify-marking /><div><input data-ezclassify-controller="marking" data-ezclassify-facet-of="mark" data-ezclassify-category="${LEVEL}" /></div>`,
            );
            expect(phraseRows()).toEqual([]);
        });

        it('keeps the partner when a value is swapped after typing', async () => {
            // The engine offers no such phrase, so the list browses.
            const input = await type('N1', {
                forbids: (held, choice) =>
                    choice.conceptId === '1' &&
                    held.some(
                        (a) => a.categoryId === REGION && a.conceptId === 'N',
                    ),
            });
            rowFor('2')!.click();
            await wait(200);
            expect(input.value).toBe('N 2');
        });
    });

    it('leaves a scheme without phrases as it was', async () => {
        await mount(field('marking').replace('N1', 'N 1'), {
            withoutPhrases: true,
        });
        const input = await open();
        expect(row('1', 'Level').textContent).toContain('removes it');
        row('N', 'Issuing Region').click();
        await wait();
        expect(input.value).toBe('1');
    });
});
