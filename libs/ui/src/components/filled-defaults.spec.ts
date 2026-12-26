/**
 * An edit can leave a category to a default the marking does not write. The
 * field says so, because the marking alone does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    compoundContext,
    compoundSchemeEngine,
    LEVEL,
    REGION,
} from '../../test-fixtures/compound-scheme-engine';
import { mockAssertion } from '../engine-result-mock';
import { EzClassifyUI } from '../ezclassify-ui';
import { openSurface, press, rowFor, wait } from './composer/composer-harness';
import { filledDefaultNotes } from './filled-defaults';

const NOTE = 'Issuing Region is now Home';

describe('filledDefaultNotes', () => {
    const scheme = compoundSchemeEngine().getScheme();
    const fact = (conceptId: string, more = {}) =>
        mockAssertion({ categoryId: REGION, conceptId, ...more });
    const home = fact('H', { source: 'default' });
    const notes = (
        before: Parameters<typeof filledDefaultNotes>[0],
        after: Parameters<typeof filledDefaultNotes>[1],
        omitted = [home],
    ) => filledDefaultNotes(before, after, omitted, scheme);

    it('names the category by its label and the default by its name', () => {
        expect(notes([fact('E')], [home])).toEqual([NOTE]);
    });

    it('says nothing where nothing changed or the marking shows it', () => {
        expect(notes([], [home])).toEqual([]);
        expect(notes([home], [home])).toEqual([]);
        expect(notes([fact('H')], [home])).toEqual([]);
        expect(notes([fact('E')], [fact('N')])).toEqual([]);
        expect(notes([fact('E')], [home], [])).toEqual([]);
    });
});

describe('the field', () => {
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

    async function mount(html: string) {
        root.innerHTML = html;
        ui = new EzClassifyUI(compoundContext(), { root });
        await wait();
    }
    const field = (kind: string, value: string) =>
        `<input id="mark" value="${value}" data-ezclassify-controller="${kind}" data-ezclassify-marking />`;
    const note = () =>
        [
            ...document.querySelectorAll<HTMLElement>(
                '.ez-validation-errors:not([hidden]) .ez-validation-errors__item--note',
            ),
        ].map((el) => el.textContent);
    const button = (categoryId: string, conceptId: string) =>
        root.querySelector<HTMLElement>(
            `button[data-category-id="${categoryId}"][data-concept-id="${conceptId}"]`,
        )!;

    it('says it under a tag field, until the value changes again', async () => {
        await mount(field('tags', 'E 2'));
        expect(note()).toEqual([]);
        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="E"] button',
        )!.click();
        await wait(150);
        expect(note()).toEqual([NOTE]);
        expect(root.querySelector('[data-ezclassify-invalid]')).toBeNull();
        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="2"] button',
        )!.click();
        await wait(150);
        expect(note()).toEqual([]);
    });

    it('says it once under the picker that was emptied', async () => {
        const facet = (category: string) =>
            `<div><input data-ezclassify-controller="selector" data-ezclassify-facet-of="mark" data-ezclassify-category="${category}" /></div>`;
        await mount(
            `<input type="hidden" id="mark" value="E 2" data-ezclassify-marking />${facet(REGION)}${facet(LEVEL)}`,
        );
        button(REGION, 'E').click();
        await wait(200);
        expect(note()).toEqual([NOTE]);
        button(LEVEL, '3').click();
        await wait(200);
        button(REGION, 'N').click();
        await wait(200);
        expect(note()).toEqual([]);
    });

    it('says it in the open list, then under the text field', async () => {
        await mount(field('marking', 'E 2'));
        const input =
            root.querySelector<HTMLInputElement>('[role="combobox"]')!;
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        rowFor('E')!.click();
        await wait();
        expect(input.value).toBe('2');
        expect(
            openSurface()!.querySelector('.ez-composer__result')!.textContent,
        ).toContain(NOTE);
        expect(document.body.textContent).toContain(`E removed. ${NOTE}`);
        press(input, 'Enter');
        await wait(300);
        expect(ui.store.get('mark').rendered).toBe('2');
        input.blur();
        await wait(300);
        expect(note()).toEqual([NOTE]);
    });

    it('says nothing when the whole phrase goes', async () => {
        await mount(field('tags', 'N1'));
        root.querySelector<HTMLElement>('.proto-tag button')!.click();
        await wait(150);
        expect(ui.store.get('mark').assertions).toEqual([]);
        expect(note()).toEqual([]);
    });
});
