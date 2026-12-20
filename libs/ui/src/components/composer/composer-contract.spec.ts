import { whenReady } from '../../../test-fixtures/when-ready';
import { openFieldTools } from '../../../test-fixtures/marking-tools';
import { textareaEditor } from '../../../test-fixtures/textarea-editor';
/**
 * The cross-component contract: TagInput, MarkingField, MarkedInput and
 * MarkedTextArea driven through the same keystrokes and presses, over the same
 * real engine and scheme, must store identical results.
 *
 * This is the test the commit table in `composer-controller.ts` is written
 * against. Every case runs once per field; a field that grows its own answer to
 * Enter, Tab, blur, a row press or Escape fails here, next to the other three
 * that did not.
 */
import { asContext } from '../../../test-fixtures/as-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assertion } from '@ezclassify/types';
import { EzClassifyUI } from '../../ezclassify-ui';
import type { MarkedTextArea } from '../marked-text-area';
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
    wait,
} from './composer-harness';
import { createUnverifiableContext } from '../../../test-fixtures/unverifiable-context';

/** Whether the runtime answers: set by a spec that needs a failed check. */
const runtime = { down: false };

const createContext = () => createUnverifiableContext(runtime);

type Kind = 'tags' | 'marking' | 'marked-input' | 'marked-textarea';
const KINDS: Kind[] = ['tags', 'marking', 'marked-input', 'marked-textarea'];

interface Field {
    /** The composer's input, once the field is open for editing. */
    input(): HTMLInputElement | HTMLTextAreaElement;
    /** What the field stores, as sorted concept ids. */
    stored(): string[];
    /** The host's own native value. */
    host: HTMLInputElement | HTMLTextAreaElement;
}

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;

function ids(assertions: readonly Assertion[]): string[] {
    return assertions
        .filter((a) => a.confidence !== 'inferred')
        .map((a) => a.conceptId)
        .sort();
}

/**
 * Mount one field, focus it and open it for editing the way a keyboard user
 * does: TagInput and MarkingField take focus and ArrowDown; the two marked
 * fields take Ctrl+Enter, their documented shortcut.
 */
async function mountField(kind: Kind): Promise<Field> {
    const tag = kind === 'marked-textarea' ? 'textarea' : 'input';
    root.innerHTML = `<label for="f">Marking</label><${tag} id="f" data-ezclassify-controller="${kind}"></${tag}>`;
    forms = new EzClassifyUI(asContext((await createContext()) as never), {
        root,
    });
    await whenReady(forms);
    const host = document.getElementById('f') as
        HTMLInputElement | HTMLTextAreaElement;
    // TagInput registers as an autocompleter, the others as components.
    const component =
        forms.components.get(host) ??
        (
            forms as unknown as {
                autocompleters: Map<Element, { getAssertions(): Assertion[] }>;
            }
        ).autocompleters.get(host)!;
    const input = () => {
        if (kind === 'tags') {
            return root.querySelector('.tag-input-filter') as HTMLInputElement;
        }
        if (kind === 'marking')
            return root.querySelector<HTMLTextAreaElement>(
                '.marking-field-host',
            )!;
        return root.querySelector('.inline-editor-input') as HTMLInputElement;
    };
    const stored = () => {
        if (kind === 'marked-textarea') {
            const segments = (component as MarkedTextArea).getSegments();
            return ids(segments.flatMap((s) => s.assertions));
        }
        return ids(component.getAssertions());
    };
    if (kind === 'marked-input' || kind === 'marked-textarea') {
        host.focus();
        press(document.activeElement as HTMLElement, 'Enter', {
            ctrlKey: true,
        });
        await wait(120);
    } else {
        input().focus();
        press(input(), 'ArrowDown');
        await wait();
    }
    expect(openSurface()).not.toBeNull();
    return { input, stored, host };
}

async function type(field: Field, text: string): Promise<void> {
    typeText(field.input(), text);
    await wait();
}

async function key(field: Field, name: string): Promise<KeyboardEvent> {
    const event = press(field.input(), name);
    await wait();
    return event;
}

beforeEach(() => {
    runtime.down = false;
    root = document.createElement('div');
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
    vi.restoreAllMocks();
});

/**
 * A row picked with the mouse, the way a browser delivers it: pointerdown and
 * mousedown on the row (the surface keeps focus in the input), then the click.
 * jsdom has no PointerEvent, so the pointer events go out as plain mouse events
 * carrying the pointer event names.
 */
function mousePick(row: HTMLElement): void {
    row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    row.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    row.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    row.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

describe.each(['tags', 'marking'] as const)(
    'a mouse pick in %s, then leaving the field',
    (kind) => {
        for (const [how, next] of [
            ['clicking elsewhere', null],
            ['tabbing to the next field', 'button'],
        ] as const) {
            it(`stores the pick when leaving by ${how}`, async () => {
                const field = await mountField(kind);
                const other = document.createElement(next ?? 'div');
                other.tabIndex = 0;
                root.appendChild(other);
                await type(field, 'sec');
                mousePick(rowFor('SECRET')!);
                await wait();
                expect(field.stored()).toEqual([]);
                // Focus leaves a while after the pick, on its own event.
                await wait(50);
                const input = field.input();
                input.blur();
                input.dispatchEvent(
                    new FocusEvent('blur', {
                        relatedTarget: next ? other : null,
                    }),
                );
                if (next) other.focus();
                await wait(250);
                expect(field.stored()).toEqual(['S']);
                expect(document.activeElement).not.toBe(input);
            });
        }
    },
);

describe('leaving a field whose text reads as what it already stores', () => {
    it('MarkingField: a picked, already-stored value leaves the text as the stored rendering, without the separator the pick added', async () => {
        const field = await mountField('marking');
        await type(field, 'sec');
        mousePick(rowFor('SECRET')!);
        await wait();
        await leave(field.input());
        expect(field.stored()).toEqual(['S']);
        const stored = field.host.value;
        expect(stored).toBe(stored.trim());

        // Pick the same value again: nothing to store, and no trailing space.
        field.input().focus();
        press(field.input(), 'ArrowDown');
        await wait();
        await type(field, 'sec');
        mousePick(rowFor('SECRET')!);
        await wait();
        // A pick leaves exactly the marking.
        expect(field.input().value).toBe('SECRET');
        await leave(field.input());
        expect(field.stored()).toEqual(['S']);
        expect(field.host.value).toBe(stored);
    });

    it('TagInput: text that is only spacing is cleared when the field is left', async () => {
        const field = await mountField('tags');
        await type(field, '   ');
        await leave(field.input());
        expect(field.stored()).toEqual([]);
        expect(field.input().value).toBe('');
    });
});

it('shows each unread word once beside the tags already chosen', async () => {
    const field = await mountField('tags');
    await type(field, 'secret nof');
    expect(resultValue()).toBe('secret nof');
    await type(field, 'secret');
    await key(field, 'Enter');
    await expect.poll(field.stored).toEqual(['S']);

    field.input().focus();
    press(field.input(), 'ArrowDown');
    await wait();
    await type(field, 'zz zz');
    expect(resultValue()).toBe('SECRET zz zz');
    expect(field.input().value).toBe('zz zz');
    expect(field.stored()).toEqual(['S']);
});

describe.each(KINDS)('the commit table in %s', (kind) => {
    it('Enter on the armed completion replaces the token and stores nothing; the next Enter stores the result', async () => {
        const field = await mountField(kind);
        await type(field, 'secret nof');
        expect(activeRow(field.input())?.textContent).toContain('NOFORN');
        await key(field, 'Enter');
        // The pick joins the draft as the format writes it: in the text of a
        // whole-marking field, in the set a tag field adds to.
        if (kind === 'tags') {
            expect(resultValue()).toBe('SECRET//NOFORN');
        } else {
            expect(field.input().value.trim()).toMatch(/SECRET\/\/NOFORN$/);
        }
        expect(field.stored()).toEqual([]);
        expect(activeRow(field.input())).toBeNull();
        await key(field, 'Enter');
        await expect.poll(field.stored).toEqual(['NF', 'S']);
    });

    it('reads a whole marking in any order and Enter stores it', async () => {
        const field = await mountField(kind);
        await type(field, 'noforn secret');
        await key(field, 'Enter');
        await expect.poll(field.stored).toEqual(['NF', 'S']);
    });

    it('Tab accepts the armed row, then the next Tab leaves and blur stores', async () => {
        const field = await mountField(kind);
        await type(field, 'orc');
        const first = await key(field, 'Tab');
        expect(first.defaultPrevented).toBe(true);
        expect(field.stored()).toEqual([]);
        const second = await key(field, 'Tab');
        expect(second.defaultPrevented).toBe(false);
        await leave(field.input());
        expect(field.stored()).toEqual(['OC']);
    });

    it('a pressed row replaces the token exactly like Enter', async () => {
        const field = await mountField(kind);
        await type(field, 'secret orc');
        rowFor('ORCON')!.click();
        await wait();
        expect(field.stored()).toEqual([]);
        await key(field, 'Enter');
        await expect.poll(field.stored).toEqual(['OC', 'S']);
    });

    it('blur with text that does not read stores nothing and keeps the draft, marked invalid', async () => {
        const field = await mountField(kind);
        await type(field, 'secret zzz');
        const input = field.input();
        await leave(input);
        expect(field.stored()).toEqual([]);
        expect(input.value).toBe('secret zzz');
        expect(input.getAttribute('aria-invalid')).toBe('true');
    });

    it('a typed whole marking that breaks a rule reads the same as in a whole-marking field, and Enter says why in the list', async () => {
        const field = await mountField(kind);
        await type(field, 'unclassified//secret');
        const rule = 'Level allows one value';
        const result = () =>
            openSurface()?.querySelector('.ez-composer__result')?.textContent ??
            '';
        expect(result()).toContain(rule);
        await key(field, 'Enter');
        await wait(120);
        expect(field.stored()).toEqual([]);
        expect(openSurface()).not.toBeNull();
        expect(result()).toContain(rule);
    });

    it('Enter on a draft that does not read says why in the list, the last word included', async () => {
        const field = await mountField(kind);
        await type(field, 'secret zzqq');
        await key(field, 'Enter');
        await wait(120);
        expect(field.stored()).toEqual([]);
        expect(
            openSurface()?.querySelector('.ez-composer__result')?.textContent,
        ).toContain('\u201czzqq\u201d is not recognized.');
    });

    it('first Escape closes the list and keeps the draft; the second reverts it', async () => {
        const field = await mountField(kind);
        await type(field, 'secret');
        const input = field.input();
        await key(field, 'Escape');
        expect(openSurface()).toBeNull();
        expect(input.value).toBe('secret');
        await key(field, 'Escape');
        expect(field.input().value).toBe('');
        expect(field.stored()).toEqual([]);
    });
});

/** Read the field's Corrections tab, then close its tools window. */
async function markedFixes(): Promise<string[]> {
    const mark = root.querySelector<HTMLElement>('.ez-status-mark');
    if (!mark) throw new Error('the field has no status mark');
    mark.click();
    await wait(400);
    const tipId = mark.getAttribute('aria-describedby');
    const tip = tipId ? document.getElementById(tipId) : null;
    const shown =
        !!tip && !tip.hidden && !!mark.getAttribute('aria-describedby');
    const lines = shown
        ? [
              ...tip.querySelectorAll(
                  '.ez-tooltip__header, .ez-status-list__text',
              ),
          ].map((line) => line.textContent ?? '')
        : [];
    tip?.querySelector<HTMLButtonElement>('.ez-marking-tools__close')?.click();
    await wait();
    return lines;
}

/**
 * The status mark's lines for `noforn/secret`: every change the engine made,
 * once each, so the author sees where NOFORN went as well as where it left.
 */
const NOFORN_SECRET_FIXES = [
    '3 changes made by marking rules',
    'Moved `noforn/` out of this position (order).',
    'Read `secret` as `SECRET` (case).',
    'Moved `//NOFORN` into this position (order).',
];

describe.each(['tags', 'marking'] as const)(
    'a failed check of the typed text in %s',
    (kind) => {
        it('is reported on its own host, shown in the field and cleared by the next check that lands', async () => {
            const field = await mountField(kind);
            const other = document.createElement('input');
            other.id = 'other';
            root.appendChild(other);
            const events: boolean[] = [];
            field.host.addEventListener(
                'ezclassify:unverified-change',
                (event) =>
                    events.push((event as CustomEvent).detail.unverified),
            );
            runtime.down = true;
            await type(field, 'sec');
            await wait(50);
            expect(field.host.hasAttribute('data-ezclassify-unverified')).toBe(
                true,
            );
            expect(events).toEqual([true]);
            expect(other.hasAttribute('data-ezclassify-unverified')).toBe(
                false,
            );
            const note = root.querySelector('.ez-composer-note') as HTMLElement;
            expect(note.hidden).toBe(false);
            expect(note.textContent).toBe(
                'This text could not be checked. The result shown may be out of date.',
            );
            expect(
                openSurface()
                    ?.querySelector('.ez-composer__result')
                    ?.getAttribute('aria-busy'),
            ).toBe('false');
            runtime.down = false;
            await type(field, 'secret zzz');
            await wait(50);
            expect(field.host.hasAttribute('data-ezclassify-unverified')).toBe(
                false,
            );
            expect(events).toEqual([true, false]);
            expect(note.hidden).toBe(true);
        });
    },
);

describe('two real fields on one page', () => {
    it('never share one unverified state', async () => {
        root.innerHTML = `<input id="a" data-ezclassify-controller="marking"><input id="b" data-ezclassify-controller="marking">`;
        forms = new EzClassifyUI(asContext((await createContext()) as never), {
            root,
        });
        await wait();
        const [editorA] = root.querySelectorAll<HTMLTextAreaElement>(
            '.marking-field-host',
        );
        editorA.focus();
        runtime.down = true;
        typeText(editorA, 'sec');
        await wait(100);
        expect(
            document
                .getElementById('a')!
                .hasAttribute('data-ezclassify-unverified'),
        ).toBe(true);
        expect(
            document
                .getElementById('b')!
                .hasAttribute('data-ezclassify-unverified'),
        ).toBe(false);
    });
});

describe.each(['marked-input', 'marked-textarea'] as const)(
    'a failed read of the typed marking in %s',
    (kind) => {
        it('is reported on its own host', async () => {
            const field = await mountField(kind);
            runtime.down = true;
            await type(field, 'secret zzz');
            await leave(field.input());
            await wait(400);
            expect(field.host.hasAttribute('data-ezclassify-unverified')).toBe(
                true,
            );
        });
    },
);

describe.each(KINDS)('the fixes behind a typed marking in %s', (kind) => {
    it('reach the status mark when the commit stores what was typed', async () => {
        const field = await mountField(kind);
        // The caveat ahead of the level, in lower case: the parser reads
        // through both, and the stored value is the canonical rendering.
        await type(field, 'noforn/secret');
        await key(field, 'Enter');
        await wait(120);
        expect(field.stored()).toEqual(['NF', 'S']);

        const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
        expect(mark.classList.contains('ez-status-mark--unseen')).toBe(true);
        expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
    });

    it('a marking typed exactly as the format writes it leaves the mark quiet', async () => {
        const field = await mountField(kind);
        await type(field, 'SECRET//NOFORN');
        await key(field, 'Enter');
        await wait(120);
        expect(field.stored()).toEqual(['NF', 'S']);

        const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
        expect(mark.classList.contains('ez-status-mark--quiet')).toBe(true);
        expect(await markedFixes()).toEqual([]);
    });
});

describe('replacing a whole marking in MarkingField', () => {
    /**
     * Reopen the stored field with all of its text selected, as Cmd/Ctrl+A
     * does.
     */
    async function selectAll(field: Field): Promise<void> {
        const input = field.input();
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        input.setSelectionRange(0, input.value.length);
    }

    /** Replace the selection by typing, or by pasting over it. */
    function replaceSelection(
        field: Field,
        text: string,
        how: 'typed' | 'pasted',
    ): void {
        const input = field.input();
        if (how === 'typed') {
            typeText(input, text);
            return;
        }
        input.value = text;
        input.setSelectionRange(text.length, text.length);
        input.dispatchEvent(
            new InputEvent('input', {
                bubbles: true,
                inputType: 'insertFromPaste',
                data: text,
            }),
        );
    }

    /** Commit the draft and let the stored value settle. */
    async function store(field: Field): Promise<void> {
        await key(field, 'Enter');
        await wait(120);
    }

    for (const how of ['typed', 'pasted'] as const) {
        it(`shows only the new marking's fixes when it is ${how} over the old one`, async () => {
            const field = await mountField('marking');
            await type(field, 'SECRET/NOFORN');
            await store(field);
            expect(await markedFixes()).toEqual([
                '1 change made by a marking rule',
                'Read `/` as `//` (separator).',
            ]);

            await selectAll(field);
            replaceSelection(field, 'noforn/secret', how);
            await wait();
            await store(field);

            expect(field.stored()).toEqual(['NF', 'S']);
            expect(field.host.value).toBe('SECRET//NOFORN');
            const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
            expect(mark.classList.contains('ez-status-mark--unseen')).toBe(
                true,
            );
            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
        });
    }

    it('marks the new fixes unseen even when the same rule fixed the old value and was already shown', async () => {
        const field = await mountField('marking');
        await type(field, 'Secret');
        await store(field);
        const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
        // Hovering past the delay shows the fix, which marks it seen.
        expect(await markedFixes()).toEqual([
            '1 change made by a marking rule',
            'Read `Secret` as `SECRET` (case).',
        ]);
        expect(mark.classList.contains('ez-status-mark--seen')).toBe(true);

        await selectAll(field);
        replaceSelection(field, 'unclassified', 'typed');
        await wait();
        await store(field);

        expect(field.stored()).toEqual(['U']);
        expect(mark.classList.contains('ez-status-mark--unseen')).toBe(true);
        expect(await markedFixes()).toEqual([
            '1 change made by a marking rule',
            'Read `unclassified` as `UNCLASSIFIED` (case).',
        ]);
    });
});

describe('which fixes a commit keeps', () => {
    /** Commit the draft and let the stored value settle. */
    async function store(field: Field): Promise<void> {
        await key(field, 'Enter');
        await wait(120);
    }

    it('TagInput: what is typed and added keeps the fixes behind the tags already there', async () => {
        const field = await mountField('tags');
        await type(field, 'secret');
        await store(field);
        await type(field, 'orcon/noforn');
        await store(field);

        expect(field.stored()).toEqual(['NF', 'OC', 'S']);
        expect(await markedFixes()).toEqual([
            '4 changes made by marking rules',
            'Read `secret` as `SECRET` (case).',
            'Moved `orcon/` out of this position (order).',
            'Read `noforn` as `NOFORN` (case).',
            'Moved `/ORCON` into this position (order).',
        ]);
    });

    it('TagInput: a pasted marking replaces the tags, and the fixes behind them go with them', async () => {
        const field = await mountField('tags');
        await type(field, 'noforn/secret');
        await store(field);
        expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);

        // Paste into the empty filter: the marking stands for the whole value.
        const input = field.input();
        input.focus();
        const paste = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(paste, 'clipboardData', {
            value: { getData: () => 'UNCLASSIFIED/ORCON' },
        });
        input.dispatchEvent(paste);
        await wait();
        await store(field);

        expect(field.stored()).toEqual(['OC', 'U']);
        expect(await markedFixes()).toEqual([
            '1 change made by a marking rule',
            'Read `/` as `//` (separator).',
        ]);
    });

    it('TagInput: a tag removed with its × takes the fixes behind the typed text with it', async () => {
        const field = await mountField('tags');
        await type(field, 'noforn/secret');
        await store(field);
        expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);

        const chip = [...root.querySelectorAll<HTMLElement>('.proto-tag')].find(
            (c) => c.textContent?.includes('NOFORN'),
        );
        chip!.querySelector<HTMLButtonElement>('.proto-tag-remove')!.click();
        await wait(120);

        expect(field.stored()).toEqual(['S']);
        const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
        expect(mark.classList.contains('ez-status-mark--quiet')).toBe(true);
        expect(await markedFixes()).toEqual([]);
    });

    it('MarkingField: a pick from the list rewrites the value, and the fixes behind the typed text go with it', async () => {
        const field = await mountField('marking');
        await type(field, 'noforn/secret');
        await store(field);
        expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);

        field.input().focus();
        press(field.input(), 'ArrowDown');
        await wait();
        rowFor('NOFORN')!.click();
        await wait(100);
        await store(field);

        expect(field.stored()).toEqual(['S']);
        const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
        expect(mark.classList.contains('ez-status-mark--quiet')).toBe(true);
        expect(await markedFixes()).toEqual([]);
    });
});

describe.each(['marked-input', 'marked-textarea'] as const)(
    'which fixes %s keeps when its marking changes',
    (kind) => {
        /** Commit the editor's draft; the field closes the editor. */
        async function store(field: Field): Promise<void> {
            await key(field, 'Enter');
            await wait(120);
        }

        /**
         * Write the host's text the way a paste over the whole field does, then
         * let the field read it (MarkedTextArea debounces its scan).
         */
        async function rewrite(field: Field, text: string): Promise<void> {
            field.host.value = text;
            textareaEditor(field.host as HTMLTextAreaElement).setSelectionRange(
                text.length,
                text.length,
            );
            field.host.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(450);
        }

        /** Open the editor on the leading mark again, the way mountField does. */
        async function reopen(field: Field): Promise<void> {
            field.host.focus();
            textareaEditor(field.host as HTMLTextAreaElement).setSelectionRange(
                0,
                0,
            );
            press(document.activeElement as HTMLElement, 'Enter', {
                ctrlKey: true,
            });
            await wait(120);
            expect(openSurface()).not.toBeNull();
        }

        async function typedNofornSecret(): Promise<Field> {
            const field = await mountField(kind);
            await type(field, 'noforn/secret');
            await store(field);
            expect(field.stored()).toEqual(['NF', 'S']);
            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
            return field;
        }

        it('a marking typed over the mark takes the fixes behind the old one with it', async () => {
            const field = await typedNofornSecret();

            await rewrite(field, '(UNCLASSIFIED) quarterly report');

            expect(field.stored()).toEqual(['U']);
            const mark = root.querySelector<HTMLElement>('.ez-status-mark')!;
            expect(mark.classList.contains('ez-status-mark--quiet')).toBe(true);
            expect(await markedFixes()).toEqual([]);
        });

        it('replacing a marking lists only fixes written to the field', async () => {
            const field = await typedNofornSecret();

            const source = '(unclassified) quarterly report';
            await rewrite(field, source);

            expect(field.stored()).toEqual(['U']);
            if (kind === 'marked-textarea') {
                expect(field.host.value).toBe(source);
                expect(await markedFixes()).toEqual([]);
                return;
            }
            expect(await markedFixes()).toEqual([
                '1 change made by a marking rule',
                'Read `unclassified` as `UNCLASSIFIED` (case).',
            ]);
        });

        it('a later editing session that replaces the marking takes the old fixes with it', async () => {
            const field = await typedNofornSecret();

            await reopen(field);
            await type(field, 'UNCLASSIFIED');
            await store(field);

            expect(field.stored()).toEqual(['U']);
            expect(await markedFixes()).toEqual([]);
        });

        it('adding to the marking keeps the fixes behind what stays', async () => {
            const field = await typedNofornSecret();

            await rewrite(field, '(SECRET//NOFORN/ORCON) quarterly report');

            expect(field.stored()).toEqual(['NF', 'OC', 'S']);
            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
        });

        it('another marking added after it keeps the fixes behind it', async () => {
            const field = await typedNofornSecret();
            const lead = field.host.value.trimEnd();
            const more =
                kind === 'marked-textarea'
                    ? `${lead} report\n(ORCON) second paragraph`
                    : `${lead} report (ORCON) in prose`;

            await rewrite(field, more);

            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
        });

        it('reading the same marking again keeps its fixes', async () => {
            const field = await typedNofornSecret();

            await rewrite(field, `${field.host.value.trimEnd()} and more`);

            expect(field.stored()).toEqual(['NF', 'S']);
            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
        });
    },
);

/**
 * Text events the way a browser sends them for one edit: `beforeinput` while
 * the selection is still the one the edit replaces, then the new value and
 * `input`.
 */
function edit(
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
    inputType: string,
    data: string | null = null,
): void {
    input.dispatchEvent(
        new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType,
            data,
        }),
    );
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType, data }),
    );
}

it.each([
    ['SECRT', 'SECRET'],
    ['SECRT//NOFORN', 'SECRET//NOFORN'],
    ['SECRETNOFORN', 'SECRET//NOFORN'],
])(
    'corrects the complete marking pasted into a field and lets the author undo %s',
    async (text, corrected) => {
        const field = await mountField('marking');
        const input = field.input();
        edit(input, text, 'insertFromPaste', text);
        await vi.waitFor(() => expect(input.value).toBe(corrected));
        expect(field.host.value).toBe(corrected);
        expect(field.stored()).toEqual([]);
        expect(press(input, 'z', { metaKey: true }).defaultPrevented).toBe(
            true,
        );
        await vi.waitFor(() => expect(input.value).toBe(text));
        expect(field.host.value).toBe(text);
        expect(field.stored()).toEqual([]);
        input.select();
        edit(input, text, 'insertFromPaste', text);
        await vi.waitFor(() => expect(input.value).toBe(corrected));
        await key(field, 'Enter');
        await vi.waitFor(() =>
            expect(field.stored()).toEqual(
                text === 'SECRT' ? ['S'] : ['NF', 'S'],
            ),
        );
    },
);

it('corrects a whole paste followed by a plain input without beforeinput', async () => {
    const field = await mountField('marking');
    const input = field.input();
    await type(field, 'SECRET');
    input.select();
    input.dispatchEvent(new Event('paste', { bubbles: true }));
    input.value = 'SECRT//NOFORN';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(input.value).toBe('SECRET//NOFORN'));
    expect(field.stored()).toEqual([]);
});

it.each(['partial', 'expired', 'typing', 'cancelled'])(
    'does not infer a whole paste from an unrelated input (%s)',
    async (mode) => {
        const field = await mountField('marking');
        const input = field.input();
        await type(field, 'SE');
        if (mode !== 'partial') input.select();
        else input.setSelectionRange(2, 2);
        const paste = new Event('paste', { bubbles: true, cancelable: true });
        if (mode === 'cancelled') paste.preventDefault();
        input.dispatchEvent(paste);
        if (mode === 'expired') await wait();
        input.value = 'SECRT';
        input.dispatchEvent(
            new InputEvent('input', {
                bubbles: true,
                inputType: mode === 'typing' ? 'insertText' : '',
            }),
        );
        await wait();
        expect(input.value).toBe('SECRT');
        expect(field.stored()).toEqual([]);
    },
);

it('undoes a paste correction even when it matches the committed marking', async () => {
    const field = await mountField('marking');
    await type(field, 'SECRET');
    await key(field, 'Enter');
    expect(field.stored()).toEqual(['S']);
    const input = field.input();
    input.focus();
    await key(field, 'ArrowDown');
    const events: string[] = [];
    field.host.addEventListener('input', () => events.push(field.host.value));
    input.select();
    edit(input, 'SECRT', 'insertFromPaste', 'SECRT');
    await vi.waitFor(() => expect(input.value).toBe('SECRET'));
    expect(events).toEqual(['SECRT', 'SECRET']);
    expect(press(input, 'z', { metaKey: true }).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(input.value).toBe('SECRT'));
    expect(field.host.value).toBe('SECRT');
    expect(events).toEqual(['SECRT', 'SECRET', 'SECRT']);
    expect(field.stored()).toEqual(['S']);
});

it('withdraws a bound aggregate when the same facts leave unread text', async () => {
    root.innerHTML = `<input type="hidden" id="document" data-ezclassify-marking>
        <section><textarea id="f" data-ezclassify-controller="marked-textarea" data-ezclassify-bound-to="document"></textarea></section>
        <textarea id="sibling" data-ezclassify-controller="marked-textarea"></textarea>`;
    forms = new EzClassifyUI(asContext((await createContext()) as never), {
        root,
    });
    const host = root.querySelector<HTMLTextAreaElement>('#f')!;
    const output = root.querySelector<HTMLInputElement>('#document')!;
    const sibling = root.querySelector<HTMLTextAreaElement>('#sibling')!;
    const parent = () => forms!.store.get('document');
    const change = (text: string) => {
        host.value = text;
        host.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const complete = () => {
        expect(parent().aggregate).toBe(true);
        expect(parent().valid).toBe(true);
        expect(parent().stale).toBeUndefined();
        expect(output.value).toBe('SECRET');
    };
    await vi.waitFor(() => expect(forms?.components.has(host)).toBe(true));
    await wait();
    change('(SECRET) Example.');
    await vi.waitFor(complete);
    for (const remove of [false, true]) {
        change('(SECRET//NOFORNORCON) Example.');
        await vi.waitFor(() => {
            expect(host.checkValidity()).toBe(false);
            expect(ids(parent().assertions)).toEqual(['S']);
            expect(parent().valid).toBe(false);
            expect(parent().stale).toBe(true);
            expect(output.value).toBe('');
        });
        if (remove) {
            root.querySelector('section')!.remove();
            await vi.waitFor(() =>
                expect(forms?.components.has(host)).toBe(false),
            );
            expect(forms.components.has(sibling)).toBe(true);
            await vi.waitFor(() =>
                expect(
                    forms!.store.getWholeRollup('document').stale,
                ).toBeUndefined(),
            );
        } else {
            change('(SECRET) Example.');
            await vi.waitFor(complete);
        }
    }
});

it('keeps a partially read marking unresolved until its proposed repair is accepted', async () => {
    const source = '(SECRET//NOFORNORCON) Example.';
    root.innerHTML = `<textarea id="f" data-ezclassify-controller="marked-textarea">${source}</textarea>`;
    forms = new EzClassifyUI(asContext((await createContext()) as never), {
        root,
    });
    const host = root.querySelector<HTMLTextAreaElement>('#f')!;
    await vi.waitFor(() => expect(forms?.components.has(host)).toBe(true));
    const field = forms.components.get(host) as MarkedTextArea;
    await vi.waitFor(() =>
        expect(field.getSegments()[0]?.entryId).toBeTruthy(),
    );
    await wait();
    expect(host.value).toBe(source);
    expect(field.getSegments()[0].valid).toBe(false);
    const entry = field.getSegments()[0].entryId!;
    expect(forms.store.get(entry).valid).toBe(false);
    expect(host.checkValidity()).toBe(false);
    expect(forms.store.getWholeRollup('f').stale).toBe(true);
    const fix = openFieldTools(root)?.querySelector<HTMLButtonElement>(
        '.ez-validation-errors__fix',
    );
    expect(fix?.textContent).toContain('NOFORN/ORCON');
    fix!.click();
    await vi.waitFor(() => {
        expect(host.value).toBe('(SECRET//NOFORN/ORCON) Example.');
        expect(host.checkValidity()).toBe(true);
        expect(forms!.store.get(entry).valid).toBe(true);
        expect(forms!.store.getWholeRollup('f').stale).toBeUndefined();
        expect(ids(forms!.store.get(entry).assertions)).toEqual([
            'NF',
            'OC',
            'S',
        ]);
        expect(field.getSegments()[0].valid).toBe(true);
        expect(ids(field.getSegments()[0].assertions)).toEqual([
            'NF',
            'OC',
            'S',
        ]);
    });
});

it('does not correct midway through typing or a paste within a word', async () => {
    const field = await mountField('marking');
    await type(field, 'SECRT');
    expect(field.input().value).toBe('SECRT');
    await type(field, 'SE');
    edit(field.input(), 'SECRT', 'insertFromPaste', 'CRT');
    await wait();
    expect(field.input().value).toBe('SECRT');
    expect(field.stored()).toEqual([]);
});

describe.each(['marking', 'marked-input', 'marked-textarea'] as const)(
    'the stored marking entered again in %s',
    (kind) => {
        /** Commit the draft and let the stored value settle. */
        async function store(field: Field): Promise<void> {
            await key(field, 'Enter');
            await wait(120);
        }

        /** Open the stored marking for editing again, caret at its end. */
        async function reopen(field: Field): Promise<void> {
            if (kind === 'marking') {
                field.input().focus();
                press(field.input(), 'ArrowDown');
                await wait();
            } else {
                field.host.focus();
                textareaEditor(
                    field.host as HTMLTextAreaElement,
                ).setSelectionRange(0, 0);
                press(document.activeElement as HTMLElement, 'Enter', {
                    ctrlKey: true,
                });
                await wait(120);
            }
            expect(openSurface()).not.toBeNull();
            const input = field.input();
            input.setSelectionRange(input.value.length, input.value.length);
        }

        /** A field holding `SECRET//NOFORN` with the fixes that made it. */
        async function corrected(): Promise<{ field: Field; stored: string }> {
            const field = await mountField(kind);
            await type(field, 'noforn/secret');
            await store(field);
            expect(field.stored()).toEqual(['NF', 'S']);
            expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
            await reopen(field);
            return { field, stored: field.input().value };
        }

        /** What the host hears from here on: nothing when nothing is stored. */
        function hostEvents(field: Field): string[] {
            const heard: string[] = [];
            for (const type of ['input', 'change'])
                field.host.addEventListener(type, () => heard.push(type));
            return heard;
        }

        const reentries: [
            string,
            (
                input: HTMLInputElement | HTMLTextAreaElement,
                text: string,
            ) => void,
        ][] = [
            [
                'typed over a selection of all of it',
                (input, text) => {
                    input.setSelectionRange(0, input.value.length);
                    edit(input, text[0]!, 'insertText', text[0]!);
                    edit(input, text, 'insertText', text.at(-1)!);
                },
            ],
            [
                'pasted over a selection of all of it',
                (input, text) => {
                    input.setSelectionRange(0, input.value.length);
                    edit(input, text, 'insertFromPaste', text);
                },
            ],
            [
                // The order Chromium sent for an IME over a full selection
                // that committed the stored text: compositionstart with the
                // selection intact, two composing updates, compositionend.
                'composed over a selection of all of it',
                (input, text) => {
                    input.setSelectionRange(0, input.value.length);
                    input.dispatchEvent(
                        new CompositionEvent('compositionstart', {
                            bubbles: true,
                            data: text,
                        }),
                    );
                    for (let update = 0; update < 2; update++) {
                        input.dispatchEvent(
                            new InputEvent('beforeinput', {
                                bubbles: true,
                                cancelable: true,
                                inputType: 'insertCompositionText',
                                data: text,
                                isComposing: true,
                            }),
                        );
                        input.value = text;
                        input.setSelectionRange(text.length, text.length);
                        input.dispatchEvent(
                            new InputEvent('input', {
                                bubbles: true,
                                inputType: 'insertCompositionText',
                                data: text,
                                isComposing: true,
                            }),
                        );
                    }
                    input.dispatchEvent(
                        new CompositionEvent('compositionend', {
                            bubbles: true,
                            data: text,
                        }),
                    );
                },
            ],
            [
                'deleted and typed again',
                (input, text) => {
                    edit(input, '', 'deleteContentBackward');
                    edit(input, text, 'insertText', text.at(-1)!);
                },
            ],
        ];
        for (const [how, enter] of reentries) {
            it(`starts its fixes over and stores nothing when ${how}`, async () => {
                const { field, stored } = await corrected();
                enter(field.input(), stored);
                await wait();
                const heard = hostEvents(field);
                await store(field);

                expect(heard).toEqual([]);
                expect(field.stored()).toEqual(['NF', 'S']);
                expect(await markedFixes()).toEqual([]);
            });
        }

        const unchanged: [
            string,
            (
                input: HTMLInputElement | HTMLTextAreaElement,
                text: string,
            ) => void,
        ][] = [
            ['opened and left as it was', () => {}],
            [
                'typed into and deleted back',
                (input, text) => {
                    edit(input, `${text}X`, 'insertText', 'X');
                    edit(input, text, 'deleteContentBackward');
                },
            ],
            [
                'typed into and undone back',
                (input, text) => {
                    edit(input, `${text}X`, 'insertText', 'X');
                    edit(input, text, 'historyUndo');
                },
            ],
            [
                'typed over all of it and undone back',
                (input, text) => {
                    input.setSelectionRange(0, input.value.length);
                    edit(input, 'S', 'insertText', 'S');
                    edit(input, text, 'historyUndo');
                },
            ],
            [
                'given a composition that was canceled',
                (input, text) => {
                    input.dispatchEvent(
                        new CompositionEvent('compositionstart', {
                            bubbles: true,
                            data: '',
                        }),
                    );
                    input.value = `${text}x`;
                    input.dispatchEvent(
                        new InputEvent('input', {
                            bubbles: true,
                            inputType: 'insertCompositionText',
                            data: 'x',
                            isComposing: true,
                        }),
                    );
                    input.value = text;
                    input.dispatchEvent(
                        new InputEvent('input', {
                            bubbles: true,
                            inputType: 'deleteCompositionText',
                            isComposing: true,
                        }),
                    );
                    input.dispatchEvent(
                        new CompositionEvent('compositionend', {
                            bubbles: true,
                            data: '',
                        }),
                    );
                },
            ],
        ];
        for (const [how, change] of unchanged) {
            it(`keeps its fixes and stores nothing when ${how}`, async () => {
                const { field, stored } = await corrected();
                change(field.input(), stored);
                await wait();
                const heard = hostEvents(field);
                await store(field);

                expect(heard).toEqual([]);
                expect(field.stored()).toEqual(['NF', 'S']);
                expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
            });
        }

        it('starts its fixes over when a re-entry that was undone is redone', async () => {
            const { field, stored } = await corrected();
            const input = field.input();
            edit(input, `${stored}X`, 'insertText', 'X');
            input.setSelectionRange(0, input.value.length);
            edit(input, stored, 'insertFromPaste', stored);
            edit(input, `${stored}X`, 'historyUndo');
            edit(input, stored, 'historyRedo');
            await wait();
            await store(field);

            expect(field.stored()).toEqual(['NF', 'S']);
            expect(await markedFixes()).toEqual([]);
        });

        if (kind === 'marking') {
            it('keeps its fixes when Escape cancels a re-entry of the same text', async () => {
                const { field, stored } = await corrected();
                const input = field.input();
                input.setSelectionRange(0, input.value.length);
                edit(input, stored, 'insertFromPaste', stored);
                await wait();
                press(input, 'Escape');
                press(input, 'Escape');
                await leave(input);

                expect(field.stored()).toEqual(['NF', 'S']);
                expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
            });
        }

        it('says nothing was discarded on Escape after an edit that changed nothing', async () => {
            const { field, stored } = await corrected();
            edit(field.input(), `${stored}X`, 'insertText', 'X');
            edit(field.input(), stored, 'deleteContentBackward');
            await wait();
            const said = spoken();
            press(field.input(), 'Escape');
            press(field.input(), 'Escape');
            await wait(100);

            expect(said).not.toContain('Changes discarded');
        });

        if (kind !== 'marking') {
            it('keeps its fixes when a concept is added to it in the editor', async () => {
                const { field } = await corrected();
                await type(field, 'SECRET//NOFORN/ORCON');
                await store(field);

                expect(field.stored()).toEqual(['NF', 'OC', 'S']);
                expect(await markedFixes()).toEqual(NOFORN_SECRET_FIXES);
            });
        }
    },
);

describe('MarkingField: a value set from outside under an edit that changed nothing', () => {
    it('stays when the field is left', async () => {
        const field = await mountField('marking');
        await type(field, 'secret');
        await key(field, 'Enter');
        await wait(150);
        expect(field.stored()).toEqual(['S']);
        field.input().focus();
        const stored = field.input().value;
        edit(field.input(), `${stored}X`, 'insertText', 'X');
        edit(field.input(), stored, 'deleteContentBackward');
        await wait(100);
        const component = forms!.components.get(field.host) as unknown as {
            setValue(value: string): Promise<void>;
        };
        await component.setValue('UNCLASSIFIED');
        await wait(150);
        expect(field.input().value).toBe('UNCLASSIFIED');

        await leave(field.input());

        expect(field.stored()).toEqual(['U']);
    });
});

const ACTION_FAILED = 'That change could not be applied. Try again.';

/**
 * Every message the page's live regions speak from here on, one entry per
 * message written. Each is read from the node that carried it, not from the
 * region afterward: two messages written in one frame would otherwise both read
 * as the later one.
 */
function spoken(): string[] {
    const said: string[] = [];
    const inLiveRegion = (node: Node | null): boolean =>
        !!(node instanceof Element ? node : node?.parentElement)?.closest(
            '[aria-live]',
        );
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            if (!inLiveRegion(record.target)) continue;
            const written =
                record.type === 'characterData'
                    ? [record.target]
                    : [...record.addedNodes];
            for (const node of written) {
                const text = node.textContent?.trim();
                if (text) said.push(text);
            }
        }
    });
    observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
    });
    return said;
}

/** The composer note under the field, when it shows. */
function shownNote(): HTMLElement | null {
    return (
        [...document.querySelectorAll<HTMLElement>('.ez-composer-note')].find(
            (note) => !note.hidden && note.isConnected,
        ) ?? null
    );
}

/** Unhandled rejections from here on, until `stop` is called. */
function unhandled(): { reasons: unknown[]; stop(): void } {
    const reasons: unknown[] = [];
    const heard = (reason: unknown) => reasons.push(reason);
    process.on('unhandledRejection', heard);
    return { reasons, stop: () => process.off('unhandledRejection', heard) };
}

describe.each(KINDS)('a commit whose store fails in %s', (kind) => {
    it('stores nothing, keeps the draft open with the reason, and says so on every try', async () => {
        const field = await mountField(kind);
        await type(field, 'secret');
        await wait(100);
        runtime.down = true;
        const rejections = unhandled();
        const said = spoken();

        await key(field, 'Enter');
        await wait(150);
        await key(field, 'Enter');
        await wait(150);
        rejections.stop();

        expect(rejections.reasons).toEqual([]);
        expect(field.stored()).toEqual([]);
        expect(openSurface()).not.toBeNull();
        expect(field.input().value).toBe(
            kind === 'tags' ? 'secret' : field.input().value,
        );
        expect(field.input().value.toLowerCase()).toContain('secret');
        expect(shownNote()?.textContent).toBe(ACTION_FAILED);
        expect(
            field.input().getAttribute('aria-describedby')?.split(' '),
        ).toContain(shownNote()?.id);
        expect(said.filter((text) => text === ACTION_FAILED)).toHaveLength(2);

        runtime.down = false;
        await key(field, 'Enter');
        await wait(150);
        expect(field.stored()).toEqual(['S']);
        expect(shownNote()).toBeNull();
    });
});

describe.each(['tags', 'marking', 'marked-input'] as const)(
    'a pick that cannot be applied in %s',
    (kind) => {
        it('keeps the search and the draft, says so, and the note goes with the list', async () => {
            const field = await mountField(kind);
            await type(
                field,
                kind === 'tags' ? 'sec' : `${field.input().value}sec`,
            );
            await wait(100);
            const listed = rowLabels();
            const draft = field.input().value;
            runtime.down = true;
            rowFor('SECRET')!.click();
            await wait(150);

            expect(shownNote()?.textContent).toBe(ACTION_FAILED);
            expect(field.input().value).toBe(draft);
            expect(rowLabels()).toEqual(listed);

            runtime.down = false;
            if (kind !== 'tags') {
                // Back to the stored value, then leave: nothing is pending.
                press(field.input(), 'Escape');
                press(field.input(), 'Escape');
                await wait();
            } else typeText(field.input(), '');
            await leave(field.input(), 400);
            expect(field.stored()).toEqual([]);
            expect(shownNote()).toBeNull();
            expect(
                field.input()?.getAttribute('aria-describedby') ?? '',
            ).not.toMatch(/note/);
        });

        it('says nothing about a draft the user moved on to while it ran', async () => {
            const field = await mountField(kind);
            await type(
                field,
                kind === 'tags' ? 'sec' : `${field.input().value}sec`,
            );
            await wait(100);
            runtime.down = true;
            rowFor('SECRET')!.click();
            // The pick's runtime call is out and will fail; before it does,
            // the user types on.
            for (let i = 0; i < 20; i++) await Promise.resolve();
            runtime.down = false;
            typeText(field.input(), 'nofo');
            await wait(150);

            expect(shownNote()?.textContent ?? '').not.toContain(ACTION_FAILED);
        });
    },
);

describe('TagInput: a tag removed from a value it could not read in full', () => {
    it('says the removal did not happen when the value cannot be read again', async () => {
        root.innerHTML = `<label for="f">Marking</label><input id="f" data-ezclassify-controller="tags" value="SECRET//NOFORN zzz">`;
        forms = new EzClassifyUI(asContext((await createContext()) as never), {
            root,
        });
        await wait(200);
        const chip = () =>
            [...root.querySelectorAll<HTMLElement>('.proto-tag')].find((c) =>
                c.textContent?.includes('NOFORN'),
            );
        expect(chip()).toBeDefined();
        runtime.down = true;
        const said = spoken();
        chip()!.querySelector<HTMLButtonElement>('.proto-tag-remove')!.click();
        await wait(200);

        expect(chip()).toBeDefined();
        expect(shownNote()?.textContent).toContain(ACTION_FAILED);
        expect(said).toContain(ACTION_FAILED);
    });
});

it.each(['tags', 'marking', 'marked-input', 'marked-textarea'] as const)(
    '%s jumps categories without filtering or changing native or stored values',
    async (kind) => {
        const field = await mountField(kind);
        const native = field.host.value;
        const draft = field.input().value;
        const categories = [
            ...openSurface()!.querySelectorAll<HTMLElement>(
                '.ez-composer__group-label[data-category-id]',
            ),
        ].map((h) => h.dataset.categoryId);
        const count = rows().length;
        press(field.input(), 'ArrowDown', { altKey: true });
        expect(activeRow(field.input())?.dataset.categoryId).toBe(
            categories[1],
        );
        press(field.input(), 'ArrowUp', { altKey: true });
        expect(activeRow(field.input())?.dataset.categoryId).toBe(
            categories[0],
        );
        expect(rows()).toHaveLength(count);
        expect(field.input().value).toBe(draft);
        expect(field.host.value).toBe(native);
        expect(field.stored()).toEqual([]);
    },
);
