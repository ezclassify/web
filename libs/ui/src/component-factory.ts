/**
 * Component instantiation and option parsing for the view layer.
 *
 * The view layer accepts a controller name and a pre-harvested options bag from
 * the scanner (`data-ezclassify-<controller>-*` attributes), and is responsible
 * for picking the right component class, parsing strongly-typed options, and
 * arranging the mount container.
 */

import {
    isNativeSingleSelect,
    markGeneratedChoiceValue,
    nativeChoiceGroup,
} from './native-control-host';
import type { ControllerName } from './element-scanner';
import { resolveFormatAttr } from './format-resolver';
import { parseScopeList } from './scopes';
import { isNativeTextField } from './decision-flow-form';
import { setMountHost } from './mount-host-registry';
import type {
    ComponentInstance,
    ComponentOptions,
} from './components/component-base';
import { TagInput } from './components/tag-input';
import { SingleSelect } from './components/single-select';
import { CategoryChecklist } from './components/category-checklist';
import { CategorySelector } from './components/category-selector';
import { StatusBanner } from './components/status-banner';
import { Handbook } from './components/handbook';
import { Guidebook } from './components/guidebook';
import { AccessHandbook } from './components/access-handbook';
import { CrosswalkHandbook } from './components/crosswalk-handbook';
import { ContextReference } from './components/context-reference';
import { GuideChecklist } from './components/guide-helper';
import { GuideFindings } from './components/guide-findings';
import { DecisionFlow } from './components/decision-flow';
import { HiddenAssertionField } from './components/hidden-assertion-field';
import { MarkedTextArea } from './components/marked-text-area';
import { MarkedInput } from './components/marked-input';
import { MarkingField } from './components/marking-field';
import { EzClassifyText } from './components/ezclassify-text';
import { EquivalencyMap } from './components/equivalency-map';
import { TranslatedView, isTranslatedView } from './components/translated-view';

/**
 * Translate a harvested options bag (`data-ezclassify-<controller>-*`) into the
 * strongly-typed options the components expect. Unknown suffixes are passed
 * through verbatim so per-controller extensions don't need to update this
 * function.
 *
 * The host-level attributes `data-ezclassify-scope`, `data-ezclassify-category`
 * and `data-ezclassify-format` are read off the element itself; they have no
 * controller-prefixed form. The Context and scheme an element marks with are
 * the runtime's to resolve, not an option.
 */
export function parseComponentOptions(
    el: HTMLElement,
    raw: Record<string, string>,
): Record<string, unknown> {
    const opts: Record<string, unknown> = { ...raw };
    if (typeof opts['primary-category'] === 'string') {
        opts.primaryCategoryId = opts['primary-category'];
        delete opts['primary-category'];
    }
    if (typeof opts['parent-concept'] === 'string') {
        opts.parentConcept = opts['parent-concept'];
        delete opts['parent-concept'];
    }
    if ('show-preview' in opts) {
        opts.showPreview = true;
        delete opts['show-preview'];
    }
    if ('show-codes' in opts) {
        opts.showCodes = true;
        delete opts['show-codes'];
    }
    if ('show-current-data' in opts) {
        opts.showCurrentData = true;
        delete opts['show-current-data'];
    }
    if (
        el.getAttribute('data-ezclassify-controller') === 'banner' &&
        'no-live' in opts
    ) {
        opts.noLive = opts['no-live'] !== 'false';
        delete opts['no-live'];
    }
    if (el.getAttribute('data-ezclassify-controller') === 'guide-findings') {
        if (typeof opts['actor-id'] === 'string') {
            opts.actorId = opts['actor-id'];
            delete opts['actor-id'];
        }
        if (typeof opts['actor-name'] === 'string') {
            opts.actorName = opts['actor-name'];
            delete opts['actor-name'];
        }
        if (typeof opts['document-date'] === 'string') {
            opts.documentDate = opts['document-date'];
            delete opts['document-date'];
        }
    }
    const controller = el.getAttribute('data-ezclassify-controller');
    if (
        (controller === 'guide-findings' || controller === 'guide-checklist') &&
        'show-rationale' in opts
    ) {
        opts.showRationale = opts['show-rationale'] !== 'false';
        delete opts['show-rationale'];
    }
    if (typeof opts['current-label'] === 'string') {
        opts.currentLabel = opts['current-label'];
        delete opts['current-label'];
    }
    if (typeof opts['boundary-label'] === 'string') {
        opts.boundaryLabel = opts['boundary-label'];
        delete opts['boundary-label'];
    }
    if (typeof opts['color-map'] === 'string') {
        try {
            opts.colorMap = JSON.parse(opts['color-map'] as string);
        } catch {
            /* ignore invalid JSON */
        }
        delete opts['color-map'];
    }
    if (typeof opts['category-groups'] === 'string') {
        try {
            opts.categoryGroups = JSON.parse(opts['category-groups'] as string);
        } catch {
            /* ignore invalid JSON */
        }
        delete opts['category-groups'];
    }

    // Opt-outs for optional guidance surfaces (Progressive Enhancement
    // Contract). Closest-ancestor semantics like data-ezclassify-scheme: the
    // attribute on the host or any ancestor disables the surface for the
    // subtree. Only helper surfaces are configurable; validation display and
    // core interaction behavior are not.
    if (el.closest('[data-ezclassify-no-tooltips]')) opts.tooltips = false;

    // Shared binding attributes (live on the host element, not under the controller prefix).
    // `data-ezclassify-scope` lists scope ids the way `class` lists class
    // names. `scopes` carries the list; `scope` is the one surface a field
    // reads as, so it is set only when the list names exactly one.
    const scopes = parseScopeList(el.getAttribute('data-ezclassify-scope'));
    if (scopes.length > 0) opts.scopes = scopes;
    if (scopes.length === 1) opts.scope = scopes[0];
    // The category a facet picker selects in is a host attribute, never a
    // controller-prefixed option.
    const category = el.getAttribute('data-ezclassify-category');
    if (category) opts.categoryId = category;
    // The render format, read from the host element only, not the closest
    // ancestor: format is a per-field choice, and inheriting it would retag
    // every controller under a wrapper that set one.
    const format = resolveFormatAttr(el);
    if (format) opts.formatId = format;
    return opts;
}

/**
 * Resolve the native input element for a component host. For fieldsets, finds
 * or creates a child hidden input. For other elements, returns the element
 * itself cast as an input.
 */
export function resolveNativeInput(
    el: HTMLElement,
    controller: ControllerName,
): HTMLInputElement {
    if (el.tagName === 'FIELDSET' && !nativeChoiceGroup(el)) {
        let hidden = el.querySelector<HTMLInputElement>('input[type="hidden"]');
        if (!hidden) {
            hidden = document.createElement('input');
            hidden.type = 'hidden';
            const categoryChoice =
                controller === 'selector' || controller === 'checklist';
            const usesSharedValue =
                categoryChoice &&
                (el.hasAttribute('data-ezclassify-facet-of') ||
                    el.hasAttribute('data-ezclassify-bound-to'));
            if (!usesSharedValue)
                hidden.name = el.getAttribute('name') ?? el.id ?? controller;
            if (categoryChoice) markGeneratedChoiceValue(hidden);
            el.appendChild(hidden);
        }
        return hidden;
    }
    return el as HTMLInputElement;
}

/**
 * Create a mount container for the component. Interactive controllers get a
 * sibling div; read-only controllers mount in place.
 */
export function createMountContainer(
    el: HTMLElement,
    controller: ControllerName | null,
): HTMLDivElement {
    // A translated view replaces the host's content with the translation, so
    // its host is its own container, whatever else it carries.
    if (controller === null || isTranslatedView(el)) {
        setMountHost(el, el);
        return el as HTMLDivElement;
    }
    // 'text' renders no UI of its own; the host element IS the marking surface.
    // 'equivalency' mounts its table in-place inside the host div.
    // 'context-reference' mounts in place because its host-authored custom-tab
    // children live inside the host element; a sibling mount would hide them
    // behind a display:none host and the drawer would never see them.
    // 'banner' also renders in place.
    const isInteractive =
        controller !== 'banner' &&
        controller !== 'text' &&
        controller !== 'equivalency' &&
        controller !== 'context-reference';
    // Text editors manage their own native visibility. MarkingField keeps a
    // textarea editable in place or supplies an owned wrapping editor for an
    // input, while the original control remains the form/binding target.
    const keepElementVisible =
        controller === 'marked-textarea' ||
        controller === 'marked-input' ||
        controller === 'marking' ||
        (controller === 'decisionflow' && isNativeTextField(el)) ||
        (controller === 'select' && isNativeSingleSelect(el));

    if (isInteractive) {
        const container = document.createElement('div');
        container.setAttribute('data-ezclassify-mount', controller);
        el.parentNode?.insertBefore(container, el.nextSibling);
        // Remember which host this sibling container belongs to, so the controller
        // binds ITS host and not a stray sibling input under the shared parent.
        setMountHost(container, el);
        // Hides the [data-ezclassify-controller] host element; the visible mount point is [data-ezclassify-mount]; target that selector in tests and DOM queries.
        if (!keepElementVisible) el.style.display = 'none';
        return container;
    }
    // An in-place controller's host is its own container. Recording that keeps
    // it from adopting an unrelated sibling input under the shared parent.
    setMountHost(el, el);
    return el as HTMLDivElement;
}

/**
 * Instantiate the appropriate component class for a given controller name.
 * Returns null if the name is unrecognized.
 */
interface ComponentRegistration {
    name: string;
    create: () => ComponentInstance;
}

/**
 * The canonical controller-to-component registry. Tooling such as the component
 * locator reads the same registry as the factory, so a component's public class
 * name never has to be repeated in host markup or demo CSS.
 */
const COMPONENT_REGISTRY: ReadonlyMap<string, ComponentRegistration> = new Map([
    ['tags', { name: 'TagInput', create: () => new TagInput() }],
    ['select', { name: 'SingleSelect', create: () => new SingleSelect() }],
    [
        'checklist',
        {
            name: 'CategoryChecklist',
            create: () => new CategoryChecklist(),
        },
    ],
    [
        'selector',
        { name: 'CategorySelector', create: () => new CategorySelector() },
    ],
    ['banner', { name: 'StatusBanner', create: () => new StatusBanner() }],
    ['handbook', { name: 'Handbook', create: () => new Handbook() }],
    ['guidebook', { name: 'Guidebook', create: () => new Guidebook() }],
    [
        'access-handbook',
        { name: 'AccessHandbook', create: () => new AccessHandbook() },
    ],
    [
        'crosswalk-handbook',
        { name: 'CrosswalkHandbook', create: () => new CrosswalkHandbook() },
    ],
    [
        'context-reference',
        { name: 'ContextReference', create: () => new ContextReference() },
    ],
    [
        'guide-checklist',
        { name: 'GuideChecklist', create: () => new GuideChecklist() },
    ],
    [
        'guide-findings',
        { name: 'GuideFindings', create: () => new GuideFindings() },
    ],
    [
        'decisionflow',
        { name: 'DecisionFlow', create: () => new DecisionFlow() },
    ],
    [
        'hidden',
        {
            name: 'HiddenAssertionField',
            create: () => new HiddenAssertionField(),
        },
    ],
    [
        'marked-textarea',
        { name: 'MarkedTextArea', create: () => new MarkedTextArea() },
    ],
    ['marked-input', { name: 'MarkedInput', create: () => new MarkedInput() }],
    ['marking', { name: 'MarkingField', create: () => new MarkingField() }],
    ['text', { name: 'EzClassifyText', create: () => new EzClassifyText() }],
    [
        'equivalency',
        { name: 'EquivalencyMap', create: () => new EquivalencyMap() },
    ],
]);

/** Return the public component class name for a declarative controller. */
export function componentNameForController(controller: string): string | null {
    return COMPONENT_REGISTRY.get(controller)?.name ?? null;
}

export function createComponent(
    controller: ControllerName,
): ComponentInstance | null {
    return COMPONENT_REGISTRY.get(controller)?.create() ?? null;
}

/** The public component class a translated view mounts. */
const TRANSLATED_VIEW: ComponentRegistration = {
    name: 'TranslatedView',
    create: () => new TranslatedView(),
};

/**
 * The component a host mounts. A host carrying `data-ezclassify-translate` is a
 * translated view and mounts {@link TranslatedView} whatever controller it names
 * (the view refuses a controller as a host error when it initializes); any
 * other host mounts its controller's component, and a host with neither mounts
 * nothing.
 */
export function createHostComponent(
    el: HTMLElement,
    controller: ControllerName | null,
): ComponentInstance | null {
    if (isTranslatedView(el)) return TRANSLATED_VIEW.create();
    return controller ? createComponent(controller) : null;
}

/** The public component class name a host mounts; see createHostComponent. */
export function componentNameForHost(
    el: HTMLElement,
    controller: ControllerName | null,
): string | null {
    if (isTranslatedView(el)) return TRANSLATED_VIEW.name;
    return controller ? componentNameForController(controller) : null;
}

/**
 * Build the final component options by merging parsed controller options with
 * framework plumbing overrides.
 */
export function buildComponentOptions(
    parsedOpts: Record<string, unknown>,
    overrides: Partial<ComponentOptions> & Record<string, unknown>,
): ComponentOptions & Record<string, unknown> {
    return {
        ...parsedOpts,
        ...overrides,
    };
}
