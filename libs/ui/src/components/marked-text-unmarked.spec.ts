/**
 * A scheme can require part markings, and a marked text field placed in a whole
 * flags the text the engine says no part marking governs. The field never
 * decides that itself: it sends its text, with the markings the rest of the
 * document holds, and paints exactly the spans the scan returns, the way it
 * paints an invalid part, in the scheme's own word for a part. The flag is the
 * field's validity and leaves the rollups it feeds incomplete, and nothing the
 * integrator writes turns it on.
 *
 * Each spec runs against an engine that answers in the same turn, as the
 * in-process engine does, and one that answers with promises, as a remote
 * runtime does: a difference between the two is a defect.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { schemeOnlyContext } from '../../test-fixtures/context-doubles';
import {
    partRequirementEngine,
    type PartRequirementForm,
} from '../../test-fixtures/part-requirement-engine';
import { EzClassifyUI } from '../ezclassify-ui';
import type { MarkedTextArea } from './marked-text-area';
import { t } from '../i18n';

const FORM = `<form id="root">
    <input id="doc" data-ezclassify-controller="marking" value="">
    <textarea id="body" data-ezclassify-controller="marked-textarea" data-ezclassify-part-of="doc"></textarea>
    <input id="title" data-ezclassify-controller="marked-input" data-ezclassify-part-of="doc" value="">
</form>`;

let ui: EzClassifyUI | undefined;
afterEach(() => {
    ui?.destroy();
    ui = undefined;
    document.body.innerHTML = '';
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle() {
    for (let i = 0; i < 6; i++) await wait(20);
}

/** Edit a field the way typing does, then wait out its scan debounce. */
async function type(
    field: HTMLTextAreaElement | HTMLInputElement,
    text: string,
) {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(400);
    await settle();
}

async function mount(
    form: PartRequirementForm,
    remote: boolean,
    options: { embedded?: boolean; html?: string } = {},
) {
    document.body.innerHTML = options.html ?? FORM;
    const root = document.querySelector<HTMLElement>('#root')!;
    const engine = partRequirementEngine(form, {
        remote,
        embedded: options.embedded,
    });
    const ready = new Promise<void>((resolve) =>
        root.addEventListener('ezclassify:ready', () => resolve(), {
            once: true,
        }),
    );
    ui = new EzClassifyUI(schemeOnlyContext(engine), { root });
    await ready;
    await settle();
    const body = root.querySelector<HTMLTextAreaElement>('#body')!;
    const field = ui.components.get(body) as MarkedTextArea;
    return { root, engine, body, field, ui };
}

/** The text the field paints as unmarked, one entry per painted run. */
function painted(root: HTMLElement): string[] {
    return [...root.querySelectorAll('.marked-textarea-unmarked')].map(
        (el) => el.textContent ?? '',
    );
}

/** The `document` each scan of the body carried, in order. */
function documentsSent(engine: ReturnType<typeof partRequirementEngine>) {
    return engine.calls
        .filter(({ method }) => method === 'scan')
        .map(({ args }) => (args[1] as { document?: unknown }).document);
}

const TWO = 'First paragraph.\n\n[LOW] Second paragraph.\n\nThird paragraph.';

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`marked text with no part marking, from ${engineKind}`, () => {
        it('paints exactly the spans the scan returns under each part requirement', async () => {
            const expected: Record<PartRequirementForm, string[]> = {
                'none': [],
                'optional': [],
                'always': ['First paragraph.', 'Third paragraph.'],
                // No whole yet, so nothing is required.
                'whole-present': [],
                // The second paragraph's marking is a part.
                'part-present': ['First paragraph.', 'Third paragraph.'],
                // The marking governs the third paragraph too.
                'until-next': ['First paragraph.'],
            };
            for (const form of Object.keys(expected) as PartRequirementForm[]) {
                const { root, body, engine } = await mount(form, remote);
                await type(body, TWO);
                expect(painted(root), form).toEqual(expected[form]);
                expect(body.validity.valid, form).toBe(
                    expected[form].length === 0,
                );
                // A field whose whole is empty and has no siblings marked
                // sends no document.
                expect(
                    documentsSent(engine).every((d) => d === undefined),
                ).toBe(true);
                ui!.destroy();
                ui = undefined;
            }
        });

        it('says what is wrong in the scheme word for a part, offers the add-marking fix, and makes the field invalid', async () => {
            const { root, body, ui } = await mount('always', remote);
            await type(body, 'Loose text.');
            expect(painted(root)).toEqual(['Loose text.']);
            const report = root.querySelector('.ez-validation-errors--inline');
            expect(report?.textContent).toContain(
                'This text has no clause marking.',
            );
            expect(body.validity.customError).toBe(true);
            expect(body.validationMessage).toBe(
                'Some of this text has no clause marking.',
            );
            expect(body.getAttribute('aria-invalid')).toBe('true');
            // The notice an unread scan shows is not repeated for this.
            expect(
                root.querySelector<HTMLElement>('.marked-textarea-scan-notice')
                    ?.hidden,
            ).toBe(true);
            // The whole the text belongs to is not a clean computed marking.
            expect(ui.store.getWholeRollup('doc').stale).toBe(true);

            await type(body, '[LOW] Loose text.');
            expect(painted(root)).toEqual([]);
            expect(body.validity.valid).toBe(true);
            expect(ui.store.getWholeRollup('doc').stale).toBeUndefined();
        });

        it('adds a marking at the start of the span from the fix', async () => {
            const { root, body, field } = await mount('always', remote);
            await type(body, 'Done.\n\nLoose text.');
            const findings = (
                field as unknown as {
                    findings: readonly {
                        heading?: string;
                        report: { fixes: readonly { label: string }[] };
                        apply?: (fix: unknown) => void;
                    }[];
                }
            ).findings;
            const loose = findings.filter((f) =>
                f.report.fixes.some(
                    (fix) => fix.label === t('hint.addMarking'),
                ),
            );
            expect(loose.map((f) => f.heading)).toEqual([
                'Paragraph 1',
                'Paragraph 2',
            ]);
            loose[1].apply!(
                (loose[1].report.fixes[0] as unknown as { fix: unknown }).fix,
            );
            await settle();
            expect(body.value.slice(7, 8)).toBe('[');
            expect(
                root.querySelector('.marked-textarea-chip--editing'),
            ).not.toBe(null);
        });

        it('explains without a fix where the scheme writes no part marking into text', async () => {
            const { root, body, field } = await mount('always', remote, {
                embedded: false,
            });
            await type(body, 'Loose text.');
            expect(painted(root)).toEqual(['Loose text.']);
            const findings = (
                field as unknown as {
                    findings: readonly {
                        report: {
                            messages: readonly string[];
                            fixes: readonly unknown[];
                        };
                        apply?: unknown;
                    }[];
                }
            ).findings;
            expect(findings.map((f) => f.report.messages)).toEqual([
                ['This text has no clause marking.'],
            ]);
            expect(findings[0].report.fixes).toEqual([]);
            expect(findings[0].apply).toBeUndefined();
        });
    });
}

/** Scans of `field`'s text: those whose text is not the sibling title's. */
function scansOf(
    engine: ReturnType<typeof partRequirementEngine>,
    of: (text: string) => boolean,
) {
    return engine.calls.filter(
        ({ method, args }) => method === 'scan' && of(args[0] as string),
    );
}

/** Type into the whole's field one keystroke at a time, then commit it. */
async function typeWhole(root: HTMLElement, text: string) {
    const editor = root
        .querySelector('#doc')!
        .closest('.marking-field-wrap')!
        .querySelector<HTMLTextAreaElement>('textarea.marking-field-host')!;
    editor.focus();
    for (let i = 1; i <= text.length; i++) {
        editor.value = text.slice(0, i);
        editor.setSelectionRange(i, i);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(30);
    }
    editor.dispatchEvent(
        new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        }),
    );
    await wait(400);
    await settle();
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`the wire budget of unmarked text, from ${engineKind}`, () => {
        it('scans once per edit, once per whole commit, once per changed set of sibling parts, and never twice for the same question', async () => {
            const { root, body, field, engine } = await mount(
                'whole-present',
                remote,
            );
            const title = root.querySelector<HTMLInputElement>('#title')!;
            const isBody = (text: string) => text.includes('Body');
            const isTitle = (text: string) => text.includes('Title');
            const counts: Record<string, number> = {};
            const step = (name: string, before: number) => {
                counts[name] = scansOf(engine, isBody).length - before;
            };

            // Type a paragraph: the debounced scan is the only request.
            let before = scansOf(engine, isBody).length;
            await type(body, 'Body text.');
            step('type a paragraph', before);
            expect(painted(root)).toEqual([]);

            // Change the whole, a keystroke at a time: one scan, once the
            // whole commits, which now carries it.
            before = scansOf(engine, isBody).length;
            await typeWhole(root, 'LOW');
            step('change the whole', before);
            expect(scansOf(engine, isBody).at(-1)!.args[1]).toMatchObject({
                document: { whole: 'LOW' },
            });
            expect(painted(root)).toEqual(['Body text.']);

            // Mark the paragraph: the edit's own scan.
            before = scansOf(engine, isBody).length;
            await type(body, '[LOW] Body text.');
            step('mark a paragraph', before);
            expect(painted(root)).toEqual([]);

            // Mark the sibling title: the body hears a new set of sibling
            // parts once. Typing under that mark changes no set.
            before = scansOf(engine, isBody).length;
            await type(title, '[HIGH] Title');
            step('mark the sibling', before);
            expect(scansOf(engine, isBody).at(-1)!.args[1]).toMatchObject({
                document: { whole: 'LOW', parts: ['HIGH'] },
            });
            before = scansOf(engine, isBody).length;
            await type(title, '[HIGH] Title, longer');
            await type(title, '[HIGH] Title, longer still');
            step('type under the sibling mark', before);

            // The same text with the same document is not asked again.
            before = engine.calls.length;
            field.refreshDocumentMarkings();
            await wait(400);
            await settle();
            expect(engine.calls.length - before).toBe(0);

            expect(counts).toEqual({
                'type a paragraph': 1,
                'change the whole': 1,
                'mark a paragraph': 1,
                'mark the sibling': 1,
                'type under the sibling mark': 0,
            });
            // The title asks about its own text only while it has no mark.
            expect(scansOf(engine, isTitle)).toEqual([]);
        });

        it('sends no document and never scans again for one under a scheme with no parts', async () => {
            const { root, body, engine } = await mount('none', remote);
            await type(body, 'Body text.');
            const scans = engine.calls.filter(
                ({ method }) => method === 'scan',
            ).length;
            await typeWhole(root, 'LOW');
            await type(
                root.querySelector<HTMLInputElement>('#title')!,
                'Title',
            );
            const after = engine.calls.filter(
                ({ method }) => method === 'scan',
            );
            expect(after.length).toBe(scans);
            expect(
                after.every(
                    ({ args }) =>
                        (args[1] as { document?: unknown }).document ===
                        undefined,
                ),
            ).toBe(true);
            expect(painted(root)).toEqual([]);
        });
    });
}

for (const remote of [false, true]) {
    const engineKind = remote ? 'a remote runtime' : 'the in-process engine';

    describe(`a marked input with no part marking, from ${engineKind}`, () => {
        it('flags its text while it carries no mark the document requires, and clears once it does', async () => {
            const { root, ui } = await mount('part-present', remote);
            const title = root.querySelector<HTMLInputElement>('#title')!;
            const flagged = () =>
                [...root.querySelectorAll('.marked-input-unmarked')].map(
                    (el) => el.textContent,
                );
            // No part anywhere yet, so none is required.
            await type(title, 'Title');
            expect(flagged()).toEqual([]);
            expect(title.validity.valid).toBe(true);

            // A part in the body makes one required for the title too.
            const body = root.querySelector<HTMLTextAreaElement>('#body')!;
            await type(body, '[LOW] Body text.');
            await wait(400);
            await settle();
            expect(flagged()).toEqual(['Title']);
            expect(title.validationMessage).toBe(
                'Some of this text has no clause marking.',
            );
            expect(
                root.querySelector('.marked-input-wrap')?.parentElement
                    ?.textContent,
            ).toContain('This text has no clause marking.');
            expect(ui.store.getWholeRollup('doc').stale).toBe(true);

            await type(title, '[HIGH] Title');
            expect(flagged()).toEqual([]);
            expect(title.validity.valid).toBe(true);
            expect(ui.store.getWholeRollup('doc').stale).toBeUndefined();
        });
    });
}
