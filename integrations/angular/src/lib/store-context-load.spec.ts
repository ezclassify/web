/**
 * Angular stores over a remote Context nothing has loaded: the one an
 * `ezClassify` host builds through `provideEzClassify` and one a host builds
 * over the same Context. Each loads the Context itself, so a facet that
 * subscribes and a field that seeds before the load settles answer once it has,
 * with no error on the way.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { By } from '@angular/platform-browser';
import { contextStoreBuckets, EMPTY_EZCLASSIFY_STATE } from '@ezclassify/ui';
import type { EzClassifyClient } from '@ezclassify/rest-client';
import { AngularSignalStore } from './angular-signal-store';
import {
    injectEzClassifyFacet,
    type InjectEzClassifyFacetReturn,
} from './inject-ezclassify-facet';
import { EzClassifyDirective } from './ezclassify.directive';
import { provideEzClassify } from './provide-ezclassify';
import {
    connectUnloadedDemoContext,
    demoRuntimeSettled,
} from '../../../../test-support/demo-runtime';

@Component({
    selector: 'test-load-picker',
    standalone: true,
    template: `<span>{{ facet.rendered() }}</span>`,
})
class PickerComponent {
    readonly facet: InjectEzClassifyFacetReturn = injectEzClassifyFacet(
        'document',
        'level',
    );
}

@Component({
    selector: 'test-load-root',
    standalone: true,
    imports: [EzClassifyDirective, PickerComponent],
    template: `<div ezClassify>
        <input
            id="document"
            value="INTERNAL"
            data-ezclassify-controller="marking" />
        <test-load-picker />
    </div>`,
})
class RootComponent {}

const clients: EzClassifyClient[] = [];
/** Rejections nobody handled, which the store must never leave behind. */
const rejections: unknown[] = [];
const hear = (reason: unknown) => rejections.push(reason);

beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', hear);
});

afterEach(() => {
    TestBed.resetTestingModule();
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

describe('an Angular store over a Context nothing has loaded', () => {
    it('gives an ezClassify host its field and facet once the load settles', async () => {
        const client = await unloadedClient();
        await TestBed.configureTestingModule({
            imports: [RootComponent],
            providers: [provideEzClassify({ context: client })],
        }).compileComponents();
        const fixture = TestBed.createComponent(RootComponent);
        document.body.appendChild(fixture.nativeElement as HTMLElement);
        fixture.detectChanges();
        await demoRuntimeSettled();
        fixture.detectChanges();
        const facet = (
            fixture.debugElement.query(By.directive(PickerComponent))
                .componentInstance as PickerComponent
        ).facet;

        expect(facet.loading()).toBe(false);
        expect(facet.options().length).toBeGreaterThan(0);
        expect(facet.value()).toContain('INTERNAL');

        facet.setValue(['CONFIDENTIAL']);
        await demoRuntimeSettled();
        fixture.detectChanges();
        expect(facet.rendered()).toContain('CONFIDENTIAL');
        expect(
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLInputElement>('#document')?.value,
        ).toContain('CONFIDENTIAL');
        fixture.destroy();
        (fixture.nativeElement as HTMLElement).remove();
    });

    it('publishes and answers facets in a store a host builds over the Context', async () => {
        const client = await unloadedClient();
        const store = new AngularSignalStore({
            buckets: contextStoreBuckets(client),
        });
        expect(store.get('document')).toBe(EMPTY_EZCLASSIFY_STATE);
        const stop = store.subscribeFacet('document', 'level', () => {});

        await store.publishRendered('document', 'INTERNAL');
        await demoRuntimeSettled();

        expect(store.get('document').rendered).toBe('INTERNAL');
        expect(
            store.getFacet('document', 'level').allowableOptions?.length,
        ).toBeGreaterThan(0);
        stop();
        store.destroy();
    });
});
