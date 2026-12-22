/**
 * The reference drawer shows the reference material of every Context the page
 * loaded: per Context its handbook, guidebook, access handbook and crosswalk
 * handbook, as that Context's composition holds them, grouped and labeled by
 * Context when there are several. Mounted through EzClassifyUI it is handed
 * every Context the instance holds, without a `data-ezclassify-context`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    ContextAdapter,
    ContextCrosswalkDescriptor,
} from '@ezclassify/types';
import {
    ContextReference,
    type ContextReferenceOptions,
} from './context-reference';
import { EzClassifyUI } from '../ezclassify-ui';
import { openContext } from '../../test-fixtures/context-doubles';
import { connectDemoContext } from '../../../../test-support/demo-runtime';
import {
    referenceAccess,
    referenceGuide,
    referenceScheme,
} from '../../test-fixtures/reference-documents';

if (typeof window !== 'undefined' && !window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: () => ({
            matches: false,
            addListener: () => {},
            removeListener: () => {},
        }),
    });
}

function schemeDoc(name?: string): unknown {
    const doc = referenceScheme() as { scheme: { name: string } };
    if (name) doc.scheme.name = name;
    return doc;
}

function crosswalk(id: string, name: string): ContextCrosswalkDescriptor {
    return {
        id,
        version: '1.0.0',
        name,
        source: 'ref-scheme-1',
        target: 'county',
        mappings: [
            {
                id: `${id}-m1`,
                source: 'Level: Open',
                targets: ['Tier: Public'],
                disposition: 'carry',
                reason: 'Same audience.',
            },
        ],
        selections: [],
    };
}

/**
 * A Context over the reference composition whose crosswalk list a spec sets:
 * the engine's own Context answers for everything else.
 */
async function contextWith(options: {
    schemeName?: string;
    guide?: boolean;
    access?: boolean;
    crosswalks?:
        | ContextCrosswalkDescriptor[]
        | Promise<ContextCrosswalkDescriptor[]>
        | Error;
}): Promise<ContextAdapter> {
    const context = openContext(
        (await connectDemoContext({
            draft: {
                scheme: schemeDoc(options.schemeName),
                ...(options.guide ? { guides: [referenceGuide()] } : {}),
                ...(options.access ? { access: referenceAccess() } : {}),
            },
        })) as unknown as ContextAdapter,
    );
    const crosswalks = options.crosswalks ?? [];
    context.describeCrosswalks = () => {
        if (crosswalks instanceof Error) throw crosswalks;
        return crosswalks as ContextCrosswalkDescriptor[];
    };
    return context;
}

function toggle(host: HTMLElement): void {
    host.querySelector<HTMLButtonElement>('.ez-context-ref__handle')!.click();
}

function tabIds(host: HTMLElement): string[] {
    return [...host.querySelectorAll<HTMLElement>('[role="tab"]')].map(
        (t) => t.dataset.tabId ?? '',
    );
}

function tab(host: HTMLElement, id: string): HTMLElement {
    return host.querySelector<HTMLElement>(
        `[role="tab"][data-tab-id="${id}"]`,
    )!;
}

function panelOf(host: HTMLElement, id: string): HTMLElement {
    const controls = tab(host, id).getAttribute('aria-controls')!;
    return host.ownerDocument.getElementById(controls)!;
}

/** Let the composed reference components finish their async mounts. */
async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

describe('ContextReference crosswalk handbook tab', () => {
    let host: HTMLDivElement;
    let drawer: ContextReference;

    beforeEach(() => {
        document.body.innerHTML = '';
        host = document.createElement('div');
        document.body.appendChild(host);
        drawer = new ContextReference();
    });

    afterEach(() => drawer.destroy());

    it('adds a crosswalk tab for a Context that holds a crosswalk', async () => {
        await drawer.init(
            host,
            await contextWith({
                crosswalks: [crosswalk('cv-to-county', 'To county')],
            }),
        );
        toggle(host);
        tab(host, 'crosswalk').click();
        await settle();
        expect(tabIds(host)).toEqual(['handbook', 'crosswalk']);
        expect(tab(host, 'crosswalk').textContent).toBe('Crosswalk');
        const panel = panelOf(host, 'crosswalk');
        expect(
            panel
                .querySelector('.ez-crosswalk-handbook')
                ?.getAttribute('data-crosswalk-id'),
        ).toBe('cv-to-county');
    });

    it('focuses the first tab when the only tab arrives after opening', async () => {
        let answer!: (c: ContextCrosswalkDescriptor[]) => void;
        const context = await contextWith({});
        context.describeCrosswalks = () =>
            new Promise<ContextCrosswalkDescriptor[]>((r) => (answer = r));
        const options: ContextReferenceOptions = { tabs: ['crosswalk'] };
        await drawer.init(host, context, options);
        host.querySelector<HTMLButtonElement>(
            '.ez-context-ref__handle',
        )!.focus();
        toggle(host);
        answer([crosswalk('cv-to-county', 'To county')]);
        await settle();
        expect(document.activeElement).toBe(tab(host, 'crosswalk'));
    });

    it('shows each of several crosswalks in one tab', async () => {
        await drawer.init(
            host,
            await contextWith({
                crosswalks: [
                    crosswalk('cv-to-county', 'To county'),
                    crosswalk('county-to-cv', 'From county'),
                ],
            }),
        );
        toggle(host);
        tab(host, 'crosswalk').click();
        await settle();
        expect(tab(host, 'crosswalk').textContent).toBe('Crosswalks');
        const shown = [
            ...panelOf(host, 'crosswalk').querySelectorAll<HTMLElement>(
                '.ez-crosswalk-handbook',
            ),
        ].map((h) => h.dataset.crosswalkId);
        expect(shown).toEqual(['cv-to-county', 'county-to-cv']);
    });

    it('adds the tab when a remote Context answers later', async () => {
        let answer!: (c: ContextCrosswalkDescriptor[]) => void;
        const context = await contextWith({});
        context.describeCrosswalks = () =>
            new Promise<ContextCrosswalkDescriptor[]>((r) => (answer = r));
        const inventory = vi.spyOn(context, 'describeCrosswalks');
        await drawer.init(host, context);
        expect(inventory).not.toHaveBeenCalled();
        toggle(host);
        expect(tabIds(host)).toEqual(['handbook']);
        expect(document.activeElement).toBe(tab(host, 'handbook'));
        answer([crosswalk('cv-to-county', 'To county')]);
        await settle();
        expect(tabIds(host)).toEqual(['handbook', 'crosswalk']);
        expect(document.activeElement).toBe(tab(host, 'handbook'));
        toggle(host);
        toggle(host);
        expect(inventory).toHaveBeenCalledOnce();
    });

    it('shows no crosswalk tab for a Context that holds none', async () => {
        await drawer.init(
            host,
            await contextWith({ guide: true, access: true }),
        );
        toggle(host);
        expect(tabIds(host)).toEqual(['handbook', 'guidebook', 'access']);
    });

    it('shows no crosswalk tab, and says why, when a Context cannot list them', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        await drawer.init(
            host,
            await contextWith({ crosswalks: new Error('route unavailable') }),
        );
        toggle(host);
        expect(tabIds(host)).toEqual(['handbook']);
        expect(error).toHaveBeenCalledWith(
            '[ContextReference] the Context could not list its crosswalks:',
            expect.any(Error),
        );
        error.mockRestore();
    });
});

describe('ContextReference with several Contexts', () => {
    let host: HTMLDivElement;
    let drawer: ContextReference;

    beforeEach(() => {
        document.body.innerHTML = '';
        host = document.createElement('div');
        document.body.appendChild(host);
        drawer = new ContextReference();
    });

    afterEach(() => drawer.destroy());

    async function twoContexts() {
        return {
            contexts: {
                records: await contextWith({
                    schemeName: 'Records Scheme',
                    guide: true,
                    access: true,
                }),
                county: await contextWith({
                    schemeName: 'County Scheme',
                    crosswalks: [crosswalk('cv-to-county', 'To county')],
                }),
            },
        };
    }

    it("groups each Context's tabs in host order, labeled and prefixed by its key", async () => {
        await drawer.init(host, await twoContexts());
        toggle(host);
        await settle();
        expect(tabIds(host)).toEqual([
            'records-handbook',
            'records-guidebook',
            'records-access',
            'county-handbook',
            'county-crosswalk',
        ]);
        const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
        expect(tabs.map((t) => t.dataset.contextKey)).toEqual([
            'records',
            'records',
            'records',
            'county',
            'county',
        ]);
        expect(
            tab(host, 'county-handbook').querySelector(
                '.ez-context-ref__tab-context',
            )?.textContent,
        ).toBe('county');
        // The accessible name says which Context the tab belongs to.
        expect(tab(host, 'county-handbook').getAttribute('aria-label')).toBe(
            'county: Handbook',
        );
        // Only the first tab of a later Context opens a new group.
        expect(
            tabs.map((t) =>
                t.classList.contains('ez-context-ref__tab--context-start'),
            ),
        ).toEqual([false, false, false, true, false]);
    });

    it("mounts each tab's handbook with its own Context", async () => {
        await drawer.init(host, await twoContexts());
        toggle(host);
        tab(host, 'county-handbook').click();
        tab(host, 'county-crosswalk').click();
        await settle();
        const name = (id: string) =>
            panelOf(host, id).querySelector('.ez-handbook__overview-name')
                ?.textContent;
        expect(name('records-handbook')).toBe('Records Scheme');
        expect(name('county-handbook')).toBe('County Scheme');
        expect(
            panelOf(host, 'county-crosswalk').querySelector(
                '.ez-crosswalk-handbook',
            ),
        ).not.toBeNull();
    });

    it('keeps the host custom tabs after the Context groups', async () => {
        const custom = document.createElement('div');
        custom.setAttribute('data-ezclassify-tab', '');
        custom.setAttribute('data-ezclassify-tab-id', 'developers');
        custom.setAttribute('data-ezclassify-tab-label', 'Developers');
        host.appendChild(custom);
        await drawer.init(host, await twoContexts());
        expect(tabIds(host).at(-1)).toBe('developers');
        expect(tab(host, 'developers').dataset.contextKey).toBeUndefined();
        expect(tab(host, 'developers').hasAttribute('aria-label')).toBe(false);
    });

    it('orders and suppresses tabs by their prefixed ids', async () => {
        const source = await twoContexts();
        const excluded = vi.spyOn(
            source.contexts.records,
            'describeCrosswalks',
        );
        const options: ContextReferenceOptions = {
            tabs: ['county-crosswalk', 'records-handbook'],
        };
        await drawer.init(host, source, options);
        toggle(host);
        await settle();
        expect(tabIds(host)).toEqual(['county-crosswalk', 'records-handbook']);
        expect(excluded).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(tab(host, 'county-crosswalk'));
    });

    it("refuses a custom tab that claims a Context's built-in id", async () => {
        const custom = document.createElement('div');
        custom.setAttribute('data-ezclassify-tab', '');
        custom.setAttribute('data-ezclassify-tab-id', 'county-crosswalk');
        host.appendChild(custom);
        await expect(drawer.init(host, await twoContexts())).rejects.toThrow(
            /custom tab id "county-crosswalk" is reserved/,
        );
    });

    it('gives Context keys a DOM id cannot carry distinct tab and panel ids', async () => {
        await drawer.init(host, {
            contexts: {
                'field office': await contextWith({}),
                'field_office': await contextWith({}),
            },
        });
        const ids = [...host.querySelectorAll('[role="tab"]')].map((t) => t.id);
        expect(ids).toEqual([
            'ez-context-ref-tab-field_office-handbook',
            'ez-context-ref-tab-field_office-handbook-2',
        ]);
        for (const id of ['field office-handbook', 'field_office-handbook']) {
            expect(panelOf(host, id).getAttribute('aria-labelledby')).toBe(
                tab(host, id).id,
            );
        }
    });
});

describe('ContextReference through EzClassifyUI', () => {
    let root: HTMLDivElement;
    let forms: EzClassifyUI | null = null;

    beforeEach(() => {
        document.body.innerHTML = '';
        root = document.createElement('div');
        document.body.appendChild(root);
    });

    afterEach(() => {
        forms?.destroy();
        forms = null;
    });

    function ready(): Promise<void> {
        return new Promise((resolve) =>
            root.addEventListener('ezclassify:ready', () => resolve(), {
                once: true,
            }),
        );
    }

    it('shows every Context the instance holds, with no data-ezclassify-context', async () => {
        const errors: unknown[] = [];
        root.addEventListener('ezclassify:host-error', (e) =>
            errors.push((e as CustomEvent).detail),
        );
        const reference = document.createElement('div');
        reference.setAttribute(
            'data-ezclassify-controller',
            'context-reference',
        );
        root.appendChild(reference);

        const done = ready();
        forms = new EzClassifyUI(
            {
                contexts: {
                    records: await contextWith({ guide: true }),
                    county: await contextWith({
                        crosswalks: [crosswalk('cv-to-county', 'To county')],
                    }),
                },
            },
            { root },
        );
        await done;

        expect(errors).toEqual([]);
        toggle(reference);
        expect(tabIds(reference)).toEqual([
            'records-handbook',
            'records-guidebook',
            'county-handbook',
            'county-crosswalk',
        ]);
    });

    it('mounts a crosswalk handbook declared in a Context section', async () => {
        const section = document.createElement('section');
        section.setAttribute('data-ezclassify-context', 'county');
        const handbook = document.createElement('div');
        handbook.setAttribute(
            'data-ezclassify-controller',
            'crosswalk-handbook',
        );
        handbook.setAttribute(
            'data-ezclassify-crosswalk-handbook-crosswalk-id',
            'county-to-cv',
        );
        section.appendChild(handbook);
        root.appendChild(section);

        const done = ready();
        forms = new EzClassifyUI(
            {
                contexts: {
                    records: await contextWith({}),
                    county: await contextWith({
                        crosswalks: [
                            crosswalk('cv-to-county', 'To county'),
                            crosswalk('county-to-cv', 'From county'),
                        ],
                    }),
                },
            },
            { root },
        );
        await done;
        await settle();

        const shown = section.querySelector<HTMLElement>(
            '.ez-crosswalk-handbook',
        );
        expect(shown?.dataset.crosswalkId).toBe('county-to-cv');
        expect(
            shown?.querySelector('.ez-crosswalk-handbook__name')?.textContent,
        ).toBe('From county');
    });
});

/** A one-category scheme for the engine-backed crosswalk Context below. */
function tinyScheme(id: string, category: string, concepts: string[]) {
    return {
        scheme: {
            id,
            version: '1.0.0',
            name: `${id} scheme`,
            description: 'Test test fixture.',
            requirements: [{ id: 'category-required', all_of: [category] }],
            data: {
                categories: [
                    {
                        id: category,
                        label: category,

                        single: true,
                        rollup: 'max',
                    },
                ],
                concepts: concepts.map((concept, rank) => ({
                    id: concept,
                    name: concept,
                    views: { default: concept },
                    categories: [category],
                    rank,
                })),
            },
            rules: [],
            parse: {
                normalize: [],
            },
            render: {
                default: 'default',
                formats: [
                    {
                        id: 'default',
                        mode: 'inline',
                        surface: 'default',
                        view: 'default',
                        separator: ' ',
                        fields: [{ category, separator: ' ' }],
                    },
                ],
            },
        },
    };
}

/** The engine's own Context over two schemes and the crosswalk between them. */
async function engineCrosswalkContext(): Promise<ContextAdapter> {
    return (await connectDemoContext({
        draft: {
            schemes: [
                {
                    key: 'tier',
                    scheme: tinyScheme('tier', 'level', ['LOW', 'HIGH']),
                },
                {
                    key: 'label',
                    scheme: tinyScheme('label', 'tag', ['PUBLIC', 'LIMITED']),
                },
            ],
            primaryScheme: 'tier',
            crosswalks: [
                {
                    crosswalk: {
                        id: 'tier-to-label',
                        version: '1.0.0',
                        name: 'Tier to label',
                        guidance: 'Route review outcomes to the owner.',
                        source_scheme: { id: 'tier', version: '1.0.0' },
                        target_scheme: { id: 'label', version: '1.0.0' },
                        mappings: [
                            {
                                id: 'low-public',
                                source: { category: 'level', concept: 'LOW' },
                                targets: [
                                    { category: 'tag', concept: 'PUBLIC' },
                                ],
                                disposition: 'carry',
                                reason: 'Low tier is releasable.',
                            },
                            {
                                id: 'high-limited',
                                source: { category: 'level', concept: 'HIGH' },
                                targets: [
                                    { category: 'tag', concept: 'LIMITED' },
                                ],
                                disposition: 'review',
                                reason: 'The owner decides the audience.',
                            },
                        ],
                    },
                },
            ],
        },
    })) as unknown as ContextAdapter;
}

describe('ContextReference over the engine Context of a crosswalk', () => {
    let host: HTMLDivElement;
    let drawer: ContextReference;

    beforeEach(() => {
        document.body.innerHTML = '';
        host = document.createElement('div');
        document.body.appendChild(host);
        drawer = new ContextReference();
    });

    afterEach(() => drawer.destroy());

    it('shows the crosswalk the engine describes, in declared order', async () => {
        await drawer.init(host, await engineCrosswalkContext());
        toggle(host);
        await vi.waitFor(() => {
            expect(tabIds(host)).toEqual(['handbook', 'crosswalk']);
        });
        tab(host, 'crosswalk').click();
        await vi.waitFor(() => {
            const handbook = panelOf(
                host,
                'crosswalk',
            ).querySelector<HTMLElement>('.ez-crosswalk-handbook')!;
            expect(handbook.dataset.crosswalkId).toBe('tier-to-label');
            expect(
                handbook.querySelector('.ez-crosswalk-handbook__direction')
                    ?.textContent,
            ).toBe('Translates tier@1.0.0 to label@1.0.0');
            expect(
                [
                    ...handbook.querySelectorAll<HTMLElement>(
                        '[data-mapping-id]',
                    ),
                ].map((m) => `${m.dataset.mappingId}:${m.dataset.disposition}`),
            ).toEqual(['low-public:carry', 'high-limited:review']);
            expect(
                panelOf(host, 'handbook').querySelector(
                    '.ez-handbook__overview-name',
                )?.textContent,
            ).toBe('tier scheme');
        });
    });
});
