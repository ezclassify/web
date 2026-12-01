/**
 * An `EzClassifyUI` over a remote Context it has to load: what mounts while the
 * load runs, what happens when a later answer reports that the composition
 * moved, and what happens when a load fails.
 *
 * The Context is the demo runtime's Cedar Valley, read through a stand-in that
 * controls its `load()` and can refuse its synchronous reads the way a client
 * refuses them after a move, with an error whose `code` is `NOT_LOADED`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextAdapter } from '@ezclassify/types';
import { EzClassifyUI } from './ezclassify-ui';
import { MarkedTextArea } from './components/marked-text-area';
import { connectDemoContext } from '../../../test-support/demo-runtime';
import { expectConsoleError } from '../../../test-support/fail-on-console-error';

/** The members of a scheme or guide view that answer synchronously. */
const SYNCHRONOUS = new Set([
    'getScheme',
    'getSchemeMeta',
    'listCategories',
    'getConceptsInCategory',
    'getFormatCoverage',
    'uncoveredAssertions',
    'listGuideMeta',
    'getGuideMeta',
    'listGuides',
]);

/**
 * A Cedar Valley Context whose loads run as the test says. Its synchronous
 * reads refuse until a load succeeds, and again after `move()` until the next
 * one does.
 */
async function controlled() {
    const client = await connectDemoContext({ contextId: 'cedar-valley' });
    let refusing = true;
    let held: (() => void) | null = null;
    const failures: Error[] = [];
    let hold = false;
    const load = vi.fn(async () => {
        const failure = failures.shift();
        if (failure) throw failure;
        if (hold) await new Promise<void>((resolve) => (held = resolve));
        refusing = false;
    });
    const refusal = () =>
        Object.assign(new Error('Call load() first.'), {
            code: 'NOT_LOADED',
        });
    const surfaces = new Map<object, object>();
    const surface = <T extends object>(view: T): T => {
        let wrapped = surfaces.get(view) as T | undefined;
        if (!wrapped) {
            wrapped = new Proxy(view, {
                get(target, property) {
                    const value = Reflect.get(target, property, target);
                    if (typeof value !== 'function') return value;
                    return (...args: unknown[]) => {
                        if (
                            typeof property === 'string' &&
                            SYNCHRONOUS.has(property) &&
                            refusing
                        ) {
                            throw refusal();
                        }
                        return value.apply(target, args);
                    };
                },
            });
            surfaces.set(view, wrapped);
        }
        return wrapped;
    };
    const context = new Proxy(client, {
        get(target, property) {
            if (property === 'load') return load;
            const value = Reflect.get(target, property, target);
            if (
                (property === 'scheme' || property === 'guide') &&
                value &&
                typeof value === 'object'
            ) {
                return surface(value as object);
            }
            return typeof value === 'function' ? value.bind(target) : value;
        },
    }) as unknown as ContextAdapter;
    return {
        context,
        client,
        load,
        move: () => {
            refusing = true;
        },
        hold: () => {
            hold = true;
        },
        release: () => {
            hold = false;
            held?.();
        },
        failNext: (error: Error) => failures.push(error),
    };
}

let root: HTMLElement;
let ui: EzClassifyUI | null;

beforeEach(() => {
    document.body.innerHTML = '';
    root = document.createElement('div');
    document.body.appendChild(root);
    ui = null;
});

afterEach(() => {
    ui?.destroy();
    root.remove();
});

function field(id: string, value = ''): HTMLInputElement {
    const input = document.createElement('input');
    input.id = id;
    input.value = value;
    input.setAttribute('data-ezclassify-controller', 'marking');
    root.appendChild(input);
    return input;
}

describe('while the first load runs', () => {
    it('mounts an element added meanwhile once, when the load settles', async () => {
        const source = await controlled();
        source.hold();
        const first = field('first', 'PUBLIC');
        ui = new EzClassifyUI(source.context, { root });
        const added = document.createElement('input');
        added.id = 'added';
        root.appendChild(added);
        ui.add(added, 'marking');
        expect(ui.components.has(first)).toBe(false);
        expect(ui.components.has(added)).toBe(false);

        source.release();
        await expect.poll(() => ui!.isReady).toBe(true);

        expect(ui.components.has(first)).toBe(true);
        expect(ui.components.has(added)).toBe(true);
        expect(added.parentElement?.querySelectorAll('#added')).toHaveLength(1);
        expect(source.load).toHaveBeenCalledTimes(1);
    });

    it('leaves nothing attached when destroyed before the load settles', async () => {
        const source = await controlled();
        source.hold();
        const input = field('doc', 'PUBLIC');
        ui = new EzClassifyUI(source.context, { root });
        ui.destroy();
        source.release();
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(ui.components.size).toBe(0);
        expect(input.hasAttribute('data-ezclassify-mounted')).toBe(false);
        expect(ui.domObserver).toBeNull();
        expect(ui.isReady).toBe(false);
    });

    it('watches the page once, from when the load settles', async () => {
        const source = await controlled();
        source.hold();
        field('doc', 'PUBLIC');
        const observeDOM = vi.spyOn(
            EzClassifyUI.prototype as unknown as { observeDOM: () => void },
            'observeDOM',
        );
        ui = new EzClassifyUI(source.context, { root });
        expect(observeDOM).not.toHaveBeenCalled();
        expect(ui.domObserver).toBeNull();

        source.release();
        await expect.poll(() => ui!.isReady).toBe(true);

        expect(observeDOM).toHaveBeenCalledTimes(1);
        expect(ui.domObserver).not.toBeNull();
        observeDOM.mockRestore();
    });
});

describe('when an answer reports that the composition moved', () => {
    it('loads once more, and a publish and a field read afterwards never throw to the host', async () => {
        const source = await controlled();
        const input = field('doc', 'PUBLIC');
        // A plain marking input commits what is typed on blur.
        input.removeAttribute('data-ezclassify-controller');
        input.setAttribute('data-ezclassify-marking', '');
        ui = new EzClassifyUI(source.context, { root });
        await expect.poll(() => ui!.isReady).toBe(true);
        const errors: unknown[] = [];
        root.addEventListener('ezclassify:host-error', (event) =>
            errors.push((event as CustomEvent).detail),
        );

        source.move();
        await ui.store.publishRendered('doc', 'INTERNAL');
        await expect.poll(() => source.load.mock.calls.length).toBe(2);
        await expect.poll(() => input.value).toBe('INTERNAL');

        input.value = 'PUBLIC';
        input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
        await expect.poll(() => ui!.store.get('doc').rendered).toBe('PUBLIC');

        expect(source.load).toHaveBeenCalledTimes(2);
        expect(errors).toEqual([]);
    });

    it('reloads only the Context that moved', async () => {
        const moved = await controlled();
        const still = await controlled();
        root.innerHTML = `
            <section data-ezclassify-context="moved"><input id="a" data-ezclassify-controller="marking" value="PUBLIC"></section>
            <section data-ezclassify-context="still"><input id="b" data-ezclassify-controller="marking" value="PUBLIC"></section>`;
        ui = new EzClassifyUI(
            { contexts: { moved: moved.context, still: still.context } },
            { root },
        );
        await expect.poll(() => ui!.isReady).toBe(true);
        const stillField = root.querySelector<HTMLElement>('#b')!;
        const mountedBefore = ui.components.get(stillField);

        moved.move();
        await ui.store.publishRendered('a', 'INTERNAL');
        await expect.poll(() => moved.load.mock.calls.length).toBe(2);
        await expect
            .poll(() => ui!.components.has(root.querySelector('#a')!))
            .toBe(true);

        expect(still.load).toHaveBeenCalledTimes(1);
        expect(ui.components.get(stillField)).toBe(mountedBefore);
    });
});

describe('when a load fails', () => {
    it('reports every element, and clears the reports when a later load succeeds', async () => {
        const source = await controlled();
        // The first load, and the one reading the field starts again.
        source.failNext(new Error('runtime unavailable'));
        source.failNext(new Error('runtime unavailable'));
        const input = field('doc', 'PUBLIC');
        const errors: Array<{ code: string; message: string }> = [];
        root.addEventListener('ezclassify:host-error', (event) =>
            errors.push((event as CustomEvent).detail),
        );
        ui = new EzClassifyUI(source.context, { root });
        await expect.poll(() => source.load.mock.calls.length).toBe(2);
        await expect.poll(() => errors.length).toBeGreaterThan(0);
        for (const error of errors) {
            expect(error.code).toBe('context-unresolved');
            expect(error.message).toContain('runtime unavailable');
        }
        expect(ui.components.has(input)).toBe(false);

        // Adding an element reads its Context, which loads it again.
        const added = document.createElement('input');
        added.id = 'added';
        root.appendChild(added);
        ui.add(added, 'marking');

        await expect.poll(() => ui!.components.has(input)).toBe(true);
        expect(ui.components.has(added)).toBe(true);
        expect(input.getAttribute('aria-invalid')).not.toBe('true');
        expect(source.load).toHaveBeenCalledTimes(3);
        // Each report was logged once, the added element's included.
        for (const error of errors) expectConsoleError(error.message);
    });
});

describe('a component mounted on its own', () => {
    it('loads the Context it is handed before it reads it', async () => {
        const source = await controlled();
        const container = document.createElement('div');
        container.appendChild(document.createElement('textarea'));
        root.appendChild(container);
        const area = new MarkedTextArea();

        await area.init(container, source.context);

        expect(source.load).toHaveBeenCalledTimes(1);
        area.destroy();
    });
});
