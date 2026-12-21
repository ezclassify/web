/**
 * A guided marking on a new record, against the demo runtime's own engine.
 *
 * The form is a report's: a hidden whole, its blank portion fields, the whole
 * entered either as fields (a marking field for the classification scope and
 * one for the authority block) or as one guided flow over both scopes (two
 * combined decision-flow hosts), and banners of the whole. Its Context is the
 * built-in CAPCO demo with the DAP layer, whose rules make a classified whole
 * owe a release choice, so a level chosen first leaves the whole invalid until
 * that choice is made. Both Contexts offer only levels at first. Choosing a
 * level opens the same steps in both, even while a release choice is owed. The
 * flow keeps every choice the author made. The same holds when the portions are
 * marked first and roll up to more than the level chosen covers: the whole
 * stays what the author chose.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asContext } from '../../test-fixtures/as-context';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';
import { EzClassifyUI } from '../ezclassify-ui';
import { openFieldTools } from '../../test-fixtures/marking-tools';
import { OPTION_HINT_CUE, optionHintOf } from './option-hint';

const BLOCK =
    'Classified By: John Smith\nDerived From: Multiple Sources\nDeclassify On: 20501231';

const FORM = `<form id="root" data-ezclassify-whole="doc">
    <input id="title" data-ezclassify-controller="marked-input">
    <textarea id="summary" data-ezclassify-controller="marked-textarea"></textarea>
    <input type="hidden" id="doc" data-ezclassify-marking>
    <div id="fields" hidden>
        <div id="header-wrap"><input id="header" data-ezclassify-controller="marking" data-ezclassify-scope="classification" data-ezclassify-bound-to="doc"></div>
        <div id="record-wrap"><textarea id="record" data-ezclassify-controller="marking" data-ezclassify-scope="authority" data-ezclassify-bound-to="doc"></textarea></div>
    </div>
    <div id="guided">
        <input id="guided-level" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="classification" data-ezclassify-bound-to="doc">
        <textarea id="guided-block" data-ezclassify-controller="decisionflow" data-ezclassify-decisionflow-combine
            data-ezclassify-scope="authority" data-ezclassify-format="authority/block"
            data-ezclassify-required-when="classified" data-ezclassify-bound-to="doc"></textarea>
    </div>
    <div id="printed" data-ezclassify-controller="banner" data-ezclassify-source="doc"
        data-ezclassify-scope="authority" data-ezclassify-format="authority/block"></div>
    <div id="declared" data-ezclassify-controller="banner" data-ezclassify-source="doc"></div>
    <div id="computed" data-ezclassify-controller="banner" data-ezclassify-aggregate="doc"></div>
</form>`;

/** Every step a guided whole of the CAPCO demo walks once a level is chosen. */
const STEPS = [
    'classification',
    'owner_producer',
    'sci_controls',
    'aem',
    'dissemination',
    'authority_type',
    'declass_type',
];

/** What the DAP layer requires of a classified whole, in the engine's words. */
const RELEASE_RULE =
    'Classified DAP whole markings require NOFORN, REL TO, RELIDO, or DISPLAY ONLY';
/** What a classified level would also need under the DAP layer. */
const RELEASE_NOTE = 'Also needs NOFORN / REL TO / RELIDO / DISPLAY ONLY';

/** The levels the CAPCO demo offers, in its order. */
const LEVELS = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'];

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
    contextId: string,
    saved?: { marking: string; block: string; summary: string },
) {
    Element.prototype.scrollIntoView = vi.fn();
    const client = await connectDemoContext({ contextId });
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
        it.each(['capco-demo', 'capco-demo-dap'])(
            'keeps the chosen level and walks every step of both scopes under %s',
            async (contextId) => {
                const form = await mount(contextId);
                expect(steps(form.flow)).toEqual(['classification']);
                await choose(form.flow, 'classification', 'TOP_SECRET');
                expect(form.doc.value).toBe('TOP SECRET');
                expect(form.level.value).toBe('TOP SECRET');
                expect(steps(form.flow)).toEqual(STEPS);
            },
        );

        it('shows the control the scheme keeps when RD supersedes FRD', async () => {
            const form = await mount('capco-demo');
            const controls = () =>
                form.ui.store
                    .get('doc')
                    .assertions.filter((a) => a.categoryId === 'aem')
                    .map((a) => a.conceptId);
            await choose(form.flow, 'classification', 'SECRET');
            await choose(form.flow, 'aem', 'FRD');
            expect(controls()).toEqual(['FRD']);
            expect(form.doc.value).toBe('SECRET//FRD');
            await choose(form.flow, 'aem', 'RD');
            expect(controls()).toEqual(['RD']);
            expect(form.doc.value).toBe('SECRET//RD');
            await goTo(form.flow, 'aem');
            expect(
                options(form.flow)
                    .filter(
                        (option) =>
                            option.getAttribute('aria-checked') === 'true',
                    )
                    .map((option) => option.dataset.conceptId),
            ).toEqual(['RD']);
        });

        it('shows the instruction the document determines and follows changes to its portions', async () => {
            const form = await mount('capco-demo');
            await choose(form.flow, 'classification', 'SECRET');
            await goTo(form.flow, 'declass_type');
            const choices = () =>
                options(form.flow).map((option) => option.dataset.conceptId);
            expect(choices()).toContain('DECLASS_DATE');
            expect(choices()).not.toContain('DECLASS_NA_AEA');

            await choose(form.flow, 'dissemination', 'NOFORN');
            await type(form.summary, '(S//RD//NF) Summary');
            // The part determines the instruction before the author corrects
            // the whole to cover it.
            expect(form.doc.value).toBe('SECRET//NOFORN');
            await goTo(form.flow, 'declass_type');
            expect(choices()).toEqual(['DECLASS_NA_AEA']);
            expect(options(form.flow)[0].disabled).toBe(true);
            await choose(form.flow, 'aem', 'RD');
            expect(form.block.value).toContain(
                'Declassify On: N/A to RD portions.',
            );
            await goTo(form.flow, 'declass_type');
            expect(choices()).toEqual(['DECLASS_NA_AEA']);
            expect(options(form.flow)[0].disabled).toBe(true);
            await goTo(form.flow, 'declass_portions');
            expect(choices()).toEqual(['NA_RD']);
            expect(options(form.flow)[0].disabled).toBe(true);

            await type(form.summary, '(S//RD//NF) Summary\n(S//NF) Conclusion');
            expect(form.block.value).toContain(
                'See source list for NSI portions.',
            );
            await type(form.summary, '(S//RD//NF) Summary');
            expect(form.block.value).not.toContain('See source list');
            expect(form.doc.value).toBe('SECRET//RD//NOFORN');
        });

        it('reopens a document and drops its automatic instruction once the controls are removed', async () => {
            const form = await mount('capco-demo', {
                marking: 'SECRET//RD//NOFORN',
                block: 'Classified By: John Smith\nDerived From: Multiple Sources\nDeclassify On: N/A to RD portions.',
                summary: '(S//RD//NF) Summary',
            });
            expect(form.block.value).toContain('N/A to RD portions.');
            expect(form.ui.store.get('doc').assertions).toContainEqual(
                expect.objectContaining({
                    conceptId: 'NA_RD',
                    source: 'infer',
                }),
            );
            await type(form.summary, '(S//NF) Summary');
            await choose(form.flow, 'aem', 'RD');
            expect(form.doc.value).toBe('SECRET//NOFORN');
            expect(form.block.value).not.toContain('N/A');
            expect(form.block.value).toContain('Classified By: John Smith');
            await goTo(form.flow, 'declass_type');
            expect(
                options(form.flow).map((option) => option.dataset.conceptId),
            ).toContain('DECLASS_DATE');
        });

        it('keeps a saved instruction available for correction when the document does not imply it', async () => {
            const form = await mount('capco-demo', {
                marking: 'SECRET//NOFORN',
                block: 'Classified By: John Smith\nDerived From: Multiple Sources\nDeclassify On: N/A to RD portions.',
                summary: '(S//NF) Summary',
            });
            const state = form.ui.store.get('doc');
            expect(state.assertions).toContainEqual(
                expect.objectContaining({
                    conceptId: 'NA_RD',
                    source: 'parse',
                }),
            );
            expect(state.valid).toBe(false);
            await goTo(form.flow, 'declass_portions');
            const saved = options(form.flow).find(
                (option) => option.dataset.conceptId === 'NA_RD',
            );
            expect(saved?.disabled).toBe(false);
            saved!.click();
            await settle();
            expect(form.block.value).not.toContain('N/A');
        });

        it('offers levels first, explains what later choices would need and links the release error to its step', async () => {
            const form = await mount('capco-demo-dap');
            await goTo(form.flow, 'classification');
            const levels = options(form.flow);
            expect(levels.map((o) => o.dataset.conceptId)).toEqual(LEVELS);
            expect(
                levels.filter((o) => o.dataset.blocked !== undefined),
            ).toEqual([]);
            // A classified level would bring the release requirement, and says
            // so as a note that describes it; UNCLASSIFIED brings none.
            const levelNotes = Object.fromEntries(
                levels.map((o) => [o.dataset.conceptId, optionHintOf(o)]),
            );
            expect(levelNotes).toEqual({
                UNCLASSIFIED: undefined,
                CONFIDENTIAL: RELEASE_NOTE,
                SECRET: RELEASE_NOTE,
                TOP_SECRET: RELEASE_NOTE,
            });
            const topSecret = levels.find(
                (o) => o.dataset.conceptId === 'TOP_SECRET',
            )!;
            // The note is the option's description and shows in its tooltip
            // on keyboard focus; the button shows only its label and a cue.
            const topSecretNote =
                topSecret.querySelector<HTMLElement>('.ez-option-hint')!;
            expect(topSecretNote.hidden).toBe(true);
            expect(
                topSecret.getAttribute('aria-describedby')?.split(' '),
            ).toContain(topSecretNote.id);
            expect(topSecret.classList.contains(OPTION_HINT_CUE)).toBe(true);
            topSecret.focus();
            await vi.waitFor(() =>
                expect(
                    document.body.querySelector('.ez-tooltip:not([hidden])')
                        ?.textContent,
                ).toContain(RELEASE_NOTE),
            );
            topSecret.blur();
            expect(steps(form.flow)).toEqual(['classification']);
            await choose(form.flow, 'classification', 'UNCLASSIFIED');
            // A control that needs a different level says so in its note.
            await goTo(form.flow, 'sci_controls');
            const controls = options(form.flow);
            expect(
                controls.filter((o) => o.dataset.blocked !== undefined),
            ).toEqual([]);
            const si = controls.find((o) => o.dataset.conceptId === 'SI')!;
            expect(optionHintOf(si)).toBe(
                'Also needs CONFIDENTIAL / SECRET / TOP SECRET',
            );
            const note = si.querySelector('.ez-option-hint')!;
            expect(si.getAttribute('aria-describedby')?.split(' ')).toContain(
                note.id,
            );
            // Every marking owes a level, so only an option that narrows the
            // levels it may have says so.
            await goTo(form.flow, 'dissemination');
            const notes = () =>
                Object.fromEntries(
                    options(form.flow).map((o) => [
                        o.dataset.conceptId,
                        optionHintOf(o),
                    ]),
                );
            expect(notes()).toEqual({
                'ORCON': 'Also needs CONFIDENTIAL / SECRET / TOP SECRET',
                'NOFORN': undefined,
                'REL-TO': undefined,
                'RELIDO': undefined,
                'DISPLAY-ONLY': undefined,
            });

            await choose(form.flow, 'classification', 'TOP_SECRET');
            expect(form.doc.value).toBe('TOP SECRET');
            expect(steps(form.flow)).toEqual(STEPS);
            await rest();
            // The level's line names the step it owes and says why, in the
            // engine's words.
            expect(findings(form.flow)['Classification Marking']).toBe(
                `Missing: Dissemination Control${RELEASE_RULE}`,
            );
            // The way to pay it is the step it names, a press away.
            expect(
                Array.from(
                    form.flow.querySelectorAll<HTMLElement>(
                        '.ez-decision-flow__missing-step',
                    ),
                    (link) => link.getAttribute('aria-label'),
                ),
            ).toContain('Go to Dissemination Control');
            const problems = Array.from(
                openFieldTools(form.flow)?.querySelectorAll(
                    '.ez-validation-errors__message',
                ) ?? [],
                (message) => message.textContent,
            );
            expect(problems).toContain(RELEASE_RULE);
            // With the level chosen, no dissemination option needs anything
            // more: any of them pays what the whole owes.
            await goTo(form.flow, 'dissemination');
            expect(Object.values(notes())).toEqual(Array(5).fill(undefined));
        });

        it('keeps the level when the next choice still leaves the whole owing a release choice', async () => {
            const form = await mount('capco-demo-dap');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            await choose(form.flow, 'sci_controls', 'SI');
            expect(form.doc.value).toBe('TOP SECRET//SI');
            expect(form.level.value).toBe('TOP SECRET//SI');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('says what the whole owes on the line of the scope that writes it', async () => {
            const form = await mount('capco-demo-dap');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            // While the flow is open, what a step not reached yet owes is held
            // back, and so is what a step not on offer yet owes.
            expect(steps(form.flow)).not.toContain('classified_by');
            expect(findings(form.flow)['Classification Authority Block']).toBe(
                '',
            );
            await rest();
            // The release choice the level owes is said by naming its step, under
            // the level; what the document requires of the block, under the block.
            expect(findings(form.flow)).toEqual({
                'Classification Marking': `Missing: Dissemination Control${RELEASE_RULE}`,
                'Classification Authority Block':
                    'Missing: Classification Authority Type, Declassification Instruction TypeClassified By is required.',
            });
            // In the tools, the same requirement leads to the flow's own step,
            // not to the block field the hidden fields mode holds.
            const row = Array.from(
                openFieldTools(form.flow)?.querySelectorAll<HTMLElement>(
                    '.ez-validation-errors__item',
                ) ?? [],
            ).find((item) =>
                item.textContent?.startsWith('Classified By is required.'),
            )!;
            const lead = row.querySelector<HTMLButtonElement>(
                '.ez-validation-errors__go',
            )!;
            expect(lead.textContent).toBe(
                'Go to Classification Authority Type',
            );
            lead.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Classification Authority Type');
            expect(form.record.ownerDocument.activeElement).not.toBe(
                form.record,
            );
            await rest();
            // A required value the flow asks for only once its authority type
            // is chosen leads there: the missing step the line names.
            const go = Array.from(
                form.flow.querySelectorAll<HTMLButtonElement>(
                    '.ez-decision-flow__missing-step',
                ),
            ).find(
                (button) =>
                    button.getAttribute('aria-label') ===
                    'Go to Classification Authority Type',
            )!;
            go.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Classification Authority Type');
            await rest();

            await choose(form.flow, 'dissemination', 'NOFORN');
            await rest();
            expect(form.doc.value).toBe('TOP SECRET//NOFORN');
            expect(findings(form.flow)['Classification Marking']).toBe('');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('keeps a stated choice when the author clears the level and chooses another', async () => {
            const form = await mount('capco-demo');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            await choose(form.flow, 'dissemination', 'NOFORN');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            expect(steps(form.flow)).toEqual([
                'classification',
                'dissemination',
            ]);
            await choose(form.flow, 'classification', 'SECRET');
            expect(form.doc.value).toBe('SECRET//NOFORN');
        });

        it('names the step a link opens once the choice that brings it is made', async () => {
            const form = await mount('capco-demo-dap');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            await choose(form.flow, 'authority_type', 'DERIVATIVE');
            await rest();
            expect(steps(form.flow)).toContain('classified_by');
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
            const lead = links()['Classified By is required.']!;
            expect(lead.textContent).toBe('Go to Classified By');
            lead.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Classified By');
        });

        it('links the release error to its step while the authority block is incomplete', async () => {
            const form = await mount('capco-demo-dap');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            await rest();
            const line = form.flow.querySelector<HTMLElement>(
                '.ez-decision-flow__scope .ez-decision-flow__problems',
            )!;
            const state = form.ui.store.get('doc');
            const release = state.errors.find(
                (error) => error.message === RELEASE_RULE,
            )!;
            expect(release).toBeDefined();
            expect(
                state.proposedFixes?.some((fix) =>
                    fix.resolves.includes(release.id),
                ),
            ).toBe(true);
            expect(line.textContent).toContain(RELEASE_RULE);
            line.querySelector<HTMLButtonElement>(
                '.ez-decision-flow__missing-step',
            )!.click();
            await settle();
            expect(
                form.flow.querySelector('.ez-decision-flow__question-label')
                    ?.textContent,
            ).toContain('Dissemination Control');
            expect(steps(form.flow)).toEqual(STEPS);
        });

        it('in fields, puts the release rule under the marking field and the block requirements under the block field, each where the author writes it', async () => {
            const form = await mount('capco-demo-dap');
            form.fields.hidden = false;
            form.guided.hidden = true;
            await commit(form.header, 'TOP SECRET');
            const under = (id: string) =>
                form.root.querySelector<HTMLElement>(
                    `#${id}-wrap .ez-validation-errors`,
                );
            const header = under('header')!;
            expect(header.textContent).toContain(RELEASE_RULE);
            const record = under('record')!;
            for (const owed of [
                'Classification Authority Type is required.',
                'Classified By is required.',
                'Declassification Instruction Type is required.',
            ])
                expect(record.textContent).toContain(owed);
            expect(record.textContent).not.toContain(RELEASE_RULE);
            expect(header.textContent).not.toContain('Classified By');
            // Each field writes what its errors are about: the author is
            // there already, so neither leads anywhere.
            expect(
                form.root.querySelectorAll('#fields .ez-validation-errors__go'),
            ).toHaveLength(0);
        });

        it('loses nothing switching between fields and the guided flow, half filled', async () => {
            const form = await mount('capco-demo-dap');
            await choose(form.flow, 'classification', 'TOP_SECRET');
            const before = snapshot(form);
            await toggle(form, 5);
            expect(snapshot(form)).toEqual(before);
            expect(before.doc).toBe('TOP SECRET');
        });

        it('loses nothing switching between fields and the guided flow, complete', async () => {
            const form = await mount('capco-demo-dap');
            form.fields.hidden = false;
            form.guided.hidden = true;
            await commit(form.header, 'TOP SECRET//NOFORN');
            await commit(form.record, BLOCK);
            form.fields.hidden = true;
            form.guided.hidden = false;
            await settle();
            const before = snapshot(form);
            expect(before.doc).toBe('TOP SECRET//NOFORN');
            expect(before.block).toBe(BLOCK);
            await toggle(form, 5);
            expect(snapshot(form)).toEqual(before);
        });

        it.each([
            ['capco-demo-dap', 'TOP_SECRET', 'TOP SECRET'],
            ['capco-demo-dap', 'SECRET', 'SECRET'],
            ['capco-demo', 'TOP_SECRET', 'TOP SECRET'],
            ['capco-demo', 'SECRET', 'SECRET'],
        ])(
            'under %s, keeps %s chosen after its portions were marked, and adopts nothing from them',
            async (contextId, level, written) => {
                const form = await mount(contextId);
                await type(form.title, '(S//NF) Title');
                await type(form.summary, '(S//NF) Summary');
                expect(form.computed.textContent).toBe('SECRET//NOFORN');

                await choose(form.flow, 'classification', level);
                // The whole is what the author chose, not what its portions
                // roll up to, and nothing proposes it in the author's place.
                expect(form.doc.value).toBe(written);
                expect(form.level.value).toBe(written);
                expect(form.declared.textContent).toBe(written);
                expect(form.computed.textContent).toBe('SECRET//NOFORN');
                expect(steps(form.flow)).toEqual(STEPS);
                await rest();
                expect(findings(form.flow)['Classification Marking']).toContain(
                    'The banner does not cover NOFORN',
                );

                await choose(form.flow, 'sci_controls', 'SI');
                expect(form.doc.value).toBe(`${written}//SI`);
                expect(steps(form.flow)).toEqual(STEPS);
            },
        );
    },
);
