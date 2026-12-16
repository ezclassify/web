/**
 * A marking placed in another under a scheme with no parts. The scheme has no
 * part role, so each one is read as a whole, and the marking it sits in is held
 * to covering it: the engine's coverage check says which one it does not cover,
 * and that is reported on that one. Nothing is asked in the part role, which
 * such a scheme refuses.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { fill, t } from '../i18n';

let root: HTMLDivElement;
let ui: EzClassifyUI | undefined;
let coverageErrors: Array<{ childId: string; parentId: string }>;
let validations: Map<string, Record<string, unknown>>;

beforeEach(() => {
    document.body.innerHTML = '';
    root = document.createElement('div');
    document.body.append(root);
    coverageErrors = [];
    validations = new Map();
    root.addEventListener('ezclassify:coverage-error', (event) => {
        const { childId, parentId } = (event as CustomEvent).detail;
        coverageErrors.push({ childId, parentId });
    });
    root.addEventListener('ezclassify:validation', (event) => {
        const target = event.target as HTMLElement;
        if (target.id)
            validations.set(
                target.id,
                (event as CustomEvent<Record<string, unknown>>).detail,
            );
    });
});

afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
});

/**
 * Mount a marking and one marking placed in it, each holding the given text,
 * and wait until the runtime has answered everything the page asked.
 */
async function mount(
    whole: string,
    member: string,
    other?: string,
): Promise<void> {
    const placed = (id: string, value: string) =>
        `<input type="text" id="${id}" value="${value}" data-ezclassify-part-of="doc" data-ezclassify-controller="marking">`;
    root.innerHTML =
        `<input type="text" id="doc" value="${whole}" data-ezclassify-controller="marking">` +
        placed('member', member) +
        (other === undefined ? '' : placed('other', other));
    const context = await connectDemoContext({ contextId: 'tlp' });
    const ready = new Promise((resolve) =>
        root.addEventListener('ezclassify:ready', resolve, { once: true }),
    );
    ui = new EzClassifyUI(asContext(context as never), { root });
    await ready;
    await demoRuntimeSettled();
    // Mount can finish its own coverage check before we request another.
    // Count the events from a single, explicitly awaited rollup.
    coverageErrors.length = 0;
    await ui.recalculate();
    await demoRuntimeSettled();
}

/** Everything the field of `id` shows, its findings included. */
function shown(id: string): string {
    return (
        root.querySelector(`#${id}`)!.closest('.marking-field-wrap')!
            .textContent ?? ''
    );
}

describe('a marking placed in another under a scheme with no parts', () => {
    it('reads a valid one as a whole and reports it covered', async () => {
        await mount('TLP:AMBER', 'TLP:GREEN');
        expect(shown('member')).not.toContain(t('composer.unverified'));
        expect(validations.get('member')).toMatchObject({
            valid: true,
            parentRendered: 'TLP:AMBER',
            childRendered: 'TLP:GREEN',
        });
        expect(coverageErrors).toEqual([]);
    });

    it("shows an invalid one the engine's own finding, not a failed check", async () => {
        await mount('TLP:AMBER', 'TLP:GREEN TLP:RED');
        expect(shown('member')).not.toContain(t('composer.unverified'));
        expect(
            root
                .querySelector('#member')!
                .closest('.marking-field-wrap')!
                .querySelector('[aria-invalid="true"]'),
        ).not.toBeNull();
        expect(coverageErrors).toEqual([]);
    });

    it('reports one the marking it sits in does not cover, on that one', async () => {
        await mount('TLP:GREEN', 'TLP:RED');
        expect(coverageErrors).toEqual([
            { childId: 'member', parentId: 'doc' },
        ]);
        const message = fill(t('coverage.memberMissing'), {
            covering: 'TLP:GREEN',
            labels: 'TLP:RED',
        });
        expect(validations.get('member')).toMatchObject({
            valid: false,
            error: message,
        });
        expect(shown('member')).toContain(message);
        expect(shown('member')).not.toContain(t('composer.unverified'));
    });

    it('reports only the one that is not covered when several sit in it', async () => {
        await mount('TLP:GREEN', 'TLP:RED', 'TLP:GREEN');
        expect(coverageErrors).toEqual([
            { childId: 'member', parentId: 'doc' },
        ]);
        expect(validations.get('other')).toMatchObject({ valid: true });
        expect(shown('other')).not.toContain('TLP:RED');
    });

    it('still reports an uncovered one beside one the engine cannot read', async () => {
        await mount('TLP:GREEN', 'TLP:RED', 'TLP:GREEN TLP:RED');
        expect(coverageErrors).toEqual([
            { childId: 'member', parentId: 'doc' },
        ]);
        expect(validations.get('member')).toMatchObject({ valid: false });
    });

    it('keeps the finding when the uncovered one is published again', async () => {
        await mount('TLP:GREEN', 'TLP:AMBER');
        const message = (labels: string) =>
            fill(t('coverage.memberMissing'), {
                covering: 'TLP:GREEN',
                labels,
            });
        expect(shown('member')).toContain(message('TLP:AMBER'));

        await ui!.store.publishRendered('member', 'TLP:RED');
        await demoRuntimeSettled();
        await ui!.recalculate();
        await demoRuntimeSettled();
        expect(shown('member')).toContain(message('TLP:RED'));
    });

    it('compares nothing while the marking it sits in is empty', async () => {
        await mount('', 'TLP:RED');
        expect(shown('member')).not.toContain(t('composer.unverified'));
        expect(validations.get('member')).toMatchObject({ valid: true });
        expect(coverageErrors).toEqual([]);
    });
});
