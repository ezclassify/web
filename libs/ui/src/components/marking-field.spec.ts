/**
 * Unit tests for MarkingField: mount, focus/blur mode switching, typed-tail
 * filtering + accept, checked-row removal, click-to-edit, the native input
 * event dispatch (Host Form Contract), blur reconciliation, mount-time host
 * correction, keyboard/AT reachability at rest, an async (remote-shaped)
 * engine, and destroy cleanup.
 *
 * Mounted declaratively through EzClassifyUI (data-ezclassify-controller
 * markup), the same path every real consumer uses; this also exercises the
 * "marking" controller registration in component-factory/element-scanner.
 */
import { whenReady } from '../../test-fixtures/when-ready';
import { favoriteRow } from '../../test-fixtures/marking-tools';
import { asContext } from '../../test-fixtures/as-context';
import { expectInlineChrome } from '../../test-fixtures/field-chrome';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    activeRow,
    leave,
    openSurface,
    press,
    resultValue,
    rowFor,
    rowLabels,
    rows,
    typeText,
} from './composer/composer-harness';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { RemoteContextSchemeEngineAdapter } from '@ezclassify/types';
import { EzClassifyUI } from '../ezclassify-ui';
import { setMountHost } from '../mount-host-registry';
import { MarkingField } from './marking-field';
import {
    openContext,
    type OpenContext,
} from '../../test-fixtures/context-doubles';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';

async function wait(ms = 60): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
    await demoRuntimeSettled();
}

/**
 * A small real (non-mocked) scheme so suggest()/process() behave like a genuine
 * engine: a single-select `level` category and a multi-select `caveat`
 * category, rendered as "LEVEL//CAVEAT,CAVEAT".
 *
 * `withSuppressedCategory` adds a third, single-select `branch` category
 * (concept `MAIN`, label "OUR SCHOOL") that no field of the render format
 * binds: a certain, user-asserted concept whose label never appears in the
 * rendered string, mirroring how a real scheme (e.g. cedar-valley's
 * `from_school`) can suppress a concept from display without making it any less
 * part of the marking.
 */
async function createTestEngine(
    opts: {
        withSuppressedCategory?: boolean;
        /**
         * Adds a caveat concept (SPECAT) whose label shares a leading "S" with the
         * `level` category's SEALED: lets a test type a filter that prefix-matches
         * both an already-selected single-select value and an addable concept in a
         * different category, the shape the single-select-suppression +
         * auto-highlight cases need.
         */
        withOverlappingCaveat?: boolean;
        /**
         * Adds SX, TX, and USE caveat concepts, the vocabulary the
         * state-resurrection case uses ("SEALED//SX/TX/NOPOST" deleted down to
         * "SEALED//" then USE picked from the dropdown).
         */
        withReleasabilityConcepts?: boolean;
        /**
         * Add a render-suppressed category whose value comes only from its
         * default_concept.
         */
        withSuppressedCategoryDefault?: boolean;
        /**
         * Frames every caveat value with "(" and ")" via the field's `each` affix,
         * so the rendered string is "SEALED//(NOPOST)/(ORBIT)". Lets a test prove
         * the paint claims a value's own framing rather than leaving it as
         * undecorated text beside the token it belongs to.
         */
        withEachAffix?: boolean;
        /**
         * Adds a second output, `caveat-first`, that writes the caveats ahead of
         * the level: "NOPOST//SEALED". Lets a test tell which format a field writes
         * in.
         */
        withCaveatFirstFormat?: boolean;
    } = {},
): Promise<RemoteContextSchemeEngineAdapter> {
    const hasBranchCategory =
        opts.withSuppressedCategory || opts.withSuppressedCategoryDefault;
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
        ...(hasBranchCategory
            ? [
                  {
                      id: 'branch',
                      label: 'Branch',

                      single: true,
                      rollup: 'max',
                      position: 3,
                      ...(opts.withSuppressedCategoryDefault
                          ? { default_concept: 'MAIN' }
                          : {}),
                  },
              ]
            : []),
    ];
    const concepts = [
        {
            id: 'U',
            name: 'Unrestricted',
            views: { default: 'UNRESTRICTED' },
            categories: ['level'],
            parents: [],
            aliases: [],
            position: 1,
            rank: 1,
        },
        {
            id: 'S',
            name: 'Sealed',
            views: { default: 'SEALED' },
            categories: ['level'],
            parents: [],
            aliases: [],
            position: 2,
            rank: 2,
        },
        {
            id: 'NP',
            name: 'No Posting',
            views: { default: 'NOPOST' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 1,
            rank: 1,
        },
        {
            id: 'ORBIT',
            name: 'Orbit Project',
            views: { default: 'ORBIT' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 2,
            rank: 1,
        },
        // Multi-word label (unlike every other concept above), always
        // available: used to prove the paint splits a label into per-word
        // underlined runs without needing withSuppressedCategory's
        // never-rendered branch category.
        {
            id: 'ONHOLD',
            name: 'On Hold',
            views: { default: 'ON HOLD' },
            categories: ['caveat'],
            parents: [],
            aliases: [],
            position: 3,
            rank: 1,
        },
        ...(hasBranchCategory
            ? [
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
              ]
            : []),
        ...(opts.withOverlappingCaveat
            ? [
                  {
                      id: 'SPECAT',
                      name: 'Special Category',
                      views: { default: 'SPECAT' },
                      categories: ['caveat'],
                      parents: [],
                      aliases: [],
                      position: 4,
                      rank: 1,
                  },
              ]
            : []),
        ...(opts.withReleasabilityConcepts
            ? [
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
                      categories: ['caveat'],
                      parents: [],
                      aliases: [],
                      position: 7,
                      rank: 1,
                  },
              ]
            : []),
    ];
    return openContext(
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'mf-test',
                        version: '1.0.0',
                        name: 'MarkingField Test',
                        description: 'MarkingField Test test fixture.',
                        data: {
                            concepts: concepts,
                            categories,
                        },
                        rules: [],
                        render: {
                            default: 'default',
                            formats: [
                                {
                                    id: 'default',
                                    surface: 'marking',
                                    mode: 'inline',
                                    separator: '//',
                                    // Deliberately binds no field to 'branch' when that
                                    // category is present: its concept is
                                    // certain/asserted but never rendered.
                                    fields: [
                                        { category: 'level', separator: '/' },
                                        {
                                            category: 'caveat',
                                            separator: '/',
                                            ...(opts.withEachAffix
                                                ? {
                                                      each: {
                                                          prefix: '(',
                                                          suffix: ')',
                                                      },
                                                  }
                                                : {}),
                                        },
                                    ],
                                },
                                ...(opts.withCaveatFirstFormat
                                    ? [
                                          {
                                              id: 'caveat-first',
                                              surface: 'marking',
                                              mode: 'inline',
                                              separator: '//',
                                              fields: [
                                                  {
                                                      category: 'caveat',
                                                      separator: '/',
                                                  },
                                                  {
                                                      category: 'level',
                                                      separator: '/',
                                                  },
                                              ],
                                          },
                                      ]
                                    : []),
                            ],
                        },
                    },
                },
            },
        }),
    ).scheme as RemoteContextSchemeEngineAdapter;
}

/** The engine calls an async adapter has started, and how many are still out. */
interface EngineCalls {
    started: number;
    out: number;
}

/**
 * Wait until every engine call a field started has been answered and the
 * answers started nothing more for a few adapter delays: each chain of reads
 * has landed, however slowly the engine answers (a live runtime while recording
 * is far slower than a replay).
 */
async function engineQuiet(calls: EngineCalls, delayMs = 10): Promise<void> {
    for (;;) {
        await vi.waitFor(() => expect(calls.out).toBe(0), {
            timeout: 10_000,
            interval: delayMs,
        });
        const started = calls.started;
        await wait(delayMs * 3);
        if (calls.out === 0 && calls.started === started) return;
    }
}

/**
 * Wrap a real (synchronous) engine so process()/render()/suggest() return
 * Promises, the shape a genuine remote (REST) adapter actually has. Everything
 * else (scheme/meta lookups) stays synchronous, matching what
 * ComponentBase.init() reads synchronously. The underlying call runs
 * immediately (so a spy on the wrapped engine counts calls as soon as they
 * happen); only the PROMISE settles `delayMs` later, isolating async timing to
 * exactly where a remote adapter actually has it.
 */
function toAsyncAdapter(
    engine: RemoteContextSchemeEngineAdapter,
    delayMs = 10,
    calls?: EngineCalls,
): RemoteContextSchemeEngineAdapter {
    const asyncMethods = new Set(['process', 'render', 'suggest']);
    return new Proxy(engine as object, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (typeof value !== 'function') return value;
            if (asyncMethods.has(prop as string)) {
                return (...args: unknown[]) => {
                    const result = (
                        value as (...a: unknown[]) => unknown
                    ).apply(target, args);
                    if (calls) {
                        calls.started++;
                        calls.out++;
                    }
                    return new Promise((resolve) =>
                        setTimeout(() => resolve(result), delayMs),
                    ).finally(() => {
                        if (calls) calls.out--;
                    });
                };
            }
            return (value as (...a: unknown[]) => unknown).bind(target);
        },
    }) as RemoteContextSchemeEngineAdapter;
}

/**
 * Wrap an engine so the strings it renders carry no per-value framing while the
 * scheme it publishes still declares one.
 *
 * This is the divergence a REMOTE adapter really has, and the reason the token
 * tree's module header says the layout is not the string: the projected scheme
 * a field reads and the marking a server rendered can come from different
 * scheme versions, so the layout can promise framing the text has not got.
 * Strips only the parentheses `withEachAffix` frames its values with.
 */
function withUnframedRender(
    engine: RemoteContextSchemeEngineAdapter,
): RemoteContextSchemeEngineAdapter {
    const unframe = (value: unknown): unknown => {
        if (typeof value === 'string') return value.replace(/[()]/g, '');
        if (value === null || typeof value !== 'object') return value;
        const result = value as Record<string, unknown>;
        if (typeof result.rendered === 'string') {
            return {
                ...result,
                rendered: result.rendered.replace(/[()]/g, ''),
            };
        }
        return value;
    };
    return new Proxy(engine as object, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (typeof value !== 'function') return value;
            if (prop !== 'process' && prop !== 'render') {
                return (value as (...a: unknown[]) => unknown).bind(target);
            }
            return async (...args: unknown[]) =>
                unframe(
                    await (value as (...a: unknown[]) => unknown).apply(
                        target,
                        args,
                    ),
                );
        },
    }) as RemoteContextSchemeEngineAdapter;
}

/**
 * Same S/NP vocabulary as `createTestEngine`, but returns the raw `Context`
 * (not narrowed to `.scheme`): `EzClassifyUI`'s constructor accepts either, and
 * the favorites tests below use the Context form since that's what
 * `mountWithFavorites` (and the vanilla-declarative
 * `ezclassify-ui-favorites-option.spec.ts` it mirrors) exercise.
 */
async function createTestContext(): Promise<OpenContext> {
    return openContext(
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'mf-fav-test',
                        version: '1.0.0',
                        name: 'MarkingField Favorites Test',
                        description:
                            'MarkingField Favorites Test test fixture.',
                        data: {
                            concepts: [
                                {
                                    id: 'S',
                                    name: 'Sealed',
                                    views: { default: 'SEALED' },
                                    categories: ['level'],
                                    parents: [],
                                    aliases: [],
                                    position: 1,
                                    rank: 2,
                                },
                                {
                                    id: 'NP',
                                    name: 'No Posting',
                                    views: { default: 'NOPOST' },
                                    categories: ['caveat'],
                                    parents: [],
                                    aliases: [],
                                    position: 1,
                                    rank: 1,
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
                                {
                                    id: 'caveat',
                                    label: 'Caveat',

                                    single: false,
                                    rollup: 'union',
                                    position: 2,
                                },
                            ],
                        },
                        rules: [],
                        render: {
                            default: 'default',
                            formats: [
                                {
                                    id: 'default',
                                    surface: 'marking',
                                    mode: 'inline',
                                    separator: '//',
                                    fields: [
                                        { category: 'level', separator: '/' },
                                        { category: 'caveat', separator: '/' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        }),
    );
}

/**
 * A stand-in for `window.visualViewport` (jsdom has none). The iOS keyboard
 * shrinks and pans only the visual viewport; `window.innerHeight` stays put.
 */
class FakeVisualViewport extends EventTarget {
    width = 390;
    height = 844;
    offsetTop = 0;
    offsetLeft = 0;
}

function installVisualViewport(vv: FakeVisualViewport | undefined): void {
    Object.defineProperty(window, 'visualViewport', {
        configurable: true,
        value: vv,
    });
}

function viewportRect(top: number, bottom: number): DOMRect {
    return {
        left: 16,
        right: 374,
        top,
        bottom,
        width: 358,
        height: bottom - top,
        x: 16,
        y: top,
        toJSON: () => ({}),
    } as DOMRect;
}

/** Bottom edge the open list actually paints at: top plus its clamped height. */
function paintedBottom(dropdown: HTMLElement, items: HTMLElement): number {
    const top = Number.parseFloat(dropdown.style.top);
    return top + Number.parseFloat(items.style.maxHeight);
}

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;

/**
 * Mount a single MarkingField declaratively and return its host + instance. The
 * host is a <textarea> (see the class doc comment: a single-line <input> cannot
 * wrap), so the initial value is set via text content, not a `value`
 * attribute.
 */
async function mount(
    initialValue = '',
    favorites?: import('./favorites-panel').FavoritesConfig,
): Promise<{ input: HTMLTextAreaElement; field: MarkingField }> {
    root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">${initialValue}</textarea>`;
    forms = new EzClassifyUI(asContext((await createTestEngine()) as never), {
        root,
        favorites,
    });
    await whenReady(forms);
    const input = document.getElementById('mf') as HTMLTextAreaElement;
    const field = forms.components.get(input) as MarkingField;
    expect(field).toBeInstanceOf(MarkingField);
    return { input, field };
}

/** The field's status mark, its first stop after the input. */
function statusMark(): HTMLElement {
    return root.querySelector<HTMLElement>('.ez-status-mark')!;
}

/**
 * Press Tab (or Shift+Tab) the way a browser does: the key goes to the focused
 * element, and unless a handler cancels it, focus moves to the next (or
 * previous) element in sequential focus order. jsdom does not move focus on
 * Tab, so the move is made here, in document order over the elements a browser
 * would stop on.
 */
function tabFrom(from: HTMLElement, shift = false): KeyboardEvent {
    const event = press(from, 'Tab', { shiftKey: shift });
    if (event.defaultPrevented) return event;
    const stops = Array.from(
        document.querySelectorAll<HTMLElement>(
            'a[href], button, input, select, textarea, [tabindex]',
        ),
    ).filter(
        (el) =>
            el.tabIndex >= 0 &&
            !el.matches(':disabled, input[type=hidden]') &&
            !el.closest('[hidden], [inert]') &&
            getComputedStyle(el).display !== 'none' &&
            getComputedStyle(el).visibility !== 'hidden',
    );
    stops[stops.indexOf(from) + (shift ? -1 : 1)]?.focus();
    return event;
}

/** A coarse pointer on a phone-width window; returns the undo. */
function emulatePhone(): () => void {
    const originalMatchMedia = window.matchMedia;
    const originalWidth = window.innerWidth;
    window.matchMedia = ((query: string) => ({
        matches: query.includes('coarse'),
        media: query,
        addEventListener() {},
        removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 390,
    });
    return () => {
        window.matchMedia = originalMatchMedia;
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            value: originalWidth,
        });
    };
}

/** A finger tap: the pointer events a touch screen sends, then the click. */
function tap(target: HTMLElement): void {
    const touch = { bubbles: true, cancelable: true };
    target.dispatchEvent(new Event('pointerdown', touch));
    target.focus();
    target.dispatchEvent(new Event('pointerup', touch));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

/** Focus the field and ask for the picker, as a keyboard user does. */
async function openPicker(input: HTMLTextAreaElement): Promise<void> {
    input.focus();
    press(input, 'ArrowDown');
    await wait();
}

/** Type into the field and let its reading land. */
async function typeIn(
    input: HTMLTextAreaElement,
    text: string,
    settle = 60,
): Promise<void> {
    typeText(input, text);
    await wait(settle);
}

/** Enter with no active row: the composer's commit. */
async function commit(input: HTMLTextAreaElement): Promise<void> {
    press(input, 'Enter');
    await wait(120);
}

beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    // jsdom does not implement scrollIntoView; the dropdown render calls it
    // when a highlighted item is present.
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
    vi.restoreAllMocks();
});

describe('MarkingField native text input', () => {
    async function mountInput(extra = '', hostValidity = '') {
        root.innerHTML = `<form><label for="native-mark">Marking label</label><input id="native-mark" name="marking" type="text" value="SEALED" data-ezclassify-controller="marking" ${extra}></form>`;
        const input = root.querySelector<HTMLInputElement>('#native-mark')!;
        input.setCustomValidity(hostValidity);
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const editor = input
            .closest('.marking-field-wrap')
            ?.querySelector<HTMLTextAreaElement>('textarea.marking-field-host');
        expect(editor).toBeInstanceOf(HTMLTextAreaElement);
        const field = forms.components.get(input) as MarkingField;
        expect(field).toBeInstanceOf(MarkingField);
        return {
            input,
            editor: editor!,
            field,
            form: root.querySelector('form')!,
        };
    }

    it('owns one unnamed wrapping editor while retaining the original form control and label', async () => {
        const { input, editor, form } = await mountInput(
            'aria-describedby="help"',
        );
        expect(input.type).toBe('text');
        expect(input.name).toBe('marking');
        expect(input.hidden).toBe(true);
        expect(editor.name).toBe('');
        expect(editor.hasAttribute('data-ezclassify-controller')).toBe(false);
        expect(editor.getAttribute('aria-describedby')).toContain('help');
        expect(editor.getAttribute('aria-labelledby')).toBe(
            root.querySelector('label')!.id,
        );
        expect([...new FormData(form).entries()]).toEqual([
            ['marking', 'SEALED'],
        ]);
        root.querySelector('label')!.click();
        expect(document.activeElement).toBe(editor);
        editor.blur();
        input.focus();
        expect(document.activeElement).toBe(editor);
        await wait();
        expect(
            root.querySelectorAll('textarea.marking-field-host'),
        ).toHaveLength(1);
        expect(forms!.components.size).toBe(1);
    });

    it.each(['a', 'button'])(
        'preserves a label descendant %s action without redirecting focus',
        async (tag) => {
            const { editor } = await mountInput();
            const child = document.createElement(tag);
            if (child instanceof HTMLAnchorElement)
                child.href = '#marking-help';
            if (child instanceof HTMLButtonElement) child.type = 'button';
            child.textContent = 'Help';
            root.querySelector('label')!.appendChild(child);
            const action = vi.fn();
            child.addEventListener('click', action);
            const click = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
            });
            child.dispatchEvent(click);
            expect(action).toHaveBeenCalledOnce();
            expect(click.defaultPrevented).toBe(false);
            expect(document.activeElement).not.toBe(editor);
        },
    );

    it('mirrors live drafts and forwards native events once from the original control', async () => {
        const { input, editor, form, field } = await mountInput();
        const events: Event[] = [];
        form.addEventListener('input', (e) => events.push(e));
        form.addEventListener('change', (e) => events.push(e));
        editor.focus();
        await typeIn(editor, 'UNRESTRICTED');
        expect(input.value).toBe('UNRESTRICTED');
        expect([...new FormData(form).entries()]).toEqual([
            ['marking', 'UNRESTRICTED'],
        ]);
        expect(events.map((e) => [e.type, e.target])).toEqual([
            ['input', input],
        ]);
        events.length = 0;
        await commit(editor);
        expect(field.getRendered()).toBe('UNRESTRICTED');
        expect(events.map((e) => [e.type, e.target])).toEqual([
            ['input', input],
        ]);
        events.length = 0;
        editor.dispatchEvent(new Event('change', { bubbles: true }));
        expect(events.map((e) => [e.type, e.target])).toEqual([
            ['change', input],
        ]);
    });

    it('keeps invalid draft text in the native form value while retaining committed assertions', async () => {
        const { input, editor, form, field } = await mountInput();
        editor.focus();
        await typeIn(editor, 'SEALED//UNRESTRICTED');
        await leave(editor);
        expect(editor.value).toBe('SEALED//UNRESTRICTED');
        expect(input.value).toBe(editor.value);
        expect(new FormData(form).get('marking')).toBe(editor.value);
        expect(editor.getAttribute('aria-invalid')).toBe('true');
        expect(input.checkValidity()).toBe(false);
        expect(document.activeElement).toBe(editor);
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
    });

    it('honors live host validity clears and updates after a valid edit', async () => {
        const { input, editor, field } = await mountInput(
            '',
            'Server rejected previous value',
        );
        input.setCustomValidity('');
        editor.focus();
        await typeIn(editor, 'UNRESTRICTED');
        await commit(editor);
        expect(input.validity.valid).toBe(true);
        expect(input.validationMessage).toBe('');
        input.setCustomValidity('Server requires another review');
        await typeIn(editor, 'SEALED');
        await commit(editor);
        expect(input.validity.customError).toBe(true);
        expect(input.validationMessage).toBe('Server requires another review');
        field.destroy();
        await wait();
        expect(Object.hasOwn(input, 'setCustomValidity')).toBe(false);
        expect(input.validationMessage).toBe('Server requires another review');
        input.setCustomValidity('');
        expect(input.validity.valid).toBe(true);
    });

    it('keeps composer errors ahead of host validity and restores the latest host state on teardown', async () => {
        const { input, editor, field } = await mountInput(
            '',
            'Previous host error',
        );
        editor.focus();
        await typeIn(editor, 'SEALED//UNRESTRICTED');
        await leave(editor);
        expect(editor.validity.customError).toBe(true);
        const composerMessage = editor.validationMessage;
        input.setCustomValidity('');
        expect(input.validationMessage).toBe(composerMessage);
        input.setCustomValidity('Latest host error');
        expect(input.validationMessage).toBe(composerMessage);
        field.destroy();
        await wait(200);
        expect(root.contains(editor)).toBe(false);
        expect(input.validationMessage).toBe('Latest host error');
        expect(Object.hasOwn(input, 'setCustomValidity')).toBe(false);
    });

    it('reads external native value changes without duplicating their events', async () => {
        const { input, editor, field } = await mountInput();
        const listener = vi.fn();
        input.addEventListener('input', listener);
        input.value = 'UNRESTRICTED';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(120);
        expect(editor.value).toBe('UNRESTRICTED');
        expect(field.getRendered()).toBe('UNRESTRICTED');
        expect(listener).toHaveBeenCalledOnce();
    });

    it('mirrors native constraints and reset, and focuses the editor for invalid required input', async () => {
        const { input, editor, form, field } = await mountInput('required');
        expect(editor.required).toBe(true);
        input.disabled = true;
        input.readOnly = true;
        await wait();
        expect(editor.disabled).toBe(true);
        expect(editor.readOnly).toBe(true);
        expect([...new FormData(form).entries()]).toEqual([]);
        input.disabled = false;
        input.readOnly = false;
        await wait();
        await field.setValue('UNRESTRICTED');
        form.reset();
        await wait(120);
        expect(input.value).toBe('SEALED');
        expect(editor.value).toBe('SEALED');
        expect(field.getRendered()).toBe('SEALED');
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(120);
        expect(input.checkValidity()).toBe(false);
        expect(document.activeElement).toBe(editor);
    });

    it('preserves author sizing and input-specific theme selectors on the owned editor', async () => {
        const { input, editor } = await mountInput('style="min-height: 44px"');
        const style = document.createElement('style');
        style.textContent =
            '[data-theme="native-test"] input#native-mark { background-color: rgb(10, 20, 30); }';
        root.appendChild(style);
        const previous = document.documentElement.getAttribute('data-theme');
        try {
            document.documentElement.setAttribute('data-theme', 'native-test');
            await wait();
            expect(editor.style.minHeight).toBe('44px');
            expect(
                (root.querySelector('.marking-field-display') as HTMLElement)
                    .style.minHeight,
            ).toBe('44px');
            expect(editor.style.backgroundColor).toBe('rgb(10, 20, 30)');
            expect(getComputedStyle(input).backgroundColor).toBe(
                editor.style.backgroundColor,
            );
        } finally {
            if (previous === null)
                document.documentElement.removeAttribute('data-theme');
            else document.documentElement.setAttribute('data-theme', previous);
        }
    });

    it('retains native single-line paste semantics in both values', async () => {
        const { input, editor } = await mountInput();
        editor.focus();
        await typeIn(editor, 'SE\nALED');
        expect(input.value).toBe('SEALED');
        expect(editor.value).toBe('SEALED');
    });

    it('keeps neighboring native fields independent without mount-time value events', async () => {
        root.innerHTML =
            '<input type="text" id="left" value="SEALED" data-ezclassify-controller="marking"><input type="text" id="right" value="UNRESTRICTED" data-ezclassify-controller="marking">';
        const inputs = Array.from(root.querySelectorAll('input'));
        const nativeInput = vi.fn();
        inputs.forEach((input) => input.addEventListener('input', nativeInput));
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await wait(120);
        expect(inputs.map((input) => input.value)).toEqual([
            'SEALED',
            'UNRESTRICTED',
        ]);
        expect(nativeInput).not.toHaveBeenCalled();
        expect(
            root.querySelectorAll('textarea.marking-field-host'),
        ).toHaveLength(2);
        const editor = inputs[1]
            .closest('.marking-field-wrap')!
            .querySelector('textarea')!;
        editor.focus();
        await typeIn(editor, 'SEALED//NOPOST');
        await commit(editor);
        expect(inputs.map((input) => input.value)).toEqual([
            'SEALED',
            'SEALED//NOPOST',
        ]);
        expect(
            (forms.components.get(inputs[0]) as MarkingField).getRendered(),
        ).toBe('SEALED');
    });

    it('keeps a dirty draft visible when committed state changes underneath it', async () => {
        const { input, editor, field } = await mountInput();
        editor.focus();
        await typeIn(editor, 'SEALED//');
        await field.setValue('UNRESTRICTED');
        await wait();
        expect(field.getRendered()).toBe('UNRESTRICTED');
        expect(editor.value).toBe('SEALED//');
        expect(input.value).toBe('SEALED//');
    });

    it('builds nothing for a field torn down during its first read', async () => {
        const error = vi.spyOn(console, 'error');
        root.innerHTML =
            '<input id="prefilled" type="text" value="UNRESTRICTED" data-ezclassify-controller="marking">';
        const context = asContext((await createTestEngine()) as never);
        new EzClassifyUI(context, { root }).destroy();
        forms = new EzClassifyUI(context, { root });
        await wait(120);
        expect(
            root.querySelectorAll('textarea.marking-field-host'),
        ).toHaveLength(1);
        expect(error.mock.calls).toEqual([]);
    });

    it('retains the typed value through destroy and remount while removing the old editor', async () => {
        const { input, editor } = await mountInput();
        editor.focus();
        await typeIn(editor, 'UNRESTRICTED');
        forms!.destroy();
        forms = null;
        await wait(200);
        expect(input.value).toBe('UNRESTRICTED');
        expect(root.contains(editor)).toBe(false);
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await wait(120);
        expect(
            root.querySelectorAll('textarea.marking-field-host'),
        ).toHaveLength(1);
        expect(
            (forms.components.get(input) as MarkingField).getRendered(),
        ).toBe('UNRESTRICTED');
    });

    it('keeps readonly fields focusable without opening their picker', async () => {
        const { input, editor } = await mountInput('readonly');
        input.focus();
        press(editor, 'ArrowDown');
        await wait();
        expect(document.activeElement).toBe(editor);
        expect(openSurface()).toBeNull();
        expect(input.value).toBe('SEALED');
        expect(
            (root.querySelector('.ez-field-chrome__status') as HTMLElement)
                .inert,
        ).toBe(true);
    });

    it('restores original attributes and value on teardown and mounts exactly one new editor', async () => {
        const { input, editor, field } = await mountInput(
            'autocomplete="on" spellcheck="true" style="color: red"',
        );
        await field.setValue('UNRESTRICTED');
        field.destroy();
        await wait();
        expect(root.contains(input)).toBe(true);
        expect(root.contains(editor)).toBe(false);
        expect(input.hidden).toBe(false);
        expect(input.getAttribute('autocomplete')).toBe('on');
        expect(input.getAttribute('spellcheck')).toBe('true');
        expect(input.getAttribute('style')).toBe('color: red');
        expect(input.value).toBe('UNRESTRICTED');
        forms!.destroy();
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        expect(
            root.querySelectorAll('textarea.marking-field-host'),
        ).toHaveLength(1);
        expect(input.value).toBe('UNRESTRICTED');
    });
});

describe('MarkingField format', () => {
    it('writes its committed marking in the format data-ezclassify-format names', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking" data-ezclassify-format="caveat-first"></textarea>`;
        forms = new EzClassifyUI(
            asContext(await createTestEngine({ withCaveatFirstFormat: true })),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        input.focus();
        await typeIn(input, 'SEALED//NOPOST');
        await commit(input);
        expect(input.value).toBe('NOPOST//SEALED');
    });

    it("writes the scheme's whole default when no format is named", async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(await createTestEngine({ withCaveatFirstFormat: true })),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        input.focus();
        await typeIn(input, 'NOPOST//SEALED');
        await commit(input);
        expect(input.value).toBe('SEALED//NOPOST');
    });
});

describe('MarkingField', () => {
    it('moves only from the collapsed text end to branding without committing its draft', async () => {
        const { input, field } = await mount('SEALED');
        const before = field.getRendered();
        input.focus();
        typeText(input, 'SEA');
        await wait();
        input.setSelectionRange(input.value.length, input.value.length);
        press(input, 'ArrowRight');
        const brand = root.querySelector<HTMLElement>('.ez-status-mark')!;
        expect(document.activeElement).toBe(brand);
        await wait(180);
        expect(input.value).toBe('SEA');
        expect(field.getRendered()).toBe(before);
        press(brand, 'ArrowLeft');
        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(input.value.length);
        input.setSelectionRange(0, 2);
        press(input, 'ArrowRight');
        expect(document.activeElement).toBe(input);
    });

    it('keeps host block margins in the resting display', async () => {
        root.innerHTML =
            '<textarea id="mf" style="margin-top: 6px; margin-bottom: 8px" data-ezclassify-controller="marking">SEALED</textarea>';
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const display = root.querySelector<HTMLElement>(
            '.marking-field-display',
        )!;
        expect(display.style.marginTop).toBe('6px');
        expect(display.style.marginBottom).toBe('8px');
    });

    it('mounts, enhancing the host input in place with a painted display', async () => {
        const { input } = await mount('SEALED//NOPOST');

        expect(input.classList.contains('marking-field-host')).toBe(true);
        expect(input.closest('.marking-field-wrap')).not.toBeNull();

        // At rest (not focused): host is rendered invisible, never
        // display:none (see the "reachable at rest" test below for the
        // accessibility assertions) and the display is painted with tokens.
        expect(input.classList.contains('marking-field-host--resting')).toBe(
            true,
        );
        expect(input.style.display).not.toBe('none');
        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        expect(display.style.display).not.toBe('none');
        const tokens = display.querySelectorAll('.marking-field-token');
        expect(Array.from(tokens).map((t) => t.textContent)).toEqual([
            'SEALED',
            'NOPOST',
        ]);
    });

    it('uses an existing textarea as its wrapping editor', async () => {
        // The textarea host permits a long marking to wrap without horizontal
        // scrolling or clipping.
        const { input } = await mount('SEALED');
        expect(input.tagName).toBe('TEXTAREA');
    });

    it('rejects a control that cannot hold a whole text marking', async () => {
        const container = document.createElement('div');
        root.appendChild(container);
        const input = document.createElement('input');
        input.type = 'number';
        container.appendChild(input);
        await expect(
            new MarkingField().init(container, await createTestContext(), {}),
        ).rejects.toThrow(/textarea|text input/);
    });

    it('mirrors the host border/background onto the display, matching the other enhanced fields at rest', async () => {
        // captureAndMirrorStyles copies the host border, background, and padding
        // onto the display. Explicit host styles make the assertions check copied
        // values without relying on jsdom's incomplete textarea defaults.
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking" style="border: 3px solid rgb(10, 20, 30); background-color: rgb(40, 50, 60); padding: 7px;">SEALED</textarea>`;
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        expect(display.style.borderColor).toBe('rgb(10, 20, 30)');
        expect(display.style.backgroundColor).toBe('rgb(40, 50, 60)');
        expect(display.style.padding).toBe('7px');
    });

    it('grows the textarea to fit its content while editing instead of showing an internal scrollbar', async () => {
        const { input } = await mount('SEALED');
        input.dispatchEvent(new FocusEvent('focus'));
        await wait();
        // syncHostHeight() ran (via setEditingMode) and set an explicit
        // height rather than leaving the browser default in place.
        expect(input.style.height).not.toBe('');

        input.value = input.value + '//NOPOST//ORBIT';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        // syncHostHeight() re-runs on every keystroke (see onInput), not just
        // on focus, so a growing value keeps the box in sync as it's typed
        // rather than only when the field is first entered.
        expect(input.style.height).not.toBe('');
    });

    it('accounts for the host border under box-sizing: border-box so the last line never clips', async () => {
        // Under border-box sizing, scrollHeight covers content and padding but
        // excludes borders. The host height must add both borders to keep the
        // last line visible. Stub a nonzero scrollHeight and real border widths
        // because jsdom has no layout engine.
        const { input } = await mount('SEALED');
        Object.defineProperty(input, 'scrollHeight', {
            configurable: true,
            value: 57,
        });
        input.style.borderTopWidth = '1px';
        input.style.borderBottomWidth = '1px';

        input.dispatchEvent(new FocusEvent('focus'));
        await wait();

        expect(input.style.height).toBe('59px');
    });

    it('clears the inline height on return to rest so inset:0 can stretch the host to match the display', async () => {
        // The resting host uses absolute positioning with inset:0 to match the
        // display. Returning to rest must clear the editing height so the
        // height does not over-constrain top and bottom (CSS2.1 10.6.4).
        const { input } = await mount('SEALED');
        input.dispatchEvent(new FocusEvent('focus'));
        await wait();
        // jsdom's scrollHeight is always 0 (see the border test above), so
        // force a real nonzero height directly to simulate what a real
        // browser's auto-grow would have left behind; otherwise this
        // assertion would pass on '' vacuously either way.
        input.style.height = '65px';

        input.dispatchEvent(new FocusEvent('blur'));
        await wait(250); // past BLUR_RECONCILE_DELAY_MS (150ms)

        expect(input.classList.contains('marking-field-host--resting')).toBe(
            true,
        );
        expect(input.style.height).toBe('');
    });

    it('wraps instead of clipping or scrolling horizontally, both editing and at rest', () => {
        // Read source CSS because jsdom does not apply the author stylesheet
        // cascade to these rules. Both editing and resting states must wrap
        // without nowrap or ellipsis.
        const here = dirname(fileURLToPath(import.meta.url));
        const css = readFileSync(join(here, 'marking-field.css'), 'utf8');

        expect(css).not.toContain('white-space: nowrap');
        expect(css).not.toContain('text-overflow: ellipsis');
        expect(css).toMatch(
            /\.marking-field-host\s*\{[^}]*white-space:\s*pre-wrap/,
        );
        expect(css).toMatch(
            /\.marking-field-display\s*\{[^}]*white-space:\s*pre-wrap/,
        );
    });

    it('keeps the host input in the tab order and accessibility tree at rest (never display:none)', async () => {
        const { input } = await mount('SEALED//NOPOST');

        // The actual bug: display:none removes an element from the tab order
        // and the accessibility tree entirely, so a keyboard/screen-reader
        // user tabbing through the form would skip the field altogether.
        expect(input.style.display).not.toBe('none');
        expect(input.hidden).toBe(false);
        expect(input.getAttribute('role')).toBe('combobox');
        expect(input.getAttribute('aria-expanded')).toBe('false');
        expect(input.hasAttribute('aria-controls')).toBe(true);

        // A <label for="..."> targeting this element keeps working: it is
        // still the same live <input>, not a hidden proxy.
        const label = document.createElement('label');
        label.htmlFor = input.id;
        input.parentNode?.insertBefore(label, input);
        expect(input.labels?.length).toBe(1);
    });

    it('enters edit mode on focus, and opens the picker on a request with the current concepts listed', async () => {
        const { input } = await mount('SEALED');
        input.focus();
        await wait();

        expect(input.classList.contains('marking-field-host--resting')).toBe(
            false,
        );
        // Focus alone never opens the picker.
        expect(openSurface()).toBeNull();
        press(input, 'ArrowDown');
        await wait();
        expect(openSurface()).not.toBeNull();
        expect(rows().length).toBeGreaterThan(0);
        expect(rowFor('SEALED')?.getAttribute('aria-selected')).toBe('true');
    });

    it('scopes the suggestion dropdown to the bound category', async () => {
        // A category-bound mount must offer only concepts accepted by that facet.
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking" data-ezclassify-category="caveat"></textarea>`;
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        await openPicker(input);

        const labels = rowLabels();
        expect(labels).toContain('NOPOST');
        expect(labels).toContain('ORBIT');
        expect(labels).not.toContain('UNRESTRICTED');
        expect(labels).not.toContain('SEALED');
    });

    it('repositions the open picker on page scroll, same as every other field', async () => {
        // The open picker must follow the host's viewport position on page scroll.
        const { input } = await mount('SEALED');
        await openPicker(input);

        const surface = openSurface()!;
        const openTop = surface.style.top;

        // The host's viewport position changes as if the page scrolled.
        const wrap = input.closest('.marking-field-wrap') as HTMLElement;
        const moved = {
            left: 20,
            right: 220,
            top: 250,
            bottom: 282,
            width: 200,
            height: 32,
            x: 20,
            y: 250,
            toJSON: () => ({}),
        } as DOMRect;
        vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(moved);
        vi.spyOn(wrap, 'getBoundingClientRect').mockReturnValue(moved);
        window.dispatchEvent(new Event('scroll'));

        expect(surface.style.top).not.toBe(openTop);
        expect(surface.style.top).toBe('286px');
    });

    it('moves the open list out from under the iOS keyboard when the visual viewport shrinks and pans', async () => {
        const vv = new FakeVisualViewport();
        installVisualViewport(vv);
        try {
            const { input } = await mount('SEALED');
            const wrap = input.closest('.marking-field-wrap') as HTMLElement;
            vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
                viewportRect(300, 340),
            );
            vi.spyOn(wrap, 'getBoundingClientRect').mockReturnValue(
                viewportRect(300, 340),
            );
            await openPicker(input);
            const surface = openSurface() as HTMLDivElement;
            const items = surface.querySelector(
                '.ez-composer__scroll',
            ) as HTMLDivElement;
            // jsdom lays nothing out; give the list a real natural height.
            Object.defineProperty(items, 'scrollHeight', {
                configurable: true,
                value: 400,
            });

            // Keyboard opens: 450px left visible. Only the visual viewport
            // reports it, so this resize is the only signal the field gets.
            // Less than a usable list is left below the field, so the list
            // moves above once rather than sit under the keyboard.
            vv.height = 450;
            vv.dispatchEvent(new Event('resize'));
            expect(surface.dataset.side).toBe('above');
            expect(Number.parseFloat(surface.style.top)).toBeGreaterThanOrEqual(
                8,
            );
            expect(paintedBottom(surface, items)).toBeLessThanOrEqual(300);

            // iOS then pans the visual viewport 200px down to keep the caret
            // in view: the visible band is y=200..650 with no resize event.
            vv.offsetTop = 200;
            vv.dispatchEvent(new Event('scroll'));
            expect(Number.parseFloat(surface.style.top)).toBeGreaterThanOrEqual(
                208,
            );
            expect(paintedBottom(surface, items)).toBeLessThanOrEqual(642);
        } finally {
            installVisualViewport(undefined);
        }
    });

    it('filters by the token being typed, arms the best match, Tab accepts it, and the commit stores it', async () => {
        const { input, field } = await mount('');
        input.focus();
        await typeIn(input, 'SEA');

        expect(activeRow(input)?.textContent).toContain('SEALED');

        const tab = press(input, 'Tab');
        await wait();
        expect(tab.defaultPrevented).toBe(true);
        expect(input.value).toBe('SEALED');
        // Accepting fills the draft; the commit (Enter or leaving) stores it.
        expect(field.getAssertions()).toEqual([]);
        await commit(input);

        expect(field.getRendered()).toBe('SEALED');
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
    });

    it('Tab accepts the armed row, and the next Tab commits it on the way to the status mark', async () => {
        const { input, field } = await mount('');
        input.focus();
        await typeIn(input, 'SEA');
        expect(activeRow(input)?.textContent).toContain('SEALED');

        expect(tabFrom(input).defaultPrevented).toBe(true);
        await wait();
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('SEALED');
        expect(field.getAssertions()).toEqual([]);

        expect(tabFrom(input).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(statusMark());
        await wait(250);
        expect(field.getRendered()).toBe('SEALED');
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
    });

    it('shows already-selected concepts as checked rows and removes one on select', async () => {
        const { input, field } = await mount('SEALED//NOPOST');
        await openPicker(input);

        const checked = rows().filter(
            (r) => r.getAttribute('aria-selected') === 'true',
        );
        expect(checked.length).toBe(2);
        const nopostRow = rowFor('NOPOST')!;
        expect(nopostRow.getAttribute('aria-selected')).toBe('true');
        expect(
            nopostRow.querySelector('.ez-composer__check')?.textContent,
        ).toBe('\u2713');

        nopostRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        expect(input.value.trim()).toBe('SEALED');
        await commit(input);

        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S']);
        expect(field.getRendered()).toBe('SEALED');
    });

    it("keeps a filled single-choice category's selected member checked, and arms the addable match once the word names it alone", async () => {
        // A word can begin both the selected single-choice value and an
        // addable concept elsewhere. Enter must take neither: the checked row
        // would remove the value the user has, and the other is a guess.
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">SEALED</textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withOverlappingCaveat: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        input.focus();

        // "S" prefix-matches both SEALED (level, already selected) and
        // SPECAT (caveat, addable, a different category).
        await typeIn(input, 'SEALED//S', 120);
        expect(activeRow(input)).toBeNull();

        // SEALED renders checked, its action is Remove, and it is not armed.
        const sealed = rowFor('SEALED')!;
        expect(sealed.getAttribute('aria-selected')).toBe('true');
        expect(sealed.textContent).toContain('removes it');

        // UNRESTRICTED matches "s" only mid-word: it waits behind "more",
        // and when shown it says it replaces the selected value.
        expect(rowLabels()).not.toContain('UNRESTRICTED');
        const more = rows().find((r) => r.dataset.kind === 'more')!;
        more.click();
        await wait();
        expect(rowFor('UNRESTRICTED')?.textContent).toContain(
            'replaces SEALED',
        );

        // "SP" begins SPECAT and nothing else.
        await typeIn(input, 'SEALED//SP', 120);
        expect(activeRow(input)?.textContent).toContain('SPECAT');
        expect(activeRow(input)?.getAttribute('aria-selected')).toBe('false');
    });

    it('keeps the status mark and clear inline at its trailing edge, reserving their room on both layers', async () => {
        const { input } = await mount('SEALED');
        const wrap = input.closest('.marking-field-wrap') as HTMLElement;
        const display = wrap.querySelector(':scope > .marking-field-display')!;
        expectInlineChrome(wrap, [display, input]);
    });

    it('paints focus on the parked phone field box independently of its text layers', () => {
        const css = readFileSync(
            join(dirname(fileURLToPath(import.meta.url)), 'marking-field.css'),
            'utf8',
        );
        const rule = css.match(/\.marking-field-wrap:focus\s*\{([^}]*)\}/)?.[1];
        expect(rule).toMatch(
            /outline: 0\.125rem solid\s+var\(\s*--ez-color-primary/,
        );
        expect(rule).toContain('outline-offset: -0.125rem');
    });

    it('draws its focus ring inside the field border, like TagInput', () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const css = readFileSync(join(here, 'marking-field.css'), 'utf8');
        expect(css).toMatch(
            /\.marking-field-host:focus\s*\{[^}]*outline-offset:\s*var\(--ez-focus-ring-offset, -2px\)/,
        );
    });

    it('leaves its chrome in place while the picker is open', async () => {
        const { input } = await mount('SEALED');
        const wrap = input.closest('.marking-field-wrap') as HTMLElement;
        const chrome = expectInlineChrome(wrap, [input]);
        const atRest = [chrome.className, [...chrome.children]];

        await openPicker(input);
        expect(openSurface()).not.toBeNull();
        expect(expectInlineChrome(wrap, [input])).toBe(chrome);
        expect([chrome.className, [...chrome.children]]).toEqual(atRest);

        await leave(input);
        expect(expectInlineChrome(wrap, [input])).toBe(chrome);
        expect([chrome.className, [...chrome.children]]).toEqual(atRest);
    });

    it('paints per-token colors at rest and repaints on blur', async () => {
        const { input } = await mount('SEALED//NOPOST');
        input.focus();
        await wait();
        expect(input.classList.contains('marking-field-host--resting')).toBe(
            false,
        );

        await leave(input);

        expect(input.classList.contains('marking-field-host--resting')).toBe(
            true,
        );
        expect(input.style.display).not.toBe('none');
        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        expect(display.style.display).not.toBe('none');
        const token = display.querySelector(
            '.marking-field-token',
        ) as HTMLElement;
        expect(token.style.getPropertyValue('--ez-token-underline')).not.toBe(
            '',
        );
        const palette = Array.from(
            display.querySelectorAll<HTMLElement>('.marking-field-token'),
            (part) => part.style.getPropertyValue('--ez-category-hue-offset'),
        );
        expect(palette[0]).toBe('0');
        expect(palette.every(Boolean)).toBe(true);
        expect(palette.every((offset) => Math.abs(Number(offset)) <= 12)).toBe(
            true,
        );
        expect(new Set(palette).size).toBe(2);
        expect(openSurface()).toBeNull();
    });

    it('carries component themes to a sibling field and respects explicit category colors', async () => {
        const input = document.createElement('textarea');
        input.value = 'SEALED//NOPOST';
        const container = document.createElement('div');
        root.append(input, container);
        setMountHost(container, input);
        const field = new MarkingField();
        await field.init(container, await createTestEngine(), {
            theme: { '--ez-color-primary': '#123456' },
            colorScheme: 'dark',
            categoryColors: { caveat: '#543210' },
        });
        try {
            await field.setValue('SEALED//NOPOST');
            const wrap = input.closest<HTMLElement>('.marking-field-wrap')!;
            expect(wrap.parentElement).toBe(root);
            expect(wrap.style.getPropertyValue('--ez-color-primary')).toBe(
                '#123456',
            );
            expect(wrap.dataset.colorScheme).toBe('dark');
            const tokens = wrap.querySelectorAll<HTMLElement>(
                '.marking-field-token',
            );
            expect(Array.from(tokens, (token) => token.textContent)).toEqual([
                'SEALED',
                'NOPOST',
            ]);
            expect(tokens[0].hasAttribute('data-ez-themed-category')).toBe(
                true,
            );
            expect(tokens[1].hasAttribute('data-ez-themed-category')).toBe(
                false,
            );
            expect(
                tokens[1].style.getPropertyValue('--ez-token-underline'),
            ).toBe('#543210');
            field.setColorScheme('auto');
            expect(wrap.hasAttribute('data-color-scheme')).toBe(false);
        } finally {
            field.destroy();
        }
    });

    it('underlines a multi-word token label word-by-word, never the space between the words', async () => {
        // A multi-word label such as "ON HOLD" is underlined word-by-word, with
        // no underline on its internal space. setAssertions bypasses the fixture
        // tokenizer so this exercises buildTokenTree/paintToken directly.
        const { input, field } = await mount('');
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'ONHOLD',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
        ]);
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        const token = Array.from(
            display.querySelectorAll('.marking-field-token'),
        ).find((t) => t.textContent === 'ON HOLD') as HTMLElement;
        expect(token).toBeTruthy();

        // Two underlined word runs, one per real word, not one run
        // spanning the whole "ON HOLD" label.
        const runs = token.querySelectorAll('.marking-field-token-run');
        expect(Array.from(runs).map((r) => r.textContent)).toEqual([
            'ON',
            'HOLD',
        ]);
        // A line never ends inside a run (a hyphen joins the parts of one token).
        for (const run of runs) {
            expect(
                (run as HTMLElement).classList.contains('ez-marking-run'),
            ).toBe(true);
        }
        // No run's own text is whitespace: the defect class this closes.
        for (const run of runs) {
            expect(run.textContent).not.toMatch(/^\s*$/);
        }
        // The space between the two words is a PLAIN text node, a direct
        // child of the token span, outside both run elements, never
        // decorated regardless of where a real line happens to wrap.
        const directTextChildren = Array.from(token.childNodes)
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent);
        expect(directTextChildren).toEqual([' ']);
        // Reconstructing the label from the DOM still round-trips to the
        // exact rendered text: splitting into runs must not lose or
        // reorder any character.
        expect(token.textContent).toBe('ON HOLD');
    });

    it('never puts an underline class on a structural separator between tokens or groups', async () => {
        const { input, field } = await mount('');
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'NP',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
        ]);
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        // "SEALED//NOPOST": the "//" category separator is a direct text
        // node of the display, never wrapped in the underlined run class.
        const runTexts = Array.from(
            display.querySelectorAll('.marking-field-token-run'),
        ).map((r) => r.textContent);
        expect(runTexts).toEqual(['SEALED', 'NOPOST']);
        expect(display.textContent).toBe('SEALED//NOPOST');
    });

    it("paints a value's own per-value affix inside the token it frames", async () => {
        // `each` is what the format writes around EVERY value of a field, so
        // the "(" and ")" of "(NOPOST)" belong to that value the way its
        // letters do. Painted outside the token span they read as loose
        // punctuation: the underline stops at the parenthesis and the concept
        // tooltip does not cover it.
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({ withEachAffix: true })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'NP',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'ORBIT',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
        ]);
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        // The framing is real: the engine wrote it, and the display's text is
        // still the rendered string character for character.
        expect(display.textContent).toBe('SEALED//(NOPOST)/(ORBIT)');
        // Each framed value is one token, parentheses included. The "/" that
        // joins two values stays outside, because a separator joins values
        // rather than belonging to one.
        expect(
            Array.from(display.querySelectorAll('.marking-field-token')).map(
                (t) => t.textContent,
            ),
        ).toEqual(['SEALED', '(NOPOST)', '(ORBIT)']);
        // Painted, not merely contained: the affix is underlined with the
        // value, so the token reads as one run instead of an underline that
        // starts after the parenthesis.
        expect(
            Array.from(
                display.querySelectorAll('.marking-field-token-run'),
            ).map((r) => r.textContent),
        ).toEqual(['SEALED', '(NOPOST)', '(ORBIT)']);
    });

    it('claims no framing the rendered string does not actually carry', async () => {
        // The remote case the token tree's module header is about: the
        // projected layout a field reads and the string a server rendered can
        // come from different scheme versions, so the layout can promise a
        // framing the text has not got. The string is the authority; the
        // affix is decoration the paint takes only when it is really there.
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(
                withUnframedRender(
                    await createTestEngine({ withEachAffix: true }),
                ) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'NP',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
            // A second caveat, so a value that is NOT last has real
            // characters after it: a suffix claimed without looking would
            // swallow the "/" that joins the two.
            {
                conceptId: 'ORBIT',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
        ]);
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        // The scheme is the same `withEachAffix` one whose layout declares "("
        // and ")" for the caveat category, and which the test above paints as
        // "(NOPOST)". Only the rendered string is different here, and the
        // paint took neither parenthesis, because neither is in the text.
        expect(display.textContent).toBe('SEALED//NOPOST/ORBIT');
        expect(
            Array.from(display.querySelectorAll('.marking-field-token')).map(
                (t) => t.textContent,
            ),
        ).toEqual(['SEALED', 'NOPOST', 'ORBIT']);
    });

    it('leaves framing alone when the rendered string did not write it around the value', async () => {
        // The affix is a layout fact and the string is the authority. Where
        // the two disagree (a runtime that suppressed the framing, a format
        // whose affix lands somewhere else), the paint must claim only what
        // is actually there, or it swallows characters that belong to a
        // separator or to the next value.
        const { input, field } = await mount('');
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'test',
            },
            {
                conceptId: 'NP',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'test',
            },
        ]);
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        // Same scheme without `each`: nothing extra is claimed.
        expect(display.textContent).toBe('SEALED//NOPOST');
        expect(
            Array.from(display.querySelectorAll('.marking-field-token')).map(
                (t) => t.textContent,
            ),
        ).toEqual(['SEALED', 'NOPOST']);
    });

    it('underlines with text-decoration, not a border/padding box, so painting a token costs no line height', () => {
        // jsdom has no layout engine, so this reads the real CSS source. A
        // border-bottom+padding-bottom box sits IN the inline box model and
        // can push wrapped lines apart; text-decoration is a paint-only
        // effect with no box contribution, so line spacing stays identical to
        // unpainted text.
        const here = dirname(fileURLToPath(import.meta.url));
        const css = readFileSync(join(here, 'marking-field.css'), 'utf8');
        expect(css).toMatch(
            /\.marking-field-token-run\s*\{[^}]*text-decoration-line:\s*underline/,
        );
        expect(css).not.toMatch(
            /\.marking-field-token(?!-run)\s*\{[^}]*border-bottom/,
        );
        expect(css).not.toMatch(
            /\.marking-field-token(?!-run)\s*\{[^}]*padding-bottom/,
        );
    });

    it('uses native concept titles on painted tokens without a dwell popup', async () => {
        const { input } = await mount('SEALED//NOPOST');
        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);
        const element = root.querySelector<HTMLElement>(
            '.marking-field-token',
        )!;
        expect(element.title).toContain('Sealed');
        expect(element.getAttribute('aria-description')).toContain('Sealed');
        const focused = document.activeElement;
        element.dispatchEvent(new Event('mouseenter'));
        await wait(350);
        expect(
            document.body.querySelector('.ez-tooltip:not([hidden])'),
        ).toBeNull();
        expect(document.activeElement).toBe(focused);
    });

    it('honors the data-ezclassify-no-tooltips opt-out for painted tokens', async () => {
        root.innerHTML = `<div data-ezclassify-no-tooltips><textarea id="mf" data-ezclassify-controller="marking">SEALED</textarea></div>`;
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        expect(input).not.toBeNull();

        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        const token = display.querySelector(
            '.marking-field-token',
        ) as HTMLElement;
        token.dispatchEvent(new Event('mouseenter'));
        await wait(350);

        expect(document.body.querySelector('.ez-tooltip')).toBeNull();
    });

    it('returns to edit mode with the caret set on a click over the painted display', async () => {
        const { input } = await mount('SEALED');
        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;

        const focusSpy = vi.spyOn(input, 'focus');
        display.dispatchEvent(
            new MouseEvent('mousedown', {
                bubbles: true,
                clientX: 5,
                clientY: 5,
            }),
        );
        await wait();

        expect(focusSpy).toHaveBeenCalled();
        expect(input.classList.contains('marking-field-host--resting')).toBe(
            false,
        );
        expect(display.style.display).toBe('none');
        expect(input.selectionStart).not.toBeNull();
    });

    it('dispatches a bubbling native input event when a commit changes the value, and not before', async () => {
        const { input } = await mount('');
        const events: Event[] = [];
        input.focus();
        await typeIn(input, 'SEA');
        input.addEventListener('input', (e) => events.push(e));

        press(input, 'Tab');
        await wait();
        // The accept only changed the draft: no host-form event yet.
        expect(events.length).toBe(0);

        await commit(input);
        expect(events.length).toBeGreaterThan(0);
        expect(events[0].bubbles).toBe(true);
        expect(input.value).toBe('SEALED');
    });

    it('reconciles typed-but-unaccepted text through the engine on blur (backspace and retype, never accepted from the dropdown)', async () => {
        const { input, field } = await mount('');
        input.dispatchEvent(new FocusEvent('focus'));
        await wait();

        // Type a full valid marking, backspace it to an invalid partial, then
        // retype it back to valid: entirely locally, never accepted via
        // Tab/Enter/a dropdown click.
        input.value = 'SEALED';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();
        input.value = 'SEAL';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();
        input.value = 'SEALED';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();

        input.dispatchEvent(new FocusEvent('blur'));
        await wait(200);

        // After blur, host text, painted tokens, and getAssertions() must all
        // reflect the typed marking.
        expect(input.value).toBe('SEALED');
        expect(field.getRendered()).toBe('SEALED');
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        const display = root.querySelector(
            '.marking-field-display',
        ) as HTMLDivElement;
        const tokens = display.querySelectorAll('.marking-field-token');
        expect(Array.from(tokens).map((t) => t.textContent)).toEqual([
            'SEALED',
        ]);
    });

    it('keeps unrecognized typed text on blur as a visible invalid draft and stores nothing', async () => {
        const { input, field } = await mount('SEALED');
        input.focus();
        await typeIn(input, 'totally bogus');

        await leave(input);

        // Nothing is stored and the committed value is untouched; the text
        // stays on screen (not the placeholder, not the old paint), marked
        // invalid, with the reason under the field.
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(field.getRendered()).toBe('SEALED');
        expect(input.value).toBe('totally bogus');
        expect(input.classList.contains('marking-field-host--resting')).toBe(
            false,
        );
        expect(input.getAttribute('aria-invalid')).toBe('true');
        const note = root.querySelector('.ez-composer-note') as HTMLElement;
        expect(note.hidden).toBe(false);
        expect(note.textContent).toContain('is not recognized');
        // A host form cannot submit the unsaved text as if it were the value.
        expect(input.validity.valid).toBe(false);
        expect(input.validationMessage).toContain('is not recognized');

        // Reverting the draft makes the field valid again.
        input.focus();
        press(input, 'Escape');
        await wait();
        expect(input.value).toBe('SEALED');
        expect(input.validity.valid).toBe(true);
    });

    it('names the broken rule, not "not recognized", for a fully read draft with two values in a single-choice category', async () => {
        const { input, field } = await mount('SEALED');
        input.focus();
        await typeIn(input, 'SEALED//UNRESTRICTED');

        // While typing: the row says it will not save and why, with both
        // values still on screen for the rule to talk about.
        const result = openSurface()!.querySelector(
            '.ez-composer__result',
        ) as HTMLElement;
        expect(result.dataset.state).toBe('incomplete');
        expect(
            result.querySelector('.ez-composer__result-value')!.textContent,
        ).toBe('SEALED//UNRESTRICTED');
        const rule = result.querySelector('.ez-composer__result-rule');
        expect(rule?.textContent).toMatch(/allows one value/);
        expect(rule?.textContent).not.toMatch(/not recognized/);

        await leave(input);

        // Nothing was stored and nothing was silently dropped: the text stays,
        // and the note under the field repeats the rule.
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(input.value).toBe('SEALED//UNRESTRICTED');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        const note = root.querySelector('.ez-composer-note') as HTMLElement;
        expect(note.textContent).toMatch(/allows one value/);
        expect(note.textContent).not.toMatch(/not recognized/);
    });

    it('keeps a render-suppressed certain assertion across a keystroke instead of dropping it', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withSuppressedCategory: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;

        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'MAIN',
                categoryId: 'branch',
                confidence: 'certain',
                source: 'user',
            },
        ]);

        // MAIN is certain/user-asserted but no field binds the 'branch'
        // category, so its label has no literal text anywhere in the
        // rendered/typed value.
        expect(field.getRendered()).toBe('SEALED');
        expect(input.value).toBe('SEALED');

        input.dispatchEvent(new FocusEvent('focus'));
        await wait();
        // One ordinary keystroke: a single space.
        input.value = input.value + ' ';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait();

        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['MAIN', 'S']);
    });

    it('un-checks a row live when its trailing text is deleted, without waiting for blur', async () => {
        const { input, field } = await mount('SEALED//NOPOST');
        input.focus();

        // Backspace "NOPOST" off the end, never accepted or removed via the
        // list.
        await typeIn(input, 'SEALED//', 120);

        expect(rowFor('NOPOST')?.getAttribute('aria-selected')).toBe('false');
        // Right after the separator the chosen level is not listed: it has no
        // next part to give.
        expect(rowFor('SEALED')).toBeUndefined();
        expect(resultValue()).toBe('SEALED');

        // Still focused, never committed: the stored value has not changed.
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['NP', 'S']);
    });

    // After a partial delete, accepting a dropdown row must reconcile with
    // the live typed marking before adding the new assertion. Deleted
    // concepts must stay deleted in the committed marking.
    it('does not resurrect deleted concepts when a new one is accepted after a partial delete', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">SEALED//SX/TX/NOPOST</textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withReleasabilityConcepts: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        input.focus();
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['NP', 'S', 'SX', 'TX']);

        // Delete "SX/TX/NOPOST" off the end, down to "SEALED//".
        await typeIn(input, 'SEALED//', 120);
        const relRow = rowFor('USE')!;
        expect(relRow).toBeTruthy();

        relRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        await commit(input);

        // Only the surviving prefix (SEALED) plus the accepted concept (USE):
        // SX/TX/NOPOST must NOT be back.
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S', 'USE']);
        expect(field.getRendered()).toBe('SEALED//USE');
        expect(input.value).toBe('SEALED//USE');
    });

    it('does not resurrect deleted concepts when the survivor is removed via checked-row toggle-off after a partial delete', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">SEALED//SX/TX/NOPOST</textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withReleasabilityConcepts: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        input.focus();

        // Delete "TX/NOPOST" off the end, leaving "SEALED//SX/". SX is the
        // one surviving, still-checked caveat.
        await typeIn(input, 'SEALED//SX/', 120);
        const sxRow = rowFor('SX')!;
        expect(sxRow.getAttribute('aria-selected')).toBe('true');

        // Toggle SX off via its checked row.
        sxRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        await commit(input);

        // TX/NOPOST stay gone; SX is removed too, leaving the level concept.
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(field.getRendered()).toBe('SEALED');
    });

    it('carries a render-suppressed certain concept through an accept that follows a partial delete', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withSuppressedCategory: true,
                    withReleasabilityConcepts: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;

        // No field of the render format binds MAIN's 'branch' category:
        // there is no text for a raw parse to ever recover it from.
        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'SX',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'TX',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'NP',
                categoryId: 'caveat',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'MAIN',
                categoryId: 'branch',
                confidence: 'certain',
                source: 'user',
            },
        ]);
        expect(field.getRendered()).toBe('SEALED//NOPOST/SX/TX');

        input.focus();
        await typeIn(input, 'SEALED//', 120);
        const relRow = rowFor('USE')!;
        expect(relRow).toBeTruthy();
        relRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        await commit(input);

        // MAIN survives (carried forward, still invisible to the format);
        // SX/TX/NOPOST stay gone; USE is the new addition.
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['MAIN', 'S', 'USE']);
        expect(field.getRendered()).toBe('SEALED//USE');
    });

    describe('a complete token under the caret', () => {
        /**
         * Replace a prefilled marking with three tolerant tokens whose last one
         * is a complete concept, so the reading already carries it. Every way
         * of leaving that state must land on the same three facts.
         */
        async function typeThreeTokens(): Promise<{
            input: HTMLTextAreaElement;
            field: MarkingField;
        }> {
            root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">UNRESTRICTED//ORBIT</textarea>`;
            forms = new EzClassifyUI(
                asContext(
                    (await createTestEngine({
                        withReleasabilityConcepts: true,
                    })) as never,
                ),
                { root },
            );
            await whenReady(forms);
            const input = document.getElementById('mf') as HTMLTextAreaElement;
            const field = forms.components.get(input) as MarkingField;
            input.focus();
            await typeIn(input, 'sealed//sx/tx', 120);
            return { input, field };
        }

        function conceptIds(field: MarkingField): string[] {
            return field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort();
        }

        it('shows the token own concept checked, arms nothing, and names no action for it', async () => {
            const { input } = await typeThreeTokens();
            const row = rowFor('TX')!;
            expect(row.getAttribute('aria-selected')).toBe('true');
            expect(row.textContent).not.toContain('Remove');
            expect(activeRow(input)).toBeNull();
            expect(resultValue()).toBe('SEALED//SX/TX');
        });

        it('Enter commits all three facts', async () => {
            const { input, field } = await typeThreeTokens();
            await commit(input);
            expect(conceptIds(field)).toEqual(['S', 'SX', 'TX']);
            expect(field.getRendered()).toBe('SEALED//SX/TX');
            expect(input.value).toBe('SEALED//SX/TX');
        });

        it('Tab leaves the field for its status mark and commits all three facts', async () => {
            const { input, field } = await typeThreeTokens();
            const tab = tabFrom(input);
            expect(tab.defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(statusMark());
            await wait(250);
            expect(conceptIds(field)).toEqual(['S', 'SX', 'TX']);
            expect(input.value).toBe('SEALED//SX/TX');
            expect(openSurface()).toBeNull();
        });

        it('Tab and Shift+Tab move through the field chrome to the next control and back', async () => {
            const { input } = await typeThreeTokens();
            root.insertAdjacentHTML(
                'beforeend',
                '<button id="after" type="button">Next</button>',
            );
            const after = document.getElementById('after')!;
            // The field's own stops are the input and its chrome, so the next
            // control is reached in a bounded number of presses, and no stop
            // holds the key.
            const forward: Element[] = [];
            let at: HTMLElement = input;
            for (let i = 0; i < 4 && at !== after; i++) {
                expect(tabFrom(at).defaultPrevented).toBe(false);
                at = document.activeElement as HTMLElement;
                forward.push(at);
            }
            expect(at).toBe(after);
            expect(forward[0]).toBe(statusMark());
            await wait(250);
            // The commit does not pull focus back into the field.
            expect(document.activeElement).toBe(after);

            const back: Element[] = [];
            for (let i = 0; i < 4 && at !== input; i++) {
                expect(tabFrom(at, true).defaultPrevented).toBe(false);
                at = document.activeElement as HTMLElement;
                back.push(at);
            }
            expect(at).toBe(input);
            expect(back).toEqual([...forward.slice(0, -1).reverse(), input]);
        });

        it('on a phone, the edit has ended by the time the next control is pressed after Tab', async () => {
            const restore = emulatePhone();
            try {
                const { input, field } = await typeThreeTokens();
                root.insertAdjacentHTML(
                    'beforeend',
                    '<button id="other" type="button">Other</button>',
                );
                const other = document.getElementById('other')!;
                const pressed = vi.fn();
                other.addEventListener('click', pressed);

                tabFrom(input);
                await wait(250);
                // Committing at the press instead would repaint the field
                // between the finger going down and coming up, moving the
                // control out from under it.
                expect(openSurface()).toBeNull();
                expect(conceptIds(field)).toEqual(['S', 'SX', 'TX']);
                const rendered = field.getRendered();

                tap(other);
                await wait(250);
                expect(pressed).toHaveBeenCalledOnce();
                expect(field.getRendered()).toBe(rendered);
            } finally {
                restore();
            }
        });

        it('a click on the row keeps all three facts', async () => {
            const { input, field } = await typeThreeTokens();
            rowFor('TX')!.dispatchEvent(
                new MouseEvent('click', { bubbles: true }),
            );
            await wait();
            await commit(input);
            expect(conceptIds(field)).toEqual(['S', 'SX', 'TX']);
            expect(input.value).toBe('SEALED//SX/TX');
        });

        it('blur lands on the same three facts', async () => {
            const { input, field } = await typeThreeTokens();
            await leave(input);
            expect(conceptIds(field)).toEqual(['S', 'SX', 'TX']);
            expect(input.value).toBe('SEALED//SX/TX');
        });

        it('a checked row removes its settled concept even while a token is typed', async () => {
            const { input, field } = await typeThreeTokens();
            await typeIn(input, 'sealed//sx/s', 120);
            const sxRow = rowFor('SX')!;
            expect(sxRow.getAttribute('aria-selected')).toBe('true');

            sxRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await wait();
            await commit(input);

            expect(conceptIds(field)).toEqual(['S']);
            expect(input.value).toBe('SEALED');
        });

        it('Tab never removes a settled concept when it is the only match', async () => {
            const { input, field } = await typeThreeTokens();
            // Retyping a settled concept: its only match is its own row.
            await typeIn(input, 'sealed//tx/tx', 120);
            const concepts = rows().filter((r) => r.dataset.kind === 'concept');
            expect(concepts).toHaveLength(1);
            expect(activeRow(input)).toBeNull();

            const tab = press(input, 'Tab');
            await wait();

            // Nothing was accepted, so Tab moves on, and nothing is stored
            // until the blur commit.
            expect(tab.defaultPrevented).toBe(false);
            expect(conceptIds(field)).toEqual(['ORBIT', 'U']);
        });
    });

    it('reads the text as typed when a row is pressed an instant after a keystroke', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">SEALED//SX/TX/NOPOST</textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withReleasabilityConcepts: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        await openPicker(input);

        // The USE row from the PRE-keystroke render.
        const relRow = rowFor('USE')!;
        expect(relRow).toBeTruthy();

        // Delete "SX/TX/NOPOST" and press USE IMMEDIATELY, before the
        // keystroke's own reading lands.
        typeText(input, 'SEALED//');
        relRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        await commit(input);

        // The accept worked on "SEALED//" as typed, not the stale committed
        // value: SX/TX/NOPOST must not resurrect.
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S', 'USE']);
        expect(field.getRendered()).toBe('SEALED//USE');
    });

    it('keeps a render-suppressed certain concept checked in the list across an unrelated keystroke', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withSuppressedCategory: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;

        await field.setAssertions([
            {
                conceptId: 'S',
                categoryId: 'level',
                confidence: 'certain',
                source: 'user',
            },
            {
                conceptId: 'MAIN',
                categoryId: 'branch',
                confidence: 'certain',
                source: 'user',
            },
        ]);

        await openPicker(input);
        await typeIn(input, input.value + ' ', 120);

        // OUR SCHOOL has no literal text anywhere in the typed value (no
        // field binds branch): only a string match against its label could
        // drop it from the checked set.
        expect(rowFor('OUR SCHOOL')?.getAttribute('aria-selected')).toBe(
            'true',
        );
    });

    it('keeps a default-only, render-suppressed concept checked through an unrelated accept', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking">SEALED</textarea>`;
        forms = new EzClassifyUI(
            asContext(
                (await createTestEngine({
                    withSuppressedCategoryDefault: true,
                })) as never,
            ),
            { root },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;

        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['MAIN', 'S']);

        await openPicker(input);
        const mainRowChecked = () =>
            rowFor('OUR SCHOOL')?.getAttribute('aria-selected') === 'true';
        expect(mainRowChecked()).toBe(true);

        await typeIn(input, input.value + ' ', 120);
        expect(mainRowChecked()).toBe(true);

        rowFor('NOPOST')!.dispatchEvent(
            new MouseEvent('click', { bubbles: true }),
        );
        await wait();
        expect(mainRowChecked()).toBe(true);
        await commit(input);

        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['MAIN', 'NP', 'S']);
    });

    it('settles a rapid type-delete-type race on the final text, not an intermediate one', async () => {
        const { input, field } = await mount('SEALED//ORBIT');
        input.focus();

        // Three input events back to back: only the last reading may land.
        typeText(input, 'SEALED//ORBI');
        typeText(input, 'SEALED');
        typeText(input, 'SEALED//NOPOST/');
        await vi.waitFor(() => {
            expect(rowFor('NOPOST')?.getAttribute('aria-selected')).toBe(
                'true',
            );
            expect(rowFor('ORBIT')?.getAttribute('aria-selected')).toBe(
                'false',
            );
            expect(resultValue()).toBe('SEALED//NOPOST');
        });
        // Still uncommitted: the stored value is the mounted marking.
        expect(
            field
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['ORBIT', 'S']);
    });

    it('two MarkingFields sharing a parent each resolve to their OWN host, with no phantom input event on mount', async () => {
        root.innerHTML = `
            <textarea id="a" data-ezclassify-controller="marking">SEALED</textarea>
            <textarea id="b" data-ezclassify-controller="marking">NOPOST</textarea>
        `;
        const inputA = document.getElementById('a') as HTMLTextAreaElement;
        const inputB = document.getElementById('b') as HTMLTextAreaElement;
        const eventsOnB: Event[] = [];
        inputB.addEventListener('input', (e) => eventsOnB.push(e));

        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);

        const fieldA = forms.components.get(inputA) as MarkingField;
        const fieldB = forms.components.get(inputB) as MarkingField;
        expect(fieldA).toBeInstanceOf(MarkingField);
        expect(fieldB).toBeInstanceOf(MarkingField);

        // Base's naive "first input under the shared parent" lookup would
        // have bound BOTH fields to input #a; the mount-host-registry
        // correction must leave each field on its own input with its own
        // parsed value.
        expect(inputA.value).toBe('SEALED');
        expect(inputB.value).toBe('NOPOST');
        expect(fieldA.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(fieldB.getAssertions().map((a) => a.conceptId)).toEqual(['NP']);
        // The correction must not announce itself as a user edit on the field
        // nobody touched.
        expect(eventsOnB).toHaveLength(0);
    });

    it('accepting and committing through an async (remote-shaped) engine reaches the same end state as a local one', async () => {
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(toAsyncAdapter(await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;

        input.focus();
        await typeIn(input, 'SEA', 150);
        press(input, 'Tab');
        await wait(150);
        press(input, 'Enter');
        await wait(200);

        expect(field.getRendered()).toBe('SEALED');
        expect(field.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(input.value).toBe('SEALED');
    });

    it('sends nothing more once an async accept and its own reads have landed', async () => {
        const real = await createTestEngine();
        const suggestSpy = vi.spyOn(real, 'suggest');
        const calls: EngineCalls = { started: 0, out: 0 };
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(
            asContext(toAsyncAdapter(real, 10, calls) as never),
            { root },
        );
        await engineQuiet(calls);
        const input = document.getElementById('mf') as HTMLTextAreaElement;

        input.dispatchEvent(new FocusEvent('focus'));
        await engineQuiet(calls);
        input.value = 'SEA';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await engineQuiet(calls);

        input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
        );
        // The accept reads its pick and refreshes what the field offers beside
        // it: a process() that settles the facts, then a suggest(). Count from
        // once all of that has landed, however long the engine takes.
        await engineQuiet(calls);
        expect(input.value).toBe('SEALED');
        const callsAfterAcceptSettles = suggestSpy.mock.calls.length;

        // An accept changes only the draft. Nothing it set off may start
        // another lookup after that: no read of the field's own text as new
        // typing, and no refresh that answers itself.
        await wait(200);

        expect(suggestSpy.mock.calls.length).toBe(callsAfterAcceptSettles);
        expect(calls.out).toBe(0);
    });

    it('keeps what is typed while a commit is still being stored', async () => {
        // Engine reads wait while `holding`, so the commit's store round trip
        // is still out when the user types again.
        const real = await createTestEngine();
        let holding = false;
        const held: Array<() => void> = [];
        const engine = new Proxy(real as object, {
            get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver);
                if (typeof value !== 'function') return value;
                if (prop !== 'process') return value.bind(target);
                return (...args: unknown[]) => {
                    const result = value.apply(target, args);
                    if (!holding) return result;
                    return new Promise((r) => held.push(() => r(result)));
                };
            },
        });
        root.innerHTML = `<textarea id="mf" data-ezclassify-controller="marking"></textarea>`;
        forms = new EzClassifyUI(asContext(engine as never), { root });
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        input.focus();
        await typeIn(input, 'SEALED NOPOST');

        holding = true;
        press(input, 'Enter');
        await wait(20);
        expect(held.length).toBeGreaterThan(0);

        // A real keystroke: keydown, the browser's own edit and input event,
        // keyup. Nothing moves the caret by script.
        input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'N', bubbles: true }),
        );
        input.value = 'SEALED NOPOST ORBIT';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(
            new KeyboardEvent('keyup', { key: 'N', bubbles: true }),
        );

        holding = false;
        held.splice(0).forEach((release) => release());
        await wait(150);
        expect(input.value).toMatch(/ORBIT/);
    });

    it('restores an authored rows attribute on destroy instead of deleting it', async () => {
        // Setup applies the JS-sized rows floor while enhanced. Destroy must
        // restore the authored rows attribute when returning the plain textarea.
        root.innerHTML = `<textarea id="mf" rows="4" data-ezclassify-controller="marking">SEALED</textarea>`;
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await whenReady(forms);
        const input = document.getElementById('mf') as HTMLTextAreaElement;
        const field = forms.components.get(input) as MarkingField;
        expect(input.getAttribute('rows')).toBe('1');

        field.destroy();

        expect(input.getAttribute('rows')).toBe('4');
    });

    it('removes rows entirely on destroy when the author never set one', async () => {
        const { input, field } = await mount('SEALED');
        expect(input.getAttribute('rows')).toBe('1');

        field.destroy();

        expect(input.hasAttribute('rows')).toBe(false);
    });

    it('cleans up on destroy: restores the native input to a plain, unmarked, visible field and removes the portaled picker', async () => {
        const { input, field } = await mount('SEALED');
        await openPicker(input);
        const surface = openSurface()!;
        const surfaceId = surface.id;

        field.destroy();

        expect(root.querySelector('.marking-field-wrap')).toBeNull();
        expect(root.contains(input)).toBe(true);
        expect(document.getElementById(surfaceId)).toBeNull();

        // The re-parented input must be USABLE: no leftover classes,
        // resting-visibility state, or ARIA pointing at the removed list.
        expect(input.classList.contains('marking-field-host')).toBe(false);
        expect(input.classList.contains('marking-field-host--resting')).toBe(
            false,
        );
        expect(input.style.display).not.toBe('none');
        expect(input.hasAttribute('role')).toBe(false);
        expect(input.hasAttribute('aria-expanded')).toBe(false);
        expect(input.hasAttribute('aria-autocomplete')).toBe(false);
        expect(input.hasAttribute('aria-controls')).toBe(false);
        expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    });

    it('never shows a tooltip popup from a keyboard highlight; the active row carries its definition, reachable via aria-describedby', async () => {
        const { input, field } = await mount('');
        await openPicker(input);
        // Group labels are not in the arrow path: the first ArrowDown lands
        // on the first concept row.
        press(input, 'ArrowDown');
        await wait();
        const row = activeRow(input);
        expect(row?.getAttribute('role')).toBe('option');

        // No popup appears from resting a keyboard highlight on a row.
        await wait(700);
        expect(document.body.querySelector('.ez-tooltip')).toBeNull();

        // The active row alone carries a one-line definition, referenced by
        // aria-describedby so a screen reader hears it with the row.
        const describedById =
            activeRow(input)!.getAttribute('aria-describedby');
        expect(describedById).toBeTruthy();
        const def = document.getElementById(describedById!);
        expect(def?.className).toBe('ez-composer__definition');
        expect(def?.textContent).not.toBe('');

        expect(() => field.destroy()).not.toThrow();
        await wait(700);
        expect(document.body.querySelector('.ez-tooltip')).toBeNull();
    });
});

/**
 * Mount a MarkingField declaratively through EzClassifyUI, the same
 * scanner-mounted path `mount()` above uses, with a `favorites` config passed
 * at the constructor level (the only way a declarative host reaches it; see
 * `ezclassify-ui-favorites-option.spec.ts`).
 *
 * The declarative textarea mount exercises the scanner's host resolution and
 * setup-time host validation before applying favorites.
 */
async function mountWithFavorites(
    favorites: import('./favorites-panel').FavoritesConfig | undefined,
    initialValue = '',
): Promise<{
    input: HTMLTextAreaElement;
    field: MarkingField;
    forms: EzClassifyUI;
}> {
    root.innerHTML = `<textarea id="mf-fav" data-ezclassify-controller="marking">${initialValue}</textarea>`;
    const forms = new EzClassifyUI(asContext(await createTestContext()), {
        root,
        favorites,
    });
    await whenReady(forms);
    const input = document.getElementById('mf-fav') as HTMLTextAreaElement;
    const field = forms.components.get(input) as MarkingField;
    expect(field).toBeInstanceOf(MarkingField);
    return { input, field, forms };
}

describe('MarkingField favorites', () => {
    let activeForms: EzClassifyUI | null = null;

    afterEach(() => {
        activeForms?.destroy();
        activeForms = null;
    });

    it('omits the Favorites tab without a provider or scheme presets', async () => {
        const { forms } = await mountWithFavorites(undefined);
        activeForms = forms;
        expect(
            root.querySelector('.ez-status-mark')?.getAttribute('title'),
        ).toMatch(/^Auto-fixes \(/);
    });

    it('opens Favorites from branding and replaces the whole marking', async () => {
        const load = vi.fn(async () => [
            { marking: 'SEALED//NOPOST', label: 'Standard sealed' },
        ]);
        const { input, field, forms } = await mountWithFavorites({ load });
        activeForms = forms;

        const button = root.querySelector(
            '.ez-status-mark',
        ) as HTMLButtonElement;
        expect(button).not.toBeNull();

        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const row = await favoriteRow();
        expect(row.textContent).toContain('Standard sealed');
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await vi.waitFor(() => {
            expect(field.getRendered()).toBe('SEALED//NOPOST');
            expect(
                field
                    .getAssertions()
                    .map((a) => a.conceptId)
                    .sort(),
            ).toEqual(['NP', 'S']);
            expect(input.value).toBe('SEALED//NOPOST');
        });

        // Reopening identifies the applied Favorite as the current marking.
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await expect
            .poll(
                () =>
                    document.body.querySelector(
                        '.ez-favorites-panel__embedded .proto-dropdown-item--selected',
                    )?.textContent,
            )
            .toContain('Standard sealed');
    });

    it.each(['Auto-fixes', 'Favorites'])(
        'returns focus to the branding button when Up closes the %s tab',
        async (label) => {
            const { forms } = await mountWithFavorites({
                load: async () => [],
            });
            activeForms = forms;
            const mark =
                root.querySelector<HTMLButtonElement>('.ez-status-mark')!;
            mark.click();
            await wait();
            const popup = document.getElementById(
                mark.getAttribute('aria-describedby')!,
            )!;
            const tab = popup.querySelector<HTMLButtonElement>(
                `[role="tab"][aria-label="${label}"]`,
            )!;
            tab.click();
            expect(document.activeElement).toBe(tab);
            const event = new KeyboardEvent('keydown', {
                key: 'ArrowUp',
                bubbles: true,
                cancelable: true,
            });
            tab.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            expect(popup.hidden).toBe(true);
            expect(mark.getAttribute('aria-expanded')).toBe('false');
            expect(document.activeElement).toBe(mark);
        },
    );

    it('offers the pinned save row for a valid non-empty marking and calls config.save', async () => {
        const save = vi.fn(async () => {});
        const { forms } = await mountWithFavorites(
            { load: vi.fn(async () => []), save },
            'SEALED',
        );
        activeForms = forms;

        const button = root.querySelector(
            '.ez-status-mark',
        ) as HTMLButtonElement;
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();

        const pinned = document.body.querySelector(
            '.ez-favorites-panel__pinned',
        ) as HTMLElement;
        expect(pinned).not.toBeNull();
        expect(pinned.textContent).toContain('Save Current Marking');

        pinned.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        expect(save).toHaveBeenCalledWith(
            'SEALED',
            expect.objectContaining({ schemeId: expect.any(String) }),
        );
    });
});

describe('Favorites uses the committed marking while tools hold a draft', () => {
    it('keeps an uncommitted marking out of Favorites when the committed field is empty', async () => {
        const save = vi.fn(async () => {});
        const { input, field } = await mount('', {
            load: async () => [],
            save,
        });
        const change = vi.fn();
        root.addEventListener('ezclassify:change', change);
        input.focus();
        await typeIn(input, 'SEALED');
        expect(field.getAssertions()).toHaveLength(0);
        root.querySelector<HTMLButtonElement>('.ez-status-mark')!.click();
        await wait(180);
        expect(document.activeElement?.getAttribute('role')).toBe('tab');
        expect(openSurface()).toBeNull();
        expect(field.getRendered()).toBe('');
        expect(field.getAssertions()).toHaveLength(0);
        expect(input.value).toBe('SEALED');
        expect(
            document.body.querySelector('.ez-favorites-panel__pinned'),
        ).toBeNull();
        expect(save).not.toHaveBeenCalled();
        expect(change).not.toHaveBeenCalled();
        root.removeEventListener('ezclassify:change', change);
    });

    it.each(['Done', 'Cancel', 'Escape', 'outside focus'])(
        'restores token underlines after the phone sheet closes via %s',
        async (action) => {
            const originalMatchMedia = window.matchMedia;
            const originalWidth = window.innerWidth;
            window.matchMedia = ((query: string) => ({
                matches: query.includes('coarse'),
                media: query,
                addEventListener() {},
                removeEventListener() {},
            })) as unknown as typeof window.matchMedia;
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: 390,
            });
            try {
                const { input, field } = await mount('SEALED');
                const display = root.querySelector<HTMLElement>(
                    '.marking-field-display',
                )!;
                input.dispatchEvent(
                    new Event('pointerdown', { bubbles: true }),
                );
                input.focus();
                await wait();
                const surface = openSurface()!;
                expect(surface.dataset.surface).toBe('sheet');
                expect(display.style.display).toBe('none');
                const sheetInput = surface.querySelector<HTMLInputElement>(
                    '.ez-composer__sheet-input',
                )!;
                if (action === 'Cancel') {
                    sheetInput.value = 'SEALED//UNRESTRICTED';
                    sheetInput.dispatchEvent(
                        new Event('input', { bubbles: true }),
                    );
                }

                if (action === 'Escape') {
                    sheetInput.dispatchEvent(
                        new KeyboardEvent('keydown', {
                            key: 'Escape',
                            bubbles: true,
                            cancelable: true,
                        }),
                    );
                } else if (action === 'outside focus') {
                    sheetInput.blur();
                } else {
                    surface
                        .querySelector<HTMLButtonElement>(
                            action === 'Done'
                                ? '.ez-composer__sheet-done'
                                : '.ez-composer__sheet-cancel',
                        )!
                        .click();
                }

                await wait();
                expect(openSurface()).toBeNull();
                expect(field.getRendered()).toBe('SEALED');
                expect(display.style.display).toBe('');
                expect(
                    display.querySelector('.marking-field-token-run')
                        ?.textContent,
                ).toBe('SEALED');
            } finally {
                window.matchMedia = originalMatchMedia;
                Object.defineProperty(window, 'innerWidth', {
                    configurable: true,
                    value: originalWidth,
                });
            }
        },
    );

    it('keeps the phone sheet open when the branding shortcut focuses its tab', async () => {
        const originalMatchMedia = window.matchMedia;
        const originalWidth = window.innerWidth;
        window.matchMedia = ((query: string) => ({
            matches: query.includes('coarse'),
            media: query,
            addEventListener() {},
            removeEventListener() {},
        })) as unknown as typeof window.matchMedia;
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            value: 390,
        });
        try {
            const { input, field } = await mount('SEALED');
            const mark =
                root.querySelector<HTMLButtonElement>('.ez-status-mark')!;
            input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            input.focus();
            await wait();
            const surface = openSurface()!;
            expect(surface.dataset.surface).toBe('sheet');
            expect(
                surface
                    .querySelector('.ez-composer__sheet-tools')
                    ?.contains(mark),
            ).toBe(true);
            const sheetInput = surface.querySelector<HTMLInputElement>(
                '.ez-composer__sheet-input',
            )!;
            sheetInput.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Enter',
                    ctrlKey: true,
                    shiftKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            );
            await wait(180);
            expect(surface.contains(mark)).toBe(true);
            expect(document.querySelectorAll('.ez-status-mark')).toHaveLength(
                1,
            );
            expect(document.activeElement?.getAttribute('role')).toBe('tab');
            expect(openSurface()).toBe(surface);
            expect(field.getRendered()).toBe('SEALED');
        } finally {
            window.matchMedia = originalMatchMedia;
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: originalWidth,
            });
        }
    });

    it('discards the held draft when applying a Favorite so later blur cannot restore it', async () => {
        const { input, field } = await mount('SEALED', {
            load: async () => [{ marking: 'SEALED//NOPOST' }],
        });
        input.focus();
        await typeIn(input, 'UNRESTRICTED');
        root.querySelector<HTMLButtonElement>('.ez-status-mark')!.click();
        await wait(180);
        const tab = [
            ...document.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
        ].find((tab) => tab.getAttribute('aria-label') === 'Favorites');
        tab!.click();
        document
            .querySelector<HTMLButtonElement>(
                '[data-favorite-marking="SEALED//NOPOST"]',
            )!
            .click();
        await wait(180);
        expect(field.getRendered()).toBe('SEALED//NOPOST');
        expect(input.value).toBe('SEALED//NOPOST');
        const outside = document.createElement('button');
        document.body.append(outside);
        outside.focus();
        await wait(180);
        expect(field.getRendered()).toBe('SEALED//NOPOST');
        expect(input.value).toBe('SEALED//NOPOST');
        outside.remove();
    });

    it('offers the committed Favorite while an invalid draft remains untouched', async () => {
        const save = vi.fn(async () => {});
        const remove = vi.fn(async () => {});
        const { input, field } = await mount('SEALED', {
            load: async () => [{ marking: 'SEALED' }],
            save,
            remove,
        });
        input.focus();
        await typeIn(input, 'SEALED//UNRESTRICTED');
        expect(field.getRendered()).toBe('SEALED');
        root.querySelector<HTMLButtonElement>('.ez-status-mark')!.click();
        await wait(180);
        expect(field.getRendered()).toBe('SEALED');
        expect(document.activeElement?.getAttribute('role')).toBe('tab');
        expect(openSurface()).toBeNull();
        const pinned = document.body.querySelector(
            '.ez-favorites-panel__pinned',
        );
        expect(pinned?.textContent?.toLowerCase()).toContain('unsave');
        expect(input.value).toBe('SEALED//UNRESTRICTED');
        expect(save).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });
});
