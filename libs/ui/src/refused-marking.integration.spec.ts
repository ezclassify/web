import { afterEach, describe, expect, it, vi } from 'vitest';
import { EzClassifyUI } from '@ezclassify/ui';
import {
    connectDemoContext,
    demoRuntimeSettled,
} from '../../../test-support/demo-runtime';

describe('the facts of a field whose marking was refused', () => {
    let ui: EzClassifyUI | undefined;

    afterEach(() => {
        ui?.destroy();
        document.body.replaceChildren();
    });

    it('are refused by an access check until the author corrects the marking', async () => {
        const context = await connectDemoContext({
            contextId: 'cedar-valley-handling',
        });
        const root = document.createElement('div');
        // Cedar Valley lets no handling instruction stand beside PUBLIC.
        root.innerHTML =
            '<input id="mark" value="PUBLIC//DO NOT FORWARD" data-ezclassify-controller="tags" data-ezclassify-marking />';
        document.body.append(root);
        ui = new EzClassifyUI(context, { root });
        const held = () => ui!.store.get('mark');
        const access = () =>
            context.access.check([...held().assertions], {
                clearance: 'PUBLIC',
            });
        await vi.waitFor(() => expect(held().assertions).toHaveLength(2));
        await demoRuntimeSettled();

        expect(held().valid).toBe(false);
        expect(held().assertions.every((fact) => fact.refused)).toBe(true);
        await expect(access()).rejects.toMatchObject({ code: 'INVALID_INPUT' });

        root.querySelector<HTMLElement>(
            '.proto-tag[data-concept-id="DO_NOT_FORWARD"] button',
        )!.click();
        await vi.waitFor(() => expect(held().assertions).toHaveLength(1));
        await demoRuntimeSettled();

        expect(held().valid).toBe(true);
        expect(held().assertions[0]).not.toHaveProperty('refused');
        expect((await access()).granted).toBe(true);
    });

    it.each([
        ['with an unread word', 'CONFIDENTIAL//REDACTT', /REDACTT/],
        ['that reads as nothing', 'scribble', /scribble/],
    ])(
        'refuse the whole a part %s belongs to, until the author corrects it',
        async (_, typed, unread) => {
            const context = await connectDemoContext({
                contextId: 'cedar-valley-handling',
            });
            const root = document.createElement('form');
            root.dataset['ezclassifyWhole'] = 'document';
            root.innerHTML = `<label for="document">Document</label>
                <input id="document" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
                <label for="summary">Summary</label>
                <input id="summary" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
                <label for="annex">Annex</label>
                <input id="annex" value="${typed}" data-ezclassify-controller="marking" />
                <div data-ezclassify-controller="banner" data-ezclassify-aggregate="document"></div>
                <input id="total" type="hidden" data-ezclassify-aggregate="document" />
                <input id="page" type="hidden" data-ezclassify-aggregate />`;
            document.body.append(root);
            ui = new EzClassifyUI(context, { root });
            const whole = () => ui!.store.getWholeRollup('document');
            const access = () =>
                context.access.check([...whole().assertions], {
                    clearance: 'CONFIDENTIAL',
                });
            const banner = () =>
                root.querySelector('.status-banner')!.textContent;
            const outputs = () =>
                ['total', 'page'].map((id) =>
                    root.querySelector(`#${id}`)!.getAttribute('aria-invalid'),
                );
            await vi.waitFor(() => expect(whole().rendered).not.toBe(''));
            await demoRuntimeSettled();

            expect(whole()).toMatchObject({ valid: false, stale: true });
            expect(whole().assertions.every((fact) => fact.refused)).toBe(true);
            const told = whole().errors.map((error) => error.message);
            expect(told[0]).toContain('Contributor 2');
            expect(whole().assertions.length).toBeGreaterThan(0);
            await expect(access()).rejects.toMatchObject({
                code: 'INVALID_INPUT',
            });
            expect(banner()).toContain('Annex');
            expect(banner()).not.toContain('Summary');
            await vi.waitFor(() => expect(outputs()).toEqual(['true', 'true']));
            expect(ui.store.get('annex').errors.map((e) => e.message)).toEqual(
                expect.arrayContaining([expect.stringMatching(unread)]),
            );

            await ui.store.publishRendered('annex', 'CONFIDENTIAL');
            await vi.waitFor(() => expect(whole().valid).toBe(true));
            await demoRuntimeSettled();
            expect(whole().stale).toBeUndefined();
            expect((await access()).granted).toBe(true);
            expect(banner()).not.toContain('Annex');
            await vi.waitFor(() => expect(outputs()).toEqual([null, null]));
        },
    );

    it.each([
        ['its own label', 'aria-label="Annex"', '', 'Annex'],
        [
            'the label of the field that edits it',
            '',
            '<label for="view">Overall</label><input id="view" data-ezclassify-controller="marking" data-ezclassify-bound-to="raw-id" />',
            'Overall',
        ],
        ['no id when nothing labels it', '', '', 'Marking input'],
    ])('are named on a banner by %s', async (_, label, view, name) => {
        const context = await connectDemoContext({
            contextId: 'cedar-valley-handling',
        });
        const root = document.createElement('form');
        root.innerHTML = `<input id="raw-id" ${label} value="CONFIDENTIAL//REDACTT" data-ezclassify-controller="marking" />${view}
            <div data-ezclassify-controller="banner" data-ezclassify-aggregate></div>`;
        document.body.append(root);
        ui = new EzClassifyUI(context, { root });
        const banner = () => root.querySelector('.status-banner')!.textContent;
        await vi.waitFor(() =>
            expect(banner()).toContain(`corrected: ${name}.`),
        );
        await demoRuntimeSettled();
        expect(banner()).not.toContain('raw-id');
    });

    /** The page is mounted and its served values are read. */
    const readyEvent = (root: HTMLElement) =>
        new Promise((resolve) =>
            root.addEventListener('ezclassify:ready', resolve, { once: true }),
        );

    /** A form of two parts, as its host serves it: with no value restored. */
    async function reopen(
        early?: (store: EzClassifyUI['store']) => void,
        contextId = 'cedar-valley-handling',
    ) {
        ui?.destroy();
        document.body.replaceChildren();
        const context = await connectDemoContext({
            contextId,
        });
        const root = document.createElement('form');
        root.dataset['ezclassifyWhole'] = 'document';
        root.innerHTML = `<input id="document" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
            <input id="summary" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
            <input id="annex" data-ezclassify-controller="marking" />`;
        document.body.append(root);
        const ready = readyEvent(root);
        ui = new EzClassifyUI(context, { root });
        early?.(ui.store);
        await ready;
        await demoRuntimeSettled();
        const { store } = ui;
        return {
            store,
            input: root.querySelector<HTMLInputElement>('#annex')!,
            annex: () => store.get('annex'),
            whole: () => store.getWholeRollup('document'),
            access: () =>
                context.access.check(
                    [...store.getWholeRollup('document').assertions],
                    { clearance: 'CONFIDENTIAL' },
                ),
        };
    }

    type Page = Awaited<ReturnType<typeof reopen>>;
    type Saved = Pick<ReturnType<Page['annex']>, 'rendered' | 'assertions'>;

    async function saveRefused(): Promise<Saved> {
        const first = await reopen();
        await first.store.publishRendered('annex', 'CONFIDENTIAL//REDACTT');
        await demoRuntimeSettled();
        const { rendered, assertions, valid } = first.annex();
        expect(valid).toBe(false);
        expect(assertions.length).toBeGreaterThan(0);
        return JSON.parse(JSON.stringify({ rendered, assertions }));
    }

    async function refusesItsWhole({ annex, whole, access }: Page) {
        await demoRuntimeSettled();
        expect(annex().valid).toBe(false);
        expect(annex().assertions.every((fact) => fact.refused)).toBe(true);
        expect(whole().valid).toBe(false);
        await expect(access()).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }

    it.each<[string, (store: Page['store'], saved: Saved) => Promise<void>]>([
        [
            'its facts alone',
            (store, { assertions }) =>
                store.seedAssertions('annex', assertions),
        ],
        [
            'an edit made of its facts',
            (store, { assertions }) =>
                store.publishAssertions('annex', assertions),
        ],
        [
            'its text and its facts',
            async (store, { rendered, assertions }) => {
                await store.seedRendered('annex', rendered);
                await store.seedAssertions('annex', assertions);
            },
        ],
    ])(
        'reopen as not valid from %s, until the author corrects it',
        async (_, restore) => {
            const saved = await saveRefused();
            const page = await reopen();
            await restore(page.store, saved);
            await refusesItsWhole(page);
            expect(page.annex().errors.length).toBeGreaterThan(0);

            // Saved again untouched, it is no better for the round trip.
            const again = JSON.parse(JSON.stringify(page.annex()));
            const second = await reopen();
            await restore(second.store, again);
            await refusesItsWhole(second);

            await second.store.publishRendered('annex', 'CONFIDENTIAL');
            await demoRuntimeSettled();
            expect(second.annex().valid).toBe(true);
            expect(second.whole().valid).toBe(true);
            expect((await second.access()).granted).toBe(true);
        },
    );

    it('keep the word nobody could read when the text is restored with them', async () => {
        const saved = await saveRefused();
        const page = await reopen();
        await page.store.seedRendered('annex', saved.rendered);
        await page.store.seedAssertions('annex', saved.assertions);
        await demoRuntimeSettled();
        expect(page.annex().rendered).toBe('CONFIDENTIAL//REDACTT');
        expect(page.input.value).toBe('CONFIDENTIAL//REDACTT');
    });

    it('stay seeded when the application restores them before the page is ready', async () => {
        const saved = await saveRefused();
        await refusesItsWhole(
            await reopen((store) => {
                void store.seedAssertions('annex', saved.assertions);
            }),
        );
        const valid = saved.assertions.map(({ refused: _, ...fact }) => fact);
        const page = await reopen((store) => {
            void store.seedAssertions('annex', valid);
        });
        expect(page.annex()).toMatchObject({
            rendered: 'CONFIDENTIAL',
            valid: true,
        });
    });

    it('say beside a valid part that its refused whole was not compared', async () => {
        const page = await reopen(undefined, 'cedar-valley');
        await page.store.publishRendered('annex', 'CONFIDENTIAL');
        await page.store.publishRendered('document', 'CONFIDENTIAL//REDACTT');
        await demoRuntimeSettled();
        expect(page.store.get('document').valid).toBe(false);
        expect(page.annex().valid).toBe(true);
        const notices = [
            ...document.querySelectorAll(
                '.ez-validation-errors__item--warning',
            ),
        ].map((notice) => notice.textContent);
        // The summary and the annex, in the engine's words.
        expect(notices).toEqual([
            'Unable to compare with invalid whole.',
            'Unable to compare with invalid whole.',
        ]);
    });

    it('let the author confirm a reopened marking by entering it in another form', async () => {
        const saved = await saveRefused();
        const page = await reopen(undefined, 'cedar-valley');
        await page.store.seedAssertions('annex', saved.assertions);
        await demoRuntimeSettled();
        expect(page.annex().valid).toBe(false);
        // The long word reads as the same facts as the one on show.
        const field = document.querySelectorAll<HTMLTextAreaElement>(
            'textarea[role=combobox]',
        )[2];
        expect(field.value).toBe('C');
        field.focus();
        field.value = 'CONFIDENTIAL';
        field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await demoRuntimeSettled();
        field.blur();
        await vi.waitFor(() => expect(page.annex().valid).toBe(true));
        await demoRuntimeSettled();
        expect(page.whole().valid).toBe(true);
    });

    it('let the author confirm a reopened marking by entering it again', async () => {
        const saved = await saveRefused();
        const page = await reopen();
        await page.store.seedAssertions('annex', saved.assertions);
        await demoRuntimeSettled();
        const { input } = page;
        const shown = input.value;
        expect(shown).toBe('CONFIDENTIAL');
        // Passing through the field is not an answer.
        input.focus();
        input.blur();
        await demoRuntimeSettled();
        expect(page.annex().valid).toBe(false);

        input.focus();
        for (const value of ['', shown]) {
            input.value = value;
            input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }
        await demoRuntimeSettled();
        input.blur();
        await vi.waitFor(() => expect(page.annex().valid).toBe(true));
        await demoRuntimeSettled();
        expect(page.whole().valid).toBe(true);
    });

    it('show a host the refused text a field keeps over the marking it replaces', async () => {
        const page = await reopen();
        await page.store.publishRendered('annex', 'CONFIDENTIAL');
        await demoRuntimeSettled();
        const seen: boolean[] = [];
        page.store.subscribe('annex', ({ valid }) => seen.push(valid));
        const { input } = page;
        input.focus();
        input.value = 'CONFIDENTIAL//REDACTT';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await demoRuntimeSettled();
        input.blur();
        await vi.waitFor(() => expect(page.annex().valid).toBe(false));
        expect(seen.at(-1)).toBe(false);
        expect(page.annex().rendered).toBe('CONFIDENTIAL//REDACTT');
        await refusesItsWhole(page);

        const saved = JSON.parse(JSON.stringify(page.annex()));
        const next = await reopen();
        await next.store.seedAssertions('annex', saved.assertions);
        await refusesItsWhole(next);
    });

    it('refuse the whole while a title shows a misspelled mark, served or typed', async () => {
        const context = await connectDemoContext({
            contextId: 'cedar-valley',
        });
        const root = document.createElement('form');
        root.dataset['ezclassifyWhole'] = 'document';
        root.innerHTML = `<input id="document" value="CONFIDENTIAL" data-ezclassify-controller="marking" />
            <input id="title" value="(C//REDACTT) Budget" data-ezclassify-controller="marked-input" />`;
        document.body.append(root);
        const ready = readyEvent(root);
        ui = new EzClassifyUI(context, { root });
        await ready;
        await demoRuntimeSettled();
        const { store } = ui;
        const title = root.querySelector<HTMLInputElement>('#title')!;
        const refuses = () => {
            expect(store.get('title')).toMatchObject({
                valid: false,
                rendered: 'C//REDACTT',
            });
            expect(store.getWholeRollup('document').valid).toBe(false);
            expect(title.value).toBe('(C//REDACTT) Budget');
        };
        refuses();

        const type = async (value: string) => {
            title.focus();
            title.value = value;
            title.dispatchEvent(new InputEvent('input', { bubbles: true }));
            title.blur();
            await new Promise((resolve) => setTimeout(resolve, 400));
            await demoRuntimeSettled();
        };
        await type('(C) Budget');
        expect(store.get('title').valid).toBe(true);
        expect(store.getWholeRollup('document').valid).toBe(true);

        await type('(C//REDACTT) Budget');
        refuses();
    });
});
