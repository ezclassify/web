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
});
