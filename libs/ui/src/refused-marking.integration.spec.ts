import { afterEach, describe, expect, it, vi } from 'vitest';
import { EzClassifyUI } from '@ezclassify/ui';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../test-support/demo-runtime';

describe('the facts of a field whose marking was refused', () => {
    let ui: EzClassifyUI | undefined;

    afterEach(() => {
        ui?.destroy();
        document.body.replaceChildren();
    });

    it('are refused by an access check until the author corrects the marking', async () => {
        const context = await connectDemoContext({
            contextId: 'cedar-valley-handling',
        });
        const root = document.createElement('div');
        // Cedar Valley lets no handling instruction stand beside PUBLIC.
        root.innerHTML =
            '<input id="mark" value="PUBLIC//DO NOT FORWARD" data-ezclassify-controller="tags" data-ezclassify-marking />';
        document.body.append(root);
        ui = new EzClassifyUI(context, { root });
        const held = () => ui!.store.get('mark');
        const access = () =>
            context.access.check([...held().assertions], {
                clearance: 'PUBLIC',
            });
        await vi.waitFor(() => expect(held().assertions).toHaveLength(2));
        await demoRuntimeSettled();

        expect(held().valid).toBe(false);
        expect(held().assertions.every((fact) => fact.refused)).toBe(true);
        await expect(access()).rejects.toMatchObject({ code: 'INVALID_INPUT' });

        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="DO_NOT_FORWARD"] button',
        )!.click();
        await vi.waitFor(() => expect(held().assertions).toHaveLength(1));
        await demoRuntimeSettled();

        expect(held().valid).toBe(true);
        expect(held().assertions[0]).not.toHaveProperty('refused');
        expect((await access()).granted).toBe(true);
    });

    it.each([
        ['with an unread word', 'CONFIDENTIAL//REDACTT', /REDACTT/],
        ['that reads as nothing', 'scribble', /scribble/],
    ])(
        'refuse the whole a part %s belongs to, until the author corrects it',
        async (_, typed, unread) => {
            const context = await connectDemoContext({
                contextId: 'cedar-valley-handling',
            });
            const root = document.createElement('form');
            root.dataset['ezclassifyWhole'] = 'document';
            root.innerHTML = `<label for="document">Document</label>
                <input id="document" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
                <label for="summary">Summary</label>
                <input id="summary" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
                <label for="annex">Annex</label>
                <input id="annex" value="${typed}" data-ezclassify-controller="marking" />
                <div data-ezclassify-controller="banner" data-ezclassify-aggregate="document"></div>
                <input id="total" type="hidden" data-ezclassify-aggregate="document" />
                <input id="page" type="hidden" data-ezclassify-aggregate />`;
            document.body.append(root);
            ui = new EzClassifyUI(context, { root });
            const whole = () => ui!.store.getWholeRollup('document');
            const access = () =>
                context.access.check([...whole().assertions], {
                    clearance: 'CONFIDENTIAL',
                });
            const banner = () =>
                root.querySelector('.status-banner')!.textContent;
            const outputs = () =>
                ['total', 'page'].map((id) =>
                    root.querySelector(`#${id}`)!.getAttribute('aria-invalid'),
                );
            await vi.waitFor(() => expect(whole().rendered).not.toBe(''));
            await demoRuntimeSettled();

            expect(whole()).toMatchObject({ valid: false, stale: true });
            expect(whole().assertions.every((fact) => fact.refused)).toBe(true);
            const told = whole().errors.map((error) => error.message);
            expect(told[0]).toContain('Contributor 2');
            expect(whole().assertions.length).toBeGreaterThan(0);
            await expect(access()).rejects.toMatchObject({
                code: 'INVALID_INPUT',
            });
            expect(banner()).toContain('Annex');
            expect(banner()).not.toContain('Summary');
            await vi.waitFor(() => expect(outputs()).toEqual(['true', 'true']));
            expect(ui.store.get('annex').errors.map((e) => e.message)).toEqual(
                expect.arrayContaining([expect.stringMatching(unread)]),
            );

            await ui.store.publishRendered('annex', 'CONFIDENTIAL');
            await vi.waitFor(() => expect(whole().valid).toBe(true));
            await demoRuntimeSettled();
            expect(whole().stale).toBeUndefined();
            expect((await access()).granted).toBe(true);
            expect(banner()).not.toContain('Annex');
            await vi.waitFor(() => expect(outputs()).toEqual([null, null]));
        },
    );
});
