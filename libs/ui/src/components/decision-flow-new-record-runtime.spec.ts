/**
 * The report's hidden whole has two scopes, a label line and an origin block.
 * Its fields and its guided flow share both scopes. The delivery variant of the
 * draft requires a channel before a priority report is complete. An incomplete
 * choice must stay editable even when a paragraph needs more.
 */
import {
    reportDraft,
    ORIGIN_BLOCK as BLOCK,
    DELIVERY_RULE,
} from '../../test-fixtures/report-flow-scheme';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import { OPTION_HINT_CUE, optionHintOf } from './option-hint';

const FORM = `<form id="root" data-ezclassify-whole="doc">
    <input id="title" data-ezclassify-controller="marked-input">
    <textarea id="summary" data-ezclassify-controller="marked-textarea"></textarea>
    <input type="hidden" id="doc" data-ezclassify-marking>
    <div id="fields" hidden>
        <div id="header-wrap"><input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="label" data-ezclassify-bound-to="doc"></div>
        <div id="record-wrap"><textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="origin" data-ezclassify-bound-to="doc"></textarea></div>
    </div>
    <div id="guided">
        <input id="guided-level" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="label" data-ezclassify-bound-to="doc">
        <textarea id="guided-block" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="origin" data-ezclassify-format="origin/block"
            data-ezclassify-required-when="prioritized" data-ezclassify-bound-to="doc"></textarea>
    </div>
    <div id="printed" data-ezclassify-controller="banner" data-ezclassify-source="doc"
        data-ezclassify-scope="origin" data-ezclassify-format="origin/block"></div>
    <div id="declared" data-ezclassify-controller="banner" data-ezclassify-source="doc"></div>
    <div id="computed" data-ezclassify-controller="banner" data-ezclassify-aggregate="doc"></div>
</form>`;

const STEPS = [
    'level',
    'desk',
    'alert',
    'art',
    'delivery',
    'origin_type',
    'release_type',
];
const DELIVERY_NOTE = 'Also needs MAIL / FEED';
const LEVELS = ['OPEN', 'LOW', 'HIGH', 'URGENT'];
const PHOTO_BLOCK =
    'Decided By: Jules\nSource: Many Sources\nRelease: Exempt\nExemption: X1';
let ui: EzClassifyUI | undefined;
afterEach(() => {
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

async function mount(
    variant: 'standard' | 'delivery',
    saved?: { marking: string; block: string; summary: string },
) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext(reportDraft(variant));
    document.body.innerHTML = FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    if (saved) {
        root.querySelector<HTMLInputElement>('#doc')!.value = saved.marking;
        root.querySelector<HTMLInputElement>('#guided-level')!.value =
            saved.marking;
        root.querySelector<HTMLTextAreaElement>('#guided-block')!.value =
            saved.block;
        root.querySelector<HTMLTextAreaElement>('#summary')!.value =
            saved.summary;
    }
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(asContext(client), { root });
    await ready;
    await settle();
    const q = <T extends HTMLElement>(id: string) =>
        root.querySelector<T>(`#${id}`)!;
    const flow = root.querySelector<HTMLElement>(
        '[data-ezclassify-mount="decisionflow"]',
    )!;
    return {
        ui,
        root,
        flow,
        doc: q<HTMLInputElement>('doc'),
        level: q<HTMLInputElement>('guided-level'),
        block: q<HTMLTextAreaElement>('guided-block'),
        header: q<HTMLInputElement>('header'),
        record: q<HTMLTextAreaElement>('record'),
        fields: q<HTMLElement>('fields'),
        guided: q<HTMLElement>('guided'),
        declared: q<HTMLElement>('declared'),
        computed: q<HTMLElement>('computed'),
        title: q<HTMLInputElement>('title'),
        summary: q<HTMLTextAreaElement>('summary'),
    };
}

type Form = Awaited<ReturnType<typeof mount>>;

const steps = (flow: HTMLElement) =>
    Array.from(
        flow.querySelectorAll<HTMLElement>('.ez-decision-flow__step-dot'),
    ).map((dot) => dot.dataset.categoryId);

/** Open the flow and go to a step by its dot. */
async function goTo(flow: HTMLElement, category: string) {
    flow.querySelector<HTMLElement>('.ez-decision-flow')!.click();
    await settle();
    flow.querySelector<HTMLElement>(
        `.ez-decision-flow__step-dot[data-category-id="${category}"]`,
    )!.click();
    await settle();
}

/** The options the open step shows. */
const options = (flow: HTMLElement) =>
    Array.from(
        flow.querySelectorAll<HTMLButtonElement>('.ez-decision-flow__option'),
    );

/** Open the flow, go to a step by its dot and press one of its options. */
async function choose(flow: HTMLElement, category: string, concept: string) {
    await goTo(flow, category);
    flow.querySelector<HTMLElement>(
        `.ez-decision-flow__option[data-concept-id="${concept}"]`,
    )!.click();
    await settle();
}

/** Type a field's text the way an author does. */
async function type(
    field: HTMLInputElement | HTMLTextAreaElement,
    text: string,
) {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
}

/** Press outside the flow, which puts it at rest and says what is missing. */
async function rest() {
    document.body.click();
    await settle();
}

/** What each scope's line of the flow says is wrong with it, by scope name. */
function findings(flow: HTMLElement): Record<string, string> {
    return Object.fromEntries(
        Array.from(flow.querySelectorAll('.ez-decision-flow__scope')).map(
            (scope) => [
                scope.querySelector('.ez-decision-flow__scope-name')
                    ?.textContent ?? '',
                scope.querySelector('.ez-decision-flow__problems')
                    ?.textContent ?? '',
            ],
        ),
    );
}

/** Write a marking field's value the way an author does, and leave it. */
async function commit(native: HTMLElement, text: string) {
    const editor = native
        .closest('[id$="-wrap"]')!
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

/** Everything the form holds and shows of the whole. */
function snapshot(form: Form) {
    return {
        doc: form.doc.value,
        level: form.level.value,
        block: form.block.value,
        declared: form.declared.textContent,
        steps: steps(form.flow),
        facts: form.ui.store
            .get('doc')
            .assertions.map((a) => a.conceptId)
            .sort(),
    };
}

/** Switch between the fields and the guided flow, as the form's toggle does. */
async function toggle(form: Form, times: number) {
    for (let i = 0; i < times; i++) {
        form.fields.hidden = !form.fields.hidden;
        form.guided.hidden = !form.guided.hidden;
        await settle();
    }
}

// Each step waits out the form's debounces against the runtime.
describe(
    'a guided whole on a new record, from the demo runtime',
    { timeout: 30_000 },
    () => {
        it.each(['standard', 'delivery'] as const)(
            'keeps the chosen level and walks every step of both scopes under %s',
            async (variant) => {
                const form = await mount(variant);
                expect(steps(form.flow)).toEqual(['level']);
                await choose(form.flow, 'level', 'URGENT');
                expect(form.doc.value).toBe('URGENT');
                expect(form.level.value).toBe('URGENT');
                expect(steps(form.flow)).toEqual(STEPS);
            },
        );

        it('shows the illustration the scheme keeps when PHOTO supersedes SKETCH', async () => {
            const form = await mount('standard');
            const illustrations = () =>
                form.ui.store
                    .get('doc')
                    .assertions.filter((a) => a.categoryId === 'art')
                    .map((a) => a.conceptId);
            await choose(form.flow, 'level', 'HIGH');
            await choose(form.flow, 'art', 'SKETCH');
            expect(illustrations()).toEqual(['SKETCH']);
            expect(form.doc.value).toBe('HIGH//SKETCH');
            await choose(form.flow, 'art', 'PHOTO');
            expect(illustrations()).toEqual(['PHOTO']);
            expect(form.doc.value).toBe('HIGH//PHOTO');
            await goTo(form.flow, 'art');
            expect(
                options(form.flow)
                    .filter(
                        (option) =>
                            option.getAttribute('aria-checked') === 'true',
                    )
                    .map((option) => option.dataset.conceptId),
            ).toEqual(['PHOTO']);
        });

        it('shows the instruction the document determines and follows changes to its portions', async () => {
            const form = await mount('standard');
            await choose(form.flow, 'level', 'HIGH');
            await goTo(form.flow, 'release_type');
            const choices = () =>
                options(form.flow).map((option) => option.dataset.conceptId);
            expect(choices()).toContain('ON_DATE');
            expect(choices()).not.toContain('EXEMPT');

            await choose(form.flow, 'delivery', 'MAIL');
            await type(form.summary, '(H//PHOTO//M) Summary');
            // The part determines the instruction before the author corrects
            // the whole to cover it.
            expect(form.doc.value).toBe('HIGH//MAIL');
            await goTo(form.flow, 'release_type');
            expect(choices()).toEqual(['EXEMPT']);
            expect(options(form.flow)[0].disabled).toBe(true);
            await choose(form.flow, 'art', 'PHOTO');
            expect(form.block.value).toContain('Exemption: X1');
            await goTo(form.flow, 'release_type');
            expect(choices()).toEqual(['EXEMPT']);
            expect(options(form.flow)[0].disabled).toBe(true);
            await goTo(form.flow, 'exempt_code');
            expect(choices()).toEqual(['X1']);
            expect(options(form.flow)[0].disabled).toBe(true);

            await type(
                form.summary,
                '(H//PHOTO//M) Summary\n(H//M) Conclusion',
            );
            expect(form.block.value).toContain('Exemption: X1, X2');
            await type(form.summary, '(H//PHOTO//M) Summary');
            expect(form.block.value).not.toContain('X2');
            expect(form.doc.value).toBe('HIGH//PHOTO//MAIL');
        });

        it('reopens a document and drops its automatic instruction once the photo is removed', async () => {
            const form = await mount('standard', {
                marking: 'HIGH//PHOTO//MAIL',
                block: PHOTO_BLOCK,
                summary: '(H//PHOTO//M) Summary',
            });
            expect(form.block.value).toContain('Exemption: X1');
            expect(form.ui.store.get('doc').assertions).toContainEqual(
                expect.objectContaining({
                    conceptId: 'X1',
                    source: 'infer',
                }),
            );
            await type(form.summary, '(H//M) Summary');
            await choose(form.flow, 'art', 'PHOTO');
            expect(form.doc.value).toBe('HIGH//MAIL');
            expect(form.block.value).not.toContain('Exemption:');
            expect(form.block.value).toContain('Decided By: Jules');
            await goTo(form.flow, 'release_type');
            expect(
                options(form.flow).map((option) => option.dataset.conceptId),
            ).toContain('ON_DATE');
        });

        it('keeps a saved instruction available for correction when the document does not imply it', async () => {
            const form = await mount('standard', {
                marking: 'HIGH//MAIL',
                block: PHOTO_BLOCK,
                summary: '(H//M) Summary',
            });
            const state = form.ui.store.get('doc');
            expect(state.assertions).toContainEqual(
                expect.objectContaining({
                    conceptId: 'X1',
                    source: 'parse',
                }),
            );
            expect(state.valid).toBe(false);
            await goTo(form.flow, 'exempt_code');
            const saved = options(form.flow).find(
                (option) => option.dataset.conceptId === 'X1',
            );
            expect(saved?.disabled).toBe(false);
            saved!.click();
            await settle();
            expect(form.block.value).not.toContain('Exemption:');
        });

        it('offers levels first, explains what later choices would need and links the delivery error to its step', async () => {
            const form = await mount('delivery');
            await goTo(form.flow, 'level');
            const levels = options(form.flow);
            expect(levels.map((o) => o.dataset.conceptId)).toEqual(LEVELS);
            expect(
                levels.filter((o) => o.dataset.blocked !== undefined),
            ).toEqual([]);
            // A priority level would bring the delivery requirement, and says
            // so as a note that describes it; OPEN brings none.
            const levelNotes = Object.fromEntries(
                levels.map((o) => [o.dataset.conceptId, optionHintOf(o)]),
            );
            expect(levelNotes).toEqual({
                OPEN: undefined,
                LOW: DELIVERY_NOTE,
                HIGH: DELIVERY_NOTE,
                URGENT: DELIVERY_NOTE,
            });
            const urgent = levels.find(
                (o) => o.dataset.conceptId === 'URGENT',
            )!;
            // The note is the option's description and shows in its tooltip
            // on keyboard focus; the button shows only its label and a cue.
            const urgentNote =
                urgent.querySelector<HTMLElement>('.ez-option-hint')!;
            expect(urgentNote.hidden).toBe(true);
            expect(
                urgent.getAttribute('aria-describedby')?.split(' '),
            ).toContain(urgentNote.id);
            expect(urgent.classList.contains(OPTION_HINT_CUE)).toBe(true);
            urgent.focus();
            await vi.waitFor(() =>
                expect(
                    document.body.querySelector('.ez-tooltip:not([hidden])')
                        ?.textContent,
                ).toContain(DELIVERY_NOTE),
            );
            urgent.blur();
            expect(steps(form.flow)).toEqual(['level']);
            await choose(form.flow, 'level', 'OPEN');
            // An alert that needs a different level says so in its note.
            await goTo(form.flow, 'alert');
            const alerts = options(form.flow);
            expect(
                alerts.filter((o) => o.dataset.blocked !== undefined),
            ).toEqual([]);
            const page = alerts.find((o) => o.dataset.conceptId === 'PAGE')!;
            expect(optionHintOf(page)).toBe('Also needs LOW / HIGH / URGENT');
            const note = page.querySelector('.ez-option-hint')!;
            expect(page.getAttribute('aria-describedby')?.split(' ')).toContain(
                note.id,
            );
            // Every marking owes a level, so only an option that narrows the
            // levels it may have says so.
            await goTo(form.flow, 'delivery');
            const notes = () =>
                Object.fromEntries(
                    options(form.flow).map((o) => [
                        o.dataset.conceptId,
                        optionHintOf(o),
                    ]),
                );
            expect(notes()).toEqual({
                RUSH: 'Also needs LOW / HIGH / URGENT',
                MAIL: undefined,
                FEED: undefined,
            });

            await choose(form.flow, 'level', 'URGENT');
            expect(form.doc.value).toBe('URGENT');
            expect(steps(form.flow)).toEqual(STEPS);
            await rest();
            // The level's line names the step it owes and says why, in the
            // engine's words.
            expect(findings(form.flow)['Label Line']).toBe(
                `Missing: Delivery${DELIVERY_RULE}`,
            );
            // The way to pay it is the step it names, a press away.
            expect(
                Array.from(
                    form.flow.querySelectorAll<HTMLElement>(
                        '.ez-decision-flow__missing-step',
                    ),
                    (link) => link.getAttribute('aria-label'),
                ),
            ).toContain('Go to Delivery');
            const problems = Array.from(
                openFieldTools(form.flow)?.querySelectorAll(
                    '.ez-validation-errors__message',
                ) ?? [],
                (message) => message.textContent,
            );
            expect(problems).toContain(DELIVERY_RULE);
            // With the priority chosen, even RUSH is available without a hint.
            await goTo(form.flow, 'delivery');
            expect(Object.values(notes())).toEqual(Array(3).fill(undefined));
        });

        it('keeps the level when the next choice still leaves the whole owing a delivery channel', async () => {
            const form = await mount('delivery');
            await choose(form.flow, 'level', 'URGENT');
            await choose(form.flow, 'alert', 'PAGE');
            expect(form.doc.value).toBe('URGENT//PAGE');
            expect(form.level.value).toBe('URGENT//PAGE');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('says what the whole owes on the line of the scope that writes it', async () => {
            const form = await mount('delivery');
            await choose(form.flow, 'level', 'URGENT');
            // While the flow is open, what a step not reached yet owes is held
            // back, and so is what a step not on offer yet owes.
            expect(steps(form.flow)).not.toContain('decided_by');
            expect(findings(form.flow)['Origin Block']).toBe('');
            await rest();
            // The delivery channel the level owes is said by naming its step, under
            // the level; what the document requires of the block, under the block.
            expect(findings(form.flow)).toEqual({
                'Label Line': `Missing: Delivery${DELIVERY_RULE}`,
                'Origin Block':
                    'Missing: Decision Type, ReleaseDecided By is required.',
            });
            // In the tools, the same requirement leads to the flow's own step,
            // not to the block field the hidden fields mode holds.
            const row = Array.from(
                openFieldTools(form.flow)?.querySelectorAll<HTMLElement>(
                    '.ez-validation-errors__item',
                ) ?? [],
            ).find((item) =>
                item.textContent?.startsWith('Decided By is required.'),
            )!;
            const lead = row.querySelector<HTMLButtonElement>(
                '.ez-validation-errors__go',
            )!;
            expect(lead.textContent).toBe('Go to Decision Type');
            lead.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Decision Type');
            expect(form.record.ownerDocument.activeElement).not.toBe(
                form.record,
            );
            await rest();
            // A required value the flow asks for only once its origin type
            // is chosen leads there: the missing step the line names.
            const go = Array.from(
                form.flow.querySelectorAll<HTMLButtonElement>(
                    '.ez-decision-flow__missing-step',
                ),
            ).find(
                (button) =>
                    button.getAttribute('aria-label') === 'Go to Decision Type',
            )!;
            go.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Decision Type');
            await rest();

            await choose(form.flow, 'delivery', 'MAIL');
            await rest();
            expect(form.doc.value).toBe('URGENT//MAIL');
            expect(findings(form.flow)['Label Line']).toBe('');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('keeps a stated choice when the author clears the level and chooses another', async () => {
            const form = await mount('standard');
            await choose(form.flow, 'level', 'URGENT');
            await choose(form.flow, 'delivery', 'MAIL');
            await choose(form.flow, 'level', 'URGENT');
            expect(steps(form.flow)).toEqual(['level', 'delivery']);
            await choose(form.flow, 'level', 'HIGH');
            expect(form.doc.value).toBe('HIGH//MAIL');
        });

        it('names the step a link opens once the choice that brings it is made', async () => {
            const form = await mount('delivery');
            await choose(form.flow, 'level', 'URGENT');
            await choose(form.flow, 'origin_type', 'COPIED');
            await rest();
            expect(steps(form.flow)).toContain('decided_by');
            const links = () =>
                Object.fromEntries(
                    Array.from(
                        openFieldTools(
                            form.flow,
                        )?.querySelectorAll<HTMLElement>(
                            '.ez-validation-errors__item',
                        ) ?? [],
                    ).map((item) => [
                        item.querySelector('.ez-validation-errors__message')
                            ?.textContent,
                        item.querySelector<HTMLButtonElement>(
                            '.ez-validation-errors__go',
                        ),
                    ]),
                );
            const lead = links()['Decided By is required.']!;
            expect(lead.textContent).toBe('Go to Decided By');
            lead.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Decided By');
        });

        it('links the delivery error to its step while the origin block is incomplete', async () => {
            const form = await mount('delivery');
            await choose(form.flow, 'level', 'URGENT');
            await rest();
            const line = form.flow.querySelector<HTMLElement>(
                '.ez-decision-flow__scope .ez-decision-flow__problems',
            )!;
            const state = form.ui.store.get('doc');
            const delivery = state.errors.find(
                (error) => error.message === DELIVERY_RULE,
            )!;
            expect(delivery).toBeDefined();
            expect(
                state.proposedFixes?.some((fix) =>
                    fix.resolves.includes(delivery.id),
                ),
            ).toBe(true);
            expect(line.textContent).toContain(DELIVERY_RULE);
            line.querySelector<HTMLButtonElement>(
                '.ez-decision-flow__missing-step',
            )!.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Delivery');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('in fields, puts the delivery rule under the marking field and the block requirements under the block field, each where the author writes it', async () => {
            const form = await mount('delivery');
            form.fields.hidden = false;
            form.guided.hidden = true;
            await commit(form.header, 'URGENT');
            const under = (id: string) =>
                form.root.querySelector<HTMLElement>(
                    `#${id}-wrap .ez-validation-errors`,
                );
            const header = under('header')!;
            expect(header.textContent).toContain(DELIVERY_RULE);
            const record = under('record')!;
            for (const owed of [
                'Decision Type is required.',
                'Decided By is required.',
                'Release is required.',
            ])
                expect(record.textContent).toContain(owed);
            expect(record.textContent).not.toContain(DELIVERY_RULE);
            expect(header.textContent).not.toContain('Decided By');
            // Each field writes what its errors are about: the author is
            // there already, so neither leads anywhere.
            expect(
                form.root.querySelectorAll('#fields .ez-validation-errors__go'),
            ).toHaveLength(0);
        });

        it('loses nothing switching between fields and the guided flow, half filled', async () => {
            const form = await mount('delivery');
            await choose(form.flow, 'level', 'URGENT');
            const before = snapshot(form);
            await toggle(form, 5);
            expect(snapshot(form)).toEqual(before);
            expect(before.doc).toBe('URGENT');
        });

        it('loses nothing switching between fields and the guided flow, complete', async () => {
            const form = await mount('delivery');
            form.fields.hidden = false;
            form.guided.hidden = true;
            await commit(form.header, 'URGENT//MAIL');
            await commit(form.record, BLOCK);
            form.fields.hidden = true;
            form.guided.hidden = false;
            await settle();
            const before = snapshot(form);
            expect(before.doc).toBe('URGENT//MAIL');
            expect(before.block).toBe(BLOCK);
            await toggle(form, 5);
            expect(snapshot(form)).toEqual(before);
        });

        it.each([
            ['delivery', 'URGENT', 'URGENT'],
            ['delivery', 'HIGH', 'HIGH'],
            ['standard', 'URGENT', 'URGENT'],
            ['standard', 'HIGH', 'HIGH'],
        ] as const)(
            'under %s, keeps %s chosen after its portions were marked, and adopts nothing from them',
            async (variant, level, written) => {
                const form = await mount(variant);
                await type(form.title, '(H//M) Title');
                await type(form.summary, '(H//M) Summary');
                expect(form.computed.textContent).toBe('HIGH//MAIL');

                await choose(form.flow, 'level', level);
                // The whole is what the author chose, not what its portions
                // roll up to, and nothing proposes it in the author's place.
                expect(form.doc.value).toBe(written);
                expect(form.level.value).toBe(written);
                expect(form.declared.textContent).toBe(written);
                expect(form.computed.textContent).toBe('HIGH//MAIL');
                expect(steps(form.flow)).toEqual(STEPS);
                await rest();
                expect(findings(form.flow)['Label Line']).toContain(
                    'The banner does not cover MAIL',
                );

                await choose(form.flow, 'alert', 'PAGE');
                expect(form.doc.value).toBe(`${written}//PAGE`);
                expect(steps(form.flow)).toEqual(STEPS);
            },
        );
    },
);
