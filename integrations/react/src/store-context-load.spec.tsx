/**
 * React stores over a remote Context nothing has loaded: the one a root builds
 * and one a host builds over the same Context. Each loads the Context itself,
 * so a facet that subscribes and a field that seeds before the load settles
 * answer once it has, with no error on the way.
 */
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { contextStoreBuckets, EMPTY_EZCLASSIFY_STATE } from '@ezclassify/ui';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import {
    EzClassify,
    EzClassifyProvider,
    ReactEzClassifyStore,
    useEzClassifyFacet,
    type UseEzClassifyFacetReturn,
} from './index';
import {
    connectUnloadedDemoContext,
    demoRuntimeSettled,
} from '../../../test-support/demo-runtime';

const clients: EzClassifyClient[] = [];
/** Rejections nobody handled, which the store must never leave behind. */
const rejections: unknown[] = [];
const hear = (reason: unknown) => rejections.push(reason);

beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', hear);
});

afterEach(() => {
    cleanup();
    for (const client of clients.splice(0)) client.destroy();
    process.off('unhandledRejection', hear);
    expect(rejections).toEqual([]);
});

async function unloadedClient(): Promise<EzClassifyClient> {
    const client = await connectUnloadedDemoContext({
        contextId: 'cedar-valley',
    });
    clients.push(client);
    return client;
}

/** Let every answer arrive, with React applying what each one changes. */
async function settle(): Promise<void> {
    await act(() => demoRuntimeSettled());
}

describe('a React store over a Context nothing has loaded', () => {
    it('gives a root its field and facet once the load settles', async () => {
        const client = await unloadedClient();
        let facet!: UseEzClassifyFacetReturn;
        function Picker(): null {
            facet = useEzClassifyFacet('document', 'level');
            return null;
        }
        const page = render(
            <EzClassifyProvider context={client}>
                <EzClassify>
                    <input
                        id="document"
                        defaultValue="INTERNAL"
                        data-ezclassify-controller="marking"
                    />
                    <Picker />
                </EzClassify>
            </EzClassifyProvider>,
        );
        await settle();
        expect(facet.loading).toBe(false);
        expect(facet.options.length).toBeGreaterThan(0);
        expect(facet.value).toContain('INTERNAL');

        act(() => facet.setValue(['CONFIDENTIAL']));
        await settle();
        expect(facet.rendered).toContain('CONFIDENTIAL');
        expect(
            page.container.querySelector<HTMLInputElement>('#document')?.value,
        ).toContain('CONFIDENTIAL');
    });

    it('publishes and answers facets in a store a host builds over the Context', async () => {
        const client = await unloadedClient();
        const store = new ReactEzClassifyStore({
            buckets: contextStoreBuckets(client),
        });
        expect(store.get('document')).toBe(EMPTY_EZCLASSIFY_STATE);
        const facets: unknown[] = [];
        store.subscribeFacet('document', 'level', (state) =>
            facets.push(state),
        );

        await store.publishRendered('document', 'INTERNAL');
        await demoRuntimeSettled();

        expect(store.get('document').rendered).toBe('INTERNAL');
        expect(
            store.getFacet('document', 'level').allowableOptions?.length,
        ).toBeGreaterThan(0);
        expect(facets.length).toBeGreaterThan(0);
        store.destroy();
    });
});
