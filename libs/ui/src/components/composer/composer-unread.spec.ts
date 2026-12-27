/**
 * A field states what its author typed or picked and nothing else. These drive
 * a real field over a scheme that lacks some of the words typed, through every
 * way of finishing or leaving the draft.
 */
import { asContext } from '../../../test-fixtures/as-context';
import { REDUCED_VOCABULARY_SCHEME } from '../../../test-fixtures/reduced-vocabulary-scheme';
import { whenReady } from '../../../test-fixtures/when-ready';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import { connectDemoContext } from '../../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../../ezclassify-ui';
import {
    activeRow,
    leave,
    press,
    openSurface,
    rowFor,
    rows,
    typeText,
    wait,
} from './composer-harness';

let root: HTMLDivElement;
let forms: EzClassifyUI | null = null;
let context: EzClassifyClient;

beforeEach(async () => {
    root = document.createElement('div');
    document.body.appendChild(root);
    Element.prototype.scrollIntoView = vi.fn();
    context = await connectDemoContext({
        draft: { scheme: REDUCED_VOCABULARY_SCHEME },
    });
});

afterEach(() => {
    forms?.destroy();
    forms = null;
    root.remove();
    document.body.innerHTML = '';
});

type Kind = 'marking' | 'tags' | 'marked-input' | 'marked-textarea';
const KINDS: Kind[] = ['marking', 'tags', 'marked-input', 'marked-textarea'];

async function mount(kind: Kind) {
    const tag = kind === 'marked-textarea' ? 'textarea' : 'input';
    root.innerHTML = `<label for="f">Marking</label><${tag} id="f" data-ezclassify-controller="${kind}"></${tag}>`;
    forms = new EzClassifyUI(asContext(context as never), { root });
    await whenReady(forms);
    const input = () =>
        root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            {
                'marking': '.marking-field-host',
                'tags': '.tag-input-filter',
                'marked-input': '.inline-editor-input',
                'marked-textarea': '.inline-editor-input',
            }[kind],
        )!;
    if (kind === 'marking' || kind === 'tags') {
        input().focus();
        press(input(), 'ArrowDown');
    } else {
        document.getElementById('f')!.focus();
        press(document.activeElement as HTMLElement, 'Enter', {
            ctrlKey: true,
        });
        await wait(120);
    }
    await wait();
    return {
        input,
        stored: () => facts(forms!.store.get('f').assertions),
        valid: () => forms!.store.get('f').valid,
    };
}

const facts = (
    list: readonly { categoryId: string; conceptId: string; source?: string }[],
) => list.map((a) => `${a.categoryId}:${a.conceptId}`).sort();

/** What the engine says a text states. */
const states = async (text: string) =>
    text.trim() ? facts((await context.scheme.process(text)).assertions) : [];

async function type(
    input: HTMLInputElement | HTMLTextAreaElement,
    text: string,
) {
    typeText(input, text);
    await wait();
}

it.each(KINDS)(
    'keeps an unread part under its program as typed when Tab leaves %s',
    async (kind) => {
        const field = await mount(kind);
        await type(field.input(), 'SEALED//KX-R');
        expect(activeRow(field.input())).toBeNull();
        expect(press(field.input(), 'Tab').defaultPrevented).toBe(false);
        const input = field.input();
        await leave(input);
        expect(input.value).toBe('SEALED//KX-R');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(field.stored()).not.toContain('owner:RVN');
    },
);

describe('Tab finishes a token', () => {
    it.each([
        // The one choice it begins, where it was typed.
        ['SEALED//NOP', 'SEALED//NOPOST'],
        ['SEALED//TW-AL', 'SEALED//TW-ALDER'],
        ['//RV', '//RVN'],
        // One word in two categories: the place says which.
        ['SEALED//SHARE TO QRA, RV', 'SEALED//SHARE TO RVN, QRA'],
        // Begins two choices.
        ['SEALED//NO', null],
        // Begins one choice, of another place in the marking.
        ['SEALED//KX-R', null],
        ['SEALED//KX-NOP', null],
        ['SEALED//KX-AL', null],
        ['SEALED//R', null],
        ['SEALED R', null],
        ['SEALED//KX/R', null],
        ['//QRA SEALED//KX/R', null],
        // Follows text that is itself unread.
        ['SEALED//KX-ZZ//NOP', null],
        // Would replace what is stated.
        ['SEALED OP', null],
        // A word inside a name is not its beginning.
        ['SEALED//POSTING', null],
    ])('%s -> %s', async (typed, finished) => {
        const field = await mount('marking');
        await type(field.input(), typed);
        const taken = press(field.input(), 'Tab').defaultPrevented;
        await wait();
        expect(taken).toBe(finished !== null);
        expect(field.input().value).toBe(finished ?? typed);
    });
});

describe('a misspelled word', () => {
    it.each([
        ['SEALED//ORBTI', 'SEALED//ORBIT'],
        ['SEALED ORBTI', 'SEALED//ORBIT'],
        ['SEALED//ORBITNOPOST', 'SEALED//NOPOST/ORBIT'],
        // Typed as a part of a program this scheme has no such part of.
        ['SEALED//KX-ORBTI', null],
        // A word of its own, which a spelling would drop.
        ['SEALED-R', null],
        ['ORBTI//SEALED', null],
        ['SEALDE//ORBIT', 'SEALED//ORBIT'],
        ['SEALED//KX/ORBTI', null],
        ['SEALED//KX-ORBITNOPOST', null],
    ])('%s -> %s on leaving the field', async (typed, corrected) => {
        const field = await mount('marking');
        await type(field.input(), typed);
        await leave(field.input());
        expect(field.input().value).toBe(corrected ?? typed);
        expect(field.stored().includes('handling:ORBIT')).toBe(
            corrected !== null,
        );
    });
});

it('refuses a pick that would turn unread text into a value', async () => {
    const field = await mount('marking');
    const input = field.input();
    await type(input, 'SEALED//KX-RVN//NOP');
    rowFor('NOPOST')!.click();
    await wait();
    const text = field.input().value;
    expect(await states(text)).not.toContain('owner:RVN');
    expect(text).toContain('RVN');
});

/** The spelling corrections the open list offers. */
const corrections = () =>
    rows().filter((row) => row.dataset.kind === 'correction');

describe('a spelling correction', () => {
    it.each([
        // States again what the marking already states.
        'SEALED//SEALDE-ZZ//NOPOST',
        // The part typed under the word would still belong to nothing.
        'SEALDE-ZZ//NOPOST',
        'SEALED//TX-R//NOPOST',
        'SEALED//ZZZ-ORBTI//NOPOST',
        // Two values where the marking holds one.
        'OPEN//SEALDE//NOPOST',
    ])('is not offered for %s', async (text) => {
        const field = await mount('marking');
        await type(field.input(), text);
        expect(corrections().map((row) => row.textContent)).toEqual([]);
        // Nor does the reason for not saving it suggest one.
        await leave(field.input());
        expect(field.input().getAttribute('aria-invalid')).toBe('true');
        expect(document.body.textContent).not.toContain('Did you mean');
        expect(field.input().value).toBe(text);
    });

    it.each([
        ['SEALED//ORBTI//ZZZ//NOPOST', 'SEALED//ORBIT//ZZZ//NOPOST'],
        // The part typed under the word reads once the word does.
        ['SEALED//TWW-ALDER//ZZZ//NOPOST', 'SEALED//TW-ALDER//ZZZ//NOPOST'],
    ])('of %s changes that word and nothing else', async (text, corrected) => {
        const field = await mount('marking');
        await type(field.input(), text);
        expect(corrections()).toHaveLength(1);
        corrections()[0].click();
        await wait();
        expect(field.input().value).toBe(corrected);
    });
});

describe('a pick from the whole list', () => {
    /** Open the list again over text already typed: every choice shows. */
    async function browse(kind: Kind, text: string) {
        const field = await mount(kind);
        await type(field.input(), text);
        press(field.input(), 'Escape');
        press(field.input(), 'ArrowDown');
        await wait();
        return field;
    }

    it.each([
        ['SEALED//QX-ZZ', 'OPEN QX-ZZ'],
        ['QX-ZZ', 'OPEN QX-ZZ'],
        ['SEALED//ZZ', 'OPEN ZZ'],
        ['SEALED//NOPOST//QX-ZZ', 'OPEN//NOPOST QX-ZZ'],
        // Begins the choice, but as a part of a word nobody could read.
        ['SEALED//QX-OP', 'OPEN QX-OP'],
        // Begins the choice: the pick is what it was typed for.
        ['SEALED//OP', 'OPEN'],
    ])('keeps what was typed and not read in %s', async (typed, left) => {
        const field = await browse('marking', typed);
        rowFor('OPEN')!.click();
        await wait();
        expect(field.input().value).toBe(left);
        expect(await states(left)).toContain('level:OPEN');
        if (left === 'OPEN') return;
        expect(
            openSurface()!.querySelector('.ez-composer__result')!.textContent,
        ).toContain('is not recognized');
        await leave(field.input());
        expect(field.input().getAttribute('aria-invalid')).toBe('true');
        expect(field.valid()).toBe(false);
    });

    it('keeps it beside the tags of a field that adds to them', async () => {
        const field = await browse('tags', 'QX-ZZ');
        rowFor('OPEN')!.click();
        await wait();
        expect(field.input().value).toBe('QX-ZZ');
    });

    it('keeps it when the pick removes a value', async () => {
        const field = await browse('marking', 'SEALED//NOPOST//QX-ZZ');
        rowFor('NOPOST')!.click();
        await wait();
        expect(field.input().value).toBe('SEALED QX-ZZ');
    });
});

it('keeps a part of an unread word when a search result is picked', async () => {
    const field = await mount('marking');
    await type(field.input(), 'SEALED//QX-OP');
    rowFor('OPEN')!.click();
    await wait();
    expect(field.input().value).toBe('OPEN QX-OP');
});

/** Every shape of a marking with a word this scheme does not have in it. */
const UNREAD = [
    'R',
    'RV',
    'Q',
    'S',
    'N',
    'ALD',
    'ZZ',
    'RAVEN',
    'QUARRY',
    'ORBTI',
];
const SHAPES = [
    (w: string) => `SEALED//KX-${w}`,
    (w: string) => `SEALED//KX-${w}//NOPOST`,
    (w: string) => `SEALED//KX ${w}`,
    (w: string) => `SEALED//KX/TW-${w}`,
    (w: string) => `SEALED//${w}/ORBIT`,
    (w: string) => `SEALED ${w}`,
    (w: string) => `//QRA SEALED//KX-${w}`,
    (w: string) => `SEALED//SHARE TO QRA-${w}`,
    (w: string) => `${w}//SEALED`,
];
/**
 * The ones of them that name a single choice of their own place: a beginning
 * Tab finishes, and a misspelling the field shows corrected as it is typed. A
 * space says nothing of the place, so the next value may follow one.
 */
const COMPLETES = [
    'SEALED//KX/TW-ALD',
    'SEALED//ORBTI/ORBIT',
    'SEALED ORBTI',
    'SEALED//KX ORBTI',
];
const COMMITS = {
    Tab: async (input: HTMLElement) => {
        // A field that takes the first Tab keeps focus; the next one leaves.
        for (let i = 0; i < 3; i++) {
            const taken = press(input, 'Tab').defaultPrevented;
            await wait(0);
            if (!taken) break;
        }
        await leave(input, 0);
    },
    Enter: async (input: HTMLElement) => {
        press(input, 'Enter');
        await wait(0);
        press(input, 'Enter');
        await wait(0);
    },
    blur: async (input: HTMLElement) => leave(input, 0),
} as const;

describe.each(['typed', 'pasted'] as const)('refused text %s', (how) => {
    it.each(Object.keys(COMMITS) as (keyof typeof COMMITS)[])(
        'never states more than it did after %s',
        async (commit) => {
            const field = await mount('marking');
            const wrong: string[] = [];
            let refused = 0;
            for (const text of SHAPES.flatMap((s) => UNREAD.map(s))) {
                if (COMPLETES.includes(text)) continue;
                const read = await context.scheme.process(text);
                if (read.recognition?.status === 'complete') continue;
                refused++;
                const typed = new Set(facts(read.assertions));
                const input = field.input();
                input.focus();
                if (how === 'pasted') {
                    input.select();
                    input.dispatchEvent(new Event('paste', { bubbles: true }));
                }
                typeText(input, text);
                await wait(0);
                await COMMITS[commit](input);
                const added = [
                    ...(await states(input.value)),
                    ...field.stored(),
                ].filter((fact) => !typed.has(fact));
                if (added.length)
                    wrong.push(`${text} -> ${input.value}: ${added.join(' ')}`);
                typeText(input, '');
                await wait(0);
                await leave(input, 0);
            }
            expect(refused).toBeGreaterThan(50);
            expect(wrong).toEqual([]);
        },
        120_000,
    );
});
