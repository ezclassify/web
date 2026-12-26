/**
 * A marking is written with the codes its author states. A member chosen beside
 * its group is written and kept, though the group already implies it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    compoundContext,
    SHARE,
} from '../../test-fixtures/compound-scheme-engine';
import { EzClassifyUI } from '../ezclassify-ui';
import { press, rows, wait } from './composer/composer-harness';

describe('a member chosen after its group', () => {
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

    async function mount(kind: string, value = '2//ALL') {
        root.innerHTML = `<input id="mark" value="${value}" data-ezclassify-controller="${kind}" data-ezclassify-marking />`;
        ui = new EzClassifyUI(compoundContext({ groups: true }), { root });
        await wait();
    }
    /** The codes the marking writes after its level, in no particular order. */
    const written = () =>
        ui.store.get('mark').rendered.split('//')[1]?.split(', ').sort();
    const source = (conceptId: string) =>
        ui.store
            .get('mark')
            .assertions.find(
                (a) => a.categoryId === SHARE && a.conceptId === conceptId,
            )?.confidence;
    const share = (conceptId: string) =>
        root.querySelector<HTMLElement>(
            `button[data-category-id="${SHARE}"][data-concept-id="${conceptId}"]`,
        )!;

    it('is written from a selector, and stays when another value changes', async () => {
        await mount('selector');
        expect(source('N')).toBe('inferred');
        share('N').click();
        await wait(150);
        expect(written()).toEqual(['ALL', 'N']);
        expect(source('N')).toBe('certain');
        share('W').click();
        await wait(150);
        expect(written()).toEqual(['ALL', 'N', 'W']);
        expect(source('E')).toBe('inferred');
    });

    it('is written from the open list and survives the save', async () => {
        await mount('marking');
        const input =
            root.querySelector<HTMLInputElement>('[role="combobox"]')!;
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        rows()
            .find(
                (row) =>
                    row
                        .closest('[role="group"]')
                        ?.textContent?.includes('Shared With') &&
                    row.querySelector('.ez-composer__short')?.textContent ===
                        'N',
            )!
            .click();
        await wait();
        press(input, 'Enter');
        await wait(200);
        expect(written()).toEqual(['ALL', 'N']);
        input.blur();
        await wait(200);
        expect(
            [...root.querySelectorAll<HTMLElement>('.marking-field-token')]
                .map((el) => el.textContent)
                .sort(),
        ).toEqual(['2', 'ALL', 'N']);
    });

    it('has its own chip, and leaves the group when it is removed', async () => {
        await mount('tags', '2//ALL, N, E');
        const chip = (id: string) =>
            root.querySelector<HTMLElement>(
                `.proto-tag[data-category-id="${SHARE}"][data-concept-id="${id}"]`,
            );
        for (const id of ['ALL', 'N', 'E'])
            expect(chip(id)!.querySelector('button')).not.toBeNull();
        chip('N')!.querySelector('button')!.click();
        await wait(150);
        expect(written()).toEqual(['ALL', 'E']);
    });
});
