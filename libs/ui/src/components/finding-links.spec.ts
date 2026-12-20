/**
 * Where an error's link leads when the field showing it does not write what it
 * is about. The page holds a whole written by a header field (its default
 * scope) and by other controls; the engine asks a HIGH document for a signer,
 * which the header does not write. The link leads to the control that writes
 * the signer: one the author can reach, the most specific first (a control of
 * that category alone over one that writes several), the nearest among equals.
 * A field that writes it shows the error without a link, and with no control
 * that writes it the error only says what is required.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import { scopedWholeEngine } from '../../test-fixtures/scoped-whole-engine';
import { EzClassifyUI } from '../ezclassify-ui';

const SIGNER_REQUIRED = 'Signer is required.';

const HEADER = `<div id="header-wrap"><input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="header" data-ezclassify-bound-to="doc"></div>`;
const BLOCK = (id: string) =>
    `<div id="${id}-wrap"><textarea id="${id}" data-ezclassify-controller="marking" data-ezclassify-scope="record" data-ezclassify-format="record/block" data-ezclassify-bound-to="doc"></textarea></div>`;
/** Whether focus is in the signer control or the control that enhances it. */
function signerHasFocus(): boolean {
    const signer = document.querySelector('#signer')!;
    const active = document.activeElement;
    const mount = signer.nextElementSibling;
    return (
        active === signer ||
        (!!mount?.hasAttribute('data-ezclassify-mount') &&
            mount.contains(active))
    );
}

const SIGNER = `<select id="signer" data-ezclassify-controller="select" data-ezclassify-facet-of="doc" data-ezclassify-category="signer"><option value="">Choose</option></select>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle() {
    for (let i = 0; i < 12; i++) await wait(25);
}

async function mount(body: string) {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = `<form id="root">
    <input type="hidden" id="doc" data-ezclassify-marking>
    ${body}
    <input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc">
</form>`;
    const root = document.querySelector<HTMLElement>('#root')!;
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(
        schemeOnlyContext(scopedWholeEngine({ documentSigner: true })),
        { root },
    );
    await ready;
    await settle();
    return root;
}

/** Write the header's value the way an author does, and leave it. */
async function commitHeader(text: string) {
    const editor = document
        .querySelector('#header')!
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    editor.blur();
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
}

/** The links under a field and in its tools. */
function linksOf(id: string): { under: string[]; tools: string[] } {
    const text = (els: Iterable<Element>) =>
        [...els].map((el) => el.textContent ?? '');
    const under = text(
        document.querySelectorAll(
            `#${id}-wrap .ez-validation-errors .ez-validation-errors__go`,
        ),
    );
    const tools = text(
        openFieldTools(
            document.getElementById(`${id}-wrap`)!,
        )?.querySelectorAll('.ez-validation-errors__go') ?? [],
    );
    document.body.click();
    return { under, tools };
}

/** Press the link in a field's tools. */
async function follow(id: string) {
    openFieldTools(document.getElementById(`${id}-wrap`)!)!
        .querySelector<HTMLButtonElement>('.ez-validation-errors__go')!
        .click();
    await settle();
}

function reportOf(id: string): string {
    return [...document.querySelectorAll(`#${id}-wrap .ez-validation-errors`)]
        .map((el) => el.textContent ?? '')
        .join(' ');
}

describe("an error's link to the control that writes what it is about", () => {
    it('leads past a hidden writer to the visible one that writes that category alone', async () => {
        await mount(
            `${HEADER}<div id="guided" hidden>${BLOCK('hidden-block')}</div>${SIGNER}${BLOCK('block')}`.replace(
                BLOCK('block'),
                `<div hidden>${BLOCK('block')}</div>`,
            ),
        );
        await commitHeader('HIGH');
        expect(reportOf('header')).toContain(SIGNER_REQUIRED);
        expect(linksOf('header').tools).toEqual(['Go to Signer']);

        openFieldTools(document.getElementById('header-wrap')!)!
            .querySelector<HTMLButtonElement>('.ez-validation-errors__go')!
            .click();
        await settle();
        // The tools close and the signer's own control has focus.
        expect(
            document.querySelector(
                '.ez-status-popover:popover-open, [popover]:popover-open',
            ),
        ).toBeNull();
        expect(signerHasFocus()).toBe(true);
    });

    it('leads to the nearest of two controls that write the category alone', async () => {
        await mount(
            `<section id="far">${SIGNER.replace('id="signer"', 'id="far-signer"')}</section><section id="near">${HEADER}${SIGNER}</section>`,
        );
        await commitHeader('HIGH');
        expect(reportOf('header')).toContain(SIGNER_REQUIRED);
        expect(linksOf('header').tools).toEqual(['Go to Signer']);
        await follow('header');
        // The signer beside the header, not the one in the other section.
        expect(signerHasFocus()).toBe(true);
        expect(
            document.getElementById('far')!.contains(document.activeElement),
        ).toBe(false);
    });

    it('leads to the control that writes that category alone over a nearer one that writes the whole', async () => {
        await mount(
            `<section id="near">${HEADER}<div id="whole-wrap"><input id="whole" data-ezclassify-controller="decisionflow" data-ezclassify-scope="header record" data-ezclassify-bound-to="doc"></div></section><section id="far">${SIGNER}</section>`,
        );
        await commitHeader('HIGH');
        expect(reportOf('header')).toContain(SIGNER_REQUIRED);
        await follow('header');
        // The signer's own control, not the nearer flow that also writes it.
        expect(signerHasFocus()).toBe(true);
        expect(
            document
                .getElementById('whole-wrap')!
                .contains(document.activeElement),
        ).toBe(false);
    });

    it('shows the error without a link on the field that writes it', async () => {
        await mount(`${HEADER}${BLOCK('block')}`);
        await commitHeader('HIGH');
        expect(reportOf('block')).toContain(SIGNER_REQUIRED);
        expect(linksOf('block')).toEqual({ under: [], tools: [] });
        expect(reportOf('header')).not.toContain(SIGNER_REQUIRED);
    });

    it('says only what is required when no control the author can reach writes it', async () => {
        await mount(`${HEADER}<div hidden>${BLOCK('block')}</div>`);
        await commitHeader('HIGH');
        expect(reportOf('header')).toContain(SIGNER_REQUIRED);
        expect(linksOf('header')).toEqual({ under: [], tools: [] });
    });
});
