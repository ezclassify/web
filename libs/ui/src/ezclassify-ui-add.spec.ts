/**
 * Pages the host cannot edit: `ui.add` and `ui.remove` mark up an element a
 * script finds on the page, and the runtime reads attributes a script sets
 * after initialization the way it reads the page's HTML.
 *
 * Each case drives `EzClassifyUI` through the real engine over the reference
 * scheme (`level` rolls up by max) and reads what a host reads: the outputs it
 * placed, the store, and the `ezclassify:host-error` events.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EzClassifyUI } from './ezclassify-ui';
import { connectDemoContext } from '../../../test-support/demo-runtime';

const fixtures = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../vendor/spec/fixtures/v1',
);

async function reference() {
    return await connectDemoContext({
        draft: {
            scheme: JSON.parse(
                readFileSync(resolve(fixtures, 'ref-scheme-1.json'), 'utf8'),
            ),
        },
    });
}

let root: HTMLElement;
const instances: EzClassifyUI[] = [];
let errors: string[] = [];
const collect = (e: Event) =>
    errors.push((e as CustomEvent<{ code: string }>).detail.code);

async function mount(): Promise<EzClassifyUI> {
    const ui = new EzClassifyUI(await reference(), { root });
    instances.push(ui);
    return ui;
}

function el(id: string): HTMLInputElement {
    return root.querySelector<HTMLInputElement>(`#${id}`)!;
}

async function ready(ui: EzClassifyUI): Promise<void> {
    await expect.poll(() => ui.isReady).toBe(true);
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    errors = [];
    root = document.createElement('div');
    document.body.appendChild(root);
    root.addEventListener('ezclassify:host-error', collect);
});

afterEach(() => {
    for (const ui of instances.splice(0)) ui.destroy();
    root.remove();
    vi.restoreAllMocks();
});

describe('ui.add', () => {
    it('marks up an element after initialization and reads it as the HTML would', async () => {
        root.innerHTML = `
            <input id="memo" data-ezclassify-marking value="LOW">
            <input id="title" value="HIGH">
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        await expect.poll(() => el('page').value).toBe('LOW');

        ui.add(el('title'), 'marking');

        expect(el('title').getAttribute('data-ezclassify-controller')).toBe(
            'marking',
        );
        expect(ui.components.has(el('title'))).toBe(true);
        await expect.poll(() => el('page').value).toBe('HIGH');
        expect(ui.store.get('title').rendered).toBe('HIGH');
    });

    it('marks up an element before initialization has finished', async () => {
        root.innerHTML = `
            <input id="title" value="HIGH">
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        expect(ui.isReady).toBe(false);

        ui.add(el('title'), 'marking');

        await ready(ui);
        await expect.poll(() => el('page').value).toBe('HIGH');
    });

    it('reads an element inside a whole container as a part of that whole', async () => {
        root.innerHTML = `
            <form data-ezclassify-whole="doc">
                <input id="doc" data-ezclassify-marking value="LOW">
                <input id="section" value="HIGH">
                <input type="hidden" id="doc-parts" data-ezclassify-aggregate="doc">
            </form>`;
        const ui = await mount();
        await ready(ui);

        ui.add(el('section'), 'marking');

        await expect.poll(() => el('doc-parts').value).toBe('HIGH');
    });

    it('reads an element inside a collection as a member of it', async () => {
        root.innerHTML = `
            <section data-ezclassify-collection="folder">
                <input id="memo" value="MED">
                <input type="hidden" id="folder-out" data-ezclassify-aggregate="folder">
            </section>`;
        const ui = await mount();
        await ready(ui);

        ui.add(el('memo'), 'marking');

        await expect.poll(() => el('folder-out').value).toBe('MED');
    });

    it('writes the attributes it is given in the attribute vocabulary', async () => {
        root.innerHTML = `
            <input id="doc" data-ezclassify-marking value="LOW">
            <input id="section" value="HIGH">
            <input type="hidden" id="doc-parts" data-ezclassify-aggregate="doc">`;
        const ui = await mount();
        await ready(ui);

        ui.add(el('section'), 'marking', { partOf: 'doc' });

        expect(el('section').getAttribute('data-ezclassify-part-of')).toBe(
            'doc',
        );
        await expect.poll(() => el('doc-parts').value).toBe('HIGH');
    });

    it('refuses an element inside an ignored subtree, failing the page closed', async () => {
        root.innerHTML = `
            <input id="memo" data-ezclassify-marking value="LOW">
            <div data-ezclassify-ignore>
                <input id="quoted" value="HIGH">
            </div>
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        await expect.poll(() => el('page').value).toBe('LOW');

        ui.add(el('quoted'), 'marking');

        expect(errors).toContain('marked-in-ignore');
        expect(ui.components.has(el('quoted'))).toBe(false);
        await expect
            .poll(() => el('page').getAttribute('aria-invalid'))
            .toBe('true');
        expect(el('page').value).toBe('LOW');
    });

    it('refuses a controller it does not know and leaves the element as it was', async () => {
        root.innerHTML = `<input id="title" value="HIGH">`;
        const ui = await mount();

        expect(() => ui.add(el('title'), 'MarkingField' as never)).toThrowError(
            TypeError,
        );
        expect(() =>
            ui.add(el('title'), 'marking', { controller: 'banner' }),
        ).toThrowError(TypeError);
        expect(() =>
            ui.add(el('title'), 'marking', { 'part-of': 'doc' }),
        ).toThrowError(TypeError);
        expect(el('title').getAttributeNames()).toEqual(['id', 'value']);
    });

    it('refuses an element outside its root', async () => {
        const ui = await mount();
        const outside = document.createElement('input');
        document.body.appendChild(outside);
        try {
            expect(() => ui.add(outside, 'marking')).toThrowError(
                /inside this EzClassifyUI's root/,
            );
            expect(() => ui.add(root, 'marking')).toThrowError(
                /inside this EzClassifyUI's root/,
            );
        } finally {
            outside.remove();
        }
    });
});

describe('ui.remove', () => {
    it('removes the controller and attributes add wrote, and the page reads without it', async () => {
        root.innerHTML = `
            <input id="memo" data-ezclassify-marking value="LOW">
            <input id="title" value="HIGH">
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        ui.add(el('title'), 'marking');
        await expect.poll(() => el('page').value).toBe('HIGH');

        ui.remove(el('title'));

        expect(el('title').getAttributeNames()).toEqual(['id', 'value']);
        expect(ui.components.has(el('title'))).toBe(false);
        await expect.poll(() => el('page').value).toBe('LOW');
    });

    it("puts back the page's own attributes", async () => {
        root.innerHTML = `
            <input id="doc" data-ezclassify-marking value="LOW">
            <input id="other" data-ezclassify-marking value="LOW">
            <input id="section" data-ezclassify-part-of="doc" value="HIGH">
            <input type="hidden" id="doc-parts" data-ezclassify-aggregate="doc">`;
        const ui = await mount();
        await ready(ui);
        ui.add(el('section'), 'marking', { partOf: 'other' });

        ui.remove(el('section'));

        expect(el('section').getAttribute('data-ezclassify-part-of')).toBe(
            'doc',
        );
        expect(el('section').hasAttribute('data-ezclassify-controller')).toBe(
            false,
        );
    });

    it('leaves an element add never touched alone', async () => {
        root.innerHTML = `
            <input id="memo" data-ezclassify-controller="marking" value="LOW">
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        await expect.poll(() => el('page').value).toBe('LOW');

        ui.remove(el('memo'));

        expect(el('memo').getAttribute('data-ezclassify-controller')).toBe(
            'marking',
        );
        expect(ui.components.has(el('memo'))).toBe(true);
    });

    it('goes with the runtime when it is destroyed', async () => {
        root.innerHTML = `<input id="title" value="HIGH">`;
        const ui = await mount();
        await ready(ui);
        ui.add(el('title'), 'marking', { partOf: 'doc' });

        ui.destroy();

        expect(el('title').getAttributeNames()).toEqual(['id', 'value']);
    });
});

describe('attributes a script sets after initialization', () => {
    it('reads a marking a script declares, and drops it when the script removes it', async () => {
        root.innerHTML = `
            <input id="memo" data-ezclassify-marking value="LOW">
            <input id="title" value="HIGH">
            <input type="hidden" id="page" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        await expect.poll(() => el('page').value).toBe('LOW');

        el('title').setAttribute('data-ezclassify-controller', 'marking');
        await expect.poll(() => el('page').value).toBe('HIGH');
        expect(ui.components.has(el('title'))).toBe(true);

        el('title').removeAttribute('data-ezclassify-controller');
        await expect.poll(() => el('page').value).toBe('LOW');
        expect(ui.components.has(el('title'))).toBe(false);
    });

    it('moves a marking into a whole when a script declares the container', async () => {
        root.innerHTML = `
            <form id="form">
                <input id="doc" data-ezclassify-marking value="LOW">
                <input id="section" data-ezclassify-marking value="HIGH">
            </form>
            <input type="hidden" id="doc-parts" data-ezclassify-aggregate="doc">`;
        const ui = await mount();
        await ready(ui);

        el('form').setAttribute('data-ezclassify-whole', 'doc');

        await expect.poll(() => el('doc-parts').value).toBe('HIGH');
    });

    it('shows a picker host again when its controller is taken off', async () => {
        root.innerHTML = `<input id="pick" value="">`;
        const ui = await mount();
        await ready(ui);
        const field = el('pick');

        ui.add(field, 'select');
        expect(field.style.display).toBe('none');
        expect(
            field.nextElementSibling?.hasAttribute('data-ezclassify-mount'),
        ).toBe(true);

        ui.remove(field);
        expect(field.style.display).toBe('');
        expect(field.nextElementSibling).toBeNull();
    });
});

describe('host actions on a marking control', () => {
    function markOf(field: HTMLElement): HTMLElement {
        return field
            .closest('.marking-field-wrap')!
            .querySelector<HTMLElement>('.ez-status-mark')!;
    }

    async function mountField() {
        root.innerHTML = `
            <button id="open" type="button">Open the helper</button>
            <input id="title" value="HIGH">`;
        const ui = await mount();
        await ready(ui);
        ui.add(el('title'), 'marking');
        return ui;
    }

    it('opens the helper from a host button and returns focus to it on close', async () => {
        const ui = await mountField();
        const button = root.querySelector<HTMLElement>('#open')!;
        button.focus();

        expect(ui.openHelper(el('title'))).toBe('done');
        const mark = markOf(el('title'));
        expect(mark.getAttribute('aria-expanded')).toBe('true');
        const tip = document.getElementById(
            mark.getAttribute('aria-describedby')!,
        )!;
        expect(tip.contains(document.activeElement)).toBe(true);

        expect(ui.closeHelper(el('title'))).toBe('done');
        expect(mark.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(button);
    });

    it('returns focus to the element the host names', async () => {
        const ui = await mountField();
        const button = root.querySelector<HTMLElement>('#open')!;

        ui.openHelper(el('title'), { returnFocus: button });
        ui.closeHelper(el('title'));

        expect(document.activeElement).toBe(button);
    });

    it('answers done when the helper is already in the state asked for', async () => {
        const ui = await mountField();

        expect(ui.closeHelper(el('title'))).toBe('done');
        expect(ui.openHelper(el('title'))).toBe('done');
        expect(ui.openHelper(el('title'))).toBe('done');
    });

    it('moves focus into the control', async () => {
        const ui = await mountField();
        root.querySelector<HTMLElement>('#open')!.focus();

        expect(ui.focusControl(el('title'))).toBe('done');
        expect(
            el('title')
                .closest('.marking-field-wrap')!
                .contains(document.activeElement),
        ).toBe(true);
    });

    it('says not-mounted for an element no control is mounted on', async () => {
        const ui = await mountField();
        const button = root.querySelector<HTMLElement>('#open')!;

        expect(ui.openHelper(button)).toBe('not-mounted');
        expect(ui.closeHelper(button)).toBe('not-mounted');
        expect(ui.focusControl(button)).toBe('not-mounted');
    });

    it('says not-mounted after the runtime is destroyed', async () => {
        const ui = await mountField();
        ui.destroy();

        expect(ui.openHelper(el('title'))).toBe('not-mounted');
        expect(ui.closeHelper(el('title'))).toBe('not-mounted');
        expect(ui.focusControl(el('title'))).toBe('not-mounted');
    });

    it('says disabled for a disabled control and leaves its helper closed', async () => {
        const ui = await mountField();
        const mark = markOf(el('title'));
        el('title').disabled = true;

        expect(ui.openHelper(el('title'))).toBe('disabled');
        expect(ui.closeHelper(el('title'))).toBe('disabled');
        expect(ui.focusControl(el('title'))).toBe('disabled');
        expect(mark.getAttribute('aria-expanded')).not.toBe('true');
    });

    it('says unavailable for a control that has no helper', async () => {
        root.innerHTML = `<input id="view" type="hidden" data-ezclassify-aggregate>`;
        const ui = await mount();
        await ready(ui);
        root.insertAdjacentHTML('beforeend', '<div id="banner"></div>');
        ui.add(root.querySelector<HTMLElement>('#banner')!, 'banner', {
            aggregate: true,
        });

        const banner = root.querySelector<HTMLElement>('#banner')!;
        expect(ui.openHelper(banner)).toBe('unavailable');
        expect(ui.closeHelper(banner)).toBe('unavailable');
        expect(ui.focusControl(banner)).toBe('unavailable');
    });
    it('hands a guide answer to the control mounted on the element and returns its result', async () => {
        const ui = await mountField();
        const panel = root.querySelector<HTMLElement>('#open')!;
        const answer = vi.fn(async () => 'busy' as const);
        (ui as unknown as { mounted: Map<HTMLElement, unknown> }).mounted.set(
            panel,
            { answer },
        );

        expect(await ui.answerFinding(panel, 'f-1', 'accepted', 'why')).toBe(
            'busy',
        );
        expect(answer).toHaveBeenCalledWith('f-1', 'accepted', 'why');
    });

    it('says not-mounted for an answer to an element no control is mounted on, and after destroy', async () => {
        const ui = await mountField();
        const button = root.querySelector<HTMLElement>('#open')!;

        expect(await ui.answerFinding(button, 'f-1', 'accepted')).toBe(
            'not-mounted',
        );
        ui.destroy();
        expect(await ui.answerFinding(el('title'), 'f-1', 'accepted')).toBe(
            'not-mounted',
        );
    });

    it('says unavailable for an answer to a control that takes none', async () => {
        const ui = await mountField();

        expect(await ui.answerFinding(el('title'), 'f-1', 'accepted')).toBe(
            'unavailable',
        );
    });
});
