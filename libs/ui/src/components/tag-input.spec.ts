/**
 * Unit tests for TagInput: mount, add-by-commit, chip removal (mouse and
 * keyboard), Backspace-pops-last, the native input event dispatch (Host Form
 * Contract), parity with the shared composer (footer present, no mode header),
 * and destroy cleanup.
 *
 * Mounted declaratively through EzClassifyUI (data-ezclassify-controller
 * markup), the same path every real consumer uses; this also exercises the
 * "tags" controller registration in component-factory/element-scanner.
 */
import { favoriteRow } from '../../test-fixtures/marking-tools';
import { asContext } from '../../test-fixtures/as-context';
import { expectInlineChrome, markTone } from '../../test-fixtures/field-chrome';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    allSurfaces,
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
import { TagInput } from './tag-input';
import { createAsyncMockEngine } from './async-engine-mock';
import { mockProcessResult } from '../engine-result-mock';
import type { EzClassifyClient } from '@ezclassify/rest-client';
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
 * category, rendered as "LEVEL//CAVEAT,CAVEAT". Same shape as MarkingField's
 * test scheme, since TagInput inherits the identical whole-marking value
 * contract.
 */
async function createTestEngine(): Promise<RemoteContextSchemeEngineAdapter> {
    return (
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'ti-test',
                        version: '1.0.0',
                        name: 'TagInput Test',
                        description: 'TagInput Test test fixture.',
                        data: {
                            concepts: [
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
                                {
                                    id: 'USE',
                                    name: 'Releasable',
                                    views: { default: 'USE' },
                                    list: 'rel_countries',
                                    categories: ['caveat'],
                                    parents: [],
                                    aliases: [],
                                    position: 3,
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
                                {
                                    id: 'rel_countries',
                                    label: 'USE Countries',

                                    single: false,
                                    rollup: 'union',
                                    position: 3,
                                },
                            ],
                        },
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
                                    // USE heads rel_countries. A header and the list it
                                    // heads are paired in the format tree: one
                                    // fixed-concept field beside one list field.
                                    fields: [
                                        { category: 'level', separator: '/' },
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

/**
 * The same scheme as `createTestEngine`, but returning the raw `Context` (not
 * narrowed to `.scheme`) so favorites tests can mount TagInput directly via
 * `.init()`: favorites config is a plain JS function with no declarative
 * `data-ezclassify-*` attribute equivalent, the same reasoning
 * `inline-marking-editor.spec.ts` already documents for its own direct mounts.
 */
async function createTestContext(): Promise<EzClassifyClient> {
    return await connectDemoContext({
        draft: {
            scheme: {
                scheme: {
                    id: 'ti-fav-test',
                    version: '1.0.0',
                    name: 'TagInput Favorites Test',
                    description: 'TagInput Favorites Test test fixture.',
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
    });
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

/** Mount a single TagInput declaratively and return its input + instance. */
async function mountTagInput(
    initialValue = '',
): Promise<{ input: HTMLInputElement; tags: TagInput }> {
    return mountTagInputWith('data-ezclassify-controller="tags"', initialValue);
}

/**
 * Mount a TagInput from an arbitrary `data-ezclassify-*` attribute string, for
 * cases mountTagInput's fixed "tags" markup can't exercise (extra controller
 * options).
 */
async function mountTagInputWith(
    controllerAttrs: string,
    initialValue = '',
): Promise<{ input: HTMLInputElement; tags: TagInput }> {
    root.innerHTML = `<input id="ti" type="text" ${controllerAttrs} value="${initialValue}" />`;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    forms = new EzClassifyUI(asContext((await createTestEngine()) as never), {
        root,
    });
    await ready;
    await demoRuntimeSettled();
    const input = document.getElementById('ti') as HTMLInputElement;
    const tags = (
        forms as unknown as {
            autocompleters: Map<HTMLInputElement, TagInput>;
        }
    ).autocompleters.get(input) as TagInput;
    expect(tags).toBeInstanceOf(TagInput);
    return { input, tags };
}

/**
 * Jsdom has no ClipboardEvent/DataTransfer constructors, so a real paste event
 * can't be built the way a browser would deliver one. Fake the one property
 * TagInput's paste handler actually reads.
 */
function makePasteEvent(text: string): Event {
    const evt = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(evt, 'clipboardData', {
        value: { getData: () => text },
        configurable: true,
    });
    return evt;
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

describe('TagInput', () => {
    it.each(['', 'NOPOST'])(
        'reaches the last tag from character zero with query %j and preserves the draft',
        async (query) => {
            const { tags } = await mountTagInput('SEALED');
            const filter =
                root.querySelector<HTMLInputElement>('.tag-input-filter')!;
            const before = tags.getAssertions();
            expect(before.map((a) => a.conceptId)).toEqual(['S']);
            filter.focus();
            typeText(filter, query);
            await wait();
            filter.setSelectionRange(0, 0);
            press(filter, 'ArrowLeft');
            const last = [
                ...root.querySelectorAll<HTMLElement>('.proto-tag'),
            ].at(-1)!;
            expect(document.activeElement).toBe(last);
            await wait(180);
            expect(filter.value).toBe(query);
            expect(tags.getAssertions()).toEqual(before);
            filter.focus();
            filter.setSelectionRange(filter.value.length, filter.value.length);
            press(filter, 'ArrowRight');
            const brand = root.querySelector<HTMLElement>('.ez-status-mark')!;
            expect(document.activeElement).toBe(brand);
            press(brand, 'ArrowLeft');
            expect(document.activeElement).toBe(filter);
            expect(filter.selectionStart).toBe(query.length);
            expect(filter.value).toBe(query);
        },
    );

    it('preserves its own native host appearance instead of replacing it with library colors', async () => {
        root.innerHTML = `
            <input style="background-color: pink" />
            <input id="ti" type="text" data-ezclassify-controller="tags"
                style="background-color: rgb(242, 244, 246); color: rgb(20, 30, 40); border: 2px solid rgb(60, 70, 80); border-radius: 9px; font: 18px Georgia; min-height: 48px" />`;
        forms = new EzClassifyUI(
            asContext((await createTestEngine()) as never),
            {
                root,
            },
        );
        await wait();
        const wrap = root.querySelector<HTMLElement>('.tag-input-wrap')!;
        expect(wrap.style.backgroundColor).toBe('rgb(242, 244, 246)');
        expect(wrap.style.color).toBe('rgb(20, 30, 40)');
        expect(wrap.style.borderColor).toBe('rgb(60, 70, 80)');
        expect(wrap.style.borderWidth).toBe('2px');
        expect(wrap.style.borderRadius).toBe('9px');
        expect(wrap.style.fontFamily).toBe('Georgia');
        expect(wrap.style.minHeight).toBe('48px');
    });

    it('follows native host style changes and stops observing after teardown', async () => {
        const { input } = await mountTagInputWith(
            'data-ezclassify-controller="tags" style="background-color: rgb(240, 240, 240)"',
        );
        const wrap = root.querySelector<HTMLElement>('.tag-input-wrap')!;
        input.style.backgroundColor = 'rgb(30, 40, 50)';
        input.style.borderColor = 'rgb(120, 130, 140)';
        await wait();
        expect(wrap.style.backgroundColor).toBe('rgb(30, 40, 50)');
        expect(wrap.style.borderColor).toBe('rgb(120, 130, 140)');
        forms!.destroy();
        forms = null;
        expect(input.style.display).not.toBe('none');
        expect(input.style.backgroundColor).toBe('rgb(30, 40, 50)');
        input.style.backgroundColor = 'rgb(50, 60, 70)';
        await wait();
        expect(wrap.style.backgroundColor).toBe('rgb(30, 40, 50)');
    });

    it('follows a nested host theme without changing the document theme', async () => {
        const sheet = document.createElement('style');
        sheet.textContent =
            '.native-theme input { background-color: rgb(240, 240, 240) } .native-theme.dark input { background-color: rgb(30, 40, 50) }';
        document.head.appendChild(sheet);
        try {
            root.className = 'native-theme';
            await mountTagInput();
            const wrap = root.querySelector<HTMLElement>('.tag-input-wrap')!;
            expect(wrap.style.backgroundColor).toBe('rgb(240, 240, 240)');
            root.classList.add('dark');
            await wait();
            expect(wrap.style.backgroundColor).toBe('rgb(30, 40, 50)');
        } finally {
            sheet.remove();
        }
    });

    it('can be destroyed while its initial read is pending', async () => {
        const engine = createAsyncMockEngine();
        const read = vi.spyOn(engine, 'process').mockResolvedValue(
            mockProcessResult({
                valid: false,
                rendered: 'A',
                errors: [
                    {
                        id: 'initial-read',
                        kind: 'rule',
                        ruleId: 'initial-read',
                        message: 'The marking could not be read.',
                    },
                ],
            }),
        );
        root.innerHTML = '<input value="A" /><div id="mount"></div>';
        const mount = root.querySelector<HTMLDivElement>('#mount')!;
        const component = new TagInput();
        const initialized = component.init(mount, engine as never);

        try {
            expect(read).toHaveBeenCalledOnce();
            expect(() => component.destroy()).not.toThrow();
        } finally {
            await initialized;
        }

        expect(mount.querySelector('.tag-input-wrap')).toBeNull();
        expect(mount.hasAttribute('data-ezclassify-invalid')).toBe(false);
        expect(root.textContent).not.toContain(
            'The marking could not be read.',
        );
        expect(root.querySelector('input')?.value).toBe('A');
    });

    it('retains the explicit library-styled input opt-in', async () => {
        root.innerHTML =
            '<input style="background-color: pink" /><div id="mount"></div>';
        const component = new TagInput();
        const mount = root.querySelector<HTMLDivElement>('#mount')!;
        try {
            await component.init(mount, (await createTestEngine()) as never, {
                styleInputs: true,
            });
            expect(mount.classList.contains('ez-styled-inputs')).toBe(true);
            expect(
                mount.querySelector<HTMLElement>('.tag-input-wrap')!.style
                    .backgroundColor,
            ).toBe('');
        } finally {
            component.destroy();
        }
    });

    it('lets a forced component palette override the host and restores host colors in auto mode', async () => {
        root.innerHTML =
            '<input style="background-color: pink" /><div id="mount"></div>';
        const component = new TagInput();
        const mount = root.querySelector<HTMLDivElement>('#mount')!;
        try {
            await component.init(mount, (await createTestEngine()) as never, {
                colorScheme: 'dark',
            });
            const wrap = mount.querySelector<HTMLElement>('.tag-input-wrap')!;
            expect(wrap.style.backgroundColor).toBe('');
            component.setColorScheme('auto');
            await wait();
            expect(wrap.style.backgroundColor).toBe('rgb(255, 192, 203)');
            component.setColorScheme('dark');
            await wait();
            expect(wrap.style.backgroundColor).toBe('');
        } finally {
            component.destroy();
        }
    });

    it('mounts, hiding the native input and rendering a filter input inside a chip wrap', async () => {
        const { input } = await mountTagInput('SEALED');

        expect(input.style.display).toBe('none');
        const wrap = root.querySelector('.tag-input-wrap') as HTMLDivElement;
        expect(wrap).not.toBeNull();
        const filter = wrap.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        expect(filter).not.toBeNull();
        expect(filter.getAttribute('role')).toBe('combobox');
        expect(filter.getAttribute('aria-autocomplete')).toBe('list');

        // The seeded value renders as a chip, not raw text in the filter.
        const chip = wrap.querySelector('.proto-tag') as HTMLElement;
        expect(chip).not.toBeNull();
        expect(chip.textContent).toContain('SEALED');
        expect(filter.value).toBe('');
    });

    it('uses native concept titles on chips without a dwell popup', async () => {
        await mountTagInput('SEALED');
        const element = root.querySelector<HTMLElement>('.proto-tag')!;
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

    it('honors the data-ezclassify-no-tooltips opt-out for chips', async () => {
        const { input } = await mountTagInputWith(
            'data-ezclassify-controller="tags" data-ezclassify-no-tooltips',
            'SEALED',
        );
        expect(input).not.toBeNull();
        const chip = root.querySelector('.proto-tag') as HTMLElement;
        chip.dispatchEvent(new Event('mouseenter'));
        await wait(350);

        expect(document.body.querySelector('.ez-tooltip')).toBeNull();
    });

    it('opens the picker on a request (ArrowDown or a press), listing available concepts, but not on focus alone', async () => {
        await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        await wait();
        // Focus alone never opens it: a keyboard user tabbing through a form
        // must not have a popup land on every field.
        expect(openSurface()).toBeNull();

        press(filter, 'ArrowDown');
        await wait();
        expect(openSurface()).not.toBeNull();
        expect(rowLabels().length).toBeGreaterThan(0);
    });

    it('offers concepts from every category when no category binding is set', async () => {
        await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        press(filter, 'ArrowDown');
        await wait();

        const labels = rowLabels();
        expect(labels).toContain('UNRESTRICTED');
        expect(labels).toContain('SEALED');
        expect(labels).toContain('NOPOST');
        expect(labels).toContain('ORBIT');
    });

    it('scopes the suggestion dropdown to the bound category', async () => {
        // A category-bound field offers only concepts accepted by that facet.
        await mountTagInputWith(
            'data-ezclassify-controller="tags" data-ezclassify-category="caveat"',
        );
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        press(filter, 'ArrowDown');
        await wait();

        const labels = rowLabels();
        expect(labels).toContain('NOPOST');
        expect(labels).toContain('ORBIT');
        expect(labels).not.toContain('UNRESTRICTED');
        expect(labels).not.toContain('SEALED');

        // The filtered (typing) path goes through the same scoping: typing a
        // query that matches an off-category concept surfaces nothing.
        typeText(filter, 'SEA');
        await wait();
        expect(rowLabels()).not.toContain('SEALED');
    });

    it('keeps the status mark and clear inline at its trailing edge, reserving their room beside the chips', async () => {
        await mountTagInput('SEALED//NOPOST');
        const wrap = root.querySelector('.tag-input-wrap') as HTMLElement;
        const chrome = expectInlineChrome(wrap, [wrap]);
        // A valid marking with nothing fixed: the mark has nothing to say.
        expect(markTone(chrome.querySelector('.ez-status-mark')!)).toBe(
            'muted',
        );
        // The chrome follows the filter, where a render pass never reaches.
        const filter = wrap.querySelector('.tag-input-filter')!;
        expect(
            filter.compareDocumentPosition(
                wrap.querySelector('.ez-field-chrome')!,
            ) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
    });

    it('picks the search hint again when the room beside the chips changes', async () => {
        // Jsdom lays nothing out, so the test gives the filter its room and
        // the hint its width, and reports the resize a browser would.
        const resized: (() => void)[] = [];
        const disconnect = vi.fn();
        vi.stubGlobal(
            'ResizeObserver',
            class {
                private readonly targets = new Set<Element>();
                constructor(callback: () => void) {
                    resized.push(() => {
                        if (this.targets.has(filter)) callback();
                    });
                }
                observe(target: Element): void {
                    this.targets.add(target);
                }
                unobserve(target: Element): void {
                    this.targets.delete(target);
                }
                disconnect(): void {
                    this.targets.clear();
                    disconnect();
                }
            },
        );
        const measured = vi
            .spyOn(HTMLSpanElement.prototype, 'getBoundingClientRect')
            .mockImplementation(function (this: HTMLSpanElement) {
                return {
                    width: (this.textContent ?? '').length * 8,
                } as DOMRect;
            });
        let filter!: HTMLInputElement;
        try {
            const { tags } = await mountTagInput('SEALED');
            filter = root.querySelector<HTMLInputElement>('.tag-input-filter')!;
            const room = (width: number) => {
                Object.defineProperty(filter, 'clientWidth', {
                    configurable: true,
                    value: width,
                });
                for (const report of resized) report();
            };
            expect(filter.placeholder).toBe('Search markings');
            // The chrome took its lane: the full hint no longer fits.
            room(100);
            expect(filter.placeholder).toBe('Search\u2026');
            room(200);
            expect(filter.placeholder).toBe('Search markings');
            tags.destroy();
            expect(disconnect).toHaveBeenCalled();
        } finally {
            measured.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it('leaves its chrome in place while the picker is open', async () => {
        await mountTagInput('');
        const wrap = root.querySelector('.tag-input-wrap') as HTMLElement;
        const chrome = expectInlineChrome(wrap, [wrap]);
        const atRest = [chrome.className, [...chrome.children]];
        const filter = wrap.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;

        filter.focus();
        press(filter, 'ArrowDown');
        await wait();
        expect(openSurface()).not.toBeNull();
        expect(expectInlineChrome(wrap, [wrap])).toBe(chrome);
        expect([chrome.className, [...chrome.children]]).toEqual(atRest);
    });

    it('draws the suite focus ring inside the field border, except while the chrome has focus', async () => {
        await mountTagInput('');
        const wrap = root.querySelector('.tag-input-wrap')!;
        expect(wrap.classList.contains('ez-field-frame')).toBe(true);
        const here = dirname(fileURLToPath(import.meta.url));
        const css = readFileSync(join(here, 'field-chrome.css'), 'utf8');
        expect(css).toMatch(
            /\.ez-field-frame:focus-within:not\(:has\(\.ez-field-chrome :focus\)\)\s*\{[^}]*outline-offset:\s*var\(--ez-focus-ring-offset, -2px\)/,
        );
    });

    it('adds an assertion and a chip when a picked suggestion is committed', async () => {
        const { tags } = await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        typeText(filter, 'SEA');
        await wait(100);

        const row = rowFor('SEALED')!;
        expect(row).toBeTruthy();
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        // The press fills the draft; the commit table stores on Enter.
        expect(tags.getAssertions()).toEqual([]);
        press(filter, 'Enter');
        await wait(100);

        expect(tags.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        const chip = root.querySelector('.proto-tag') as HTMLElement;
        expect(chip.textContent).toContain('SEALED');
        expect(filter.value).toBe('');
        // No separator or marking-syntax text ever appears between chips.
        expect(root.querySelector('.proto-sep')).toBeNull();
    });

    it('removes a chip with the mouse via its remove button', async () => {
        const { tags } = await mountTagInput('SEALED//NOPOST');
        expect(tags.getAssertions().length).toBe(2);

        const chips = Array.from(root.querySelectorAll('.proto-tag'));
        const nopostChip = chips.find((c) =>
            c.textContent?.includes('NOPOST'),
        ) as HTMLElement;
        const removeBtn = nopostChip.querySelector(
            '.proto-tag-remove',
        ) as HTMLButtonElement;
        expect(removeBtn).not.toBeNull();
        removeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();

        expect(
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S']);
    });

    it('removing a header chip also removes its owned assertions before inference can restore it', async () => {
        const { input, tags } = await mountTagInput('SEALED//USE//RED/SKY');
        const relChip = Array.from(root.querySelectorAll('.proto-tag')).find(
            (chip) => chip.textContent?.includes('USE'),
        ) as HTMLElement;
        const removeBtn = relChip.querySelector(
            '.proto-tag-remove',
        ) as HTMLButtonElement;

        removeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();

        expect(tags.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(input.value).toBe('SEALED');
    });

    it('shows selected concepts as checked picker rows and removes one when tapped', async () => {
        const { input, tags } = await mountTagInput('SEALED//USE//RED/SKY');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;

        filter.focus();
        press(filter, 'ArrowDown');
        await wait(80);

        const checkedRows = rows().filter(
            (r) => r.getAttribute('aria-selected') === 'true',
        );
        expect(checkedRows.length).toBeGreaterThanOrEqual(2);
        const relRow = rowFor('USE')!;
        expect(relRow.getAttribute('aria-selected')).toBe('true');
        expect(relRow.querySelector('.ez-composer__check')?.textContent).toBe(
            '\u2713',
        );
        expect(relRow.textContent).toContain('removes it');

        relRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait(100);
        // The removal is in the draft; nothing is stored until the commit.
        expect(input.value).toBe('SEALED//USE//RED/SKY');
        press(filter, 'Enter');
        await wait(100);

        expect(tags.getAssertions().map((a) => a.conceptId)).toEqual(['S']);
        expect(input.value).toBe('SEALED');
    });

    it('removes a focused chip with Backspace/Delete (keyboard roving focus)', async () => {
        const { tags } = await mountTagInput('SEALED//NOPOST');
        const chips = Array.from(
            root.querySelectorAll('.proto-tag'),
        ) as HTMLSpanElement[];
        expect(chips.length).toBe(2);
        const nopostChip = chips.find((c) =>
            c.textContent?.includes('NOPOST'),
        )!;

        nopostChip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        expect(nopostChip.classList.contains('active')).toBe(true);

        nopostChip.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
        );
        await wait();

        expect(
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S']);
    });

    it('roves focus between chips with Left/Right arrows', async () => {
        await mountTagInput('SEALED//NOPOST');
        const chips = Array.from(
            root.querySelectorAll('.proto-tag'),
        ) as HTMLSpanElement[];
        expect(chips.length).toBe(2);

        chips[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        expect(chips[0].classList.contains('active')).toBe(true);

        chips[0].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowRight',
                bubbles: true,
            }),
        );
        await wait();
        expect(chips[0].classList.contains('active')).toBe(false);
        expect(chips[1].classList.contains('active')).toBe(true);

        chips[1].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
        );
        await wait();
        expect(chips[1].classList.contains('active')).toBe(false);
        expect(chips[0].classList.contains('active')).toBe(true);
    });

    it('Backspace in an empty filter removes the last chip', async () => {
        const { tags } = await mountTagInput('SEALED//NOPOST');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        expect(filter.value).toBe('');

        filter.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
        );
        await wait();

        // Backspace-on-empty-filter focuses the last chip first (Gmail-style),
        // it does not delete on the very first press.
        const chips = Array.from(
            root.querySelectorAll('.proto-tag'),
        ) as HTMLSpanElement[];
        const lastChip = chips[chips.length - 1];
        expect(lastChip.classList.contains('active')).toBe(true);

        lastChip.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
        );
        await wait();

        expect(tags.getAssertions().length).toBe(1);
    });

    it('dispatches a bubbling native input event when a chip is added, carrying the rendered marking', async () => {
        const { input } = await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;

        let firedValue: string | null = null;
        input.addEventListener('input', () => {
            firedValue = input.value;
        });

        filter.focus();
        typeText(filter, 'SEA');
        await wait(100);
        rowFor('SEALED')!.dispatchEvent(
            new MouseEvent('click', { bubbles: true }),
        );
        await wait();
        expect(firedValue).toBeNull();
        press(filter, 'Enter');
        await wait(100);

        expect(firedValue).toBe('SEALED');
        expect(input.value).toBe('SEALED');
    });

    it('keeps the picker instruction-free and never shows a mode header', async () => {
        await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        press(filter, 'ArrowDown');
        await wait();

        const surface = openSurface()!;
        expect(
            surface.querySelector(
                '.ez-composer__footer, .ez-composer__hint, kbd',
            ),
        ).toBeNull();
        expect(surface.querySelector('[class*="mode-header"]')).toBeNull();
    });

    it('cleans up on destroy: removes the portaled picker and restores the native input', async () => {
        const { input } = await mountTagInput('SEALED');
        expect(allSurfaces().length).toBeGreaterThan(0);

        forms?.destroy();
        forms = null;

        expect(allSurfaces()).toEqual([]);
        expect(root.querySelector('.tag-input-wrap')).toBeNull();
        expect(input.parentNode).not.toBeNull();
    });

    it("pressing Space on a focused chip's remove button removes the chip (not just Enter)", async () => {
        const { tags } = await mountTagInput('SEALED//NOPOST');
        const chips = Array.from(
            root.querySelectorAll('.proto-tag'),
        ) as HTMLSpanElement[];
        const nopostChip = chips.find((c) =>
            c.textContent?.includes('NOPOST'),
        )!;

        nopostChip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        const removeBtn = nopostChip.querySelector(
            '.proto-tag-remove',
        ) as HTMLButtonElement;
        expect(removeBtn.tabIndex).toBe(0);

        // Space's keydown must NOT redirect focus to the filter input when it
        // targets the remove button itself: that would move focus off the
        // button before its own keyup-triggered click fires, and the chip
        // would never be removed. Dispatch directly on the button, as a real
        // keyboard interaction would, so the bubble path through the chip's
        // handler is exercised with the button as e.target.
        removeBtn.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            }),
        );
        // A real browser fires the button's click on the Space keyup; jsdom
        // does not synthesize that activation, so fire it explicitly to
        // finish the interaction the same way a real Space press would.
        removeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();

        expect(
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['S']);
    });

    it('does not steal focus to the filter input when Space targets the remove button', async () => {
        await mountTagInput('SEALED');
        const chip = root.querySelector('.proto-tag') as HTMLSpanElement;
        chip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        const removeBtn = chip.querySelector(
            '.proto-tag-remove',
        ) as HTMLButtonElement;
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;

        removeBtn.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            }),
        );

        expect(document.activeElement).not.toBe(filter);
    });

    it('pasting a whole marking into an empty filter drafts it as the whole value; Enter replaces the chip set', async () => {
        const { tags } = await mountTagInput('UNRESTRICTED//ORBIT');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();

        filter.dispatchEvent(makePasteEvent('SEALED//NOPOST'));
        await wait(60);
        // Shown before it is stored: the result row reads the paste alone,
        // and the chips it drops are marked.
        expect(resultValue()).toBe('SEALED//NOPOST');
        expect(
            [
                ...openSurface()!.querySelectorAll(
                    '.ez-composer__change--removed',
                ),
            ].map((m) => m.textContent),
        ).toEqual(['\u2212 UNRESTRICTED', '\u2212 ORBIT']);
        expect(
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['ORBIT', 'U']);

        press(filter, 'Enter');
        await wait(100);
        expect(
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort(),
        ).toEqual(['NP', 'S']);
        expect(filter.value).toBe('');
        expect(tags.getRendered()).toBe('SEALED//NOPOST');
    });

    it('pasting text that is not a recognizable marking lands as ordinary filter text', async () => {
        const { tags } = await mountTagInput('');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();

        filter.dispatchEvent(makePasteEvent('not a marking at all'));
        await wait(60);

        expect(tags.getAssertions()).toEqual([]);
        expect(filter.value).toBe('not a marking at all');
    });

    it('a loaded value it cannot fully read is edited whole from the filter', async () => {
        const { input } = await mountTagInput('SEALED//BOGUS');
        expect(input.value).toBe('SEALED//BOGUS');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();
        await wait(100);
        expect(filter.value).toBe('SEALED//BOGUS');
    });

    /**
     * TagInput's text adds to its chips. Typing changes only the draft and the
     * result row; the chips and getAssertions() change at a commit, the same
     * commit table as every other field (Enter, or leaving the field).
     */
    it("the filter box's own typing never mutates assertions; only a commit does", async () => {
        const { tags } = await mountTagInput('SEALED//NOPOST');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        const ids = () =>
            tags
                .getAssertions()
                .map((a) => a.conceptId)
                .sort();
        const before = ids();
        expect(before).toEqual(['NP', 'S']);

        // Typing another concept's label exactly changes nothing stored,
        // however complete the draft reads.
        filter.focus();
        typeText(filter, 'UNRESTRICTED');
        await wait(100);
        expect(ids()).toEqual(before);
        expect(resultValue()).toBe('UNRESTRICTED//NOPOST');

        // Deleting the typed text changes nothing either.
        typeText(filter, '');
        await wait(100);
        expect(ids()).toEqual(before);

        // Leaving with text that does not read stores nothing and keeps the
        // text on screen, marked invalid.
        typeText(filter, 'zzz');
        await wait(100);
        await leave(filter);
        expect(ids()).toEqual(before);
        expect(filter.value).toBe('zzz');
        expect(filter.getAttribute('aria-invalid')).toBe('true');

        // Leaving with a complete draft is the commit, the same one Enter
        // makes in every other field.
        filter.focus();
        typeText(filter, 'UNRESTRICTED');
        await wait(100);
        await leave(filter);
        expect(ids()).toEqual(['NP', 'U']);
    });

    /**
     * The composer's catalog is asked for without the marking as context, so a
     * concept the user is typing never drops out of the list because the draft
     * already reads it.
     */
    it('typed filter text never hides the concept being typed from the list', async () => {
        await mountTagInput('SEALED//NOPOST');
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        filter.focus();

        // ORBIT is unaccepted and in a multi-select category, so nothing
        // about SEALED//NOPOST already committed should suppress it: it
        // must keep showing while the user types its own name.
        typeText(filter, 'ORBIT');
        await wait(150);

        expect(rowLabels()).toContain('ORBIT');
    });

    it('renders a live preview bar only when the host opts in via show-preview', async () => {
        const { input } = await mountTagInputWith(
            'data-ezclassify-controller="tags" data-ezclassify-tags-show-preview',
            'SEALED//NOPOST',
        );
        await wait();
        const preview = root.querySelector('.proto-preview');
        expect(preview).not.toBeNull();
        expect(preview!.textContent).toBe('SEALED//NOPOST');
        expect(input.value).toBe('SEALED//NOPOST');
    });

    it('renders no preview bar by default', async () => {
        await mountTagInput('SEALED');
        expect(root.querySelector('.proto-preview')).toBeNull();
    });

    it('opts out of category color coding via data-ezclassify-tags-color-coding="false"', async () => {
        await mountTagInputWith(
            'data-ezclassify-controller="tags" data-ezclassify-tags-color-coding="false"',
            'SEALED',
        );
        const chip = root.querySelector('.proto-tag') as HTMLElement;
        expect(chip.style.getPropertyValue('--ez-tag-bg')).toBe('');
    });
});

describe('TagInput on a phone with the on-screen keyboard up', () => {
    afterEach(() => {
        installVisualViewport(undefined);
    });

    it.each(['ctrlKey', 'metaKey'] as const)(
        'keeps the actual branding tool reachable from the phone sheet with %s',
        async (modifier) => {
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
                const { tags } = await mountTagInput('SEALED');
                const mark =
                    root.querySelector<HTMLButtonElement>('.ez-status-mark')!;
                const filter =
                    root.querySelector<HTMLInputElement>('.tag-input-filter')!;
                filter.click();
                await wait();
                const surface = openSurface()!;
                expect(surface.dataset.surface).toBe('sheet');
                expect(
                    surface
                        .querySelector('.ez-composer__sheet-tools')
                        ?.contains(mark),
                ).toBe(true);
                // External state can repaint the chips while the sheet has
                // borrowed their branding button. It remains the same tool.
                await tags.setValue('SEALED');
                expect(
                    surface
                        .querySelector('.ez-composer__sheet-tools')
                        ?.contains(mark),
                ).toBe(true);
                expect(
                    document.querySelectorAll('.ez-status-mark'),
                ).toHaveLength(1);
                const sheetInput = surface.querySelector<HTMLInputElement>(
                    '.ez-composer__sheet-input',
                )!;
                sheetInput.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Enter',
                        shiftKey: true,
                        [modifier]: true,
                        bubbles: true,
                        cancelable: true,
                    }),
                );
                await wait(180);
                expect(surface.contains(mark)).toBe(true);
                expect(
                    document.querySelectorAll('.ez-status-mark'),
                ).toHaveLength(1);
                expect(document.activeElement?.getAttribute('role')).toBe(
                    'tab',
                );
                expect(mark.getAttribute('aria-expanded')).toBe('true');
                expect(openSurface()).toBe(surface);
                expect(tags.getRendered()).toBe('SEALED');
            } finally {
                window.matchMedia = originalMatchMedia;
                Object.defineProperty(window, 'innerWidth', {
                    configurable: true,
                    value: originalWidth,
                });
            }
        },
    );

    it('repositions the open list inside the shrunken visual viewport', async () => {
        const vv = new FakeVisualViewport();
        installVisualViewport(vv);
        await mountTagInput();
        const wrap = root.querySelector('.tag-input-wrap') as HTMLElement;
        const filter = root.querySelector(
            '.tag-input-filter',
        ) as HTMLInputElement;
        wrap.getBoundingClientRect = () => viewportRect(300, 340);
        filter.getBoundingClientRect = () => viewportRect(300, 340);
        filter.focus();
        press(filter, 'ArrowDown');
        await wait();
        const surface = openSurface() as HTMLDivElement;
        const items = surface.querySelector(
            '.ez-composer__scroll',
        ) as HTMLDivElement;
        // jsdom lays nothing out; give the list a real natural height.
        Object.defineProperty(items, 'scrollHeight', {
            configurable: true,
            value: 400,
        });

        vv.height = 450;
        vv.dispatchEvent(new Event('resize'));

        // The side is chosen once per open, but the keyboard left less than
        // a usable list's room below the field, so the list moves above once
        // rather than sit under the keyboard or over the field.
        expect(surface.dataset.side).toBe('above');
        expect(Number.parseFloat(surface.style.top)).toBeGreaterThanOrEqual(8);
        expect(paintedBottom(surface, items)).toBeLessThanOrEqual(300);
    });
});

describe('TagInput CSS: coarse-pointer chip spacing targets the actual wrap class', () => {
    // Read real CSS because jsdom does not implement its pseudo-class cascade.
    const here = dirname(fileURLToPath(import.meta.url));
    const readCss = (name: string): string =>
        readFileSync(join(here, name), 'utf8');

    /**
     * Simulates the CSS cascade for one property on one selector across an
     * arbitrary number of concatenated stylesheets, the way a browser actually
     * resolves it: last declaration wins at equal specificity, in document
     * order, including declarations reached only through a matching @media
     * block. This exists because jsdom's `getComputedStyle` does not consult an
     * injected `<style>` element's rules at all here, so a `getComputedStyle`
     * assertion on a mounted component would pass regardless of what the CSS
     * actually says. Walking `CSSStyleSheet. cssRules` directly sidesteps that
     * gap: it's real CSS parsing (jsdom supports it), not layout or style
     * application, so it reflects genuine cascade behavior, including a
     * shorthand like `gap: 0` in a LATER stylesheet silently winning over an
     * earlier `row-gap` set by itself, exactly the defect this guards against
     * (component-utils.css's `row-gap` rule was dead in production because
     * tag-input.css's `.tag-input-wrap { gap: 0; }` always loads after it in
     * the real `COMPONENT_CSS + tagInputCss` concatenation and wins on source
     * order).
     */
    function cascadedGap(
        cssFiles: string[],
        selector: string,
        coarsePointer: boolean,
    ): { rowGap?: string; columnGap?: string } {
        const style = document.createElement('style');
        style.textContent = cssFiles.join('\n');
        document.head.appendChild(style);
        let rowGap: string | undefined;
        let columnGap: string | undefined;
        const applyDeclarations = (decl: CSSStyleDeclaration) => {
            const gap = decl.getPropertyValue('gap');
            if (gap) {
                rowGap = gap;
                columnGap = gap;
            }
            const rg = decl.getPropertyValue('row-gap');
            if (rg) rowGap = rg;
            const cg = decl.getPropertyValue('column-gap');
            if (cg) columnGap = cg;
        };
        const walk = (rules: CSSRuleList) => {
            for (const rule of Array.from(rules)) {
                if (rule instanceof CSSMediaRule) {
                    const isCoarseBlock = /pointer:\s*coarse/.test(
                        rule.conditionText,
                    );
                    if (isCoarseBlock && !coarsePointer) continue;
                    walk(rule.cssRules);
                } else if (
                    rule instanceof CSSStyleRule &&
                    rule.selectorText === selector
                ) {
                    applyDeclarations(rule.style);
                }
            }
        };
        walk((style.sheet as CSSStyleSheet).cssRules);
        document.head.removeChild(style);
        return { rowGap, columnGap };
    }

    it('resolves a real touch-safe row-gap on .tag-input-wrap through the ACTUAL injected concatenation order', () => {
        // injectComponentStyles emits COMPONENT_CSS + tagInputCss; read the
        // files in that order to match a mounted TagInput.
        const componentUtilsCss = readCss('component-utils.css');
        const tagInputCss = readCss('tag-input.css');
        const fine = cascadedGap(
            [componentUtilsCss, tagInputCss],
            '.tag-input-wrap',
            false,
        );
        expect(fine.rowGap).toBe('0.375rem');
        const coarse = cascadedGap(
            [componentUtilsCss, tagInputCss],
            '.tag-input-wrap',
            true,
        );
        expect(coarse.rowGap).toBe('0.25rem');
        expect(tagInputCss).toMatch(
            /\.tag-input-wrap \.proto-tag-remove\s*\{[^}]*width: 1\.5rem;[^}]*height: 1\.5rem/,
        );
        expect(tagInputCss).toMatch(
            /\.tag-input-wrap \.proto-tag-remove::after\s*\{[^}]*content: none/,
        );
    });

    it('keeps picker short forms readable and lets a row wrap instead of clipping', () => {
        const style = document.createElement('style');
        style.textContent = readCss('composer/composer.css');
        document.head.appendChild(style);
        const find = (selector: string): CSSStyleDeclaration => {
            for (const rule of Array.from(
                (style.sheet as CSSStyleSheet).cssRules,
            )) {
                if (
                    rule instanceof CSSStyleRule &&
                    rule.selectorText === selector
                )
                    return rule.style;
            }
            throw new Error(`no rule found for ${selector}`);
        };
        expect(find('.ez-composer__line').getPropertyValue('flex-wrap')).toBe(
            'wrap',
        );
        const short = find('.ez-composer__short');
        expect(short.getPropertyValue('overflow-wrap')).toBe('anywhere');
        expect(short.getPropertyValue('text-overflow')).toBe('');
        // The category tag never shrinks away; the long form is what gives.
        expect(
            find('.ez-composer__category').getPropertyValue('flex-shrink'),
        ).toBe('0');
        document.head.removeChild(style);
    });

    it('styles picker rows and the no-match status only in the shared composer stylesheet', () => {
        // Every field's picker is the same composer, so its row and status
        // styling lives once, in the stylesheet that travels with the
        // portaled surface, never in one field's own CSS.
        const shared = readCss('composer/composer.css');
        const tagInputOnly = readCss('tag-input.css');
        expect(shared).toContain('.ez-composer__row');
        expect(shared).toContain('.ez-composer__status');
        expect(tagInputOnly).not.toContain('.ez-composer');
    });
});

describe('TagInput favorites', () => {
    /** Mount TagInput directly (see createTestContext's doc comment). */
    async function mountDirect(
        options: Parameters<TagInput['init']>[2] = {},
    ): Promise<{ input: HTMLInputElement; tags: TagInput }> {
        const container = document.createElement('div');
        root.appendChild(container);
        const input = document.createElement('input');
        input.type = 'text';
        container.appendChild(input);
        const tags = new TagInput();
        await tags.init(container, await createTestContext(), options);
        return { input, tags };
    }

    it('omits the Favorites tab without a provider or scheme presets', async () => {
        await mountDirect();
        expect(
            root.querySelector('.ez-status-mark')?.getAttribute('title'),
        ).toMatch(/^Auto-fixes \(/);
    });

    it('opens Favorites from branding and replaces the whole chip set', async () => {
        const load = vi.fn(async () => [{ marking: 'SEALED//NOPOST' }]);
        const { input, tags } = await mountDirect({ favorites: { load } });
        await wait();

        const button = root.querySelector(
            '.ez-status-mark',
        ) as HTMLButtonElement;
        expect(button).not.toBeNull();

        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const row = await favoriteRow();
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await vi.waitFor(() => {
            expect(input.value).toBe('SEALED//NOPOST');

            expect(
                tags
                    .getAssertions()
                    .map((a) => a.conceptId)
                    .sort(),
            ).toEqual(['NP', 'S']);
            expect(
                root.querySelectorAll('.proto-tag, [class*="tag"]').length,
            ).toBeGreaterThan(0);
        });
    });

    it('keeps the additive draft outside the committed marking while tools hold focus', async () => {
        const save = vi.fn(async () => {});
        const { tags } = await mountDirect({
            favorites: { load: async () => [], save },
        });
        await tags.setValue('SEALED');
        const filter =
            root.querySelector<HTMLInputElement>('.tag-input-filter')!;
        filter.focus();
        typeText(filter, 'SEALED');
        await wait();
        expect(tags.getRendered()).toBe('SEALED');
        root.querySelector<HTMLButtonElement>('.ez-status-mark')!.click();
        await wait(180);
        expect(document.activeElement?.getAttribute('role')).toBe('tab');
        expect(openSurface()).toBeNull();
        expect(tags.getRendered()).toBe('SEALED');
        expect(
            tags.getAssertions().map((assertion) => assertion.conceptId),
        ).toEqual(['S']);
        expect(filter.value).toBe('SEALED');
        expect(save).not.toHaveBeenCalled();
    });

    it('offers Unsave when the current chip set matches a saved Favorite', async () => {
        const remove = vi.fn(async () => {});
        const load = vi.fn(async () => [{ marking: 'SEALED' }]);
        const { tags } = await mountDirect({
            favorites: { load, save: vi.fn(), remove },
        });
        tags.setValue('SEALED');
        await wait();

        const button = root.querySelector(
            '.ez-status-mark',
        ) as HTMLButtonElement;
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();

        const pinned = document.body.querySelector(
            '.ez-favorites-panel__pinned',
        ) as HTMLElement;
        expect(pinned.textContent?.toLowerCase()).toContain('unsave');

        pinned.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await wait();
        expect(remove).toHaveBeenCalledWith(
            'SEALED',
            expect.objectContaining({ schemeId: expect.any(String) }),
        );
    });
});

describe('TagInput instruction-free chrome', () => {
    it('keeps the field and tools without rendering keyboard instructions', async () => {
        const container = document.createElement('div');
        root.appendChild(container);
        const input = document.createElement('input');
        container.appendChild(input);
        const tags = new TagInput();
        await tags.init(container, await createTestContext(), {});
        expect(root.querySelector('.tag-input-wrap')).not.toBeNull();
        expect(root.querySelector('.ez-status-mark')).not.toBeNull();
        expect(
            root.querySelector('.proto-kbd-hints, .tag-input-hints'),
        ).toBeNull();
        expect(root.querySelector('kbd')).toBeNull();
        tags.destroy();
    });
});
