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
import { filledDefaults } from './filled-defaults';

const NOTE = 'Issuing Region is now Home';

describe('filledDefaults', () => {
    const scheme = compoundSchemeEngine().getScheme();
    const fact = (conceptId: string, more = {}) =>
        mockAssertion({ categoryId: REGION, conceptId, ...more });
    const home = fact('H', { source: 'default' });
    const notes = (
        before: Parameters<typeof filledDefaults>[0],
        after: Parameters<typeof filledDefaults>[1],
        omitted = [home],
    ) => filledDefaults(before, after, omitted, scheme);

    it('names the category by its label and the default by its name', () => {
        expect(notes([fact('E')], [home])).toEqual([
            { categoryId: REGION, conceptId: 'H', text: NOTE },
        ]);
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
    /** The tooltip of the default the edit left behind. */
    const tooltip = () =>
        root.querySelector<HTMLElement>(
            `[data-category-id="${REGION}"][data-concept-id="H"]`,
        )?.title ?? '';
    const announced = () =>
        [...root.querySelectorAll('[role="status"]')].some((el) =>
            el.textContent?.includes(NOTE),
        );
    /** Visible words outside the live regions, which take no room. */
    const shown = () => {
        const copy = document.body.cloneNode(true) as HTMLElement;
        for (const el of copy.querySelectorAll('.ez-sr-only')) el.remove();
        return copy.textContent;
    };
    const reports = () =>
        document.querySelectorAll('.ez-validation-errors:not([hidden])').length;
    const button = (categoryId: string, conceptId: string) =>
        root.querySelector<HTMLElement>(
            `button[data-category-id="${categoryId}"][data-concept-id="${conceptId}"]`,
        )!;

    it("says it in the default chip's tooltip, until the value changes", async () => {
        await mount(field('tags', 'E 2'));
        expect(tooltip()).toBe('');
        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="E"] button',
        )!.click();
        await wait(150);
        expect(tooltip()).toContain(NOTE);
        expect(
            root.querySelector('.proto-tag--inferred[data-concept-id="H"]')
                ?.ariaLabel,
        ).toContain(NOTE);
        expect(announced()).toBe(true);
        // Nothing is added to the page, so nothing on it moves.
        expect(shown()).not.toContain(NOTE);
        expect(reports()).toBe(0);
        expect(root.querySelector('[data-ezclassify-invalid]')).toBeNull();
        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="2"] button',
        )!.click();
        await wait(150);
        expect(tooltip()).not.toContain(NOTE);
    });

    it('says it on the option of the picker that was emptied', async () => {
        const facet = (category: string) =>
            `<div><input data-ezclassify-controller="selector" data-ezclassify-facet-of="mark" data-ezclassify-category="${category}" /></div>`;
        await mount(
            `<input type="hidden" id="mark" value="E 2" data-ezclassify-marking />${facet(REGION)}${facet(LEVEL)}`,
        );
        button(REGION, 'E').click();
        await wait(200);
        expect(tooltip()).toContain(NOTE);
        expect(announced()).toBe(true);
        expect(shown()).not.toContain(NOTE);
        button(LEVEL, '3').click();
        await wait(200);
        button(REGION, 'N').click();
        await wait(200);
        expect(tooltip()).not.toContain(NOTE);
    });

    it('says it in the open list, and adds no line under the text field', async () => {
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
        expect(announced()).toBe(true);
        expect(shown()).not.toContain(NOTE);
        expect(reports()).toBe(0);
    });

    it('says nothing when the whole phrase goes', async () => {
        await mount(field('tags', 'N1'));
        root.querySelector<HTMLElement>('.proto-tag button')!.click();
        await wait(150);
        expect(ui.store.get('mark').assertions).toEqual([]);
        expect(document.body.textContent).not.toContain(NOTE);
    });
});
