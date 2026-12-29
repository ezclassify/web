/**
 * A rule whose requirements are in two categories names neither on its error. A
 * field still shows the error, and controls that each own one of the categories
 * show it where the value is missing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    compoundContext,
    LEVEL,
    REGION,
    SHARE,
} from '../../test-fixtures/compound-scheme-engine';
import { EzClassifyUI } from '../ezclassify-ui';
import { wait } from './composer/composer-harness';

const MESSAGE = 'East needs Three and West.';

describe('an error that names no category', () => {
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
        ui = new EzClassifyUI(compoundContext({ eastNeeds: true }), { root });
        await wait(200);
        const [error] = ui.store.get('mark').errors;
        expect(error.message).toBe(MESSAGE);
        expect(error.categoryId).toBeUndefined();
    }
    const shown = (within: Element) =>
        [
            ...within.querySelectorAll<HTMLElement>(
                // The guided flow shows errors in its own frame.
                '.ez-validation-errors:not([hidden]) .ez-validation-errors__message, .ez-decision-flow__problem-text',
            ),
        ].map((el) => el.textContent);

    it.each(['marking', 'tags', 'selector', 'decisionflow'])(
        'is under the whole field (%s), once',
        async (kind) => {
            await mount(
                `<input id="mark" value="E 2" data-ezclassify-controller="${kind}" data-ezclassify-marking />`,
            );
            expect(shown(root)).toEqual([MESSAGE]);
        },
    );

    it('is under each control that can supply a missing value', async () => {
        const facet = (category: string) =>
            `<div id="${category}"><input data-ezclassify-controller="selector" data-ezclassify-facet-of="mark" data-ezclassify-category="${category}" /></div>`;
        await mount(
            `<input type="hidden" id="mark" value="E 2" data-ezclassify-marking />${[REGION, LEVEL, SHARE].map(facet).join('')}`,
        );
        const under = (id: string) => shown(root.querySelector(`#${id}`)!);
        expect(under(LEVEL)).toEqual([MESSAGE]);
        expect(under(SHARE)).toEqual([MESSAGE]);
        expect(under(REGION)).toEqual([]);
    });
});
