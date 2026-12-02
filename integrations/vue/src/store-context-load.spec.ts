/**
 * Vue stores over a remote Context nothing has loaded: the one a root builds
 * through `createEzClassify` and one a host builds over the same Context. Each
 * loads the Context itself, so a facet that subscribes and a field that seeds
 * before the load settles answer once it has, with no error on the way.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { contextStoreBuckets, EMPTY_EZCLASSIFY_STATE } from '@ezclassify/ui';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import { createEzClassify, EzClassify, VueRefStore } from './index';
import {
    useEzClassifyFacet,
    type UseEzClassifyFacetReturn,
} from './composables/useEzClassifyFacet';
import {
    connectUnloadedDemoContext,
    demoRuntimeSettled,
} from '../../../test-support/demo-runtime';

const clients: EzClassifyClient[] = [];
const wrappers: VueWrapper[] = [];
/** Rejections nobody handled, which the store must never leave behind. */
const rejections: unknown[] = [];
const hear = (reason: unknown) => rejections.push(reason);

beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', hear);
});

afterEach(() => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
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

async function settle(): Promise<void> {
    await demoRuntimeSettled();
    await nextTick();
}

describe('a Vue store over a Context nothing has loaded', () => {
    it('gives a root its field and facet once the load settles', async () => {
        const client = await unloadedClient();
        let facet!: UseEzClassifyFacetReturn;
        const Picker = defineComponent({
            setup() {
                facet = useEzClassifyFacet('document', 'level');
                return () => h('div');
            },
        });
        const App = defineComponent({
            setup() {
                return () =>
                    h(EzClassify, null, () => [
                        h('input', {
                            'id': 'document',
                            'value': 'INTERNAL',
                            'data-ezclassify-controller': 'marking',
                        }),
                        h(Picker),
                    ]);
            },
        });
        const wrapper = mount(App, {
            attachTo: document.body,
            global: { plugins: [createEzClassify({ context: client })] },
        });
        wrappers.push(wrapper);
        await settle();

        expect(facet.loading.value).toBe(false);
        expect(facet.options.value.length).toBeGreaterThan(0);
        expect(facet.value.value).toContain('INTERNAL');

        facet.setValue(['CONFIDENTIAL']);
        await settle();
        expect(facet.rendered.value).toContain('CONFIDENTIAL');
        expect(
            document.querySelector<HTMLInputElement>('#document')?.value,
        ).toContain('CONFIDENTIAL');
    });

    it('publishes and answers facets in a store a host builds over the Context', async () => {
        const client = await unloadedClient();
        const store = new VueRefStore({
            buckets: contextStoreBuckets(client),
        });
        expect(store.get('document')).toBe(EMPTY_EZCLASSIFY_STATE);
        const facet = store.facetRef('document', 'level');
        const stop = store.subscribeFacet('document', 'level', () => {});

        await store.publishRendered('document', 'INTERNAL');
        await settle();

        expect(store.refFor('document').value.rendered).toBe('INTERNAL');
        expect(facet.value.allowableOptions?.length).toBeGreaterThan(0);
        stop();
        store.destroy();
    });
});
