/**
 * Measure distinct calls for a two-scope report in the runtime. A hidden flow,
 * banners, facets, fields and paragraphs share the same store. The client can
 * share identical reads. A committed label should reach the whole and its
 * sibling host without waiting for a separate render.
 */
import { reportDraft } from '../../test-fixtures/report-flow-scheme';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { publishFacetSelection } from '../facet-binding';

const FORM = `<form id="root" data-ezclassify-whole="doc">
    <input id="title" data-ezclassify-controller="marked-input">
    <textarea id="body" data-ezclassify-controller="marked-textarea"></textarea>
    <input type="hidden" id="doc" data-ezclassify-marking>
    <input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="label" data-ezclassify-bound-to="doc">
    <div hidden>
        <input id="guided" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="label" data-ezclassify-bound-to="doc">
        <textarea id="block" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="origin" data-ezclassify-format="origin/block"
            data-ezclassify-required-when="prioritized" data-ezclassify-bound-to="doc"></textarea>
    </div>
    <div id="printed" data-ezclassify-controller="banner" data-ezclassify-source="doc"
        data-ezclassify-scope="origin" data-ezclassify-format="origin/block"></div>
    <div id="declared" data-ezclassify-controller="banner" data-ezclassify-source="doc"></div>
    <div id="computed" data-ezclassify-controller="banner" data-ezclassify-aggregate="doc"></div>
</form>`;

/** The scheme calls that reach the runtime. */
const WIRE = [
    'process',
    'validate',
    'render',
    'scan',
    'suggest',
    'aggregate',
    'aggregateAssertions',
    'checkCoverage',
] as const;

let ui: EzClassifyUI | undefined;
let releaseFacets: (() => void)[] = [];
afterEach(() => {
    releaseFacets.forEach((release) => release());
    releaseFacets = [];
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Let debounces run out, then wait for the runtime to stop being asked. */
async function settle() {
    await wait(450);
    await demoRuntimeSettled();
    await wait(60);
    await demoRuntimeSettled();
}

type Call = { method: string; args: unknown[] };

/** Record every wire call the UI makes through `client`. */
function recordCalls(client: EzClassifyClient): Call[] {
    const calls: Call[] = [];
    const scheme = client.scheme as unknown as Record<
        string,
        (...args: unknown[]) => unknown
    >;
    for (const method of WIRE) {
        if (typeof scheme[method] !== 'function') continue;
        const original = scheme[method].bind(scheme);
        vi.spyOn(scheme, method).mockImplementation((...args: unknown[]) => {
            calls.push({ method, args });
            return original(...args);
        });
    }
    return calls;
}

async function mount(wrap?: (client: EzClassifyClient) => void) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext(reportDraft());
    const calls = recordCalls(client);
    wrap?.(client);
    document.body.innerHTML = FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(asContext(client), { root });
    await ready;
    await settle();
    // Two facets of the origin block, as an app's facet controls hold them.
    releaseFacets = ['origin_type', 'release_type'].map((category) =>
        ui!.store.subscribeFacet('doc', category, () => {}),
    );
    await settle();
    const q = <T extends HTMLElement>(id: string) =>
        root.querySelector<T>(`#${id}`)!;
    return {
        calls,
        ui,
        doc: q<HTMLInputElement>('doc'),
        guided: q<HTMLInputElement>('guided'),
        header: q<HTMLInputElement>('header'),
        body: q<HTMLTextAreaElement>('body'),
    };
}

/** Type a marking into a marking field and press Enter. */
async function enter(native: HTMLElement, text: string) {
    const editor = native
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    editor.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    return editor;
}

/** The distinct calls made since `from`. */
function distinct(calls: Call[], from: number) {
    return new Set(
        calls
            .slice(from)
            .map(
                (call) =>
                    `${call.method} ${JSON.stringify(call.args, (key, value) =>
                        key === 'signal' ? undefined : value,
                    )}`,
            ),
    );
}

describe('the wire activity of a report form, from the demo runtime', () => {
    it('asks only what each change raises', async () => {
        const { calls, ui, header, body } = await mount();

        let from = calls.length;
        const editor = await enter(header, 'HIGH');
        editor.blur();
        editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        await settle();
        // The field makes six reads, the store three (the choices of the
        // other scope are asked on their own), and the rollup and
        // part fields three. The hidden flow still checks the other scope
        // and the whole and writes its step. Choices wait until it opens.
        expect(distinct(calls, from).size).toBe(15);
        expect(calls.slice(from)).toContainEqual({
            method: 'process',
            args: [
                '',
                expect.objectContaining({
                    scope: 'origin',
                    document: { parts: [] },
                }),
            ],
        });

        from = calls.length;
        await publishFacetSelection(ui.store, 'doc', 'origin_type', ['COPIED']);
        await settle();
        // A facet change still updates both scopes, the document, its
        // condition, its other scope's choices and its rollup. The hidden flow needs no choices.
        expect(distinct(calls, from).size).toBe(10);

        from = calls.length;
        body.focus();
        body.value = '(H) some text';
        body.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(600);
        await settle();
        const typed = calls.slice(from);
        expect(typed.filter((call) => call.method === 'scan')).toHaveLength(1);
        expect(typed.filter((call) => call.method === 'validate')).toEqual([]);
    });

    it('shows a committed marking in the whole and its sibling host without waiting for a write', async () => {
        // Every write is held: a view that waits for one never paints.
        const { doc, guided, header } = await mount((client) => {
            vi.spyOn(client.scheme, 'render').mockImplementation(
                () => new Promise(() => {}),
            );
        });
        await enter(header, 'HIGH');
        await vi.waitFor(() => {
            expect(doc.value).toBe('HIGH');
            expect(guided.value).toBe('HIGH');
        });
    });
});
