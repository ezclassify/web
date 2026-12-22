/**
 * Host Form Contract (ARCHITECTURE.md): the enhanced native field stays in the
 * DOM, holds the rendered value, and emits its NORMAL bubbling form events when
 * that value changes. A host may keep an ordinary
 * `form.addEventListener('input', ...)` and never subscribe to any ezclassify:*
 * event. These specs pin the native-event side of that contract for the code
 * paths that write the field value programmatically: picker-driven edits,
 * template inserts, and the plain-bind blur commit.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { rowFor } from './components/composer/composer-harness';
import type { RemoteContextSchemeEngineAdapter } from '@ezclassify/types';
import { EzClassifyUI } from './ezclassify-ui';
import { MarkedInput } from './components/marked-input';
import { asContext } from '../test-fixtures/as-context';
import { whenReady } from '../test-fixtures/when-ready';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../test-support/demo-runtime';

async function createMarkedEngine(): Promise<RemoteContextSchemeEngineAdapter> {
    return (
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'contract-test',
                        version: '1.0.0',
                        name: 'Contract Test',
                        description: 'Contract Test test fixture.',
                        data: {
                            concepts: [
                                {
                                    id: 'U',
                                    name: 'Unrestricted',
                                    views: { default: 'U' },
                                    categories: ['level'],
                                    parents: [],
                                    aliases: [],
                                    position: 1,
                                    rank: 1,
                                },
                                {
                                    id: 'S',
                                    name: 'Sealed',
                                    views: { default: 'S' },
                                    categories: ['level'],
                                    parents: [],
                                    aliases: [],
                                    position: 2,
                                    rank: 2,
                                },
                            ],
                            categories: [
                                {
                                    id: 'level',
                                    label: 'Level',

                                    single: true,
                                    rollup: 'max',
                                    position: 1,
                                },
                            ],
                        },
                        rules: [],
                        part: {
                            embedded: [
                                {
                                    pattern: '\\(([^)]+)\\)',
                                    template: '({marking}) ',
                                },
                            ],
                            required: true,
                        },
                        render: {
                            default: 'portion',
                            formats: [
                                {
                                    id: 'portion',
                                    surface: 'marking',
                                    mode: 'inline',
                                    separator: '//',
                                    fields: [
                                        { category: 'level', separator: '/' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        })
    ).scheme as RemoteContextSchemeEngineAdapter;
}

let root: HTMLDivElement;
const activeForms: EzClassifyUI[] = [];

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = '';
    root = document.createElement('div');
    document.body.appendChild(root);
});

afterEach(() => {
    vi.restoreAllMocks();
    while (activeForms.length > 0) activeForms.pop()!.destroy();
    document.body.innerHTML = '';
});

/** Collect bubbling input events whose target is the given field. */
function collectFieldInputEvents(
    ancestor: HTMLElement,
    field: HTMLElement,
): Event[] {
    const events: Event[] = [];
    ancestor.addEventListener('input', (e) => {
        if (e.target === field) events.push(e);
    });
    return events;
}

describe('Host Form Contract: native input events', () => {
    it('marked-input: a picker-applied marking emits a native bubbling input event', async () => {
        const engine = await createMarkedEngine();
        root.innerHTML = `<form id="f"><input type="text" id="mi" data-ezclassify-controller="marked-input"></form>`;
        const forms = new EzClassifyUI(asContext(engine), { root });
        activeForms.push(forms);
        await whenReady(forms);

        const form = document.getElementById('f') as HTMLFormElement;
        const field = document.getElementById('mi') as HTMLInputElement;
        const events = collectFieldInputEvents(form, field);

        // Open the picker and commit a concept through the inline editor.
        field.focus();
        document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Enter',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            }),
        );
        await expect
            .poll(() => document.querySelector('.inline-editor-input'))
            .not.toBeNull();
        const editorInput = document.querySelector(
            '.inline-editor-input',
        ) as HTMLInputElement;
        expect(editorInput).toBeTruthy();
        editorInput.value = 'U';
        editorInput.setSelectionRange(1, 1);
        editorInput.dispatchEvent(new Event('input'));
        await demoRuntimeSettled();
        await expect.poll(() => rowFor('U')).toBeTruthy();
        // A row press fills the draft; Enter commits it (the composer's
        // commit table), and only the commit changes the field's value.
        const option = rowFor('U') as HTMLElement;
        expect(option).toBeTruthy();
        option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await demoRuntimeSettled();
        expect(editorInput.value.trim()).toBe('U');
        expect(field.value).toBe('');
        expect(events.length).toBe(0);
        editorInput.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
            }),
        );
        await expect.poll(() => field.value).toMatch(/\(U\)/);
        expect(events.length).toBeGreaterThan(0);
    });

    it('marked-input: an external setAssertions reflection stays silent', async () => {
        // External state (a store push, a host setAssertions call) is not a
        // change this field originated; re-announcing it would echo.
        const engine = await createMarkedEngine();
        root.innerHTML = `<form id="f"><input type="text" id="mi" data-ezclassify-controller="marked-input" value="(U) memo"></form>`;
        const forms = new EzClassifyUI(asContext(engine), { root });
        activeForms.push(forms);
        await whenReady(forms);

        const form = document.getElementById('f') as HTMLFormElement;
        const field = document.getElementById('mi') as HTMLInputElement;
        const comp = forms.components.get(field) as MarkedInput;
        const events = collectFieldInputEvents(form, field);

        comp.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'user',
            },
        ]);
        await expect.poll(() => field.value).toBe('(S) memo');
        await demoRuntimeSettled();
        expect(events).toHaveLength(0);
    });

    it('marked-textarea: the add-marking template insert emits a native input event', async () => {
        const engine = await createMarkedEngine();
        root.innerHTML = `<form id="f"><textarea id="ta" data-ezclassify-controller="marked-textarea">Body text.</textarea></form>`;
        const forms = new EzClassifyUI(asContext(engine), { root });
        activeForms.push(forms);
        await whenReady(forms);

        const form = document.getElementById('f') as HTMLFormElement;
        const field = document.getElementById('ta') as HTMLTextAreaElement;
        const events = collectFieldInputEvents(form, field);

        const touchAdd = root.querySelector(
            '.marked-textarea-touch-add',
        ) as HTMLButtonElement;
        touchAdd.click();
        await expect.poll(() => field.value).toContain('(');
        expect(events.length).toBeGreaterThan(0);
    });

    it('marked-textarea uses an unnamed editor and preserves the original form control', async () => {
        const engine = await createMarkedEngine();
        root.innerHTML = `
            <form>
                <label for="ta">Notes</label>
                <textarea id="ta" name="notes" data-ezclassify-controller="marked-textarea">Body text.</textarea>
            </form>`;
        const forms = new EzClassifyUI(asContext(engine), { root });
        const form = root.querySelector('form')!;
        const field = root.querySelector<HTMLTextAreaElement>('#ta')!;
        const editor = root.querySelector<HTMLTextAreaElement>(
            '.marked-textarea-input',
        )!;
        try {
            expect(field.hidden).toBe(true);
            expect(editor).not.toBe(field);
            expect(editor.name).toBe('');
            expect(editor.value).toBe(field.value);
            form.querySelector('label')!.click();
            expect(document.activeElement).toBe(editor);
            const events = collectFieldInputEvents(form, field);

            editor.value = '';
            editor.dispatchEvent(new Event('input', { bubbles: true }));
            expect(new FormData(form).getAll('notes')).toEqual(['']);
            expect(events).toHaveLength(1);

            form.reset();
            await expect.poll(() => editor.value).toBe('Body text.');
            expect(new FormData(form).getAll('notes')).toEqual(['Body text.']);
        } finally {
            forms.destroy();
        }
        expect(field.hidden).toBe(false);
        expect(root.querySelector('#ta')).toBe(field);
        expect(editor.isConnected).toBe(false);
    });

    it('plain bind: the blur-commit reformat emits a native input event; unchanged value emits none', async () => {
        const engine = await createMarkedEngine();
        root.innerHTML = `<form id="f"><input id="p" data-ezclassify-marking type="text" value="u" /></form>`;
        const forms = new EzClassifyUI(asContext(engine), { root });
        activeForms.push(forms);
        await whenReady(forms);

        const form = document.getElementById('f') as HTMLFormElement;
        const field = document.getElementById('p') as HTMLInputElement;
        const events = collectFieldInputEvents(form, field);

        const commit = async () => {
            const done = new Promise<void>((resolve) => {
                field.addEventListener('ezclassify:change', () => resolve(), {
                    once: true,
                });
            });
            field.dispatchEvent(new Event('blur'));
            await done;
        };

        // Wait for each commit before counting the native input events.
        field.value = 'u';
        await commit();
        expect(field.value).toBe('U');
        expect(events).toHaveLength(1);

        // Committing again with an unchanged value: no event.
        await commit();
        expect(events).toHaveLength(1);
    });
});
