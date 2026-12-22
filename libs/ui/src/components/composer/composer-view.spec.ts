/**
 * The composer's surface: the pinned result row, corrections, the needed strip,
 * Escape's two stages, and the combobox/listbox accessibility contract. Mounted
 * on a plain input over the in-memory port, so what is asserted is the view,
 * not any one field.
 */
import { OPTION_HINT_CUE } from '../option-hint';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerController } from './composer-controller';
import { registerMarkingTools } from '../marking-tools';
import { createConceptDescriber } from '../concept-description';
import type { ConceptDescription } from '@ezclassify/types';
import {
    COMPOSER_DISMISSED,
    ComposerView,
    accessibleLabel,
    middleEllipsis,
    type ComposerDismissal,
    type ComposerViewOptions,
} from './composer-view';
import { CONCEPTS, FakePort, assertion } from './composer-port-mock';
import {
    activeRow,
    openSurface,
    press,
    resultState,
    resultValue,
    rowFor,
    rowLabels,
    rows,
    typeText,
    wait,
} from './composer-harness';

let root: HTMLDivElement;
let input: HTMLInputElement;
let port: FakePort;
let controller: ComposerController;
let view: ComposerView;

function mount(
    shape: 'whole' | 'additive' = 'whole',
    options: Partial<ComposerViewOptions> = {},
) {
    controller = new ComposerController({
        port,
        shape,
        announce: (t) => view?.announce(t),
    });
    view = new ComposerView({
        controller,
        input,
        anchor: root,
        label: () => accessibleLabel(input, 'Marking'),
        singleLine: true,
        ...options,
    });
    root.appendChild(view.announcer);
    root.appendChild(view.note);
}

async function longCategory(size = 280) {
    const suggestions = await port.suggestions();
    const categories = port.categories();
    port.categories = () => [
        ...categories,
        {
            id: 'last',
            label: 'Last',
            single: false,
            required: false,
        },
    ];
    port.suggestions = async () => [
        ...suggestions,
        ...Array.from({ length: size - 3 }, (_, index) => ({
            ...suggestions[2],
            label: `Item ${index}`,
            name: `Item ${index}`,
            views: { default: `Item ${index}` },
            conceptId: `item-${index}`,
        })),
        { ...suggestions[3], categoryId: 'last' },
    ];
}

async function type(text: string) {
    typeText(input, text);
    await wait();
    await controller.settle();
    await wait(10);
}

beforeEach(() => {
    port = new FakePort();
    root = document.createElement('div');
    root.innerHTML = '<label for="m">Document marking</label><input id="m" />';
    document.body.appendChild(root);
    input = root.querySelector('input')!;
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    view?.destroy();
    controller?.dispose();
    root.remove();
});

it('indents browse choices using the depth returned with each row', async () => {
    const original = await port.suggestions();
    port.suggestions = async () =>
        original.map((row) => ({
            ...row,
            depth:
                row.conceptId === 'NP'
                    ? 0
                    : row.conceptId === 'OB'
                      ? 1
                      : row.conceptId === 'OH'
                        ? 2
                        : undefined,
        }));
    mount();
    await controller.open();
    expect(
        rowFor('NOPOST')?.style.getPropertyValue('--ez-composer-indent'),
    ).toBe('');
    expect(
        rowFor('ORBIT')?.style.getPropertyValue('--ez-composer-indent'),
    ).toBe('0.25rem');
    expect(
        rowFor('ON HOLD')?.style.getPropertyValue('--ez-composer-indent'),
    ).toBe('0.5rem');
});

describe('the result row', () => {
    it('keeps the result, required categories and options inside one scrolling body', async () => {
        mount();
        input.focus();
        await type('SEALED');
        const surface = openSurface()!;
        const scroll = surface.querySelector('.ez-composer__scroll')!;
        expect(
            scroll.contains(surface.querySelector('.ez-composer__result')),
        ).toBe(true);
        expect(
            scroll.contains(surface.querySelector('.ez-composer__needs')),
        ).toBe(true);
        expect(scroll.contains(view.list)).toBe(true);
        expect(
            surface.querySelector(
                '.ez-composer__footer, .ez-composer__hint, kbd',
            ),
        ).toBeNull();
    });

    it('shows what a commit stores, with a change mark per fact', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        mount();
        input.focus();
        await type('SEALED nopost');
        expect(resultState()).toBe('ok');
        expect(resultValue()).toBe('SEALED//NOPOST');
        const marks = [
            ...openSurface()!.querySelectorAll('.ez-composer__change'),
        ].map((m) => m.textContent);
        expect(marks).toEqual(['+ NOPOST']);
    });

    it('marks a removed fact, struck through', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1]), assertion(CONCEPTS[2])],
            rendered: 'SEALED//NOPOST',
        };
        mount();
        input.focus();
        await type('SEALED');
        const removed = openSurface()!.querySelector(
            '.ez-composer__change--removed',
        );
        expect(removed?.textContent).toBe('− NOPOST');
    });

    it('flags an unread fragment in place and says it is not recognized', async () => {
        mount();
        input.focus();
        await type('SEALED qqq ');
        expect(resultState()).toBe('incomplete');
        const fragment = openSurface()!.querySelector('.ez-composer__fragment');
        expect(fragment?.textContent).toBe('qqq');
        expect(
            openSurface()!.querySelector('.ez-composer__result-rule')
                ?.textContent,
        ).toContain('“qqq” is not recognized');
    });

    it('marks the row as not current between a keystroke and its reading', async () => {
        mount();
        input.focus();
        await type('SEALED');
        const read = port.read.bind(port);
        let release: () => void = () => {};
        port.read = (text, base) =>
            new Promise((resolve) => {
                release = () => void read(text, base).then(resolve);
            });
        typeText(input, 'SEALED nopost');
        await wait();
        const row = openSurface()!.querySelector(
            '.ez-composer__result',
        ) as HTMLElement;
        expect(row.dataset.stale).toBe('true');
        expect(row.getAttribute('aria-busy')).toBe('true');
        release();
        await controller.settle();
        await wait(10);
        expect(row.dataset.stale).toBeUndefined();
        expect(resultValue()).toBe('SEALED//NOPOST');
    });

    it('says the text could not be checked, keeps the old result dimmed and is no longer busy', async () => {
        mount();
        input.focus();
        await type('SEALED');
        const read = port.read.bind(port);
        let down = true;
        port.read = async (text, base) => {
            if (down) throw new Error('network down');
            return read(text, base);
        };
        const spoken = vi.spyOn(view, 'announce');
        await type('SEALED nopost');
        const row = openSurface()!.querySelector(
            '.ez-composer__result',
        ) as HTMLElement;
        expect(view.note.hidden).toBe(false);
        expect(view.note.textContent).toBe(
            'This text could not be checked. The result shown may be out of date.',
        );
        expect(input.getAttribute('aria-describedby')).toContain(view.note.id);
        // The held result is still there, marked as not current, and nothing
        // is in flight, so the row must not stay busy.
        expect(resultValue()).toBe('SEALED');
        expect(row.dataset.stale).toBe('true');
        expect(row.getAttribute('aria-busy')).toBe('false');
        // The open list covers the note, so the result row says it too.
        expect(row.textContent).toContain('could not be checked');
        // Politely announced, once, with the words, however many keystrokes
        // fail after it. The words are checked as announced: the reading
        // summary that follows a pause in typing speaks in the same region.
        const couldNotCheck = () =>
            spoken.mock.calls.filter(([text]) =>
                /could not be checked/.test(text),
            );
        expect(couldNotCheck()).toEqual([
            [
                'This text could not be checked. The result shown may be out of date.',
            ],
        ]);
        await type('SEALED nopost x');
        await type('SEALED nopost xy');
        expect(couldNotCheck()).toHaveLength(1);
        expect(view.announcer.getAttribute('aria-live')).toBe('polite');
        down = false;
        await type('SEALED nopost ');
        expect(view.note.hidden).toBe(true);
        expect(input.getAttribute('aria-describedby')).toBeNull();
        expect(row.dataset.stale).toBeUndefined();
    });

    it('in an additive field, shows the marking already held with the unread text after it, not the fragment alone', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1]), assertion(CONCEPTS[2])],
            rendered: 'SEALED//NOPOST',
        };
        mount('additive');
        input.focus();
        await type('zz orbit');
        expect(resultState()).toBe('incomplete');
        expect(resultValue()).toBe('SEALED//NOPOST/ORBIT zz');
        const marks = [
            ...openSurface()!.querySelectorAll(
                '.ez-composer__result-value mark',
            ),
        ].map((m) => m.textContent);
        expect(marks).toEqual(['zz']);

        await type('zz zz');
        expect(resultValue()).toBe('SEALED//NOPOST zz zz');
        expect(input.value).toBe('zz zz');
        expect(port.stored).toHaveLength(0);
    });

    it('keeps the latest text when a partial tag preview fails or arrives late', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        const read = port.read.bind(port);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const waiting = vi.fn();
        port.read = async (text, base) => {
            const result = await read(text, base);
            if (result.renderedFacts && text === 'zz')
                throw new Error('unavailable');
            if (result.renderedFacts && text === 'xy') {
                waiting();
                await gate;
            }
            return result;
        };
        mount('additive');
        input.focus();
        await type('zz');
        expect(input.value).toBe('zz');
        expect(view.note.textContent).toContain('could not be checked');
        typeText(input, 'xy');
        await vi.waitFor(() => expect(waiting).toHaveBeenCalled());
        typeText(input, 'NOPOST');
        release();
        await controller.settle();
        await expect.poll(resultValue).toBe('SEALED//NOPOST');
        expect(input.value).toBe('NOPOST');
        expect(port.stored).toHaveLength(0);
    });

    it('treats the token being typed as in progress, not as a mistake', async () => {
        mount();
        input.focus();
        await type('SEALED nop');
        expect(resultState()).toBe('typing');
        expect(
            openSurface()!.querySelector('.ez-composer__fragment--typing')
                ?.textContent,
        ).toBe('nop');
        expect(
            openSurface()!.querySelector('.ez-composer__result-rule'),
        ).toBeNull();
    });

    it('commits when pressed, the same as Enter with no active row', async () => {
        mount();
        input.focus();
        await type('nopost sealed');
        (
            openSurface()!.querySelector('.ez-composer__result') as HTMLElement
        ).click();
        await wait(20);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(openSurface()).toBeNull();
    });
});

describe('the popover Done action', () => {
    const done = () =>
        openSurface()!.querySelector<HTMLButtonElement>(
            '.ez-composer__result button',
        )!;

    it.each(['whole', 'additive'] as const)(
        'commits the %s draft once even when a suggestion is active',
        async (shape) => {
            port.value = {
                assertions: [assertion(CONCEPTS[1])],
                rendered: 'SEALED',
            };
            mount(shape);
            input.focus();
            await type(shape === 'whole' ? 'sealed nopost' : 'nopost');
            press(input, 'ArrowDown');
            await wait();
            const action = done();
            expect(action?.textContent).toBe('Done');
            expect(action?.type).toBe('button');
            action.click();
            await controller.settle();
            await wait(20);
            expect(port.value.rendered).toBe('SEALED//NOPOST');
            expect(port.stored).toHaveLength(1);
            expect(openSurface()).toBeNull();
            expect(document.activeElement).toBe(input);
        },
    );

    it('preserves unread text and keyboard focus when Done cannot commit it', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        mount();
        input.focus();
        await type('SEALED qqq');
        const action = done();
        expect(action?.getAttribute('aria-disabled')).toBe('true');
        action.focus();
        action.click();
        await controller.settle();
        await wait(20);
        expect(port.value.rendered).toBe('SEALED');
        expect(port.stored).toHaveLength(0);
        expect(openSurface()).not.toBeNull();
        expect(input.value).toBe('SEALED qqq');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(action);
        expect(
            openSurface()!
                .querySelector('.ez-composer__result')
                ?.getAttribute('data-refused'),
        ).toBe('true');
    });

    it('commits when keyboard focus leaves Done for a control outside the helper', async () => {
        mount();
        input.focus();
        await type('SEALED nopost');
        done().focus();
        const outside = document.createElement('button');
        root.appendChild(outside);
        outside.focus();
        await controller.settle();
        await wait(20);
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(port.stored).toHaveLength(1);
        expect(openSurface()).toBeNull();
        expect(document.activeElement).toBe(outside);
    });

    it('commits the last keystroke when Done is pressed before its reading returns', async () => {
        mount();
        input.focus();
        await type('SEALED');
        typeText(input, 'sealed nopost');
        done().click();
        await controller.settle();
        await wait(20);
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(port.stored).toHaveLength(1);
    });
});

describe('corrections', () => {
    it('offers "did you mean" first and applies it to the draft', async () => {
        mount();
        input.focus();
        await type('sealde nopost ');
        const first = rows()[0];
        expect(first.dataset.kind).toBe('correction');
        expect(first.textContent).toContain('Use SEALED for “sealde”');
        first.click();
        await wait();
        await controller.settle();
        expect(input.value).toBe('SEALED nopost ');
        expect(resultValue()).toBe('SEALED//NOPOST');
    });

    function mountWithCorrection(gate?: Promise<void>) {
        const read = port.read.bind(port);
        port.read = async (text, base) => {
            const result = await read(text, base);
            if (text === 'SEALED') await gate;
            if (text !== 'SEALD') return result;
            return {
                ...result,
                errors: [
                    {
                        id: 'unmatched-token',
                        kind: 'unmatched-token',
                        message: 'Unknown.',
                        didYouMean: [{ categoryId: 'level', conceptId: 'S' }],
                    },
                ],
                proposedFixes: [
                    {
                        resolves: ['unmatched-token'],
                        message: 'Correct spelling.',
                        rendered: 'SEALED',
                        adds: [{ conceptId: 'S', categoryId: 'level' }],
                        keeps: [],
                        removes: [],
                    },
                ],
            };
        };
        mount('whole', { correctWholeMarking: true });
    }

    it('previews a typed correction without moving the caret or storing a stale result', async () => {
        mountWithCorrection();
        input.focus();
        const typeDraft = async (text: string, inputType = 'insertText') => {
            input.value = text;
            input.dispatchEvent(
                new InputEvent('input', { bubbles: true, inputType }),
            );
            await controller.settle();
        };
        await typeDraft('SEALD');
        expect(resultValue()).toBe('SEALED');
        expect(input.value).toBe('SEALD');
        expect(input.selectionStart).toBe(5);
        expect(controller.undoSpelling()).toBe(false);
        for (const edit of ['deleteContentBackward', 'deleteContentForward']) {
            await typeDraft('SEALDZZZ');
            expect(resultValue()).not.toBe('SEALED');
            expect(port.stored).toHaveLength(0);
            await typeDraft('SEALD', edit);
            expect(resultValue()).toBe('SEALED');
            expect(input.value).toBe('SEALD');
        }
        await controller.commit();
        expect(port.stored.map((r) => r.rendered)).toEqual(['SEALED']);
    });

    it('keeps a newer edit when a pasted spelling is still being checked', async () => {
        let resume!: () => void;
        const gate = new Promise<void>((resolve) => {
            resume = resolve;
        });
        mountWithCorrection(gate);
        input.focus();
        input.value = 'SEALD';
        input.dispatchEvent(
            new InputEvent('input', {
                bubbles: true,
                inputType: 'insertFromPaste',
            }),
        );
        await wait();
        typeText(input, 'NOPOST');
        resume();
        await controller.settle();
        expect(input.value).toBe('NOPOST');
        expect(controller.undoSpelling()).toBe(false);
        expect(port.stored).toHaveLength(0);
    });

    it('offers one proven spelling fix and applies it only on selection', async () => {
        port.fixedErrors = [
            {
                id: 'unmatched-token',
                kind: 'unmatched-token',
                message: 'Unrecognized fragment.',
                didYouMean: [{ categoryId: 'level', conceptId: 'S' }],
            },
        ];
        port.fixes = [
            {
                resolves: ['unmatched-token'],
                message: 'Correct the spelling.',
                rendered: 'SEALED//NOPOST',
                keeps: [{ conceptId: 'NP', categoryId: 'caveat' }],
                adds: [{ conceptId: 'S', categoryId: 'level' }],
                removes: [],
            },
        ];
        mount();
        input.focus();
        await type('SEALD//NOPOST');
        const edits = rows().filter((r) =>
            ['correction', 'fix'].includes(r.dataset.kind ?? ''),
        );
        expect(edits.map((r) => r.dataset.kind)).toEqual(['fix']);
        expect(port.commits).toHaveLength(0);
        edits[0].click();
        await wait();
        await controller.settle();
        expect(input.value).toBe('SEALED//NOPOST');
        expect(port.commits).toHaveLength(1);
        expect(port.stored[0].rendered).toBe('SEALED//NOPOST');
    });

    it('offers a proposed rule fix as a row', async () => {
        port.fixes = [
            {
                resolves: ['caveat-rule'],
                message: 'Remove ORBIT.',
                rendered: 'SEALED',
                keeps: [{ conceptId: 'S', categoryId: 'level' }],
                adds: [],
                removes: [{ conceptId: 'OB', categoryId: 'caveat' }],
            },
        ];
        mount();
        input.focus();
        await type('SEALED ORBIT');
        const fix = rows().find((r) => r.dataset.kind === 'fix');
        expect(fix?.textContent).toContain('Remove ORBIT');
    });

    it('says why a draft was not saved, under the field, after blur', async () => {
        mount();
        input.focus();
        await type('SEALED sealde');
        input.blur();
        await wait(200);
        expect(view.note.hidden).toBe(false);
        expect(view.note.textContent).toContain(
            '“sealde” is not recognized. Did you mean SEALED?',
        );
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(input.getAttribute('aria-describedby')).toContain(view.note.id);
        expect(input.value).toBe('SEALED sealde');
    });
});

describe('leaving right after typing', () => {
    it('commits the last keystroke as soon as focus leaves, not after a grace period', async () => {
        mount();
        input.focus();
        // Keystrokes land and focus leaves before any reading has come back.
        typeText(input, 'nopost');
        typeText(input, 'nopost sealed');
        input.blur();
        // Well inside the old 120ms grace period: the commit has to be under
        // way already, so a host reading the value on the same click (a Save
        // button, a route change) gets what was typed.
        await wait(10);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(openSurface()).toBeNull();
    });

    it('still waits for a press on the list, which blurs the input on some platforms', async () => {
        mount();
        input.focus();
        await type('SEALED');
        const surface = openSurface()!;
        surface.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        input.blur();
        await wait(20);
        // The press keeps the edit open; the input gets focus back.
        expect(openSurface()).not.toBeNull();
        expect(port.value.rendered).not.toBe('SEALED');
    });

    it('Done right after the last keystroke stores that keystroke', async () => {
        mount();
        input.focus();
        typeText(input, 'nopost');
        typeText(input, 'nopost sealed');
        (
            openSurface()!.querySelector('.ez-composer__result') as HTMLElement
        ).click();
        await wait(10);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED//NOPOST');
    });
});

describe('the needed strip', () => {
    it('names a required category the result lacks and scopes the list to it', async () => {
        mount();
        input.focus();
        await type('NOPOST ');
        const strip = openSurface()!.querySelector('.ez-composer__needs')!;
        expect(strip.hasAttribute('hidden')).toBe(false);
        const chip = strip.querySelector('button')!;
        expect(chip.textContent).toBe('Level');
        chip.click();
        await wait();
        const groups = [
            ...openSurface()!.querySelectorAll('.ez-composer__group-label'),
        ].map((g) => g.querySelector('.ez-composer__group-title')?.textContent);
        expect(groups).toEqual(['Level']);
        expect(
            openSurface()!
                .querySelector('.ez-composer__needs button')!
                .getAttribute('aria-pressed'),
        ).toBe('true');
    });

    it('is hidden once nothing is needed', async () => {
        mount();
        input.focus();
        await type('SEALED ');
        expect(
            openSurface()!
                .querySelector('.ez-composer__needs')!
                .hasAttribute('hidden'),
        ).toBe(true);
    });
});

describe('Escape', () => {
    it('first closes the list and keeps the draft; the second reverts it; the third passes through', async () => {
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        mount();
        input.focus();
        await type('SEALED NOPOST');
        const first = press(input, 'Escape');
        await wait();
        expect(first.defaultPrevented).toBe(true);
        expect(openSurface()).toBeNull();
        expect(input.value).toBe('SEALED NOPOST');
        const second = press(input, 'Escape');
        await wait();
        expect(second.defaultPrevented).toBe(true);
        expect(input.value).toBe('SEALED');
        const third = press(input, 'Escape');
        expect(third.defaultPrevented).toBe(false);
    });
});

describe('opening', () => {
    it('does not open on focus alone, only on a request', async () => {
        mount();
        input.focus();
        await wait();
        expect(openSurface()).toBeNull();
        press(input, 'ArrowDown');
        await wait();
        expect(openSurface()).not.toBeNull();
    });

    it('opens the list on Ctrl/Cmd+Enter, the shortcut the field hint names', async () => {
        mount();
        input.focus();
        await wait();
        for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
            const e = press(input, 'Enter', init);
            await wait();
            expect(e.defaultPrevented).toBe(true);
            expect(openSurface()).not.toBeNull();
            expect(input.getAttribute('aria-expanded')).toBe('true');
            view.close();
            await wait();
        }
    });

    it('browses by category for an empty query, with labels outside the arrow path', async () => {
        mount();
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        const list = openSurface()!.querySelector('[role="listbox"]')!;
        const groups = [...list.querySelectorAll('[role="group"]')];
        expect(groups.length).toBe(2);
        for (const group of groups) {
            const labelId = group.getAttribute('aria-labelledby')!;
            const label = document.getElementById(labelId)!;
            expect(label.getAttribute('role')).toBe('presentation');
            expect(label.getAttribute('role')).not.toBe('option');
        }
        // Arrowing lands only on options, never on a group label.
        press(input, 'ArrowDown');
        await wait();
        expect(activeRow(input)?.getAttribute('role')).toBe('option');
    });
});

describe('rows the rules gate and queries that match nothing', () => {
    it('shows a row a conflict rules out as unavailable, outside the arrow path', async () => {
        port.gatedRows = [
            {
                kind: 'concept' as const,
                conceptId: 'OB',
                categoryId: 'caveat',
                label: 'ORBIT',
                description: '',
                name: 'ORBIT',
                views: { default: 'ORBIT' },
                group: 'Caveat',
                selected: false,
                order: 0,
                gated: true,
            },
        ];
        mount();
        input.focus();
        await type('OR');
        await wait(20);
        const gated = openSurface()!.querySelector('.ez-composer__gated')!;
        expect(gated.hasAttribute('hidden')).toBe(false);
        expect(gated.textContent).toBe(
            'Not available with the current markingORBIT',
        );
        // Not an option: arrowing and Enter can never land on it.
        expect(gated.querySelector('[role="option"]')).toBeNull();
        expect(rowLabels()).not.toContain('ORBIT');
    });

    it('offers a row that would bring a requirement, with what it would also need as its description', async () => {
        Object.assign(port, {
            conceptMarks: (id: string) =>
                id === 'child'
                    ? {
                          views: { default: 'ALPHA' },
                          viewsMarking: '(Limited)',
                      }
                    : undefined,
        });
        const offered = port.suggestions.bind(port);
        port.suggestions = async (live) =>
            (await offered(live)).map((row) =>
                row.conceptId === 'OB'
                    ? {
                          ...row,
                          requires: [
                              { conceptId: 'child', display: 'ROOT-ALPHA' },
                          ],
                      }
                    : row,
            );
        mount();
        input.focus();
        await type('SEALED or');
        const row = rowFor('ORBIT')!;
        expect(row.getAttribute('role')).toBe('option');
        expect(row.hasAttribute('aria-disabled')).toBe(false);
        const note = row.querySelector('.ez-composer__also-needs')!;
        expect(note.textContent).toBe('Also needs (Limited) ROOT-ALPHA');
        // Read as the description, shown in the row's help on hover, and
        // marked by a cue on the label; the row adds no visible line.
        expect(note.hasAttribute('hidden')).toBe(true);
        expect(row.getAttribute('aria-describedby')?.split(' ')).toContain(
            note.id,
        );
        expect(row.title).toContain('Also needs (Limited) ROOT-ALPHA');
        expect(
            row
                .querySelector('.ez-composer__short')!
                .classList.contains(OPTION_HINT_CUE),
        ).toBe(true);
        // Choosing it is not blocked: the requirement is left to validation.
        expect(activeRow(input)).toBe(row);
        press(input, 'Enter');
        await controller.settle();
        await wait();
        expect(resultValue()).toBe('SEALED//ORBIT');
    });

    it('says a query matched nothing, outside the listbox', async () => {
        mount();
        input.focus();
        await type('SEALED qq');
        const status = openSurface()!.querySelector('.ez-composer__status')!;
        expect(status.hasAttribute('hidden')).toBe(false);
        expect(status.textContent).toBe('No matches for \u201cqq\u201d');
        expect(status.closest('[role="listbox"]')).toBeNull();
    });
});

describe('keys', () => {
    it('ignores keys mid-IME-composition', async () => {
        mount();
        input.focus();
        await type('SEALED nop');
        const before = activeRow(input)?.id;
        const e = press(input, 'Enter', { isComposing: true });
        const legacy = press(input, 'ArrowDown', { keyCode: 229 });
        await wait();
        expect(e.defaultPrevented).toBe(false);
        expect(legacy.defaultPrevented).toBe(false);
        expect(activeRow(input)?.id).toBe(before);
        expect(port.stored).toHaveLength(0);
    });

    it('PageDown and PageUp move the active row by a page', async () => {
        mount();
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        press(input, 'PageDown');
        await wait();
        const ids = rows().map((r) => r.id);
        expect(ids.indexOf(activeRow(input)!.id)).toBe(4);
        press(input, 'PageUp');
        await wait();
        expect(ids.indexOf(activeRow(input)!.id)).toBe(0);
    });
});

describe('accessibility contract', () => {
    it('is an editable combobox that controls a named, multiselectable listbox', async () => {
        mount();
        input.focus();
        await type('se');
        expect(input.getAttribute('role')).toBe('combobox');
        expect(input.getAttribute('aria-expanded')).toBe('true');
        expect(input.getAttribute('aria-autocomplete')).toBe('list');
        const listId = input.getAttribute('aria-controls')!;
        const list = document.getElementById(listId)!;
        expect(list.getAttribute('role')).toBe('listbox');
        expect(list.getAttribute('aria-multiselectable')).toBe('true');
        const labelledBy = list.getAttribute('aria-labelledby')!;
        expect(document.getElementById(labelledBy)?.textContent).toBe(
            'Document marking',
        );
    });

    it('conveys the active row by aria-activedescendant, and aria-selected only for what is in the marking', async () => {
        mount();
        input.focus();
        await type('SEALED nop');
        const active = activeRow(input)!;
        expect(active.textContent).toContain('NOPOST');
        expect(active.getAttribute('aria-selected')).toBe('false');
        expect(active.classList.contains('ez-composer__row--active')).toBe(
            true,
        );
        await type('SEALED NOPOST s');
        const sealed = rowFor('SEALED')!;
        expect(sealed.getAttribute('aria-selected')).toBe('true');
    });

    it('keeps check glyphs out of option names and renders no keyboard instructions', async () => {
        mount();
        input.focus();
        await type('SEALED NOPOST s');
        for (const row of rows()) {
            for (const glyph of row.querySelectorAll('.ez-composer__check')) {
                expect(glyph.getAttribute('aria-hidden')).toBe('true');
            }
            expect(row.textContent).not.toMatch(/Enter|Tab/);
        }
        expect(
            openSurface()!.querySelector(
                '.ez-composer__footer, .ez-composer__hint, kbd',
            ),
        ).toBeNull();
    });

    it('gives a row the same id for the same concept across renders', async () => {
        mount();
        input.focus();
        await type('se');
        const before = rowFor('SEALED')!.id;
        await type('sea');
        expect(rowFor('SEALED')!.id).toBe(before);
        expect(before).toMatch(/-c-level-S$/);
    });

    it('announces through one polite live region per field, including the commit', async () => {
        mount();
        expect(view.announcer.getAttribute('aria-live')).toBe('polite');
        input.focus();
        await type('nopost sealed');
        press(input, 'Enter');
        await wait(50);
        expect(view.announcer.textContent).toBe(
            'Marking set to SEALED//NOPOST',
        );
    });

    it('sets enterkeyhint to "enter" while a row is active and "done" otherwise', async () => {
        mount();
        input.focus();
        await type('SEALED nop');
        expect(input.getAttribute('enterkeyhint')).toBe('enter');
        press(input, 'Escape');
        await wait();
        expect(input.getAttribute('enterkeyhint')).toBe('done');
    });

    it.each([
        ['SEALED nop', 'SEALED//NOPOST'],
        ['SEALED NOPOST nop', 'SEALED'],
    ])(
        'accepts %s and then saves the resulting draft without an instruction strip',
        async (draft, saved) => {
            mount();
            input.focus();
            await type(draft);
            press(input, 'ArrowUp');
            press(input, 'ArrowDown');
            expect(
                openSurface()!.querySelector('.ez-composer__footer, kbd'),
            ).toBeNull();
            press(input, 'Enter');
            await controller.settle();
            await wait();
            expect(resultValue()).toBe(saved);
            expect(
                openSurface()!.querySelector('.ez-composer__footer, kbd'),
            ).toBeNull();
            press(input, 'Enter');
            await controller.settle();
            await wait();
            expect(port.value.rendered).toBe(saved);
            expect(openSurface()).toBeNull();
        },
    );

    it('names an input that has no name of its own from the field label', async () => {
        const bare = document.createElement('input');
        root.appendChild(bare);
        const c = new ComposerController({ port, shape: 'whole' });
        const v = new ComposerView({
            controller: c,
            input: bare,
            anchor: root,
            label: () => accessibleLabel(input, 'Marking'),
        });
        expect(bare.getAttribute('aria-labelledby')).toBe(input.labels![0].id);
        v.destroy();
        c.dispose();
    });
});

it('notifies the owner once when the picker dismisses, including when a draft remains', async () => {
    mount();
    const dismissals: boolean[] = [];
    view.surface.addEventListener(COMPOSER_DISMISSED, (event) => {
        expect(view.surface.hidden).toBe(true);
        expect(input.getAttribute('aria-expanded')).toBe('false');
        dismissals.push((event as CustomEvent<ComposerDismissal>).detail.clean);
    });

    await view.open('keyboard');
    view.close();
    view.close();
    expect(dismissals).toEqual([true]);

    await view.open('keyboard');
    await type('SEALED');
    press(input, 'Escape');
    expect(input.value).toBe('SEALED');
    expect(dismissals).toEqual([true, false]);
});

it('keeps the pointer-picked row at the same viewport offset after the list refreshes', async () => {
    port.value = {
        assertions: [assertion(CONCEPTS[1])],
        rendered: 'SEALED',
    };
    mount();
    input.focus();
    await view.open('keyboard');
    const picked = rowFor('ORBIT')!;
    const scroll = picked.closest<HTMLElement>('.ez-composer__scroll')!;
    scroll.scrollTop = 80;
    const bounds = HTMLElement.prototype.getBoundingClientRect;
    const layout = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
            if (this === scroll) return new DOMRect(0, 100, 300, 180);
            if (this.id === picked.id) {
                // A fresh reading laid out more text above the suggestions.
                const shift =
                    this.getAttribute('aria-selected') === 'true' ? 60 : 0;
                return new DOMRect(0, 230 + shift - scroll.scrollTop, 300, 32);
            }
            return bounds.call(this);
        });
    try {
        const before = picked.getBoundingClientRect().top;
        picked.dispatchEvent(
            new MouseEvent('click', { bubbles: true, detail: 1 }),
        );
        await vi.waitFor(() => {
            const replacement = rowFor('ORBIT')!;
            expect(replacement).not.toBe(picked);
            expect(replacement.getAttribute('aria-selected')).toBe('true');
            expect(replacement.getBoundingClientRect().top).toBe(before);
        });
        expect(scroll.scrollTop).toBe(140);
    } finally {
        layout.mockRestore();
    }
});

it('labels suggestion views without changing insertion text', async () => {
    const choice = CONCEPTS[1]!;
    const placeholder = CONCEPTS[3]!;
    Object.assign(port, {
        conceptMarks: (id: string) => ({
            views: { default: id === choice.id ? choice.label : '{value}' },
            marking: '(Private)',
            viewsMarking: '(Public)',
        }),
    });
    mount('whole');
    input.focus();
    await view.open('keyboard');
    await wait();
    expect(rowFor(`(Private) ${placeholder.label}`)).toBeDefined();
    const option = rowFor(`(Public) ${choice.label}`);
    expect(option).toBeDefined();
    option!.click();
    await controller.settle();
    await vi.waitFor(() => expect(input.value.trim()).toBe(choice.label));
});

it('gives an inactive hovered concept a native title and keeps active descriptions accessible but hidden', async () => {
    mount('whole', { describeConcept: (id) => `Meaning of ${id}` });
    input.focus();
    await view.open('keyboard');
    await wait();
    const candidates = rows().filter((row) => row.dataset.kind === 'concept');
    expect(candidates.length).toBeGreaterThan(1);
    const before = input.value;
    const index = controller.snapshot().activeIndex;
    candidates.at(-1)!.dispatchEvent(new Event('mouseenter'));
    expect(candidates.at(-1)!.title).toMatch(/^Meaning of /);
    expect(controller.snapshot().activeIndex).toBe(index);
    expect(input.value).toBe(before);
    expect(document.activeElement).toBe(input);
    press(input, 'ArrowDown');
    await wait();
    const active = activeRow(input)!;
    const definition = document.getElementById(
        active.getAttribute('aria-describedby')!,
    )!;
    expect(definition.hidden).toBe(true);
    expect(definition.textContent).toMatch(/^Meaning of /);
    expect(active.title).toMatch(/^Meaning of /);
    expect(document.querySelector('.ez-tooltip:not([hidden])')).toBeNull();
});

it('populates a first-hover native title when its remote description finishes without reentering', async () => {
    let resolve!: (description: ConceptDescription) => void;
    const pending = new Promise<ConceptDescription>((done) => {
        resolve = done;
    });
    const describeConcept = vi.fn(() => pending);
    const describer = createConceptDescriber({
        engine: () => ({ describeConcept }) as never,
        options: () => ({}),
    });
    mount('whole', { describeConcept: describer.resolve });
    input.focus();
    await view.open('keyboard');
    await wait();
    const row = rows()
        .filter((element) => element.dataset.kind === 'concept')
        .at(-1)!;
    const index = controller.snapshot().activeIndex;
    const query = input.value;
    row.dispatchEvent(new Event('mouseenter'));
    expect(row.title).not.toBe('Remote definition');
    const requests = describeConcept.mock.calls.length;
    resolve({ lines: ['Remote definition'] } as ConceptDescription);
    await wait(230);
    expect(row.title).toBe('Remote definition');
    expect(describeConcept.mock.calls.length).toBe(requests);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(query);
    expect(controller.snapshot().activeIndex).toBe(index);
});

it.each(['leave', 'close', 'replace', 'destroy'] as const)(
    'cancels pending native hover description on %s without writing a stale row',
    async (action) => {
        let resolve!: (description: ConceptDescription) => void;
        const pending = new Promise<ConceptDescription>((done) => {
            resolve = done;
        });
        const describer = createConceptDescriber({
            engine: () => ({ describeConcept: () => pending }) as never,
            options: () => ({}),
        });
        const describe = vi.fn(describer.resolve);
        mount('whole', { describeConcept: describe });
        input.focus();
        await view.open('keyboard');
        await wait();
        const row = rows()
            .filter((element) => element.dataset.kind === 'concept')
            .at(-1)!;
        row.dispatchEvent(new Event('mouseenter'));
        const before = row.title;
        if (action === 'leave') row.dispatchEvent(new Event('mouseleave'));
        else if (action === 'close') view.close();
        else if (action === 'replace') await type('SEALED');
        else view.destroy();
        const calls = describe.mock.calls.length;
        const outside = document.createElement('button');
        document.body.append(outside);
        outside.focus();
        resolve({ lines: ['Late remote definition'] } as ConceptDescription);
        await wait(230);
        expect(row.title).toBe(before);
        expect(describe.mock.calls.length).toBe(calls);
        expect(document.activeElement).toBe(outside);
        outside.remove();
    },
);

describe('the sheet bar', () => {
    const originalMatchMedia = window.matchMedia;
    const originalWidth = window.innerWidth;

    /** A phone: coarse pointer, narrower than the sheet breakpoint. */
    function asPhone() {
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
    }

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            value: originalWidth,
        });
    });

    const bar = () =>
        openSurface()?.querySelector<HTMLElement>('.ez-composer__sheet-bar');
    const button = (name: 'done' | 'cancel') =>
        openSurface()!.querySelector<HTMLButtonElement>(
            `.ez-composer__sheet-${name}`,
        )!;
    const sheetInput = () =>
        openSurface()!.querySelector<HTMLInputElement>(
            '.ez-composer__sheet-input',
        )!;

    async function openSheetAndType(text: string) {
        await view.open('api');
        typeText(sheetInput(), text);
        await wait();
        await controller.settle();
        await wait(10);
    }

    it('takes the current form font size when the sheet opens', async () => {
        asPhone();
        root.style.fontSize = '16px';
        mount();
        root.style.fontSize = '20px';

        await openSheetAndType('SEALED');

        expect(openSurface()?.style.fontSize).toBe('20px');
    });

    it('hands first sheet Escape to the ongoing editor before hiding, preserving the Escape ladder without a blur commit', async () => {
        asPhone();
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        const onBlurCommit = vi.fn(() => input.remove());
        const onEscapeIdle = vi.fn(() => false);
        mount('whole', { onBlurCommit, onEscapeIdle });
        await openSheetAndType('SEALED NOPOST');
        const surface = openSurface()!;
        const editor = sheetInput();
        expect(document.activeElement).toBe(editor);
        // Browsers blur a focused input when its ancestor is hidden; jsdom does not.
        Object.defineProperty(surface, 'hidden', {
            configurable: true,
            get: () => surface.hasAttribute('hidden'),
            set: (hidden: boolean) => {
                surface.toggleAttribute('hidden', hidden);
                if (hidden && surface.contains(document.activeElement))
                    (document.activeElement as HTMLElement).blur();
            },
        });
        expect(press(editor, 'Escape').defaultPrevented).toBe(true);
        await wait();
        await controller.settle();
        expect(openSurface()).toBeNull();
        expect(document.activeElement).toBe(input);
        expect(input.isConnected).toBe(true);
        expect(input.value).toBe('SEALED NOPOST');
        expect(controller.isDirty()).toBe(true);
        expect(port.value.rendered).toBe('SEALED');
        expect(onBlurCommit).not.toHaveBeenCalled();
        expect(onEscapeIdle).not.toHaveBeenCalled();
        expect(press(input, 'Escape').defaultPrevented).toBe(true);
        expect(input.value).toBe('SEALED');
        expect(document.activeElement).toBe(input);
        expect(controller.isDirty()).toBe(false);
        expect(press(input, 'Escape').defaultPrevented).toBe(false);
        expect(onEscapeIdle).toHaveBeenCalledOnce();
    });

    it('does not reclaim an outside focus owner when a sheet Escape is dispatched elsewhere', async () => {
        asPhone();
        mount();
        await view.open('api');
        const editor = sheetInput();
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();
        press(editor, 'Escape');
        await wait();
        await controller.settle();
        expect(document.activeElement).toBe(outside);
        outside.remove();
    });

    it.each(['done', 'enter', 'cancel'] as const)(
        'parks ended %s on the permanent visual field before inline teardown',
        async (action) => {
            asPhone();
            port.value = {
                assertions: [assertion(CONCEPTS[1])],
                rendered: 'SEALED',
            };
            const box = document.createElement('div');
            const temporary = document.createElement('span');
            temporary.appendChild(input);
            box.appendChild(temporary);
            root.appendChild(box);
            const onBlurCommit = vi.fn();
            const onEscapeIdle = vi.fn((fromSheet?: boolean) => {
                if (!fromSheet) input.focus();
                temporary.remove();
                view.destroy();
                return true;
            });
            mount('whole', {
                anchor: temporary,
                field: root,
                focusTarget: box,
                onBlurCommit,
                onEnterCommit: () => {
                    temporary.remove();
                    view.destroy();
                },
                onEscapeIdle,
            });
            await openSheetAndType('SEALED NOPOST');
            if (action === 'enter') press(sheetInput(), 'Enter');
            else button(action).click();
            await controller.settle();
            await wait(30);
            expect(temporary.isConnected).toBe(false);
            expect(document.activeElement).toBe(box);
            expect(box.isConnected).toBe(true);
            expect(box.tabIndex).toBe(-1);
            expect(port.value.rendered).toBe(
                action === 'cancel' ? 'SEALED' : 'SEALED//NOPOST',
            );
            expect(onBlurCommit).not.toHaveBeenCalled();
            if (action === 'cancel')
                expect(onEscapeIdle).toHaveBeenCalledWith(true);
            const outside = document.createElement('button');
            root.appendChild(outside);
            outside.focus();
            expect(box.hasAttribute('tabindex')).toBe(false);
        },
    );

    it.each(['done', 'cancel'] as const)(
        'does not report the ended %s field-box handoff as another blur commit',
        async (action) => {
            asPhone();
            port.value = {
                assertions: [assertion(CONCEPTS[1])],
                rendered: 'SEALED',
            };
            const onBlurCommit = vi.fn();
            const onEnterCommit = vi.fn();
            mount('whole', { onBlurCommit, onEnterCommit });
            await openSheetAndType('SEALED NOPOST');
            button(action).click();
            await controller.settle();
            await wait(30);
            expect(document.activeElement).toBe(root);
            expect(onBlurCommit).not.toHaveBeenCalled();
            expect(onEnterCommit).toHaveBeenCalledTimes(
                action === 'done' ? 1 : 0,
            );
            expect(port.value.rendered).toBe(
                action === 'cancel' ? 'SEALED' : 'SEALED//NOPOST',
            );
        },
    );

    it('keeps an outside owner when an ended sheet store finishes after focus has left', async () => {
        asPhone();
        const box = document.createElement('div');
        const temporary = document.createElement('span');
        temporary.appendChild(input);
        box.appendChild(temporary);
        root.appendChild(box);
        mount('whole', {
            anchor: temporary,
            field: root,
            focusTarget: box,
            onEnterCommit: () => {
                temporary.remove();
                view.destroy();
            },
        });
        await openSheetAndType('SEALED');
        const store = port.store.bind(port);
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
            release = resolve;
        });
        vi.spyOn(port, 'store').mockImplementation(async (...args) => {
            await pending;
            await store(...args);
        });
        button('done').click();
        const outside = document.createElement('button');
        root.appendChild(outside);
        outside.focus();
        release();
        await controller.settle();
        await wait(30);
        expect(document.activeElement).toBe(outside);
        expect(port.value.rendered).toBe('SEALED');
    });

    it('is not part of the desktop popover', async () => {
        mount();
        input.focus();
        press(input, 'ArrowDown');
        await wait();
        const surface = openSurface()!;
        expect(surface.dataset.surface).toBe('popover');
        expect(bar()?.closest('[hidden]')).not.toBeNull();
    });

    it('shows Cancel, the field name and Done on the sheet, as named buttons', async () => {
        asPhone();
        mount();
        await view.open('api');
        expect(openSurface()!.dataset.surface).toBe('sheet');
        expect(bar()!.closest('[hidden]')).toBeNull();
        const cancel = button('cancel');
        const done = button('done');
        const label = bar()!.querySelector<HTMLElement>(
            '.ez-composer__sheet-label',
        )!;
        expect([...bar()!.querySelectorAll('button')]).toEqual([cancel, done]);
        expect(label.textContent).toBe('Document marking');
        for (const b of [cancel, done] as HTMLButtonElement[]) {
            expect(b.tagName).toBe('BUTTON');
            expect(b.type).toBe('button');
        }
        expect(cancel.textContent).toBe('Cancel');
        expect(done.textContent).toBe('Done');
    });

    it('pairs the phone text boundary with its borrowed tools without committing or opening tools', async () => {
        asPhone();
        const tool = document.createElement('button');
        root.append(tool);
        const activated = vi.fn();
        tool.addEventListener('click', activated);
        mount('whole', { sheetTools: () => tool, textToolsEdges: () => true });
        await view.open('api');
        const editor = view.activeInput;
        typeText(editor, 'SEA');
        await wait();
        const committed = port.committed();
        editor.setSelectionRange(editor.value.length, editor.value.length);
        press(editor, 'ArrowRight');
        expect(document.activeElement).toBe(tool);
        await wait(180);
        expect(editor.value).toBe('SEA');
        expect(port.committed()).toEqual(committed);
        press(tool, 'ArrowLeft');
        expect(document.activeElement).toBe(editor);
        expect(editor.selectionStart).toBe(3);
        expect(activated).not.toHaveBeenCalled();
    });

    it('keeps the same field tool reachable on the phone and restores its exact position on close', async () => {
        asPhone();
        const tool = document.createElement('button');
        tool.textContent = 'Favorites';
        const after = document.createElement('span');
        root.append(tool, after);
        const action = vi.fn();
        tool.addEventListener('click', action);
        mount('whole', { sheetTools: () => tool });
        await view.open('api');
        expect(bar()!.contains(tool)).toBe(true);
        expect(root.contains(tool)).toBe(false);
        tool.click();
        expect(action).toHaveBeenCalledTimes(1);
        view.close();
        expect(tool.parentNode).toBe(root);
        expect(tool.nextSibling).toBe(after);
        await view.open('api');
        view.destroy();
        expect(tool.parentNode).toBe(root);
        expect(tool.nextSibling).toBe(after);
    });

    it.each(['ctrlKey', 'metaKey'] as const)(
        'opens tools from the portaled phone input with %s without committing',
        async (modifier) => {
            asPhone();
            const tool = document.createElement('button');
            tool.className = 'ez-status-mark--tools';
            const tab = document.createElement('button');
            document.body.append(tab);
            root.append(tool);
            const opened = vi.fn(() => {
                tool.focus();
                view.suspendForTools();
                tab.focus();
                return true;
            });
            registerMarkingTools(tool, { open: opened, close: vi.fn() });
            mount('whole', {
                sheetTools: () => tool,
                isFieldChrome: (node) =>
                    tool.contains(node) || tab.contains(node),
            });
            await openSheetAndType('SEALED');
            const event = new KeyboardEvent('keydown', {
                key: 'Enter',
                shiftKey: true,
                [modifier]: true,
                bubbles: true,
                cancelable: true,
            });
            sheetInput().dispatchEvent(event);
            await wait(180);
            expect(event.defaultPrevented).toBe(true);
            expect(opened).toHaveBeenCalledOnce();
            expect(document.activeElement).toBe(tab);
            expect(port.stored).toHaveLength(0);
            expect(openSurface()).toBeNull();
            tab.remove();
        },
    );

    it('restores a focused phone tool without committing its draft before the tab receives focus', async () => {
        asPhone();
        const tool = document.createElement('button');
        const tab = document.createElement('button');
        const outside = document.createElement('button');
        root.append(tool);
        document.body.append(tab, outside);
        const onBlurCommit = vi.fn();
        mount('whole', {
            sheetTools: () => tool,
            isFieldChrome: (node) => tool.contains(node) || tab.contains(node),
            onBlurCommit,
        });
        await openSheetAndType('SEALED');
        tool.focus();
        view.suspendForTools();
        tab.focus();
        await wait(180);
        expect(openSurface()).toBeNull();
        expect(tool.parentElement).toBe(root);
        expect(port.stored).toHaveLength(0);
        expect(onBlurCommit).not.toHaveBeenCalled();
        outside.focus();
        await wait(180);
        expect(port.value.rendered).toBe('SEALED');
        expect(port.stored).toHaveLength(1);
        expect(onBlurCommit).toHaveBeenCalledWith('stored');
        tab.remove();
        outside.remove();
    });

    it('does not resurrect a host tool removed while its sheet was open', async () => {
        asPhone();
        const tool = document.createElement('button');
        root.append(tool);
        mount('whole', { sheetTools: () => tool });
        await view.open('api');
        tool.remove();
        view.close();
        expect(tool.parentNode).toBeNull();
        expect(
            [...root.childNodes].some(
                (node) => node.nodeType === Node.COMMENT_NODE,
            ),
        ).toBe(false);
    });

    it('leaves the tool at home for a desktop popover', async () => {
        const tool = document.createElement('button');
        root.append(tool);
        mount('whole', { sheetTools: () => tool });
        await view.open('typing');
        expect(tool.parentNode).toBe(root);
    });

    it('Done commits the draft, the same as Enter with no active row, and closes', async () => {
        asPhone();
        mount();
        await openSheetAndType('nopost sealed');
        button('done').click();
        await wait(20);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(openSurface()).toBeNull();
    });

    it('Done on a draft that cannot be read keeps the sheet open and stores nothing', async () => {
        asPhone();
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        mount();
        await openSheetAndType('SEALED qqq');
        button('done').click();
        await wait(20);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED');
        expect(openSurface()).not.toBeNull();
        expect(sheetInput().getAttribute('aria-invalid')).toBe('true');
    });

    it('Done on a draft that cannot be stored answers visibly: Done is marked not ready, shakes, and the reason is marked', async () => {
        asPhone();
        mount();
        await openSheetAndType('SEALED qqq');
        // Not storable yet: Done says so, and stays pressable.
        expect(button('done').getAttribute('aria-disabled')).toBe('true');
        expect(button('done').disabled).toBe(false);
        button('done').click();
        await wait(20);
        await controller.settle();
        expect(openSurface()).not.toBeNull();
        expect(button('done').classList).toContain(
            'ez-composer__sheet-done--refused',
        );
        const result = openSurface()!.querySelector<HTMLElement>(
            '.ez-composer__result',
        )!;
        expect(result.dataset.refused).toBe('true');
        expect(
            result.querySelector('.ez-composer__result-rule')?.textContent,
        ).toContain('qqq');

        // A draft that reads is storable again.
        typeText(sheetInput(), 'SEALED');
        await wait();
        await controller.settle();
        await wait(10);
        expect(button('done').hasAttribute('aria-disabled')).toBe(false);
        expect(result.dataset.refused).toBeUndefined();
    });

    it('says when there is nothing more to add, instead of an empty list', async () => {
        asPhone();
        const all = port.suggestions.bind(port);
        port.suggestions = async () =>
            (await all()).filter((s) => s.categoryId === 'level');
        mount();
        await openSheetAndType('SEALED//');
        const status = openSurface()!.querySelector<HTMLElement>(
            '.ez-composer__status',
        )!;
        expect(status.hidden).toBe(false);
        expect(status.textContent).toBe('Nothing more to add here');
    });

    it('tells the field a commit closed the sheet, so it can leave focus off its text', async () => {
        asPhone();
        mount();
        view.destroy();
        const onEnterCommit = vi.fn();
        view = new ComposerView({
            controller,
            input,
            anchor: root,
            label: () => accessibleLabel(input, 'Marking'),
            singleLine: true,
            onEnterCommit,
        });
        await openSheetAndType('nopost sealed');
        button('done').click();
        await wait(40);
        await controller.settle();
        expect(onEnterCommit).toHaveBeenCalledWith('stored', true);
    });

    it('returns focus to the field box when Done or Cancel closes the sheet, not to its text input', async () => {
        asPhone();
        mount();
        for (const name of ['done', 'cancel'] as const) {
            await openSheetAndType('nopost sealed');
            button(name).click();
            await wait(40);
            await controller.settle();
            expect(openSurface()).toBeNull();
            expect(document.activeElement).toBe(root);
            // The box holds focus only until the next move.
            input.focus();
            expect(root.hasAttribute('tabindex')).toBe(false);
        }
    });

    it('leaves focus where the host put it when a canceled sheet ends the edit', async () => {
        asPhone();
        mount();
        view.destroy();
        const elsewhere = document.createElement('button');
        document.body.appendChild(elsewhere);
        view = new ComposerView({
            controller,
            input,
            anchor: root,
            label: () => accessibleLabel(input, 'Marking'),
            singleLine: true,
            onEscapeIdle: () => {
                elsewhere.focus();
                return true;
            },
        });
        await openSheetAndType('nopost sealed');
        button('cancel').click();
        await wait(40);
        expect(document.activeElement).toBe(elsewhere);
        expect(root.hasAttribute('tabindex')).toBe(false);
        elsewhere.remove();
    });

    it('browses a category in the phone sheet without changing the marking', async () => {
        asPhone();
        mount();
        await openSheetAndType('SEALED');
        press(sheetInput(), 'ArrowDown', { altKey: true });
        expect(activeRow(sheetInput())?.dataset.categoryId).toBe('level');
        press(sheetInput(), 'ArrowDown', { altKey: true });
        expect(document.activeElement).toBe(sheetInput());
        expect(activeRow(sheetInput())?.dataset.categoryId).toBe('caveat');
        expect(rowLabels()).toContain('SEALED');
        expect(rowLabels()).toContain('NOPOST');
        expect(sheetInput().value).toBe('SEALED');
        expect(port.stored).toHaveLength(0);
    });

    it('keeps the phone editor focused on return from a large category', async () => {
        asPhone();
        await longCategory();
        mount();
        await view.open('api');
        rows()
            .find((r) => r.dataset.kind === 'browse')!
            .click();
        await wait();
        expect(rowLabels()).toHaveLength(280);
        press(sheetInput(), 'Escape');
        expect(document.activeElement).toBe(sheetInput());
        expect(activeRow(sheetInput())?.dataset.kind).toBe('browse');
    });

    it('scrolls the outer area when jumping categories in a compact phone sheet', async () => {
        asPhone();
        const height = window.innerHeight;
        Object.defineProperty(window, 'innerHeight', {
            configurable: true,
            value: 330,
        });
        try {
            mount();
            await openSheetAndType('');
            const surface = openSurface()!;
            expect(surface.dataset.compact).toBe('true');
            const scroll = surface.querySelector<HTMLElement>(
                '.ez-composer__scroll',
            )!;
            const nextGroup = surface.querySelector<HTMLElement>(
                '.ez-composer__group-label[data-category-id="caveat"]',
            )!.parentElement!;
            vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({
                top: 100,
            } as DOMRect);
            vi.spyOn(nextGroup, 'getBoundingClientRect').mockReturnValue({
                top: 500,
            } as DOMRect);
            surface
                .querySelector<HTMLButtonElement>(
                    '.ez-composer__group-label[data-category-id="level"] button[aria-label="Next category"]',
                )!
                .click();
            expect(scroll.scrollTop).toBe(400);
            expect(view.list.scrollTop).toBe(0);
            expect(activeRow(sheetInput())?.dataset.categoryId).toBe('caveat');
            expect(document.activeElement).toBe(sheetInput());
            expect(rows()).toHaveLength(5);
            expect(port.stored).toHaveLength(0);
        } finally {
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                value: height,
            });
        }
    });

    it('with the keyboard up keeps only the bar and the input fixed; the whole result scrolls first in the list area', async () => {
        asPhone();
        const height = window.innerHeight;
        Object.defineProperty(window, 'innerHeight', {
            configurable: true,
            value: 330,
        });
        try {
            port.value = {
                assertions: [assertion(CONCEPTS[1])],
                rendered: 'SEALED',
            };
            mount();
            await openSheetAndType('UNRESTRICTED NOPOST');
            const surface = openSurface()!;
            expect(surface.dataset.compact).toBe('true');
            const pinned = [...surface.children]
                .filter((c) => !(c as HTMLElement).hidden)
                .map((c) => c.className)
                .filter((c) => !c.includes('footer'));
            expect(pinned).toEqual([
                'ez-composer__sheet-field',
                'ez-composer__scroll',
            ]);
            // The sheet is the band, whatever the content.
            expect(surface.style.height).toBe('326px');
            const scroll = surface.querySelector('.ez-composer__scroll')!;
            const order = [...scroll.children]
                .filter((c) => !(c as HTMLElement).hidden)
                .map((c) => c.className);
            expect(order[0]).toBe('ez-composer__result');
            expect(order.indexOf('ez-composer__list')).toBeGreaterThan(0);
            // The result block is whole: the full marking and its changes.
            const result = scroll.querySelector('.ez-composer__result')!;
            expect(
                result.querySelector('.ez-composer__result-value')!.textContent,
            ).toBe('UNRESTRICTED//NOPOST');
            expect(
                result.querySelector('.ez-composer__changes'),
            ).not.toBeNull();
        } finally {
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                value: height,
            });
        }
    });

    it('resizes the open sheet with the keyboard while keeping the draft and focus', async () => {
        asPhone();
        const viewport = Object.assign(new EventTarget(), {
            height: 800,
            width: 390,
            offsetTop: 0,
            offsetLeft: 0,
        });
        vi.stubGlobal('visualViewport', viewport);
        try {
            mount();
            await openSheetAndType('SEALED');
            const surface = openSurface()!;
            const editor = sheetInput();
            expect(surface.dataset.compact).toBeUndefined();

            viewport.height = 330;
            viewport.dispatchEvent(new Event('resize'));
            expect(surface.dataset.compact).toBe('true');
            expect(surface.style.height).toBe('326px');
            expect(document.activeElement).toBe(editor);
            expect(editor.value).toBe('SEALED');

            viewport.height = 800;
            viewport.dispatchEvent(new Event('resize'));
            expect(surface.dataset.compact).toBeUndefined();
            expect(
                surface.querySelector(
                    '.ez-composer__scroll > .ez-composer__result',
                ),
            ).not.toBeNull();
            expect(document.activeElement).toBe(editor);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('Cancel reverts the draft to the stored value and closes', async () => {
        asPhone();
        port.value = {
            assertions: [assertion(CONCEPTS[1])],
            rendered: 'SEALED',
        };
        mount();
        await openSheetAndType('SEALED NOPOST');
        button('cancel').click();
        // Past the blur commit delay: the blur that follows the close must
        // find nothing left to store.
        await wait(250);
        await controller.settle();
        expect(openSurface()).toBeNull();
        expect(port.value.rendered).toBe('SEALED');
        expect(input.value).toBe('SEALED');
        expect(controller.isDirty()).toBe(false);
    });

    it('Cancel hands off to the field once the draft is reverted, as an idle Escape does', async () => {
        asPhone();
        mount();
        view.destroy();
        const onEscapeIdle = vi.fn(() => {
            // A field that took an editor down refocuses its own input.
            input.focus();
            return true;
        });
        view = new ComposerView({
            controller,
            input,
            anchor: root,
            label: () => accessibleLabel(input, 'Marking'),
            singleLine: true,
            onEscapeIdle,
        });
        await openSheetAndType('SEALED NOPOST');
        button('cancel').click();
        expect(onEscapeIdle).toHaveBeenCalledTimes(1);
        expect(controller.isDirty()).toBe(false);
        // The edit was canceled: nothing keeps the keyboard up.
        expect(document.activeElement).not.toBe(input);
    });

    it('does not pull focus back to the field after a tap closes the sheet', async () => {
        asPhone();
        mount();
        await openSheetAndType('nopost sealed');
        const done = button('done');
        done.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        done.click();
        await wait(250);
        await controller.settle();
        expect(port.value.rendered).toBe('SEALED//NOPOST');
        expect(document.activeElement).not.toBe(input);
    });
});

describe('middleEllipsis', () => {
    const within = (n: number) => (text: string) => text.length <= n;
    const title = 'Paragraph 2: Document body with inline portion markings';

    it('leaves a title that fits alone', () => {
        expect(middleEllipsis(title, within(100))).toBe(title);
    });

    it('keeps the start through its colon and the last words', () => {
        expect(middleEllipsis(title, within(34))).toBe(
            'Paragraph 2: \u2026 portion markings',
        );
        expect(middleEllipsis(title, within(25))).toBe(
            'Paragraph 2: \u2026 markings',
        );
    });

    it('keeps at least the start', () => {
        expect(middleEllipsis(title, within(5))).toBe('Paragraph 2: \u2026');
    });
});

describe('category navigation', () => {
    const headings = () => [
        ...view.list.querySelectorAll<HTMLElement>(
            '.ez-composer__group-label[data-category-id]',
        ),
    ];
    const arrow = (index: number, direction: 'Previous' | 'Next') =>
        headings()[index].querySelector<HTMLButtonElement>(
            `button[aria-label="${direction} category"]`,
        )!;

    it('jumps past a long category in both directions without filtering or writing', async () => {
        await longCategory();
        mount();
        input.focus();
        await view.open('keyboard');
        expect(headings().map((h) => h.dataset.categoryId)).toEqual([
            'level',
            'caveat',
            'last',
        ]);
        expect(openSurface()!.querySelector('select')).toBeNull();
        press(input, 'ArrowDown', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        press(input, 'ArrowDown', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('last');
        press(input, 'ArrowDown', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('last');
        press(input, 'ArrowUp', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        press(input, 'ArrowUp', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('level');
        expect(rows()).toHaveLength(4);
        expect(rows()[2].textContent).toContain('Browse Caveat (280)');
        expect(controller.snapshot().scope).toBeNull();
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('');
        expect(port.stored).toHaveLength(0);
    });

    it('opens a large category with Enter and returns focus to Browse with Escape', async () => {
        await longCategory();
        mount();
        input.focus();
        await view.open('keyboard');
        press(input, 'ArrowDown', { altKey: true });
        expect(activeRow(input)?.dataset.kind).toBe('browse');
        press(input, 'Enter');
        await wait();
        expect(rowLabels()).toHaveLength(280);
        expect(input.getAttribute('aria-keyshortcuts')).toContain('Escape');
        press(input, 'ArrowDown');
        expect(activeRow(input)).toBe(rowFor('NOPOST'));
        press(input, 'Escape');
        expect(activeRow(input)?.dataset.kind).toBe('browse');
        expect(document.activeElement).toBe(input);
        expect(rows()).toHaveLength(4);
        expect(port.stored).toHaveLength(0);
    });

    it('keeps a selected value beside Browse and lets a pointer return to it', async () => {
        await longCategory(13);
        port.value = {
            rendered: 'SEALED//NOPOST',
            assertions: [assertion(CONCEPTS[1]), assertion(CONCEPTS[2])],
        };
        mount();
        input.focus();
        await view.open('keyboard');
        expect(rowFor('NOPOST')?.getAttribute('aria-selected')).toBe('true');
        const browse = rows().find((r) => r.dataset.kind === 'browse')!;
        expect(browse.textContent).toContain('Browse Caveat (13)');
        browse.click();
        await wait();
        expect(rowLabels()).toHaveLength(13);
        view.list
            .querySelector<HTMLButtonElement>('.ez-composer__show-all')!
            .click();
        expect(activeRow(input)?.dataset.kind).toBe('browse');
        rowFor('NOPOST')!.click();
        await wait();
        expect(controller.draftText).toBe('SEALED');
        expect(port.stored).toHaveLength(0);
    });

    it.each([
        ['ArrowUp', 'level'],
        ['ArrowDown', 'last'],
    ])(
        'uses the nearest category on %s when a filled category drops out',
        async (key, destination) => {
            await longCategory(13);
            const categories = port.categories();
            port.categories = () =>
                categories.map((c) => ({ ...c, single: c.id === 'caveat' }));
            mount();
            input.focus();
            await type('NOPOST//');
            controller.scopeTo('caveat');
            press(input, key, { altKey: true });
            expect(activeRow(input)?.dataset.categoryId).toBe(destination);
            expect(input.value).toBe('NOPOST//');
        },
    );

    it('keeps a way back to all categories during a scoped search', async () => {
        await longCategory(13);
        mount();
        input.focus();
        await view.open('keyboard');
        rows()
            .find((r) => r.dataset.kind === 'browse')!
            .click();
        await wait();
        await type('SEALED//NOP');
        expect(activeRow(input)).toBe(rowFor('NOPOST'));
        const back = openSurface()!.querySelector<HTMLButtonElement>(
            '.ez-composer__needs button',
        )!;
        expect(back.textContent).toBe('Show all');
        back.click();
        expect(controller.snapshot().scope).toBeNull();
        expect(controller.draftText).toBe('SEALED//NOP');
        expect(port.stored).toHaveLength(0);
    });

    it('finds a choice in a collapsed category by typing in the overview', async () => {
        await longCategory();
        mount();
        input.focus();
        await view.open('keyboard');
        await type('NOP');
        expect(activeRow(input)).toBe(rowFor('NOPOST'));
        press(input, 'Enter');
        await wait();
        expect(controller.draftText).toBe('NOPOST');
        expect(port.stored).toHaveLength(0);
    });

    it('shows all twelve choices of a small category', async () => {
        await longCategory(12);
        mount();
        await controller.open();
        expect(rowLabels()).toHaveLength(15);
    });

    it('puts previous/next buttons on each heading and scrolls to the natural group start', async () => {
        mount();
        input.focus();
        await view.open('keyboard');
        expect(arrow(0, 'Previous').disabled).toBe(true);
        expect(arrow(1, 'Next').disabled).toBe(true);
        const scroll = openSurface()!.querySelector<HTMLElement>(
            '.ez-composer__scroll',
        )!;
        vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({
            top: 100,
        } as DOMRect);
        vi.spyOn(
            headings()[1].parentElement!,
            'getBoundingClientRect',
        ).mockReturnValue({ top: 400 } as DOMRect);
        arrow(0, 'Next').dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
        );
        arrow(0, 'Next').click();
        expect(scroll.scrollTop).toBe(300);
        expect(view.list.scrollTop).toBe(0);
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        arrow(1, 'Previous').click();
        expect(activeRow(input)?.dataset.categoryId).toBe('level');
        expect(rows()).toHaveLength(5);
        expect(document.activeElement).toBe(input);
        expect(port.stored).toHaveLength(0);
    });

    it('leaves a scoped Needs choice for the full browse list without changing the draft', async () => {
        mount();
        input.focus();
        await type('SEA');
        controller.scopeTo('level');
        press(input, 'ArrowDown', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        expect(controller.snapshot().scope).toBeNull();
        expect(input.value).toBe('SEA');
        expect(port.stored).toHaveLength(0);
        press(input, 'ArrowUp', { altKey: true });
        rowFor('SEALED')!.click();
        await controller.settle();
        expect(controller.draftText).toBe('SEALED');
    });

    it('jumps with a scoped Needs heading arrow and restores the full list', async () => {
        mount();
        input.focus();
        await type('SEA');
        controller.scopeTo('level');
        expect(arrow(0, 'Next').disabled).toBe(false);
        arrow(0, 'Next').click();
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        expect(controller.snapshot().scope).toBeNull();
        expect(rows()).toHaveLength(5);
        expect(input.value).toBe('SEA');
        expect(document.activeElement).toBe(input);
        expect(port.stored).toHaveLength(0);
    });

    it('disables both arrows when only one category is available', async () => {
        const suggestions = await port.suggestions();
        port.suggestions = async () =>
            suggestions.filter((s) => s.categoryId === 'level');
        mount();
        input.focus();
        await view.open('keyboard');
        expect(headings()).toHaveLength(1);
        expect(arrow(0, 'Previous').disabled).toBe(true);
        expect(arrow(0, 'Next').disabled).toBe(true);
        press(input, 'ArrowDown', { altKey: true });
        press(input, 'ArrowUp', { altKey: true });
        expect(activeRow(input)?.dataset.categoryId).toBe('level');
        expect(port.stored).toHaveLength(0);
    });

    it('updates scoped heading arrows when a live reading offers another category', async () => {
        const suggestions = await port.suggestions();
        port.suggestions = async (live) =>
            live?.length
                ? suggestions
                : suggestions.filter((row) => row.categoryId === 'level');
        mount();
        input.focus();
        await view.open('keyboard');
        controller.scopeTo('level');
        expect(arrow(0, 'Next').disabled).toBe(true);
        const reading = controller.input('SEALED', 6);
        controller.scopeTo('level');
        await reading;
        await controller.settle();
        expect(arrow(0, 'Next').disabled).toBe(false);
        arrow(0, 'Next').click();
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        expect(input.value).toBe('SEALED');
        expect(port.stored).toHaveLength(0);
    });

    it('does not add an empty Needs strip when browsing a complete marking', async () => {
        mount();
        await type('SEALED ');
        controller.scopeTo('caveat');
        expect(
            openSurface()!
                .querySelector('.ez-composer__needs')
                ?.hasAttribute('hidden'),
        ).toBe(true);
        expect(port.stored).toHaveLength(0);
    });

    it.each([
        ['MacIntel', 'Option'],
        ['Win32', 'Alt'],
        ['Linux x86_64', 'Alt'],
    ])('labels category shortcuts for %s', async (platform, modifier) => {
        const platformGetter = vi
            .spyOn(navigator, 'platform', 'get')
            .mockReturnValue(platform);
        try {
            mount();
            input.focus();
            await view.open('keyboard');
            expect(
                openSurface()!.querySelector('.ez-composer__footer, kbd'),
            ).toBeNull();
            expect(arrow(0, 'Next').title).toBe(
                `Next category (${modifier}+↓)`,
            );
            expect(arrow(1, 'Previous').title).toBe(
                `Previous category (${modifier}+↑)`,
            );
            // The field announces the shortcuts; the listbox keeps only
            // groups and options in the accessibility tree.
            expect(input.getAttribute('aria-keyshortcuts')).toBe(
                'Alt+ArrowUp Alt+ArrowDown',
            );
            const list = openSurface()!.querySelector('[role="listbox"]')!;
            for (const button of list.querySelectorAll('button')) {
                expect(button.closest('[aria-hidden="true"]')).not.toBeNull();
            }
            press(input, 'ArrowDown', { altKey: true });
            expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
            expect(document.activeElement).toBe(input);
            expect(port.stored).toHaveLength(0);
        } finally {
            platformGetter.mockRestore();
        }
    });

    it('navigates categories with identical labels by their IDs', async () => {
        const original = port.categories.bind(port);
        port.categories = () =>
            original().map((c) => ({ ...c, label: 'Shared label' }));
        mount();
        input.focus();
        await view.open('keyboard');
        arrow(0, 'Next').click();
        expect(activeRow(input)?.dataset.categoryId).toBe('caveat');
        arrow(1, 'Previous').click();
        expect(activeRow(input)?.dataset.categoryId).toBe('level');
    });
});

describe('the UI font', () => {
    /**
     * A field shaped like MarkedTextArea's: a text layer that mirrors a
     * monospace control, with the field's root container mounted beside it in a
     * page whose font is Georgia. jsdom does not inherit fonts, so the root is
     * given the family a browser would inherit from the page, and the layer the
     * face it mirrors.
     */
    function monospaceField(rootCss = ''): {
        layer: HTMLElement;
        field: HTMLElement;
    } {
        const style = document.createElement('style');
        style.textContent = `
            .page [data-ezclassify] { font-family: Georgia, serif; ${rootCss} }
            .page input { font: 13px "SF Mono", monospace; }
        `;
        root.appendChild(style);
        root.classList.add('page');
        const layer = document.createElement('div');
        layer.style.font = getComputedStyle(input).font;
        layer.appendChild(input);
        const field = document.createElement('div');
        field.setAttribute('data-ezclassify', '');
        root.append(layer, field);
        return { layer, field };
    }

    function mountIn({
        layer,
        field,
    }: {
        layer: HTMLElement;
        field: HTMLElement;
    }) {
        controller = new ComposerController({
            port,
            shape: 'whole',
            announce: (t) => view?.announce(t),
        });
        view = new ComposerView({
            controller,
            input,
            anchor: layer,
            field,
            label: () => accessibleLabel(input, 'Marking'),
            singleLine: true,
        });
    }

    it("takes the page font around the field, not the field control's monospace", async () => {
        const shape = monospaceField();
        mountIn(shape);
        input.focus();
        await view.open('keyboard');
        const surface = openSurface()!;
        expect(surface.parentElement).toBe(document.body);
        expect(getComputedStyle(surface).fontFamily).toBe('Georgia, serif');
        // The field's own text keeps the control's face.
        expect(getComputedStyle(shape.layer).fontFamily).toBe(
            getComputedStyle(input).fontFamily,
        );
    });

    it('takes the updated host family when the picker opens', async () => {
        const shape = monospaceField();
        mountIn(shape);
        shape.field.style.fontFamily = 'Inter, sans-serif';
        input.focus();
        await view.open('keyboard');
        expect(getComputedStyle(openSurface()!).fontFamily).toBe(
            'Inter, sans-serif',
        );
    });
});

describe('the browse list of a field across scopes', () => {
    it("names each category's scope in its group heading and accessible name", async () => {
        port.categories = () => [
            {
                id: 'level',
                label: 'Level',
                single: true,
                required: true,
                scope: 'Label Line',
            },
            {
                id: 'caveat',
                label: 'Caveat',
                single: false,
                required: false,
                scope: 'Origin Block',
            },
        ];
        mount();
        input.focus();
        await view.open('keyboard');
        await wait();
        const groups = [
            ...openSurface()!.querySelectorAll<HTMLElement>(
                '.ez-composer__group',
            ),
        ];
        expect(
            groups.map((g) =>
                (g.getAttribute('aria-labelledby') ?? '')
                    .split(' ')
                    .map((id) => document.getElementById(id)?.textContent),
            ),
        ).toEqual([
            ['Label Line', 'Level'],
            ['Origin Block', 'Caveat'],
        ]);
    });

    it('names no scope for a field of one', async () => {
        mount();
        input.focus();
        await view.open('keyboard');
        await wait();
        expect(
            openSurface()!.querySelector('.ez-composer__group-scope'),
        ).toBeNull();
        expect(
            openSurface()!.querySelectorAll('.ez-composer__group').length,
        ).toBeGreaterThan(0);
    });
});

describe('focus in portaled field chrome', () => {
    async function mountWithChrome() {
        const chrome = document.createElement('div');
        const trigger = document.createElement('button');
        const favorite = document.createElement('button');
        chrome.append(trigger, favorite);
        document.body.append(chrome);
        controller = new ComposerController({
            port,
            shape: 'whole',
            announce: () => {},
        });
        view = new ComposerView({
            controller,
            input,
            anchor: root,
            label: () => accessibleLabel(input, 'Marking'),
            isFieldChrome: (node) => chrome.contains(node),
        });
        input.focus();
        await type('SEALED');
        return { chrome, trigger, favorite };
    }

    it('holds the edit through a long keyboard pause on Favorites, then commits when focus leaves', async () => {
        const { chrome, trigger, favorite } = await mountWithChrome();
        const blur = vi.spyOn(controller, 'blur');
        trigger.focus();
        await wait(180);
        favorite.focus();
        await wait(180);
        expect(blur).not.toHaveBeenCalled();
        expect(controller.isOpen).toBe(true);
        const outside = document.createElement('button');
        document.body.append(outside);
        outside.focus();
        await wait();
        expect(blur).toHaveBeenCalledTimes(1);
        outside.remove();
        chrome.remove();
    });

    it('does not treat a pointer press on a portaled favorite as leaving the editor', async () => {
        const { chrome, favorite } = await mountWithChrome();
        const blur = vi.spyOn(controller, 'blur');
        favorite.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        await wait(180);
        expect(document.activeElement).toBe(input);
        expect(blur).not.toHaveBeenCalled();
        expect(controller.isOpen).toBe(true);
        chrome.remove();
    });
});
