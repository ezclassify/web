/**
 * InlineMarkingEditor: the inline editor MarkedInput and MarkedTextArea open
 * inside a marking. It is the shared composer's input, so these cases pin what
 * is specific to the editor (its inline input, its seeding, what it hands the
 * host on commit, where it mounts its live region) and re-run the field
 * family's commit table against it with the real engine. The table itself is
 * proven across all four fields in `composer/composer-contract.spec.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { InlineMarkingEditor } from './inline-marking-editor';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import type {
    Assertion,
    RemoteContextSchemeEngineAdapter,
} from '@ezclassify/types';
import {
    activeRow,
    allSurfaces,
    leave,
    openSurface,
    press,
    resultValue,
    rowFor,
    rowLabels,
    rows,
    typeText,
    wait,
} from './composer/composer-harness';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';

const toCtx = (eng: unknown) => schemeOnlyContext(eng as never);

async function createRealEngine(): Promise<RemoteContextSchemeEngineAdapter> {
    const concepts = [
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
        {
            id: 'NP',
            name: 'No Posting',
            views: { default: 'NP' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 1,
            rank: 1,
        },
        {
            id: 'SX',
            name: 'Studio X',
            views: { default: 'SX' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 5,
            rank: 1,
        },
        {
            id: 'TX',
            name: 'Team X',
            views: { default: 'TX' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 6,
            rank: 1,
        },
        {
            id: 'USE',
            name: 'Releasable',
            views: { default: 'USE' },
            list: 'rel_countries',
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 7,
            rank: 1,
        },
        {
            id: 'RED',
            name: 'Red Team',
            views: { default: 'RED' },
            categories: ['rel_countries'],
            parents: [],
            aliases: [],
            position: 1,
            rank: 1,
        },
        {
            id: 'SKY',
            name: 'Sky Team',
            views: { default: 'SKY' },
            categories: ['rel_countries'],
            parents: [],
            aliases: [],
            position: 2,
            rank: 1,
        },
        {
            id: 'MAIN',
            name: 'Our School',
            views: { default: 'OUR SCHOOL' },
            categories: ['branch'],
            parents: [],
            aliases: [],
            position: 1,
            rank: 1,
        },
    ];
    const categories = [
        {
            id: 'level',
            label: 'Level',
            single: true,
            rollup: 'max',
            position: 1,
        },
        {
            id: 'caveat',
            label: 'Caveat',
            single: false,
            rollup: 'union',
            position: 2,
        },
        {
            id: 'branch',
            label: 'Branch',
            single: true,
            rollup: 'max',
            position: 3,
        },
        {
            id: 'rel_countries',
            label: 'USE Countries',
            single: false,
            rollup: 'union',
            position: 4,
        },
    ];
    return (
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'ime-test',
                        version: '1.0.0',
                        name: 'InlineMarkingEditor Test',
                        description: 'InlineMarkingEditor Test test fixture.',
                        data: { concepts: concepts, categories },
                        rules: [
                            {
                                id: 'rel-countries-require-rel',
                                when: {
                                    category: 'rel_countries',
                                    is: 'has_content',
                                },
                                action: 'add',
                                target: 'USE',
                                category: 'caveat',
                            },
                        ],
                        render: {
                            default: 'default',
                            formats: [
                                {
                                    id: 'default',
                                    surface: 'marking',
                                    mode: 'inline',
                                    separator: '//',
                                    // Deliberately binds no field to 'branch':
                                    // that category's concept is
                                    // certain/asserted but never rendered.
                                    //
                                    // USE heads rel_countries, so a header and
                                    // the list it heads are paired in the
                                    // format tree: one fixed-concept field
                                    // beside one list field.
                                    fields: [
                                        {
                                            category: 'level',
                                            separator: '/',
                                        },
                                        {
                                            category: 'caveat',
                                            separator: '/',
                                            exclude_concepts: ['USE'],
                                        },
                                        {
                                            name: 'Releasability phrase',
                                            separator: '//',
                                            fields: [
                                                {
                                                    concept: 'USE',
                                                    category: 'caveat',
                                                },
                                                {
                                                    category: 'rel_countries',
                                                    separator: '/',
                                                },
                                            ],
                                        },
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

function assertionsFor(ids: string[]): Assertion[] {
    const category: Record<string, string> = {
        U: 'level',
        S: 'level',
        NP: 'caveat',
        SX: 'caveat',
        TX: 'caveat',
        USE: 'caveat',
        RED: 'rel_countries',
        SKY: 'rel_countries',
        MAIN: 'branch',
    };
    return ids.map((id) => ({
        conceptId: id,
        categoryId: category[id],
        confidence: 'certain' as const,
        source: 'user' as const,
    }));
}

let container: HTMLDivElement;
let root: HTMLDivElement;
let editor: InlineMarkingEditor | null;

async function open(
    initial = '',
    ids: string[] = [],
    options: Partial<Parameters<InlineMarkingEditor['init']>[3]> = {},
): Promise<{ editor: InlineMarkingEditor; input: HTMLInputElement }> {
    editor = new InlineMarkingEditor();
    await editor.init(container, toCtx(await createRealEngine()), initial, {
        formatId: 'default',
        assertions: ids.length ? assertionsFor(ids) : undefined,
        root,
        ...options,
    });
    // The editor focuses itself and opens the composer on the next frame.
    await wait(40);
    const input = container.querySelector(
        '.inline-editor-input',
    ) as HTMLInputElement;
    return { editor, input };
}

async function type(input: HTMLInputElement, text: string): Promise<void> {
    typeText(input, text);
    await wait(40);
}

beforeEach(() => {
    document.body.innerHTML = '';
    root = document.createElement('div');
    root.innerHTML = '<label for="host">Document marking</label>';
    container = document.createElement('div');
    root.appendChild(container);
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
    editor = null;
});

afterEach(() => {
    editor?.destroy();
    document.body.innerHTML = '';
});

describe('InlineMarkingEditor', () => {
    it('mounts an inline text input that looks like the surrounding text', async () => {
        const { input } = await open();
        expect(container.querySelector('.inline-editor-wrap')).not.toBeNull();
        expect(input.type).toBe('text');
        expect(input.className).toBe('inline-editor-input');
    });

    it('centers its chevron on the closing delimiter the host draws, however many glyphs it has', async () => {
        const { editor } = await open();
        const chevron = container.querySelector('.inline-editor-chevron')!;
        const anchor = chevron.parentElement!;
        // The chevron stays inside the editor's mount, so a press on it is a
        // press inside the editor.
        expect(anchor.classList).toContain('inline-editor-chevron-anchor');
        expect(container.contains(anchor)).toBe(true);

        // The anchor holds the very text the host draws after the mount, so
        // it is as wide as those glyphs and the chevron centers on all of them.
        for (const delimiter of [')', ']]', ' »']) {
            const close = editor.closeDelimiter(delimiter);
            expect(close.textContent).toBe(delimiter);
            expect(anchor.textContent).toBe(delimiter);
            expect(anchor.classList).not.toContain(
                'inline-editor-chevron-anchor--bare',
            );
        }

        // A template with no closing delimiter gives the chevron nothing to
        // stand on but the text, so the stylesheet does not draw it.
        expect(editor.closeDelimiter('').textContent).toBe('');
        expect(anchor.textContent).toBe('');
        expect(anchor.classList).toContain(
            'inline-editor-chevron-anchor--bare',
        );
        expect(anchor.querySelector('.inline-editor-chevron')).toBe(chevron);
    });

    it('rounds the editor hit width up so punctuation cannot click through to the host field', async () => {
        const { editor } = await open();
        const internal = editor as unknown as {
            input: HTMLInputElement;
            sizer: HTMLSpanElement;
            autoSizeInput: () => void;
        };
        vi.spyOn(internal.sizer, 'getBoundingClientRect').mockReturnValue({
            width: 42.25,
        } as DOMRect);

        internal.autoSizeInput();

        expect(internal.input.style.width).toBe('43px');
    });

    it('treats a press within unfinished text as caret navigation, not an outside commit', async () => {
        const { input } = await open();
        input.value = 'S//SX/USE BY , ASH';
        const outsideClick = vi.fn();
        document.addEventListener('mousedown', outsideClick);

        input.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
        );

        expect(outsideClick).not.toHaveBeenCalled();
        expect(input.value).toBe('S//SX/USE BY , ASH');
        document.removeEventListener('mousedown', outsideClick);
    });

    it('keeps a complete draft while tools hold focus and commits when focus leaves them', async () => {
        const tools = document.createElement('button');
        const outside = document.createElement('button');
        document.body.append(tools, outside);
        const onBlurCommit = vi.fn();
        const { editor, input } = await open('S', ['S'], {
            isFieldChrome: (node) => tools.contains(node),
            onBlurCommit,
        });
        await type(input, 'S//NP');
        editor.suspendForTools();
        tools.focus();
        await wait(180);
        expect(openSurface()).toBeNull();
        expect(editor.getDraftMarking()).toEqual({
            rendered: 'S//NP',
            valid: true,
        });
        expect(editor.getRendered()).toBe('S');
        expect(onBlurCommit).not.toHaveBeenCalled();
        outside.focus();
        await wait(180);
        expect(onBlurCommit).toHaveBeenCalledWith('stored');
        expect(editor.getRendered()).toBe('S//NP');
    });

    it('opens the composer on the document body, outside any clipping ancestor', async () => {
        container.style.overflow = 'hidden';
        await open();
        const surface = openSurface()!;
        expect(surface).not.toBeNull();
        expect(surface.parentElement).toBe(document.body);
        expect(container.contains(surface)).toBe(false);
    });

    it('mounts its live region and invalid-draft note beside the field, outside the inline mount', async () => {
        const { editor } = await open();
        const announcer = root.querySelector('[aria-live="polite"]');
        expect(announcer).not.toBeNull();
        expect(container.contains(announcer)).toBe(false);
        expect(root.querySelector('.ez-composer-note')).not.toBeNull();
        expect(
            editor.owns(root.querySelector('.ez-composer-note') as Node),
        ).toBe(true);
    });

    it('is a combobox named from the host field, browsing the scheme when it opens', async () => {
        const label = root.querySelector('label')!;
        label.id = 'host-label';
        const { input } = await open('S', ['S'], {
            label: () => ({ id: label.id, text: label.textContent ?? '' }),
        });
        expect(input.getAttribute('role')).toBe('combobox');
        expect(input.getAttribute('aria-autocomplete')).toBe('list');
        expect(input.getAttribute('aria-labelledby')).toBe('host-label');
        // Opening lists by category rather than completing the word the
        // caret happens to follow.
        expect(
            openSurface()!.querySelectorAll('.ez-composer__group-label').length,
        ).toBeGreaterThan(1);
    });

    it('seeds from the given assertions and keeps the loaded text byte for byte', async () => {
        const { editor, input } = await open('S//NP', ['S', 'NP']);
        expect(editor.getRendered()).toBe('S//NP');
        expect(editor.getAssertions().map((a) => a.conceptId)).toEqual([
            'S',
            'NP',
        ]);
        expect(input.value).toBe('S//NP');
        expect(editor.isDirty()).toBe(false);
    });

    it('does not apply or record a repair merely by opening a loaded marking', async () => {
        const { editor, input } = await open('s//np');
        expect(input.value).toBe('s//np');
        expect(editor.getRendered()).toBe('s//np');
        expect(editor.getAppliedFixes()).toEqual([]);
    });

    it('returns empty state for empty initial value', async () => {
        const { editor } = await open();
        expect(editor.getRendered()).toBe('');
        expect(editor.getAssertions()).toEqual([]);
    });

    it('focus() keeps focus in the phone sheet while it is open, so a host focusing the editor after mounting does not drop the keyboard', async () => {
        const realMatchMedia = window.matchMedia;
        const realWidth = window.innerWidth;
        window.matchMedia = ((q: string) => ({
            matches: q.includes('coarse'),
            media: q,
            addEventListener() {},
            removeEventListener() {},
        })) as unknown as typeof window.matchMedia;
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            value: 390,
        });
        try {
            const { editor: first, input } = await open();
            const sheetInput = document.querySelector(
                '.ez-composer__sheet-input',
            ) as HTMLInputElement;
            expect(document.activeElement).toBe(sheetInput);
            first.focus();
            expect(document.activeElement).toBe(sheetInput);
            expect(document.activeElement).not.toBe(input);
            first.destroy();

            // A caret-driven open (no list) followed by the shortcut before
            // the editor's first frame: the sheet it opens keeps focus.
            const late = new InlineMarkingEditor();
            editor = late;
            await late.init(container, toCtx(await createRealEngine()), '', {
                formatId: 'default',
                root,
                openList: false,
            });
            const lateInput = container.querySelector(
                '.inline-editor-input',
            ) as HTMLInputElement;
            press(lateInput, 'Enter', { ctrlKey: true });
            await wait(40);
            const lateSheet = document.querySelector(
                '.ez-composer:not([hidden]) .ez-composer__sheet-input',
            );
            expect(lateSheet).not.toBeNull();
            expect(document.activeElement).toBe(lateSheet);
        } finally {
            window.matchMedia = realMatchMedia;
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: realWidth,
            });
        }
    });

    it('destroys cleanly, taking its surface with it', async () => {
        const { editor } = await open();
        editor.destroy();
        expect(container.querySelector('.inline-editor-wrap')).toBeNull();
        expect(allSurfaces()).toEqual([]);
    });

    it('opens a typed draft as uncommitted: the result row reads it and Enter stores it', async () => {
        const onChange = vi.fn();
        const { editor, input } = await open('', [], {
            draft: 's np',
            onChange,
        });
        expect(input.value).toBe('s np');
        expect(editor.isDirty()).toBe(true);
        await wait(40);
        expect(resultValue()).toBe('S//NP');
        expect(editor.getDraftMarking()).toEqual({
            rendered: 'S//NP',
            valid: true,
        });
        press(input, 'Enter');
        await wait(80);
        expect(onChange).toHaveBeenCalledWith(
            'S//NP',
            expect.arrayContaining([
                expect.objectContaining({ conceptId: 'S' }),
                expect.objectContaining({ conceptId: 'NP' }),
            ]),
        );
    });

    it('offers a correction for a typo in a moved-in draft', async () => {
        const { input } = await open('', [], { draft: 'sealde' });
        await wait(40);
        press(input, 'Enter');
        await wait(80);
        // Not stored: the draft stays, marked invalid, with the reason.
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(editor!.getDraftMarking()?.valid).toBe(false);
        expect(root.querySelector('.ez-composer-note')?.textContent).toContain(
            'Did you mean S?',
        );
    });
});

describe('InlineMarkingEditor under the commit table', () => {
    it('ranks prefix and word-start matches and keeps mid-word matches behind "more"', async () => {
        const { input } = await open();
        await type(input, 'T');
        // TX starts with T; nothing else does, so nothing waits behind more.
        expect(rowLabels()).toEqual(['TX']);
        expect(activeRow(input)?.textContent).toContain('TX');
        await type(input, 'L');
        // "L" starts no spelling of any concept here and appears only inside
        // words: mid-word matches are not offered as completions.
        expect(rowLabels()).toEqual([]);
        expect(rows().map((r) => r.dataset.kind)).toEqual(['more']);
    });

    it('Enter accepts the armed row exactly like Tab, and stores nothing until the commit', async () => {
        const onChange = vi.fn();
        const { input } = await open('', [], { onChange });
        await type(input, 'S//T');
        const enter = press(input, 'Enter');
        await wait(40);
        expect(enter.defaultPrevented).toBe(true);
        expect(input.value).toBe('S//TX');
        expect(onChange).not.toHaveBeenCalled();

        press(input, 'Enter');
        await wait(80);
        expect(onChange).toHaveBeenCalledWith('S//TX', expect.any(Array));
    });

    it('Enter mid-IME-composition does not accept or commit', async () => {
        const onChange = vi.fn();
        const { input } = await open('', [], { onChange });
        await type(input, 'T');
        const enter = press(input, 'Enter', { isComposing: true });
        await wait(40);
        expect(enter.defaultPrevented).toBe(false);
        expect(input.value).toBe('T');
        expect(onChange).not.toHaveBeenCalled();
    });

    it('Enter with nothing active commits and asks the host to close the editor', async () => {
        const onExit = vi.fn();
        const { input } = await open('S', ['S'], { onExit });
        await type(input, 'S//NP');
        const enter = press(input, 'Enter');
        await wait(80);
        expect(enter.defaultPrevented).toBe(true);
        expect(onExit).toHaveBeenCalledWith('commit', false);
    });

    it('shows selected concepts as checked rows and removes one when pressed', async () => {
        const onChange = vi.fn();
        const { editor, input } = await open('S//NP', ['S', 'NP'], {
            onChange,
        });
        const checked = rows().filter(
            (r) => r.getAttribute('aria-selected') === 'true',
        );
        expect(checked).toHaveLength(2);
        rowFor('NP')!.click();
        await wait(40);
        expect(input.value.trim()).toBe('S');
        press(input, 'Enter');
        await wait(80);

        expect(editor.getRendered()).toBe('S');
        expect(editor.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
    });

    it('removing a selected header also removes its owned assertions so they cannot infer the header back', async () => {
        const { editor, input } = await open('S//USE//RED/SKY', [
            'S',
            'USE',
            'RED',
            'SKY',
        ]);
        rowFor('USE')!.click();
        await wait(40);
        press(input, 'Enter');
        await wait(80);

        expect(editor.getRendered()).toBe('S');
        expect(editor.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
    });

    it('does not resurrect deleted concepts when a different concept is accepted after a partial delete', async () => {
        const { editor, input } = await open('S//NP/SX/TX', [
            'S',
            'NP',
            'SX',
            'TX',
        ]);
        await type(input, 'S//');
        rowFor('USE')!.click();
        await wait(40);
        press(input, 'Enter');
        await wait(80);

        expect(
            editor
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S', 'USE']);
        expect(editor.getRendered()).toBe('S//USE');
    });

    it('stores nothing for trailing text it cannot read, and keeps the text on screen', async () => {
        const onChange = vi.fn();
        const { editor, input } = await open('S//SX//NP', ['S', 'SX', 'NP'], {
            onChange,
        });
        await type(input, 'S//SX//NOT-A-CONCEPT');
        await expect(editor.commit()).resolves.toBe('invalid');
        expect(onChange).not.toHaveBeenCalled();
        expect(
            editor
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['NP', 'S', 'SX']);
        expect(input.value).toBe('S//SX//NOT-A-CONCEPT');
        expect(editor.isInvalid()).toBe(true);
    });

    it('a trailing separator with nothing after it commits the canonical marking', async () => {
        const { editor, input } = await open('S//SX//NP', ['S', 'SX', 'NP']);
        await type(input, 'S//SX//');
        await expect(editor.commit()).resolves.toBe('stored');
        expect(editor.getAssertions().map((a) => a.conceptId)).toEqual([
            'S',
            'SX',
        ]);
        expect(input.value).toBe('S//SX');
    });

    it('a complete token under the caret commits with the rest, the same result leaving the editor commits', async () => {
        const { editor, input } = await open('S//NP/TX', ['S', 'NP', 'TX']);
        // Retype the whole marking as three tolerant tokens; the last one is
        // a complete concept, so nothing is armed and Enter commits.
        await type(input, 'u//sx/tx');
        expect(activeRow(input)).toBeNull();
        press(input, 'Enter');
        await wait(80);
        expect(
            editor
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['SX', 'TX', 'U']);
        expect(input.value).toBe('U//SX/TX');
    });

    it('retyping the whole marking offers what the old marking held back', async () => {
        const { input } = await open('S', ['S']);
        await type(input, 'U');
        expect(rowFor('U')).toBeTruthy();
    });

    it('arms the best match afresh on every keystroke instead of holding the last one by position', async () => {
        const { input } = await open('S', ['S']);
        await type(input, 'u//t');
        expect(activeRow(input)?.textContent).toContain('TX');
        // A separator ends the token: the list browses again, and an active
        // row carried over by position would make Enter accept whatever row
        // now sits there.
        await type(input, 'u//');
        expect(activeRow(input)).toBeNull();
    });

    it('carries a render-suppressed certain concept through keystrokes and an accept that follows a partial delete', async () => {
        const { editor, input } = await open('S//SX', ['S', 'SX', 'MAIN']);
        expect(editor.getRendered()).toBe('S//SX');
        await type(input, 'S//');
        rowFor('NP')!.click();
        await demoRuntimeSettled();
        await wait(40);
        press(input, 'Enter');
        await demoRuntimeSettled();
        await wait(80);

        // SX is gone; MAIN survives (carried forward, still invisible to the
        // format); NP is the new addition.
        expect(
            editor
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['MAIN', 'NP', 'S']);
        expect(editor.getRendered()).toBe('S//NP');
    });

    it('leaves modified boundary arrows and text selections to the native editor', async () => {
        const onExit = vi.fn();
        const { input } = await open('S', ['S'], { onExit });
        input.focus();
        input.setSelectionRange(1, 1);
        for (const modifier of [
            { altKey: true },
            { ctrlKey: true },
            { metaKey: true },
            { shiftKey: true },
            { isComposing: true },
        ]) {
            expect(press(input, 'ArrowRight', modifier).defaultPrevented).toBe(
                false,
            );
        }
        input.setSelectionRange(0, 1);
        expect(press(input, 'ArrowRight').defaultPrevented).toBe(false);
        await wait(80);
        expect(onExit).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(input);
    });

    it('leaving the marking with Left or Right is a commit boundary; an unreadable draft stays', async () => {
        const onExit = vi.fn();
        const { input } = await open('S', ['S'], { onExit });
        await type(input, 'S zzz');
        input.setSelectionRange(input.value.length, input.value.length);
        press(input, 'ArrowRight');
        await wait(80);
        expect(onExit).not.toHaveBeenCalled();
        await type(input, 'S');
        input.setSelectionRange(1, 1);
        press(input, 'ArrowRight');
        await wait(80);
        expect(onExit).toHaveBeenCalledWith('right');
    });

    it('blur commits and reports the outcome to the host', async () => {
        const onBlurCommit = vi.fn();
        const { input } = await open('S', ['S'], { onBlurCommit });
        await type(input, 'S//NP');
        await leave(input);
        expect(onBlurCommit).toHaveBeenCalledWith('stored');
    });

    it('a second commit in one session replaces the first, and its fixes go with it', async () => {
        const { editor, input } = await open();
        await type(input, 's');
        press(input, 'Enter');
        await wait(80);
        expect(editor.getRendered()).toBe('S');
        expect(editor.getAppliedFixes().map((f) => f.message)).toEqual([
            'Read `s` as `S` (case).',
        ]);

        await type(input, 'U');
        press(input, 'Enter');
        await wait(80);
        expect(editor.getRendered()).toBe('U');
        expect(editor.getAppliedFixes()).toEqual([]);
    });

    it('a second commit in one session lists its own fixes in place of the first', async () => {
        const { editor, input } = await open();
        await type(input, 's');
        press(input, 'Enter');
        await wait(80);

        await type(input, 'u');
        press(input, 'Enter');
        await wait(80);
        expect(editor.getRendered()).toBe('U');
        expect(editor.getAppliedFixes().map((f) => f.message)).toEqual([
            'Read `u` as `U` (case).',
        ]);
    });

    it('Escape closes the list first, reverts the draft second, and asks the host to cancel third', async () => {
        const onCancel = vi.fn();
        const { input } = await open('S', ['S'], { onCancel });
        await type(input, 'S//NP');
        press(input, 'Escape');
        await wait();
        expect(openSurface()).toBeNull();
        expect(input.value).toBe('S//NP');
        press(input, 'Escape');
        await wait();
        expect(input.value).toBe('S');
        expect(onCancel).not.toHaveBeenCalled();
        press(input, 'Escape');
        expect(onCancel).toHaveBeenCalled();
    });
});

describe('InlineMarkingEditor chevron placement', () => {
    it('positions the chevron from the anchor, never from a one-glyph estimate', () => {
        const css = readFileSync(
            join(
                dirname(fileURLToPath(import.meta.url)),
                'inline-marking-editor.css',
            ),
            'utf8',
        ).replace(/\/\*[\s\S]*?\*\//g, '');
        const rule = (selector: string) =>
            css.match(
                new RegExp(
                    `(?:^|\\})\\s*${selector.replace(/[.]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
                ),
            )?.[1] ?? '';
        const anchor = rule('.inline-editor-chevron-anchor');
        expect(anchor).toMatch(/position:\s*absolute/);
        expect(anchor).toMatch(/left:\s*100%/);
        expect(anchor).toMatch(/visibility:\s*hidden/);
        const chevron = rule('.inline-editor-chevron');
        expect(chevron).toMatch(/left:\s*50%/);
        expect(chevron).toMatch(/transform:\s*translate\(-50%, -50%\)/);
        expect(chevron).toMatch(/visibility:\s*visible/);
        expect(chevron).not.toMatch(/em\)/);
        expect(
            rule('.inline-editor-chevron-anchor--bare .inline-editor-chevron'),
        ).toMatch(/display:\s*none/);
    });
});
