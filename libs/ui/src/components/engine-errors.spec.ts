import { afterEach, expect, it, vi } from 'vitest';
import { openContext } from '../../test-fixtures/context-doubles';
import type { RemoteContextSchemeEngineAdapter } from '@ezclassify/types';
import { MarkedInput } from './marked-input';
import { MarkedTextArea } from './marked-text-area';
import { connectDemoContext } from '../../../../test-support/demo-runtime';

/** An adapter that supplies multiple engine errors to both marked fields. */
async function adapter() {
    const context = openContext(
        await connectDemoContext({
            draft: {
                scheme: {
                    scheme: {
                        id: 'error-visibility',
                        version: '1.0.0',
                        name: 'Error visibility',
                        description: 'Error visibility test fixture.',
                        data: {
                            categories: [
                                {
                                    id: 'kind',
                                    label: 'Kind',
                                    single: true,
                                    rollup: 'max',
                                },
                            ],
                            concepts: [
                                {
                                    id: 'A',
                                    rank: 1,
                                    name: 'Alpha',
                                    categories: ['kind'],
                                    views: { default: 'A' },
                                },
                            ],
                        },
                        rules: [],
                        part: {
                            embedded: [
                                {
                                    pattern: '\\(([^)]+)\\)',
                                    template: '({marking}) ',
                                },
                            ],
                            required: true,
                        },
                        render: {
                            default: 'part',
                            formats: [
                                {
                                    id: 'part',
                                    surface: 'marking',
                                    mode: 'inline',
                                    fields: [{ category: 'kind' }],
                                },
                            ],
                        },
                    },
                },
            },
        }),
    );
    const engine = context.scheme as RemoteContextSchemeEngineAdapter;
    const failure = {
        valid: false,
        errors: [
            {
                id: 'check-overall',
                kind: 'rule',
                ruleId: 'check-overall',
                message: 'First engine error.',
            },
            {
                id: 'requires-fdr-check',
                kind: 'rule',
                ruleId: 'requires-fdr-check',
                message: 'Second engine error.',
            },
        ],
    };
    const scan = engine.scan.bind(engine);
    vi.spyOn(engine, 'scan').mockImplementation(async (...args) => {
        const answer = await scan(...args);
        for (const mark of answer.results)
            Object.assign(mark.validation, failure);
        return answer;
    });
    const process = engine.process.bind(engine);
    vi.spyOn(engine, 'process').mockImplementation(async (...args) => ({
        ...(await process(...args)),
        ...failure,
    }));
    const validate = engine.validate.bind(engine);
    vi.spyOn(engine, 'validate').mockImplementation(async (...args) => ({
        ...(await validate(...args)),
        ...failure,
    }));
    return context;
}

const mounted: Array<{ destroy(): void }> = [];
afterEach(() => {
    for (const component of mounted.splice(0)) component.destroy();
    document.body.replaceChildren();
});

it.each([
    { name: 'MarkedInput', Component: MarkedInput },
    { name: 'MarkedTextArea', Component: MarkedTextArea },
])('shows every engine error in $name', async ({ Component }) => {
    const field = document.createElement(
        Component === MarkedInput ? 'input' : 'textarea',
    );
    field.value = '(A) Body';
    const host = document.createElement('div');
    host.append(field);
    document.body.append(host);
    const component = new Component();
    mounted.push(component);
    await component.init(host, await adapter());
    await vi.waitFor(() => {
        const report = [
            host.textContent,
            ...Array.from(host.querySelectorAll('[aria-label]'), (element) =>
                element.getAttribute('aria-label'),
            ),
        ].join(' ');
        expect(report).toContain('First engine error.');
        expect(report).toContain('Second engine error.');
    });
});
