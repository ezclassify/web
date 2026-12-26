import { markedLabel, markedPrompt } from '../concept-marking';
import { addTextClear } from './clear-button';
import { ChoiceExplanation } from './choice-explanation';
import { focusTextCaretNeighbor } from './text-caret-edge';
/**
 * DecisionFlow: sequential decision-point stepper component.
 *
 * A field-sized control in the suite's frame. The status mark and clear sit at
 * the trailing end of its first line.
 *
 * One row of dots heads the control, with a gap between scopes. Marking values
 * appear below the step. A flow across scopes labels each value with its scope.
 * The report under a value lists missing steps and other engine messages.
 *
 * Focusing or pressing the control opens the step between the header and the
 * marking values: its title ("3 of 8 · Dissemination Control") on a line of its
 * own, then the step's options between the previous and next step arrows.
 * Nothing above the step moves, hides or changes size when it opens or when the
 * step changes. Each choice calls `reprocess()` so constraints and inference
 * fire as the author goes; a choice in a single-choice step moves on to the
 * next step, and a multiple-choice step's toggles do not. Every option is a
 * toggle: pressing a chosen one again un-chooses it and the flow stays on the
 * step, and a value step is cleared by emptying its box. There is no clear for
 * one step; the x clears the whole marking, every scope the flow writes. An
 * option reads as the flow writes its concept on the step's scope (see
 * written-concept.ts), with the concept's name and definition in its tooltip
 * and description. One the marking's current choices rule out stays in its
 * place, unavailable, and says why. A value-taking option reads as its
 * concept's name and, once chosen, becomes the box its value is typed in. A
 * large group of buttons puts chosen options first and lets the author search
 * the step by name or written form. Filtering never edits the marking.
 *
 * The dots are the navigation: each one jumps to its step, and says at a glance
 * whether the step is answered, missing an answer the engine asks for, or
 * optional and unset; while a step is open, its dot is ringed as current.
 * Hovering or focusing a dot grows it and shows the category with its
 * selections; on a touch screen the first tap previews and a second tap on the
 * same dot jumps.
 *
 * The arrows move one step at a time and pass a step whether or not it is
 * answered, as a dot does. A required step passed without an answer reads as
 * missing and appears in the report under the value.
 *
 * Useful for any scheme with ordered single-select categories, multi-tier
 * access levels, incident severity ratings, risk triage workflows, etc.
 *
 * Attribute: `data-ezclassify-controller="decisionflow"`. Config, on that host:
 *
 * - `data-ezclassify-decisionflow-categories`: JSON array (or comma or space
 *   list) of category IDs in step order. Absent, the flow walks every category
 *   of the scopes it names, in the order the marking writes them.
 * - `data-ezclassify-scope`: the scope ids the flow walks, space-separated.
 *   Absent, the scheme's default scope.
 *
 * Order: a flow walks its scopes in the scheme's declaration order, and each
 * scope's steps in the order the field's output for that scope writes their
 * categories, so the steps read the way the marking does. The order is the
 * output's own, as the scheme publishes it, never the current marking's, so the
 * dots never reorder while the author answers. A step never comes after a step
 * that depends on it: a category whose choices decide another's (its concepts
 * are their parents, or it holds their heading) comes just before the first
 * category it decides, written or not. Any other category the output does not
 * write comes after the written ones, in declaration order, and so does every
 * category of an output the scheme publishes no order for. A dependent step
 * shows only while the choice that heads it is made, in its place. The order is
 * inWrittenOrder's (written-concept.ts).
 *
 * Opening the flow starts at its first step by default. The dots and links to
 * missing values can open a specific step directly.
 *
 * The flow asks for choices across the scopes it walks. It writes a line for
 * each scope in that scope's format and places errors beside the relevant line.
 * A flow of one scope has one unlabeled value.
 *
 * The engine decides which categories offer choices. Until its first answer
 * arrives the flow shows only steps with a stated fact or a pending value. Both
 * stay visible and editable if a later answer omits their category.
 */

import { ComponentBase } from './component-base';
import {
    documentParts,
    type ComponentEngineSource,
    type ComponentOptions,
} from './component-base-readonly';
import { createAnnouncer, announce } from './component-utils';
import { SuggestionCatalog, liveKeyOf } from './composer/suggestion-catalog';
import { statedAssertions } from './composer/composer-controller';
import type { ComposerPort } from './composer/composer-controller';
import type {
    Assertion,
    ConceptTextInput,
    Fix,
    ProcessResult,
    RenderAssessment,
    ValidationError,
    Warning,
} from '@ezclassify/types';
import { categoryById, conceptById } from '../scheme-lookup';
import {
    applyTextInputAttributes,
    capturedValueProblem,
    statedCapture,
} from './text-input-attributes';
import { createChoiceButton } from './choice-button';
import { COMPACT_CHOICE_THRESHOLD } from './choice-list';
import choiceButtonCss from './choice-button.css?inline';
import { focusGridRows, focusGridNeighbor } from './focus-grid';
import {
    orderChoiceOptions,
    choiceBlockReason,
    choiceOrigins,
    requirementHint,
} from './choice-options';
import { attachOptionHint } from './option-hint';
import { removeAssertionCascade } from './assertion-removal';
import { quietFocusUntilInput } from './tooltip-manager';
import {
    buildFindingLink,
    errorCategories,
    type FindingLink,
} from './rule-errors';
import decisionFlowCss from './decision-flow.css?inline';
import { getPublicFormatLayout, viewForCategory } from '../format-layout';
import { observeNativeLock } from './dom-helpers';
import { getMountHost } from '../mount-host-registry';
import type { EzClassifyState } from '../store/ezclassify-store';
import {
    fieldOutputFor,
    fieldScopeOf,
    inWrittenOrder,
    writtenConcept,
} from '../written-concept';
import type { ShownForm } from '../written-facts';
import { renderViewRefused } from '../render-refusal';
import { comparesWithParts } from '../coverage-findings';
import { writtenValue } from '../value-spelling';
import { fill, t } from '../i18n';
import { statusMarkOwnsNode } from './status-mark';
import { derivedAssertion } from '../assertion-identity';
import { locateTokenSpans } from '../token-tree/token-tree';
import {
    categoriesByScope,
    factsInScopes,
    inDeclarationOrder,
    parseScopeList,
    scopeLabel,
} from '../scopes';

/** Options a DecisionFlow reads beyond every component's own. */
export interface DecisionFlowOptions extends ComponentOptions {
    /** Category IDs in step order; overrides the host attribute. */
    categoryOrder?: string[];
    /**
     * `data-ezclassify-decisionflow-categories` as harvested from the host: a
     * JSON array, or a comma or space list, of category IDs in step order.
     */
    categories?: string;
    /** Original controls when several declared scopes share one flow. @internal */
    nativeFields?: readonly (HTMLInputElement | HTMLTextAreaElement)[];
}

/** A box the author types a value into. */
type ValueControl = HTMLInputElement | HTMLTextAreaElement;

interface ConceptDef {
    id: string;
    /**
     * What the option says: the concept as the flow writes it on the step's
     * scope (see written-concept.ts). A value-taking concept's name.
     */
    label: string;
    /** Raw search terms when the option also displays marking metadata. */
    search?: { name: string; label: string };
    /** The concept's name, for its value box. */
    name: string;
    /**
     * Present when the concept accepts a user-typed value (e.g. "{value}"
     * view).
     */
    textInput?: ConceptTextInput;
}

interface StepDef {
    categoryId: string;
    label: string;
    description: string;
    /**
     * True = single-select (one pressed toggle); false = multi-select
     * (checkbox).
     */
    single: boolean;
    /** Whether the scheme requires a choice in this category. */
    required: boolean;
    concepts: ConceptDef[];
    /**
     * When set, this step is only shown while its owning concept is asserted.
     * Derived from an unambiguous fixed-header/category field group.
     */
    requiredHeader?: { conceptId: string; categoryId: string };
    /**
     * The scope this step's category belongs to among the scopes the flow
     * walks. Undefined for a scheme that declares no scopes.
     */
    scope?: string;
}

/**
 * One field's text while the author edits it. The marking holds only values the
 * engine accepted. A rejected draft can include accepted lines too.
 */
interface PendingText {
    accepted?: boolean;
    categoryId: string;
    conceptId: string;
    value: string;
    problem?: string;
}

/**
 * Make `children` the element children of `parent`, in order, moving only the
 * ones out of place. A child already in its place is left attached, so it keeps
 * focus and any press in progress.
 */
function placeChildren(parent: HTMLElement, children: HTMLElement[]): void {
    children.forEach((child, i) => {
        const at = parent.children[i];
        if (at !== child) parent.insertBefore(child, at ?? null);
    });
    while (parent.children.length > children.length)
        parent.lastElementChild!.remove();
}

/**
 * Sequential category stepper that walks the user through one decision per
 * category.
 */
export class DecisionFlow extends ComponentBase {
    protected override clearButtonMount(): HTMLElement | null {
        return this.suiteChrome?.element ?? null;
    }

    /** The flow's x clears every scope it writes, not one step. */
    protected override clearLabel(): string {
        return t('aria.clearWholeMarking');
    }
    /** The header row: the dots and the suite's chrome. */
    private headerEl!: HTMLDivElement;
    /** The dots, one per visible step. */
    private dotsEl!: HTMLDivElement;
    /** "3 of 8 · Dissemination Control", while the step is open. */
    private titleEl!: HTMLDivElement;
    /** The open step: its options between the previous and next arrows. */
    private stepEl!: HTMLDivElement;
    /** Marking values and their reports, below the step. */
    private valuesEl!: HTMLDivElement;
    /** The label a previewed dot shows, laid over the flow. */
    private previewEl!: HTMLDivElement;
    /** Whether the current step is open under the header. */
    private open = false;
    /** The dot whose label shows, by index into the visible steps. */
    private previewIndex: number | null = null;
    /** How the last press on the flow was made: 'touch', 'mouse', 'pen'. */
    private lastPointerType = '';
    /** The keyboard's dot among the dots (roving tabindex). */
    private dotFocus = -1;
    /** The engine's error messages for the marking, by the category named. */
    private errorsByCategory = new Map<string, string[]>();
    /**
     * The furthest step the author has reached in this flow. A step before it
     * has been passed; a step at or after it has not been reached yet.
     */
    private furthestStep = 0;
    /** The engine's error messages, by the scope it judged them on. */
    private errorsByScope = new Map<string, string[]>();
    /** Every error message of the last judgment. */
    private allErrors: string[] = [];
    /** Full step list built once at setup: includes owned/conditional steps. */
    private _allSteps: StepDef[] = [];
    /** The scopes the flow's steps belong to, in declaration order. */
    private stepScopes: string[] = [];
    /**
     * The categories the engine offered at its last complete answer; null until
     * it has answered. Kept across a change until the next answer lands, so a
     * step does not flicker out while its options load.
     */
    private offeredCategories: Set<string> | null = null;

    /** Whether the flow's steps span more than one scope. */
    private get multiScope(): boolean {
        return this.stepScopes.length > 1;
    }

    /**
     * Subset of _allSteps that are currently visible: a step shows while the
     * engine offers it an option or it holds a choice. Keep the last complete
     * answer while loading, then let the active step move if its path closed.
     */
    private get steps(): StepDef[] {
        const offered = this.offeredCategories;
        // Availability governs new choices. A held or pending value stays
        // visible and removable even while its category offers no choices.
        return this._allSteps.filter((step) => {
            if (
                this.draftFor(step.categoryId) ||
                this.assertions.some((a) => a.categoryId === step.categoryId)
            )
                return true;
            if (!offered?.has(step.categoryId)) return false;
            const header = step.requiredHeader;
            return (
                !header ||
                this.assertions.some(
                    (a) =>
                        a.conceptId === header.conceptId &&
                        a.categoryId === header.categoryId,
                )
            );
        });
    }

    private currentStep = 0;
    private openingBeforeOptions = false;
    /**
     * Category ID at the active step: the source of truth when step indices
     * shift.
     */
    private _currentCategoryId = '';
    private flowEl!: HTMLDivElement;
    private announcer!: HTMLDivElement;
    /**
     * Restore an edited option, or a destination step's first selected/usable
     * option.
     */
    private _restoreFocusAfterRender: boolean | 'step' = false;
    /** When true, render() focuses the chosen option's value field instead. */
    private _focusValueField = false;
    /**
     * Each value field's line for its expected form, used when the box is too
     * narrow.
     */
    private readonly formatHints = new WeakMap<ValueControl, HTMLElement>();
    /** Refits the open value fields' expected form as their boxes resize. */
    private formatObserver: ResizeObserver | null = null;
    /** Under the step's options: why the option in question is unavailable. */
    private explanation!: ChoiceExplanation;
    /**
     * The concept id last interacted with: used to restore focus after
     * multi-select toggles.
     */
    private _lastFocusConceptId = '';
    /** Search belongs to the open step, independent of its answer. */
    private optionSearch: HTMLInputElement | null = null;
    /** All steps share the engine's answer about this marking. */
    private catalog!: SuggestionCatalog;
    private pickerPort!: ComposerPort;
    /** The latest load of the engine's options, settled or not. */
    private optionsLoading: Promise<void> = Promise.resolve();
    private optionsSequence = 0;
    private pickSequence = 0;
    /** A later user choice cancels an earlier choice's pending navigation. */
    private choiceSequence = 0;
    private judgeSequence = 0;
    private locked = false;
    private stopObservingLock?: () => void;
    private pointerActive = false;
    /** Where the press in {@link pointerActive} went down. */
    private pressTarget: Node | null = null;
    private rendering = false;
    private renderAfterPress = false;
    private pendingText: PendingText[] = [];
    /** The last choice did not land; its note shows until the next one does. */
    private choiceFailed = false;
    private ruleFixesInput: string | null = null;
    private focusAfterRuleFix = false;
    /** True while a committed store state is being applied. */
    private applyingStoreState = false;
    /** The store's last committed state of the marking the flow writes. */
    private committed: EzClassifyState | null = null;
    /**
     * Each scope's writing, for a flow of several, keyed by the facts written,
     * with the form each was written in and what writing it did.
     */
    private result: {
        key: string;
        texts: Map<string, string>;
        forms: ShownForm[];
        /** True when writing the facts threw, so the lines hold no text. */
        failed?: true;
    } | null = null;
    private resultSequence = 0;
    /** The facts the result is being written for, while a write is in flight. */
    private resultWriting: string | null = null;
    private readonly finishPointer = () => {
        this.pointerActive = false;
        this.lastPointerType = '';
        this.pressTarget = null;
        if (this.renderAfterPress && !this._destroyed) {
            this.renderAfterPress = false;
            this.render();
        }
    };
    private readonly releasePointer = (event: Event) => {
        if (!this.pointerActive || this.flowEl.contains(event.target as Node))
            return;
        this.finishPointer();
    };
    private ownsTools(node: Node | null): boolean {
        const mark =
            this.suiteChrome?.status.querySelector<HTMLElement>(
                '.ez-status-mark',
            );
        return !!node && statusMarkOwnsNode(mark, node);
    }

    private readonly outsidePointer = (event: Event) => {
        const target = event.target as Node;
        if (this.flowEl.contains(target) || this.ownsTools(target)) return;
        this.finishPointer();
        // A tap anywhere else puts a previewed dot back.
        this.setPreview(null);
        this.pressingOutside = true;
    };
    /** A press outside the flow is down and has not clicked yet. */
    private pressingOutside = false;
    /**
     * A press anywhere else puts the flow at rest, whatever its errors. It
     * closes once the press has landed, on its click, so the step folding away
     * never moves what the press was aimed at out from under it.
     */
    private readonly outsideClick = (event: Event) => {
        this.pressingOutside = false;
        // The path the click took, not where its target is now: a press on a
        // dot rebuilds the dots before the click reaches the document.
        if (
            event
                .composedPath()
                .some(
                    (node) =>
                        node === this.flowEl ||
                        (node instanceof Node && this.ownsTools(node)),
                )
        )
            return;
        this.setOpen(false);
    };
    /** Focus left the flow: the step closes and the flow is one line again. */
    private readonly focusOut = (event: FocusEvent) => {
        // A render replaces the focused element and puts focus back itself.
        if (this.rendering) return;
        const next = event.relatedTarget as Node | null;
        if (next && (this.flowEl.contains(next) || this.ownsTools(next)))
            return;
        this.setPreview(null);
        // A press elsewhere closes the flow on its click (see outsideClick).
        if (this.pressingOutside) return;
        this.setOpen(false);
    };
    private revealObserver?: MutationObserver;

    private readonly requestOptions = () => {
        if (this._destroyed || this.rendering || this.nativeLocked) return;
        // A hidden editor still shares the marking. Only choices can wait.
        this.revealObserver?.disconnect();
        const hidden = this.container.closest('[hidden]');
        if (hidden) {
            this.revealObserver ??= new MutationObserver(this.requestOptions);
            this.revealObserver.observe(hidden, {
                attributeFilter: ['hidden'],
            });
            return;
        }
        void this.refreshOptions();
    };

    protected override shareAgain(): void {
        // Replacing the focused option fires focusout before focus is restored.
        // Retrying here would publish again on every refresh of the options.
        if (!this.rendering) super.shareAgain();
    }

    /**
     * A directly mounted flow can list scopes in `scope`, separated by spaces.
     * Only a single scope narrows the engine's judgment. A flow spanning
     * several scopes asks about the complete marking.
     */
    override async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: DecisionFlowOptions,
    ): Promise<void> {
        const scopes = options?.scopes
            ? [...options.scopes]
            : parseScopeList(options?.scope);
        await super.init(container, engineOrContext, {
            ...options,
            scopes,
            scope: scopes.length === 1 ? scopes[0] : undefined,
        } as DecisionFlowOptions);
    }

    private formWrite?: Promise<void>;
    private formChoice?: Promise<void>;

    /** Whether an authored update has reached the marking store. @internal */
    get formEditPending(): boolean {
        return !!(this.formWrite || this.formChoice);
    }

    private trackFormEdit(
        edit: Promise<void>,
        slot: 'formWrite' | 'formChoice',
    ): Promise<void> {
        if (!this.flowOptions.nativeFields) return edit;
        this[slot] = edit;
        return edit.finally(() => {
            if (this[slot] === edit) this[slot] = undefined;
        });
    }

    protected override reprocessNow(
        processEmpty = false,
        onFailure?: () => void,
    ): Promise<void> {
        return this.trackFormEdit(
            super.reprocessNow(processEmpty, onFailure),
            'formWrite',
        );
    }

    protected override nativeInputFor(container: HTMLDivElement) {
        if (this.flowOptions.nativeFields) return null;
        const host = getMountHost(container);
        return host instanceof HTMLTextAreaElement
            ? host
            : super.nativeInputFor(container);
    }

    private get nativeLocked(): boolean {
        return (this.flowOptions.nativeFields ?? [this.enhancedInput]).some(
            (field) => field?.matches(':disabled, [readonly]'),
        );
    }

    protected override valueOutputFormat(): string | undefined {
        const field = this.enhancedInput;
        if (
            field &&
            !field.hasAttribute('data-ezclassify-bound-to') &&
            !field.hasAttribute('data-ezclassify-facet-of') &&
            (this.options.scopes?.length ?? 0) > 1 &&
            !this.options.formatId
        ) {
            // Let the Runtime write all represented surfaces into the native value.
            return undefined;
        }
        return super.valueOutputFormat();
    }

    private get flowOptions(): DecisionFlowOptions {
        return this.options as DecisionFlowOptions;
    }

    private refreshOptions(paint = true): Promise<void> {
        const loading = this.loadOptions(paint);
        this.optionsLoading = loading;
        return loading;
    }

    /** Parts can change the choices without changing the whole's stated facts. */
    override refreshParts(): void {
        super.refreshParts();
        if (this.catalog && this.catalog.useContext(this.optionsKey()))
            this.requestOptions();
    }

    private optionsKey(): string {
        return JSON.stringify([
            this.getMarkingPlacement(),
            documentParts(this.options.resolveParts),
        ]);
    }

    private async loadOptions(paint: boolean): Promise<void> {
        const sequence = ++this.optionsSequence;
        const contextKey = this.optionsKey();
        const live = statedAssertions(this.assertions);
        await this.catalog.load(contextKey);
        if (this._destroyed || sequence !== this.optionsSequence) return;
        await this.catalog.refresh(live);
        if (this._destroyed || sequence !== this.optionsSequence) return;
        const rows = this.catalog.currentRows();
        if (!rows) return;
        this.offeredCategories = new Set(
            rows.filter((row) => !row.gated).map((row) => row.categoryId),
        );
        this.relinkRuleErrors();
        if (this.openingBeforeOptions) {
            const previousCategory = this._currentCategoryId;
            this.chooseOpeningStep(this.steps);
            this.openingBeforeOptions = false;
            if (!paint && this._currentCategoryId !== previousCategory)
                this.render();
        }
        if (!paint) return;
        if (this.open && document.activeElement === this.flowEl)
            this._restoreFocusAfterRender = 'step';
        if (this.pointerActive) this.renderAfterPress = true;
        else this.render();
    }

    private pick(step: StepDef, conceptId: string, action: () => void): void {
        this.beginUserEdit();
        const sequence = ++this.pickSequence;
        const apply = () => {
            if (
                this._destroyed ||
                sequence !== this.pickSequence ||
                this.nativeLocked
            )
                return false;
            if (
                this.optionsIn(step).has(conceptId) ||
                this.draftFor(step.categoryId, conceptId) ||
                this.assertions.some(
                    (a) =>
                        a.categoryId === step.categoryId &&
                        a.conceptId === conceptId,
                )
            ) {
                action();
                return true;
            }
            return false;
        };
        // A choice the engine has not offered yet may be on its way: the
        // options for the marking as it now stands are still loading.
        this.formChoice = undefined;
        if (apply()) return;
        void this.trackFormEdit(
            this.refreshOptions(false).then(() => {
                if (this._destroyed || sequence !== this.pickSequence) return;
                if (!apply()) this.render();
            }),
            'formChoice',
        );
    }

    private optionsIn(step: StepDef): Set<string> {
        if (!this.offeredCategories?.has(step.categoryId)) return new Set();
        return new Set(
            (this.catalog.currentRows() ?? this.catalog.rows())
                .filter(
                    (row) => !row.gated && row.categoryId === step.categoryId,
                )
                .map((row) => row.conceptId),
        );
    }

    private visibleConcepts(step: StepDef): ConceptDef[] {
        const origins = choiceOrigins(this.assertions, step.categoryId);
        const concepts = step.concepts.filter(
            (concept) => origins.get(concept.id) !== 'inherited',
        );
        const offered = this.optionsIn(step);
        for (const [id, origin] of origins) {
            if (origin !== 'inherited') offered.add(id);
        }
        for (const draft of this.pendingText) {
            if (draft.categoryId === step.categoryId)
                offered.add(draft.conceptId);
        }
        return concepts.filter((c) => offered.has(c.id));
    }

    protected setup(): void {
        this.injectComponentStyles(choiceButtonCss);
        this.injectComponentStyles(decisionFlowCss);
        this.retryShareOnLeave();

        const listed = this.listedScopes();
        const categoryIds = this.resolveCategoryOrder(listed);
        if (categoryIds.length === 0) return;

        const headersByCategory = getPublicFormatLayout(
            this.schemeMeta,
        ).headerByCategory;

        const scopeOrder = new Map(
            (this.schemeMeta.scopes ?? []).map((s, i) => [s.id, i]),
        );
        this._allSteps = categoryIds
            .map((catId) => {
                const cat = categoryById(this.scheme.categories, catId);
                const concepts = this.scheme.concepts
                    .filter((c) => c.categories.includes(catId))
                    .sort((a, b) => a.position - b.position);
                return {
                    categoryId: catId,
                    label: cat?.label ?? catId,
                    description: '', // engine concept descriptions shown per-option
                    single: cat?.single !== false, // default single unless explicitly false
                    required: cat?.required !== false,
                    concepts: concepts.map((c) => ({
                        id: c.id,
                        label: this.writtenAs(catId, c.id),
                        name: markedLabel(c, c.name || c.id),
                        search:
                            c.marking || c.viewsMarking
                                ? {
                                      name: c.name || c.id,
                                      label: this.writtenAs(
                                          catId,
                                          c.id,
                                          'search',
                                      ),
                                  }
                                : undefined,
                        textInput: markedPrompt(c),
                    })),
                    requiredHeader: headersByCategory.get(catId),
                    scope: cat ? this.stepScopeOf(cat, listed) : undefined,
                };
            })
            // Scopes in declaration order, each keeping the order resolved
            // above: Array.prototype.sort is stable.
            .sort(
                (a, b) =>
                    (scopeOrder.get(a.scope ?? '') ?? Number.MAX_SAFE_INTEGER) -
                    (scopeOrder.get(b.scope ?? '') ?? Number.MAX_SAFE_INTEGER),
            );
        this.stepScopes = inDeclarationOrder(
            this._allSteps.flatMap((s) => (s.scope ? [s.scope] : [])),
            this.schemeMeta,
        );

        // The flow in the suite's field frame: the header row, the open step
        // and one line per scope. The header and the preview overlay last the
        // component's life; render() rebuilds what is inside them.
        this.flowEl = document.createElement('div');
        this.flowEl.className = 'ez-decision-flow';
        this.flowEl.setAttribute('role', 'group');
        this.flowEl.setAttribute('aria-label', t('flow.label'));
        this.flowEl.tabIndex = 0;
        this.flowEl.addEventListener('focus', () => {
            if (document.activeElement !== this.flowEl) return;
            this.setOpen(true);
            this.focusCurrentStep();
        });
        this.headerEl = document.createElement('div');
        this.headerEl.className = 'ez-decision-flow__header';
        this.dotsEl = document.createElement('div');
        this.dotsEl.className = 'ez-decision-flow__progress';
        this.dotsEl.setAttribute('role', 'toolbar');
        this.dotsEl.setAttribute('aria-label', t('flow.steps'));
        this.titleEl = document.createElement('div');
        this.titleEl.className = 'ez-decision-flow__question-label';
        const headerMain = document.createElement('div');
        headerMain.className = 'ez-decision-flow__header-main';
        headerMain.appendChild(this.dotsEl);
        this.headerEl.appendChild(headerMain);
        this.stepEl = document.createElement('div');
        this.stepEl.className = 'ez-decision-flow__step';
        this.stepEl.hidden = true;
        this.explanation = new ChoiceExplanation(
            this.container.ownerDocument,
            'ez-decision-flow__option-reason',
        );
        this.valuesEl = document.createElement('div');
        this.valuesEl.className = 'ez-decision-flow__values';
        this.previewEl = document.createElement('div');
        this.previewEl.className = 'ez-decision-flow__dot-preview';
        this.previewEl.setAttribute('aria-hidden', 'true');
        this.previewEl.hidden = true;
        this.flowEl.append(
            this.stepEl,
            this.headerEl,
            this.valuesEl,
            this.previewEl,
        );
        this.container.appendChild(this.flowEl);
        this.applySuiteFrame(
            this.flowEl,
            this.flowOptions.nativeFields?.[0] ?? getMountHost(this.container),
        );
        this.mountSuiteChrome(this.headerEl);
        // The line under each value carries the report, so the list under
        // the flow stays aside.
        this.setReportInField(true);

        this.announcer = createAnnouncer();
        this.container.appendChild(this.announcer);

        this.pickerPort = this.composerPort('additive');
        this.catalog = new SuggestionCatalog(
            (live) => this.composerSuggestions(live, true),
            () => undefined,
        );
        // Focus inside the flow opens its step; leaving closes it. A way to a
        // missing step opens the flow and refreshes options on activation.
        // Refreshing on focus would replace the link before activation.
        this.flowEl.addEventListener('focusin', (event) => {
            const target = event.target as Element;
            if (target.closest('.ez-decision-flow__problems')) return;
            this.requestOptions();
            // A press opens the flow on its click, where the pressed control
            // decides where: opening on the press's focus would lay the step
            // out under the pointer, and the click would land on it instead.
            if (
                this.pointerActive &&
                this.pressTarget &&
                target.contains(this.pressTarget)
            )
                return;
            if (!this.suiteChrome?.element.contains(target)) this.setOpen(true);
        });
        this.flowEl.addEventListener('focusout', this.focusOut);
        this.flowEl.addEventListener(
            'keydown',
            (event) => this.onSectionKeydown(event),
            true,
        );
        this.flowEl.addEventListener('pointerdown', (event) => {
            this.pointerActive = true;
            this.pressTarget = event.target as Node;
            this.lastPointerType = event.pointerType;
            // A press on a dot or an option moves on from what the status
            // mark's list explained, even when it changes no value.
            if (!this.suiteChrome?.element.contains(event.target as Node))
                this.dismissSuiteStatusPopover();
        });
        this.flowEl.addEventListener('click', (event) => {
            // A link on a value's line goes where it says: to a step, which
            // opens the flow there, or to another control of the page.
            if (
                event.target instanceof Element &&
                event.target.closest('.ez-decision-flow__problems')
            ) {
                this.finishPointer();
                return;
            }
            const path = event.composedPath();
            const chrome =
                this.suiteChrome && path.includes(this.suiteChrome.element);
            const control = path.some(
                (node) =>
                    node instanceof Element &&
                    node.matches('button, input, select, textarea, a[href]'),
            );
            this.finishPointer();
            this.requestOptions();
            if (!chrome) {
                this.setOpen(true);
                // The compact summary has no native focus behavior. Opening
                // it must put the keyboard on the step it just revealed.
                if (!control) this.focusCurrentStep();
            }
        });
        // Touch browsers may dispatch click after pointerup in a later task.
        // Keep an inside press mounted until click; an outside release cancels it.
        this.flowEl.addEventListener('keyup', this.finishPointer);
        document.addEventListener('pointerdown', this.outsidePointer);
        document.addEventListener('click', this.outsideClick);
        document.addEventListener('pointerup', this.releasePointer);
        document.addEventListener('pointercancel', this.finishPointer);
        const stopLocks = (
            this.flowOptions.nativeFields ?? [this.enhancedInput]
        ).map((native) =>
            observeNativeLock(native, () => {
                this.locked = this.nativeLocked;
                this.render();
            }),
        );
        this.stopObservingLock = () => stopLocks.forEach((stop) => stop());
        this.render();
        // The steps the flow shows are the engine's answer, at rest as when
        // open, so its dots do not change when it opens.
        this.requestOptions();
    }

    protected override onAssertionsChanged(): void {
        if (this.focusAfterRuleFix) {
            this.focusAfterRuleFix = false;
            if (this.open && this.flowEl?.contains(document.activeElement))
                this._restoreFocusAfterRender = 'step';
        }
        ++this.optionsSequence;
        ++this.pickSequence;
        // Forget choices for the prior document immediately. Keep its step
        // dots until the engine answers so focus survives a part settling.
        this.catalog.useContext(this.optionsKey());
        this.catalog.invalidateLive();
        // A pending value-taking choice in a single-choice step gives way when
        // the marking states another choice there.
        const stated = statedAssertions(this.assertions);
        this.pendingText = this.pendingText.filter((draft) => {
            const step = this._allSteps.find(
                (s) => s.categoryId === draft.categoryId,
            );
            if (
                step?.single &&
                stated.some(
                    (a) =>
                        a.categoryId === draft.categoryId &&
                        a.conceptId !== draft.conceptId,
                )
            )
                return false;
            if (draft.problem) return true;
            const held = stated.some(
                (a) =>
                    a.categoryId === draft.categoryId &&
                    a.conceptId === draft.conceptId,
            );
            if (draft.accepted && !held) return false;
            draft.accepted = held && draft.value.trim() !== '';
            return (
                !draft.accepted || draft.categoryId === this._currentCategoryId
            );
        });
        super.onAssertionsChanged();
        // Whoever changed the marking, the steps on offer follow it.
        this.requestOptions();
    }

    /**
     * The store's findings on its commit of the flow's own facts: the flow
     * judges the marking on its scopes again, with what the store's judgment
     * found of the whole that a call on one scope cannot (see
     * `documentFindings`).
     */
    override applyStoreFindings(state: EzClassifyState): void {
        this.committed = state;
        super.applyStoreFindings(state);
    }

    /**
     * A committed state from the marking's store. Its errors judge the marking
     * on the store's surface; a flow judges it on its own scopes.
     */
    override applyStoreState(state: EzClassifyState): void {
        this.committed = state;
        this.applyingStoreState = true;
        try {
            super.applyStoreState(state);
        } finally {
            this.applyingStoreState = false;
        }
    }

    /**
     * Show what the engine says about the marking, judged on the flow's own
     * scopes. A flow of several scopes judges the marking on each of their
     * surfaces, and a committed store state is judged again on the flow's
     * scope, so the report under the flow always answers the same question
     * whichever path brought the marking.
     */
    override updateValidationErrors(
        errors: ValidationError[],
        proposedFixes: readonly Fix[] = [],
        warnings: readonly Warning[] = [],
    ): void {
        for (const draft of this.pendingText) {
            const rejected = errors.find(
                (error) =>
                    error.kind === 'invalid-assertion-value' &&
                    error.affectedConcepts?.some(
                        (ref) =>
                            ref.categoryId === draft.categoryId &&
                            ref.conceptId === draft.conceptId &&
                            ref.value !== undefined &&
                            draft.value
                                .split('\n')
                                .some((line) => line.trim() === ref.value),
                    ),
            );
            if (rejected) draft.problem = rejected.message;
        }
        if (!this.judgesInOwnScopes()) {
            ++this.judgeSequence;
            this.showJudgment(errors, proposedFixes, warnings);
            return;
        }
        void this.judgeInScopes();
    }

    /**
     * Show the engine's judgment of the marking: under the flow, as every
     * control shows it, and on the dots and scope lines, where each error marks
     * the step of the category it names.
     */
    private showJudgment(
        errors: readonly ValidationError[],
        proposedFixes: readonly Fix[],
        warnings: readonly Warning[],
        refused?: { assessment?: RenderAssessment },
        byScope?: ReadonlyMap<string, readonly ValidationError[]>,
    ): void {
        this.ruleFixesInput = this.proofInputKey();
        this.allErrors = errors.map((error) => error.message);
        this.errorsByCategory = new Map();
        for (const error of errors) {
            // Coverage compares the whole to its parts. Report the finding
            // as written without turning an optional step into a requirement.
            if (comparesWithParts(error)) continue;
            const categories = error.categoryId
                ? [error.categoryId]
                : new Set(
                      (error.affectedConcepts ?? []).map(
                          (ref) => ref.categoryId,
                      ),
                  );
            for (const categoryId of categories) {
                if (!categoryId) continue;
                const list = this.errorsByCategory.get(categoryId) ?? [];
                list.push(error.message);
                this.errorsByCategory.set(categoryId, list);
            }
        }
        // Whole requirements can be reported on every surface. Prefer the
        // category's own scope when it reported the finding, even for text
        // fields without a step. Otherwise keep the first reporting scope.
        const owner = new Map<string, string>();
        if (byScope && byScope.size > 1) {
            const listed = [...byScope.keys()];
            for (const category of this.scheme.categories) {
                const scope = this.stepScopeOf(category, listed);
                if (scope) owner.set(category.id, scope);
            }
        }
        const counted = new Set<string>();
        this.errorsByScope = new Map(
            [...(byScope ?? [])].map(([scope, list]) => [
                scope,
                list
                    .filter((error) => {
                        const preferred = error.categoryId
                            ? owner.get(error.categoryId)
                            : undefined;
                        return (
                            !preferred ||
                            preferred === scope ||
                            !byScope
                                ?.get(preferred)
                                ?.some((e) => e.message === error.message)
                        );
                    })
                    .map((error) => error.message)
                    .filter((message) => {
                        if (counted.has(message)) return false;
                        counted.add(message);
                        return true;
                    }),
            ]),
        );
        if (refused)
            super.showRenderRefusal(refused, errors, proposedFixes, warnings);
        else super.updateValidationErrors([...errors], proposedFixes, warnings);
        if (this.flowEl && !this.rendering) {
            this.renderProgress();
            this.renderValues();
        }
    }

    /**
     * The flow's own write was refused. The report under the flow is still the
     * judgment on its own scopes, followed by why the write was refused.
     */
    protected override showRenderRefusal(
        write: { assessment?: RenderAssessment },
        errors: readonly ValidationError[] = [],
        proposedFixes: readonly Fix[] = [],
        warnings: readonly Warning[] = [],
    ): void {
        if (!this.judgesInOwnScopes()) {
            ++this.judgeSequence;
            this.showJudgment(errors, proposedFixes, warnings, write);
            return;
        }
        void this.judgeInScopes(write);
    }

    /**
     * Whether the report under the flow comes from judging the marking on the
     * flow's own scopes rather than from the read that brought it: always for a
     * flow of several scopes, and for a committed store state when the flow
     * names its scope. A facet reports nothing of its own.
     */
    private judgesInOwnScopes(): boolean {
        return (
            !this.options.facetOf &&
            (this.multiScope ||
                (this.applyingStoreState && this.options.scope !== undefined))
        );
    }

    /**
     * The output a scope is written in for this flow: the flow's own format on
     * the surface that format writes, else the scope's default for the flow's
     * role. Without a scope, the flow's own format.
     */
    private outputFor(scope: string | undefined): string {
        return fieldOutputFor(this.schemeMeta, this.writingField(), scope);
    }

    /**
     * How the flow writes a concept held in a category: what its options, its
     * dots and its status mark name the concept by (see written-concept.ts).
     */
    private writtenAs(
        categoryId: string,
        conceptId: string,
        purpose: 'search' | 'display' = 'display',
    ): string {
        const writing = this.conceptWriting();
        return writing
            ? writtenConcept(writing, { categoryId, conceptId }, purpose)
            : conceptId;
    }

    /**
     * Judge each scope's output, then ask for whole-marking remedies using the
     * automatic output that preserves every represented surface.
     */
    private async judgeInScopes(refused?: {
        assessment?: RenderAssessment;
    }): Promise<void> {
        const sequence = ++this.judgeSequence;
        const inputKey = this.proofInputKey();
        this.clearRuleFixes();
        const show = (
            errors: ValidationError[],
            proposedFixes: Fix[] = [],
            warnings: Warning[] = [],
            byScope?: ReadonlyMap<string, readonly ValidationError[]>,
        ) =>
            this.showJudgment(
                errors,
                proposedFixes,
                warnings,
                refused,
                byScope,
            );
        const stated = statedAssertions(this.assertions);
        if (stated.length === 0) {
            show([]);
            return;
        }
        const scopes: (string | undefined)[] = this.multiScope
            ? this.stepScopes
            : [this.options.scope];
        try {
            const results: ProcessResult[] = await Promise.all(
                scopes.map((scope) =>
                    Promise.resolve(
                        this.callProcess('', {
                            outputFormat: this.outputFor(scope),
                            assertions: stated,
                            ...this.getMarkingPlacement(),
                            ...(scope ? { scope } : {}),
                        }),
                    ),
                ),
            );
            if (
                this._destroyed ||
                sequence !== this.judgeSequence ||
                inputKey !== this.proofInputKey()
            )
                return;
            const once = <T>(items: T[]) => {
                const seen = new Set<string>();
                return items.filter((item) => {
                    const key = JSON.stringify(item);
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
            };
            const own = once(results.flatMap((r) => r.errors ?? []));
            const documented = scopes.map((scope) =>
                this.documentFindings(stated, scope, scopes),
            );
            const byScope = scopes.map((_, i) =>
                once([...(results[i].errors ?? []), ...documented[i]]),
            );
            const errors = once(byScope.flat());
            // The store's commit proved its own fixes for what it found; the
            // whole is asked only about what the flow's calls found.
            const whole =
                this.multiScope && own.length > 0
                    ? await Promise.resolve(this.callWholeProcess(stated))
                    : null;
            // The store's fixes that change a category its errors are about.
            const documentCategories = new Set(
                documented.flat().flatMap((error) => errorCategories(error)),
            );
            const documentFixes = documentCategories.size
                ? (this.committed?.proposedFixes ?? []).filter((fix) =>
                      [...fix.adds, ...fix.removes].some((ref) =>
                          documentCategories.has(ref.categoryId),
                      ),
                  )
                : [];
            if (
                this._destroyed ||
                sequence !== this.judgeSequence ||
                inputKey !== this.proofInputKey()
            )
                return;
            show(
                errors,
                once([
                    ...(this.multiScope
                        ? (whole?.proposedFixes ?? [])
                        : results.flatMap((r) => r.proposedFixes ?? [])),
                    ...documentFixes,
                ]),
                once(results.flatMap((r) => r.warnings ?? [])),
                new Map(
                    scopes.flatMap((scope, i) =>
                        scope ? [[scope, byScope[i]]] : [],
                    ),
                ),
            );
        } catch {
            if (
                this._destroyed ||
                sequence !== this.judgeSequence ||
                inputKey !== this.proofInputKey()
            )
                return;
            this.showReadFailure();
        }
    }

    /**
     * The store's findings about the categories of `scope` that the flow's own
     * call on that scope cannot judge. The engine judges a call on a scope by
     * what it states, so what a document requires of its whole is judged in the
     * store's commit, with the document's parts. They count only while the
     * store holds what the flow states.
     */
    private documentFindings(
        stated: readonly Assertion[],
        scope: string | undefined,
        scopes: readonly (string | undefined)[],
    ): ValidationError[] {
        const committed = this.committed;
        if (!scope || !committed?.errors?.length) return [];
        if (
            liveKeyOf(statedAssertions(committed.assertions)) !==
            liveKeyOf(stated)
        )
            return [];
        const listed = scopes.filter((s): s is string => !!s);
        const inScope = new Set(
            this.scheme.categories
                .filter((c) => this.stepScopeOf(c, listed) === scope)
                .map((c) => c.id),
        );
        // An error names its category, or the concepts it is about.
        return committed.errors.filter((error) =>
            errorCategories(error).some((category) => inScope.has(category)),
        );
    }

    /**
     * The complete input a remedy was proved against, including external
     * coverage.
     */
    private proofInputKey(): string {
        return JSON.stringify([
            statedAssertions(this.assertions),
            this.getMarkingPlacement(),
            documentParts(this.options.resolveParts) ?? null,
        ]);
    }

    /**
     * Pending or superseded judgments cannot leave their previous actions
     * active.
     */
    private clearRuleFixes(): void {
        this.ruleFixesInput = null;
        this.setFieldFindings([]);
    }

    destroy(): void {
        this.revealObserver?.disconnect();
        this.formatObserver?.disconnect();
        this.destroyClearButton();
        this.removeRuleErrors();
        this._destroyed = true;
        this.catalog?.dispose();
        this.stopObservingLock?.();
        document.removeEventListener('pointerdown', this.outsidePointer);
        document.removeEventListener('click', this.outsideClick);
        document.removeEventListener('pointerup', this.releasePointer);
        document.removeEventListener('pointercancel', this.finishPointer);
        this.flowEl?.removeEventListener('focusout', this.focusOut);
        this.container.innerHTML = '';
    }

    /** A new author edit cancels any earlier pending automatic step change. */
    protected override beginUserEdit(): void {
        this.openingBeforeOptions = false;
        ++this.choiceSequence;
        super.beginUserEdit();
    }

    private draftFor(
        categoryId: string,
        conceptId?: string,
    ): PendingText | undefined {
        return this.pendingText.find(
            (draft) =>
                draft.categoryId === categoryId &&
                (conceptId === undefined || draft.conceptId === conceptId),
        );
    }

    private setDraft(step: StepDef, concept: ConceptDef, value: string): void {
        this.pendingText = this.pendingText.filter(
            (draft) =>
                draft.categoryId !== step.categoryId ||
                (!step.single && draft.conceptId !== concept.id),
        );
        this.pendingText.push({
            categoryId: step.categoryId,
            conceptId: concept.id,
            value,
        });
    }

    /**
     * Clear or undo the whole marking without moving the author to another
     * step.
     */
    protected override discardDraft(): void {
        ++this.choiceSequence;
        this.pendingText = [];
    }

    protected render(): void {
        // Replacing a pressed option before click loses the browser's activation.
        // The click still checks the selection against the latest catalog.
        if (
            this.pressTarget instanceof Element &&
            this.pressTarget.closest('.ez-decision-flow__option')
        ) {
            this.renderAfterPress = true;
            return;
        }
        this.rendering = true;
        try {
            // Keep currentStep coherent when the visible step list grows or shrinks.
            // _currentCategoryId is the source of truth; currentStep follows from it.
            const steps = this.steps;
            const idx = steps.findIndex(
                (s) => s.categoryId === this._currentCategoryId,
            );
            if (idx >= 0) {
                this.currentStep = idx;
            } else {
                // The current category disappeared (e.g. an owned step was hidden),
                // fall back to the nearest previous step that is still visible.
                this.currentStep = Math.min(
                    this.currentStep,
                    Math.max(0, steps.length - 1),
                );
                this._currentCategoryId =
                    steps[this.currentStep]?.categoryId ?? '';
            }

            // Snapshot focus before clearing innerHTML. _restoreFocusAfterRender is set
            // explicitly by user actions (click, Next/Back). Secondary renders triggered by
            // catalog updates don't set the flag, so without this snapshot they would leave
            // focus on document.body after the DOM rebuild.
            const hadPreview = this.previewIndex !== null;
            const prevFocused = document.activeElement as HTMLElement | null;
            const focusedInComponent = this.flowEl.contains(prevFocused);
            const prevConceptId = prevFocused?.dataset?.conceptId ?? '';
            const prevDot = prevFocused?.classList?.contains(
                'ez-decision-flow__step-dot',
            )
                ? (prevFocused.dataset.index ?? null)
                : null;
            const prevNavigation = prevFocused?.classList?.contains(
                'ez-decision-flow__nav-btn',
            )
                ? prevFocused.classList.contains(
                      'ez-decision-flow__nav-btn--start',
                  )
                    ? 'start'
                    : 'end'
                : null;
            const prevClearField = prevFocused?.classList.contains(
                'ez-text-clear',
            )
                ? prevFocused.previousElementSibling?.id
                : undefined;
            const prevWasTextField =
                prevFocused?.classList?.contains(
                    'ez-decision-flow__text-field',
                ) ?? false;

            const wasSearching =
                prevFocused && prevFocused === this.optionSearch;
            const selection =
                prevWasTextField || wasSearching
                    ? [
                          (prevFocused as HTMLInputElement).selectionStart,
                          (prevFocused as HTMLInputElement).selectionEnd,
                      ]
                    : null;
            const restoreTextFocus = () => {
                const fields = Array.from(
                    this.flowEl.querySelectorAll<HTMLInputElement>(
                        '.ez-decision-flow__text-field',
                    ),
                );
                const field = wasSearching
                    ? this.optionSearch
                    : (fields.find(
                          (input) => input.dataset.conceptId === prevConceptId,
                      ) ?? fields[0]);
                field?.focus();
                if (
                    field &&
                    selection &&
                    selection[0] !== null &&
                    selection[1] !== null
                ) {
                    field.setSelectionRange(selection[0], selection[1]);
                }
                return !!field && document.activeElement === field;
            };

            this.renderProgress();
            this.renderStep();
            this.renderValues();
            this.flowEl.toggleAttribute('data-ezclassify-locked', this.locked);
            // A rebuilt dot keeps its label showing.
            if (this.previewIndex !== null) this.setPreview(this.previewIndex);

            // Restore keyboard focus after DOM rebuild. Set _restoreFocusAfterRender before
            // any action that calls render() as a side-effect (concept selection, Next/Back).
            // Initial setup render leaves the flag false so mount doesn't steal page focus.
            if (document.activeElement === this.flowEl && this.open) {
                this.focusCurrentStep();
            } else if (this._focusValueField) {
                this._focusValueField = false;
                this._restoreFocusAfterRender = false;
                this.flowEl
                    .querySelector<HTMLInputElement>(
                        '.ez-decision-flow__value-option .ez-decision-flow__text-field',
                    )
                    ?.focus();
            } else if (this._restoreFocusAfterRender) {
                const destination = this._restoreFocusAfterRender === 'step';
                this._restoreFocusAfterRender = false;
                const step = this.steps[this.currentStep];
                if (destination) {
                    this.focusCurrentStep();
                } else if (prevWasTextField || wasSearching) {
                    if (!restoreTextFocus()) this.focusCurrentStep();
                } else if (step && this.isTextInputStep(step)) {
                    if (!restoreTextFocus()) this.focusCurrentStep();
                } else if (step?.single) {
                    // Toggle group: restore to the last-interacted option, or
                    // the roving-tabindex owner (the chosen option or first)
                    const target =
                        (this._lastFocusConceptId
                            ? this.flowEl.querySelector<HTMLElement>(
                                  `[aria-pressed][data-concept-id="${this._lastFocusConceptId}"]`,
                              )
                            : null) ??
                        this.flowEl.querySelector<HTMLElement>(
                            '[aria-pressed][tabindex="0"]',
                        );
                    // A blocked button still accepts focus to explain its
                    // reason. Keep this same-step target while live options
                    // refresh; destination focus separately skips blocks.
                    if (target && !target.matches(':disabled, [hidden]'))
                        target.focus();
                    else this.focusCurrentStep();
                } else {
                    // Checkbox group: restore to the last-interacted option, or the first
                    const target = this._lastFocusConceptId
                        ? this.flowEl.querySelector<HTMLElement>(
                              `[role="checkbox"][data-concept-id="${this._lastFocusConceptId}"]`,
                          )
                        : this.flowEl.querySelector<HTMLElement>(
                              '[role="checkbox"]',
                          );
                    // A blocked button still accepts focus to explain its
                    // reason. Keep this same-step target while live options
                    // refresh; destination focus separately skips blocks.
                    if (target && !target.matches(':disabled, [hidden]'))
                        target.focus();
                    else this.focusCurrentStep();
                }
            } else if (focusedInComponent) {
                // Secondary render (e.g. from catalog updates), restore to whatever was
                // focused before the DOM rebuild so we don't silently push focus to body.
                if (prevDot !== null) {
                    (
                        this.dotsEl.querySelector<HTMLElement>(
                            `.ez-decision-flow__step-dot[data-index="${prevDot}"]`,
                        ) ??
                        this.dotsEl.querySelector<HTMLElement>(
                            '.ez-decision-flow__step-dot[tabindex="0"]',
                        )
                    )?.focus();
                } else if (prevNavigation) {
                    const navigation =
                        this.stepEl.querySelector<HTMLButtonElement>(
                            `.ez-decision-flow__nav-btn--${prevNavigation}:not(:disabled)`,
                        );
                    if (navigation) navigation.focus();
                    else if (!this.focusCurrentStep())
                        this.dotsEl
                            .querySelector<HTMLElement>(
                                '.ez-decision-flow__step-dot[tabindex="0"]',
                            )
                            ?.focus();
                } else if (prevClearField) {
                    // Each clear button follows the field it clears. A refresh
                    // can move the field or leave it with no value to clear.
                    const field = Array.from(
                        this.stepEl.querySelectorAll<ValueControl>(
                            '.ez-decision-flow__text-field',
                        ),
                    ).find((input) => input.id === prevClearField);
                    const clear = field?.nextElementSibling;
                    if (
                        clear instanceof HTMLButtonElement &&
                        clear.matches('.ez-text-clear:enabled:not([hidden])')
                    )
                        clear.focus();
                    else if (field) field.focus();
                    else this.focusCurrentStep();
                } else if (prevWasTextField || wasSearching) {
                    if (!restoreTextFocus()) this.focusCurrentStep();
                } else if (prevConceptId) {
                    const restored =
                        this.flowEl.querySelector<HTMLElement>(
                            `[aria-pressed][data-concept-id="${prevConceptId}"], [role="checkbox"][data-concept-id="${prevConceptId}"]`,
                        ) ??
                        this.flowEl.querySelector<HTMLElement>(
                            '[aria-pressed][tabindex="0"]',
                        ) ??
                        this.flowEl.querySelector<HTMLElement>(
                            '[role="checkbox"]',
                        );
                    if (restored && !restored.matches(':disabled, [hidden]'))
                        restored.focus();
                    else this.focusCurrentStep();
                }
            }
            // Rebuilding the focused dot must not erase its keyboard preview.
            const focusedDot = this.dotsEl.querySelector<HTMLElement>(
                '.ez-decision-flow__step-dot:focus',
            );
            if (focusedDot && hadPreview)
                this.setPreview(Number(focusedDot.dataset.index));
        } finally {
            this.rendering = false;
        }
    }

    /**
     * The scopes the flow walks: the ones its host lists that the scheme
     * declares, else the scheme's default scope. Empty for a scheme that
     * declares no scopes.
     */
    private listedScopes(): string[] {
        const declared = new Set(
            (this.schemeMeta.scopes ?? []).map((s) => s.id),
        );
        const named = this.flowOptions.scopes ?? [];
        const unknown = named.filter((s) => !declared.has(s));
        if (unknown.length > 0) {
            console.warn(
                `[ezclassify] DecisionFlow: data-ezclassify-scope names ${unknown
                    .map((s) => `"${s}"`)
                    .join(', ')}, which the scheme does not declare. ` +
                    `It declares ${[...declared].map((s) => `"${s}"`).join(', ') || 'no scopes'}.`,
            );
        }
        const known = named.filter((s) => declared.has(s));
        if (known.length > 0) return inDeclarationOrder(known, this.schemeMeta);
        const fallback = this.schemeMeta.defaultScope;
        return fallback ? [fallback] : [];
    }

    /**
     * The scope a category's step belongs to: the first of the walked scopes
     * the category belongs to. A category named explicitly that belongs to none
     * of them keeps its own first scope.
     */
    private stepScopeOf(
        category: { scopes?: readonly string[] },
        listed: readonly string[],
    ): string | undefined {
        return fieldScopeOf(category, { scopes: listed }, this.schemeMeta);
    }

    /**
     * The categories to walk: the ones the options or the host list, in the
     * order they list them, else every category that belongs to a walked scope,
     * scope by scope, each scope's in the order the flow writes them.
     */
    private resolveCategoryOrder(listed: readonly string[]): string[] {
        const opts = this.flowOptions;
        if (Array.isArray(opts.categoryOrder)) return opts.categoryOrder;

        // The host's attribute, harvested by the scanner; a flow mounted
        // directly on its container reads the container's own.
        const attr =
            opts.categories ??
            this.container.getAttribute(
                'data-ezclassify-decisionflow-categories',
            );
        if (attr !== null && attr !== undefined) return parseCategoryList(attr);

        const categories = this.scheme.categories;
        const writing = this.conceptWriting();
        const order = (scope: string | undefined, ids: string[]) =>
            writing ? inWrittenOrder(writing, scope, ids) : ids;
        if (listed.length === 0)
            return order(
                undefined,
                categories.map((c) => c.id),
            );
        return categoriesByScope(categories, listed, this.schemeMeta).flatMap(
            (group) =>
                order(
                    group.scope,
                    group.categories.map((c) => c.id),
                ),
        );
    }

    /** The concept view the step's scope output writes its category in. */
    private viewOf(step: StepDef): string | undefined {
        return viewForCategory(
            getPublicFormatLayout(this.schemeMeta, this.outputFor(step.scope)),
            step.categoryId,
        );
    }

    /** A stored value, spelled the way the step's scope output writes it. */
    private shownValue(
        step: StepDef,
        concept: ConceptDef,
        value: string,
    ): string {
        return writtenValue(
            value,
            concept.textInput?.encoding,
            this.viewOf(step),
        );
    }

    /**
     * What a step holds, in words: its choices as the step's scope writes them,
     * or empty when it holds none.
     */
    private selectionText(step: StepDef): string {
        // A typed value shows the way the step's scope writes it, not in the
        // spelling it is stored in.
        const view = this.viewOf(step);
        return this.assertions
            .filter((a) => a.categoryId === step.categoryId)
            .map((a) => {
                const concept = step.concepts.find((c) => c.id === a.conceptId);
                if (concept?.textInput && a.value)
                    return `${concept.name}: ${writtenValue(
                        a.value,
                        concept.textInput.encoding,
                        view,
                    )}`;
                return concept?.label ?? a.conceptId;
            })
            .join(', ');
    }

    /**
     * Whether a step holds something and all of it is derived (a default, a
     * rule, another choice that includes it): the author chose none of it, so
     * its dot reads as inferred.
     */
    private onlyDerived(step: StepDef): boolean {
        if (this.draftFor(step.categoryId)) return false;
        const held = this.assertions.filter(
            (a) => a.categoryId === step.categoryId,
        );
        return held.length > 0 && held.every((a) => derivedAssertion(a));
    }

    /** Whether everything a step holds is a typed value. */
    private holdsOnlyValues(step: StepDef): boolean {
        const held = this.assertions.filter(
            (a) => a.categoryId === step.categoryId,
        );
        return (
            held.length > 0 &&
            held.every(
                (a) =>
                    a.value !== undefined &&
                    !!step.concepts.find((c) => c.id === a.conceptId)
                        ?.textInput,
            )
        );
    }

    /**
     * A step's state at a glance: answered; missing, when the engine asks for
     * an answer there; optional and unset; or unset.
     */
    private stepState(
        step: StepDef,
    ): 'answered' | 'missing' | 'optional' | 'unset' {
        if (this.chosenIn(step).size > 0) return 'answered';
        // A step is required when its category is, or when the engine asks
        // for it now, so its dot, its label and its error say the same thing.
        const asked = this.errorsByCategory.has(step.categoryId);
        if (!step.required && !asked) return 'optional';
        // While the flow is open, a step the author has not reached yet is
        // required, not an error: it becomes one once passed without an
        // answer, or when the flow goes to rest.
        if (!this.reachedPast(step)) return 'unset';
        return asked || this.errorsIn(step.scope).length > 0
            ? 'missing'
            : 'unset';
    }

    /**
     * Whether a step's missing answer is due: always at rest, and while the
     * flow is open once the author has passed the step.
     */
    private reachedPast(step: StepDef): boolean {
        if (!this.open) return true;
        const index = this.steps.indexOf(step);
        return index >= 0 && index < this.furthestStep;
    }

    /**
     * The engine's messages the flow holds back while it is open: those that
     * ask for an answer to a step the author has not passed yet, including the
     * step they are on while its value is still being typed.
     */
    private heldBack(): Set<string> {
        const held = new Set<string>();
        if (!this.open) return held;
        // A step not on offer yet has not been reached either.
        for (const step of this._allSteps) {
            const stated = this.assertions.some(
                (a) => a.categoryId === step.categoryId,
            );
            if (stated || this.reachedPast(step)) continue;
            for (const message of this.errorsByCategory.get(step.categoryId) ??
                [])
                held.add(message);
        }
        return held;
    }

    /** Bring each dot's state and label up to date in place, keeping focus. */
    private refreshDots(): void {
        for (const dot of this.dotsEl.querySelectorAll<HTMLButtonElement>(
            '.ez-decision-flow__step-dot',
        )) {
            const index = Number(dot.dataset.index);
            if (this.steps[index]) this.updateDot(dot, index);
        }
    }

    /** The open step's dot is current; at rest no dot is. */
    private markCurrent(dot: HTMLElement, index: number): void {
        const current = this.open && index === this.currentStep;
        dot.toggleAttribute('data-current', current);
        if (current) dot.setAttribute('aria-current', 'step');
        else dot.removeAttribute('aria-current');
    }

    /**
     * A dot's label: the category and its selections, or why it has none. A
     * step that holds only typed values names each by its choice and value
     * ("Specific Date: 20481231").
     */
    private dotLabel(step: StepDef): string {
        const state = this.stepState(step);
        const held = this.selectionText(step);
        const notSet = t('flow.notSet');
        if (state === 'answered' && held && this.onlyDerived(step))
            return `${step.label}: ${held}${t('aria.inferredSuffix')}`;
        if (state === 'answered' && held && this.holdsOnlyValues(step))
            return held;
        const said =
            state === 'answered'
                ? held || t('flow.dotChosen')
                : state === 'missing'
                  ? t('flow.dotNeedsAnswer')
                  : state === 'optional'
                    ? t('flow.dotOptional').replace('{notSet}', notSet)
                    : t('flow.dotRequired').replace('{notSet}', notSet);
        return t('flow.stepState')
            .replace('{label}', () => step.label)
            .replace('{state}', () => said);
    }

    /** The author pressed the dot of step `i`: open the flow there. */
    private pressDot(i: number): void {
        // A finger has no hover: its first tap shows the dot's label and a
        // second tap on the same dot goes there.
        if (this.lastPointerType === 'touch') {
            if (this.previewIndex !== i) {
                this.setPreview(i);
                return;
            }
            this.setPreview(null);
        }
        this.dotFocus = i;
        this.setOpen(true);
        this.goToStep(i, 'dot');
    }

    /**
     * The dots: one button per visible step, grouped by scope with the scope's
     * label when the flow spans several. They are one tab stop; the arrow keys
     * move between them, and Enter, Space or a press jumps to the step.
     */
    private renderProgress(): void {
        // A part can settle while the pointer is down and briefly leave the
        // flow with no steps. Keep the pressed dot through its click.
        if (this.pressTarget && this.dotsEl.contains(this.pressTarget)) {
            this.renderAfterPress = true;
            return;
        }
        const steps = this.steps;
        if (this.dotFocus < 0 || this.dotFocus >= steps.length)
            this.dotFocus = this.currentStep;
        // Each step keeps its dot while it stays on offer, so a dot the author
        // is pressing or has focused is never replaced under them.
        const existing = new Map<string, HTMLButtonElement>();
        for (const dot of this.dotsEl.querySelectorAll<HTMLButtonElement>(
            '.ez-decision-flow__step-dot',
        ))
            existing.set(dot.dataset.categoryId ?? '', dot);
        const groups = new Map<string, HTMLElement>();
        for (const group of this.dotsEl.querySelectorAll<HTMLElement>(
            ':scope > .ez-decision-flow__dot-group',
        ))
            groups.set(group.dataset.scope ?? '', group);
        const rows: { scope?: string; dots: HTMLButtonElement[] }[] = [];
        steps.forEach((step, i) => {
            const dot = existing.get(step.categoryId) ?? this.dot(step);
            this.updateDot(dot, i);
            const last = rows[rows.length - 1];
            if (this.multiScope && last && last.scope !== step.scope)
                rows.push({ scope: step.scope, dots: [dot] });
            else if (last) last.dots.push(dot);
            else rows.push({ scope: step.scope, dots: [dot] });
        });
        const top: HTMLElement[] = [];
        for (const row of rows) {
            if (this.multiScope && row.scope) {
                let group = groups.get(row.scope);
                if (!group) {
                    group = document.createElement('span');
                    group.className = 'ez-decision-flow__dot-group';
                    group.setAttribute('role', 'group');
                    group.dataset.scope = row.scope;
                    groups.set(row.scope, group);
                }
                // The scopes' dots share one row, a gap between scopes. The
                // scope's name is the group's accessible name, its dots'
                // labels and its value's caption, not a word in the row.
                group.setAttribute(
                    'aria-label',
                    scopeLabel(row.scope, this.schemeMeta),
                );
                placeChildren(group, row.dots);
                top.push(group);
            } else top.push(...row.dots);
        }
        placeChildren(this.dotsEl, top);
    }

    /** A new dot for `step`; {@link updateDot} gives it its place and state. */
    private dot(step: StepDef): HTMLButtonElement {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'ez-decision-flow__step-dot';
        dot.dataset.categoryId = step.categoryId;
        // The handlers read the dot's place when they run: a kept dot moves
        // as steps come and go.
        const index = () => Number(dot.dataset.index);
        dot.addEventListener('click', () => {
            const at = this.steps.indexOf(step);
            if (at !== -1) this.pressDot(at);
        });
        dot.addEventListener('pointerenter', (event) => {
            if (event.pointerType !== 'touch') this.setPreview(index());
        });
        dot.addEventListener('pointerleave', (event) => {
            if (
                event.pointerType !== 'touch' &&
                this.previewIndex === index()
            ) {
                const focused = this.dotsEl.querySelector<HTMLElement>(
                    '.ez-decision-flow__step-dot:focus',
                );
                this.setPreview(focused ? Number(focused.dataset.index) : null);
            }
        });
        dot.addEventListener('focus', () => {
            this.dotFocus = index();
            // A tap can focus the dot before click decides whether to preview or jump.
            if (!this.rendering && this.lastPointerType !== 'touch')
                this.setPreview(index());
        });
        dot.addEventListener('blur', () => {
            if (this.previewIndex === index()) this.setPreview(null);
        });
        dot.addEventListener('keydown', (event) =>
            this.onDotKeydown(event, index()),
        );
        return dot;
    }

    /** Bring a dot's place, state, label and tab stop up to date. */
    private updateDot(dot: HTMLButtonElement, i: number): void {
        const steps = this.steps;
        const step = steps[i];
        dot.dataset.state = this.stepState(step);
        dot.toggleAttribute('data-inferred', this.onlyDerived(step));
        dot.dataset.index = String(i);
        this.markCurrent(dot, i);
        dot.tabIndex = i === this.dotFocus ? 0 : -1;
        dot.setAttribute(
            'aria-label',
            t('flow.stepOf')
                .replace('{n}', () => String(i + 1))
                .replace('{total}', () => String(steps.length))
                .replace('{label}', () => this.dotLabel(step)),
        );
    }

    /** Arrow keys, Home and End move between the dots. */
    private onDotKeydown(event: KeyboardEvent, i: number): void {
        if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.isComposing
        )
            return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            this.focusCurrentStep();
            return;
        }
        const count = this.steps.length;
        if (
            event.key === 'Tab' ||
            (event.key === 'ArrowRight' && i === count - 1)
        ) {
            const tools =
                this.suiteChrome?.status.querySelector<HTMLButtonElement>(
                    '.ez-status-mark:not(:disabled):not([aria-disabled="true"])',
                );
            if (tools && !tools.hidden) {
                event.preventDefault();
                event.stopPropagation();
                tools.focus();
            }
            return;
        }
        const next =
            event.key === 'ArrowRight'
                ? (i + 1) % count
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                  ? (i - 1 + count) % count
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? count - 1
                      : -1;
        if (next < 0) return;
        event.preventDefault();
        // The author is going somewhere else: an earlier choice no longer
        // moves the flow on, or focus, when it settles.
        ++this.choiceSequence;
        this._restoreFocusAfterRender = false;
        const dots = [
            ...this.dotsEl.querySelectorAll<HTMLButtonElement>(
                '.ez-decision-flow__step-dot',
            ),
        ];
        dots.forEach((dot, j) => (dot.tabIndex = j === next ? 0 : -1));
        this.dotFocus = next;
        dots[next]?.focus();
    }

    /**
     * Show the label of the dot at `index` over the flow, or hide it. The label
     * never moves the layout and stays inside the viewport.
     */
    private setPreview(index: number | null): void {
        if (!this.previewEl) return;
        const step = index === null ? undefined : this.steps[index];
        const dot =
            index === null
                ? null
                : this.dotsEl.querySelector<HTMLElement>(
                      `.ez-decision-flow__step-dot[data-index="${index}"]`,
                  );
        for (const other of this.dotsEl.querySelectorAll<HTMLElement>(
            '[data-previewing]',
        ))
            other.removeAttribute('data-previewing');
        if (!step || !dot) {
            this.previewIndex = null;
            this.previewEl.hidden = true;
            this.previewEl.textContent = '';
            return;
        }
        this.previewIndex = index;
        dot.setAttribute('data-previewing', '');
        this.previewEl.textContent =
            this.multiScope && step.scope
                ? `${scopeLabel(step.scope, this.schemeMeta)} · ${this.dotLabel(step)}`
                : this.dotLabel(step);
        this.previewEl.dataset.state = this.stepState(step);
        this.previewEl.hidden = false;
        // Centered above the dot, so it never covers the step under the
        // header, and under it only where above would leave the viewport or a
        // clipping ancestor; then pulled back inside the viewport.
        const frame = this.flowEl.getBoundingClientRect();
        const at = dot.getBoundingClientRect();
        this.previewEl.style.left = '0px';
        const height = this.previewEl.getBoundingClientRect().height;
        const above = at.top - height - 4;
        const top = above >= visibleTop(this.flowEl) ? above : at.bottom + 4;
        this.previewEl.style.top = `${top - frame.top}px`;
        const width = this.previewEl.getBoundingClientRect().width;
        const viewport =
            document.documentElement.clientWidth || window.innerWidth;
        const margin = 8;
        let left = at.left + at.width / 2 - width / 2;
        left = Math.min(left, viewport - margin - width);
        left = Math.max(left, margin);
        this.previewEl.style.left = `${left - frame.left}px`;
    }

    /**
     * Open or close the current step under the header. Opening adds the step at
     * the bottom and moves nothing above it.
     */
    private setOpen(open: boolean, destination?: StepDef): void {
        if (this.open === open || !this.stepEl) return;
        const steps = this.steps;
        const shown = steps.map((step) => step.categoryId).join(' ');
        const previousCategory = this._currentCategoryId;
        this.open = open;
        this.stepEl.hidden = !open;
        this.flowEl.tabIndex = open ? -1 : 0;
        this.flowEl.toggleAttribute('data-open', open);
        // Opening holds back what the author has not reached yet; at rest
        // everything missing shows. The open step's scope reads as current
        // on its caption.
        this.openingBeforeOptions = open && this.offeredCategories === null;
        if (open) {
            if (destination) {
                this.goToStep(this.steps.indexOf(destination));
                return;
            }
            this.chooseOpeningStep(steps);
            this.furthestStep = Math.max(this.furthestStep, this.currentStep);
        } else {
            this.focusAfterRuleFix = false;
            this._restoreFocusAfterRender = false;
        }
        // Going to rest lets go of a step shown only because the author was
        // on it; the dots are drawn again only then, so a dot pressed to open
        // the flow stays in place for its click.
        if (this.shownCategories() !== shown) {
            this.render();
            return;
        }
        if (
            open
                ? this._currentCategoryId !== previousCategory
                : this.optionSearch?.value
        )
            this.renderStep();
        this.refreshDots();
        this.renderValues();
    }

    private chooseOpeningStep(steps: StepDef[]): void {
        this.currentStep = Math.min(
            Math.max(0, this.options.startStep ?? 0),
            Math.max(0, steps.length - 1),
        );
        this._currentCategoryId = steps[this.currentStep]?.categoryId ?? '';
    }

    /** The categories of the steps showing, as one key. */
    private shownCategories(): string {
        return this.steps.map((step) => step.categoryId).join(' ');
    }

    /** Keep the current option as this step's one native Tab stop. */
    private rememberStepOption(target: HTMLButtonElement): void {
        this._lastFocusConceptId = target.dataset.conceptId ?? '';
        for (const option of this.stepEl.querySelectorAll<HTMLButtonElement>(
            '.ez-decision-flow__option',
        ))
            option.tabIndex = option === target ? 0 : -1;
    }

    /**
     * Focus the first selected item in render order, otherwise the first usable
     * item.
     */
    private focusCurrentStep(): boolean {
        const options = [
            ...this.stepEl.querySelectorAll<HTMLButtonElement>(
                '.ez-decision-flow__option:not([hidden]):not(:disabled):not([aria-disabled="true"])',
            ),
        ];
        const selected = options.find(
            (option) =>
                option.getAttribute('aria-pressed') === 'true' ||
                option.getAttribute('aria-checked') === 'true',
        );
        const input = selected
            ? selected
                  .closest('.ez-decision-flow__value-option')
                  ?.querySelector<HTMLInputElement>(
                      '.ez-decision-flow__text-field:not(:disabled)',
                  )
            : options.length === 0
              ? (this.optionSearch ??
                this.stepEl.querySelector<HTMLInputElement>(
                    '.ez-decision-flow__text-field:not(:disabled)',
                ))
              : null;
        if (input) {
            if (selected) this.rememberStepOption(selected);
            input.focus();
            return document.activeElement === input;
        }
        const target = selected ?? options[0];
        if (target) this.rememberStepOption(target);
        target?.focus();
        return !!target && document.activeElement === target;
    }

    /** The step under the header: its title, its options and the arrows. */
    private renderStep(): void {
        const query =
            this.open &&
            this.optionSearch?.dataset.categoryId === this._currentCategoryId
                ? this.optionSearch.value
                : '';
        this.optionSearch = null;
        this.renderTitle();
        this.stepEl.replaceChildren(this.titleEl);
        this.renderNavigation('start');
        this.renderCurrentStep(query);
        this.renderNavigation('end');
        this.stepEl.hidden = !this.open;
        this.fitFormats();
    }

    /** The open step's first line: "3 of 8 · Dissemination Control". */
    private renderTitle(): void {
        const steps = this.steps;
        const step = steps[this.currentStep];
        this.titleEl.id = step ? `df-label-${step.categoryId}` : '';
        this.titleEl.textContent = step
            ? `${this.currentStep + 1} of ${steps.length} · ${step.label}`
            : '';
    }

    private renderCurrentStep(query: string): void {
        const step = this.steps[this.currentStep];
        if (!step) return;

        const q = document.createElement('div');
        q.className = 'ez-decision-flow__question';

        const textStep = this.isTextInputStep(step);
        if (!step.single && !textStep) {
            const hint = document.createElement('div');
            // Said to assistive technology; the toggles' check marks show it.
            hint.className = 'ez-decision-flow__question-desc ez-sr-only';
            hint.textContent = t('flow.selectAll');
            q.appendChild(hint);
        }

        const optionsEl = document.createElement('div');
        optionsEl.className = 'ez-decision-flow__options';
        optionsEl.setAttribute(
            'aria-labelledby',
            `df-label-${step.categoryId}`,
        );

        optionsEl.setAttribute('role', 'group');
        const choices = this.stepOptions(step);
        const compact = !textStep && choices.length > COMPACT_CHOICE_THRESHOLD;
        if (compact) {
            const chosen = this.chosenIn(step);
            choices.sort(
                (a, b) =>
                    Number(chosen.has(b.concept.id)) -
                    Number(chosen.has(a.concept.id)),
            );
        }
        // Even a chosen descendant stays beside its parent.
        const options = orderChoiceOptions(choices, this.scheme.concepts);
        if (textStep) {
            this.renderTextInputOptions(step, optionsEl, options);
        } else {
            if (step.single) this.renderToggleOptions(step, optionsEl, options);
            else this.renderCheckboxOptions(step, optionsEl, options);
            if (compact)
                this.renderOptionSearch(q, step, optionsEl, options, query);
        }

        q.appendChild(optionsEl);
        // The reason line outlives a render, so a reason showing keeps showing
        // while its option is still ruled out.
        const blocked = new Set(
            textStep
                ? []
                : options.filter((o) => o.blocked).map((o) => o.concept.id),
        );
        this.explanation.resetIfChanged(
            JSON.stringify([this.factsKey(), step.categoryId]),
        );
        if (
            this.explanation.target !== null &&
            !blocked.has(this.explanation.target)
        )
            this.hideBlockReason();
        q.appendChild(this.explanation.element);
        if (this.choiceFailed) {
            // Not a live region: the failure is announced once, separately.
            const note = document.createElement('div');
            note.className =
                'ez-decision-flow__problem ez-decision-flow__choice-failed';
            note.textContent = t('flow.choiceFailed');
            q.appendChild(note);
        }
        this.stepEl.appendChild(q);
    }

    /** Keep held choices and open value boxes available beside the matches. */
    private renderOptionSearch(
        question: HTMLElement,
        step: StepDef,
        group: HTMLElement,
        options: readonly StepOption[],
        query: string,
    ): void {
        const search = document.createElement('input');
        this.optionSearch = search;
        search.className = 'ez-decision-flow__search';
        search.type = 'search';
        search.dataset.categoryId = step.categoryId;
        search.disabled = this.locked;
        search.autocomplete = 'off';
        search.setAttribute(
            'aria-label',
            fill(t('flow.search'), { category: step.label }),
        );
        search.value = query;
        const status = document.createElement('div');
        status.setAttribute('role', 'status');
        question.append(search, status);
        group.classList.add('ez-decision-flow__options--compact');
        const names = new Map(
            options.map(({ concept }) => [concept.id, concept]),
        );
        const choices = [
            ...group.querySelectorAll<HTMLButtonElement>(
                '.ez-decision-flow__option',
            ),
        ].map((button) => {
            const concept = names.get(button.dataset.conceptId ?? '');
            return {
                button,
                name: (
                    concept?.search?.name ??
                    concept?.name ??
                    ''
                ).toLocaleLowerCase(),
                label: (
                    concept?.search?.label ??
                    button.textContent ??
                    ''
                ).toLocaleLowerCase(),
                held:
                    button.parentElement !== group ||
                    button.matches(
                        '[aria-checked="true"], [aria-pressed="true"]',
                    ),
            };
        });
        search.placeholder = fill(t('flow.searchChoices'), {
            count: String(choices.length),
        });
        const filter = () => {
            const text = search.value.trim().toLocaleLowerCase();
            const matches: HTMLButtonElement[] = [];
            for (const { button, name, label, held } of choices) {
                const match = name.includes(text) || label.includes(text);
                button.hidden = !held && !match;
                button.toggleAttribute('data-search-match', match);
                if (match) matches.push(button);
            }
            const usable = matches.filter(
                (button) =>
                    !button.disabled && !button.hasAttribute('data-blocked'),
            );
            const stop =
                usable.find((button) => button.tabIndex === 0) ??
                usable[0] ??
                matches.find((button) => !button.disabled) ??
                choices.find(({ button }) => !button.hidden && !button.disabled)
                    ?.button;
            for (const { button } of choices)
                button.tabIndex = button === stop ? 0 : -1;
            status.className = matches.length
                ? 'ez-sr-only'
                : 'ez-decision-flow__no-match';
            status.textContent = matches.length
                ? fill(t('flow.matches'), { count: String(matches.length) })
                : t('flow.noMatch');
            group.scrollTop = 0;
        };
        search.addEventListener('input', filter);
        filter();
    }

    /**
     * The concept ids a step holds, including a value-taking choice still
     * pending.
     */
    private chosenIn(step: StepDef): Set<string> {
        const chosen = new Set(
            [...choiceOrigins(this.assertions, step.categoryId)]
                .filter(([, origin]) => origin !== 'inherited')
                .map(([id]) => id),
        );
        for (const draft of this.pendingText) {
            if (draft.categoryId !== step.categoryId) continue;
            if (step.single) chosen.clear();
            chosen.add(draft.conceptId);
        }
        return chosen;
    }

    /**
     * The options of a step the marking holds only because the engine derived
     * them (a rule added it, another choice includes it, a default), each with
     * what says why: "Included by" the held choice whose members it is, when
     * one is. The author did not choose them, so they never look chosen.
     */
    private inferredIn(step: StepDef): Map<string, string | null> {
        const inferred = new Map<string, string | null>();
        for (const [id, origin] of choiceOrigins(
            this.assertions,
            step.categoryId,
        )) {
            if (origin !== 'inferred') continue;
            const includer = this.assertions.find((other) =>
                this.scheme.concepts
                    .find((c) => c.id === other.conceptId)
                    ?.members?.includes(id),
            );
            inferred.set(
                id,
                includer
                    ? markedLabel(
                          conceptById(this.scheme.concepts, includer.conceptId),
                          t('flow.includedBy').replace('{choice}', () =>
                              this.writtenAs(
                                  includer.categoryId,
                                  includer.conceptId,
                              ),
                          ),
                          'membersMarking',
                      )
                    : null,
            );
        }
        return inferred;
    }

    /**
     * A single-choice step's options: toggle buttons, at most one pressed.
     * Pressing an unpressed option chooses it in place of the step's other
     * choice and moves on; pressing the pressed one un-chooses it and stays.
     */
    private renderToggleOptions(
        step: StepDef,
        optionsEl: HTMLElement,
        options: readonly StepOption[],
    ): void {
        const chosen = this.chosenIn(step);
        const inferred = this.inferredIn(step);
        const selected = [...chosen][0];
        const first = options.find((o) => !o.blocked && !o.readOnly)?.concept
            .id;

        for (const { concept, blocked, hint, readOnly } of options) {
            const pressed =
                concept.id === selected && !inferred.has(concept.id);
            const btn = createChoiceButton(this.container.ownerDocument, {
                mode: 'toggle',
                label: concept.label,
                reference: {
                    conceptId: concept.id,
                    categoryId: step.categoryId,
                },
                selected: pressed,
                disabled: this.locked || readOnly,
                blocked,
                tabIndex:
                    concept.id === selected ||
                    (!selected && concept.id === first)
                        ? 0
                        : -1,
                className:
                    'ez-decision-flow__option' +
                    (inferred.has(concept.id)
                        ? ' ez-decision-flow__option--inferred'
                        : ''),
                inferred: inferred.has(concept.id),
                onExplainBlocked: () =>
                    void this.showBlockReason(step, concept),
                onHideExplanation: () => {
                    if (this.explanation.target === concept.id)
                        this.hideBlockReason();
                },
                onActivate: () => {
                    if (this._destroyed || this.nativeLocked) return;
                    // Restore focus to this option after the DOM rebuild that follows reprocess().
                    this._restoreFocusAfterRender = true;
                    this._lastFocusConceptId = concept.id;
                    this.pick(step, concept.id, () => {
                        // A plain choice answers the step, so the flow moves on
                        // once the read behind it lands, and says what was
                        // chosen together with the move (see advanceFrom). A
                        // value-taking one waits for its value.
                        if (!concept.textInput && !pressed) {
                            const choice = this.choiceSequence;
                            void this.selectConcept(
                                step.categoryId,
                                concept.id,
                            ).then((stands) => {
                                if (stands)
                                    void this.advanceFrom(
                                        step.categoryId,
                                        choice,
                                        concept.label,
                                    );
                            });
                            return;
                        }
                        const made = concept.textInput
                            ? this.chooseValueConcept(step, concept)
                            : this.toggleConcept(
                                  step.categoryId,
                                  concept.id,
                                  true,
                              );
                        this.announceChoice(made, concept.label, pressed);
                    });
                },
            });
            btn.addEventListener('focus', () => this.rememberStepOption(btn));
            this.describeOption(
                btn,
                step,
                concept,
                optionsEl,
                inferred.get(concept.id),
            );
            if (hint)
                attachOptionHint({
                    target: btn,
                    hint,
                    root: this.options.root,
                    visible: this.shouldShowTooltip(),
                });

            optionsEl.appendChild(
                concept.textInput && chosen.has(concept.id)
                    ? this.valueOption(step, concept, btn)
                    : btn,
            );
        }
    }

    /**
     * The options a step shows: those the engine offers, and those it holds
     * back only because they conflict with what the marking holds, which show
     * blocked with the reason. An option under a parent concept stays out until
     * one of its parents is chosen, and one outside the step's scope never
     * shows.
     */
    private stepOptions(step: StepDef): StepOption[] {
        const visible = this.visibleConcepts(step);
        const offered = new Set(visible.map((c) => c.id));
        const rows = this.optionsIn(step);
        const origins = choiceOrigins(this.assertions, step.categoryId);
        const readOnly = (id: string) =>
            origins.get(id) === 'inferred' &&
            !rows.has(id) &&
            !this.draftFor(step.categoryId, id);
        if (!this.offeredCategories?.has(step.categoryId))
            return visible.map((concept) => ({
                concept,
                blocked: false,
                readOnly: readOnly(concept.id),
            }));
        const held = new Set(this.assertions.map((a) => a.conceptId));
        const hints = this.optionHints(step);
        // Only the document's picker knows which choices apply to its parts.
        // A missing row there does not imply an explainable conflict.
        const document = this.options.resolveParts?.() !== undefined;
        return step.concepts.flatMap<StepOption>((concept) => {
            if (origins.get(concept.id) === 'inherited') return [];
            if (offered.has(concept.id))
                return [
                    {
                        concept,
                        blocked: false,
                        readOnly: readOnly(concept.id),
                        hint: origins.has(concept.id)
                            ? undefined
                            : hints.get(concept.id),
                    },
                ];
            if (document) return [];
            const view = conceptById(this.scheme.concepts, concept.id);
            const parents = view?.parents ?? [];
            const inScope =
                !step.scope ||
                !view?.scopes ||
                view.scopes.includes(step.scope);
            return inScope &&
                (parents.length === 0 || parents.some((p) => held.has(p)))
                ? [{ concept, blocked: true }]
                : [];
        });
    }

    /**
     * What choosing each of a step's offered options would also need, in the
     * engine's words, by concept id.
     */
    private optionHints(step: StepDef): Map<string, string> {
        const hints = new Map<string, string>();
        for (const row of this.catalog.currentRows() ?? []) {
            if (row.categoryId !== step.categoryId) continue;
            const hint = requirementHint(row, (id) =>
                conceptById(this.scheme.concepts, id),
            );
            if (hint && !hints.has(row.conceptId))
                hints.set(row.conceptId, hint);
        }
        return hints;
    }

    /** Use the shared hint and reference its text for keyboard navigation. */
    private describeOption(
        btn: HTMLButtonElement,
        step: StepDef,
        concept: ConceptDef,
        optionsEl: HTMLElement,
        why?: string | null,
    ): void {
        const hint = this.getConceptHint(
            concept.id,
            step.categoryId,
            why ?? undefined,
        );
        if (!hint) return;
        btn.title = hint.title;
        const description = document.createElement('span');
        description.hidden = true;
        description.id = `df-desc-${step.categoryId}-${concept.id}`;
        description.textContent = hint.description;
        optionsEl.appendChild(description);
        const described = btn.getAttribute('aria-describedby');
        btn.setAttribute(
            'aria-describedby',
            described ? `${described} ${description.id}` : description.id,
        );
    }

    /** Show why `concept` is unavailable, under the step's options. */
    private showBlockReason(step: StepDef, concept: ConceptDef): Promise<void> {
        return this.explanation.show(
            () => JSON.stringify([this.factsKey(), step.categoryId]),
            concept.id,
            concept.label,
            () => this.blockReason(step, concept),
        );
    }

    private hideBlockReason(): void {
        this.explanation.hide();
    }

    /**
     * Why the engine rules out `concept` beside the marking's current choices,
     * in its own words: what it says about the marking with the concept added
     * that it does not say about the marking now.
     */
    private async blockReason(
        step: StepDef,
        concept: ConceptDef,
    ): Promise<string> {
        const stated = statedAssertions(this.assertions).filter(
            (a) => !(step.single && a.categoryId === step.categoryId),
        );
        const result = await Promise.resolve(
            this.callProcess('', {
                outputFormat: this.outputFor(step.scope),
                assertions: [
                    ...stated,
                    {
                        conceptId: concept.id,
                        categoryId: step.categoryId,
                        confidence: 'certain',
                        source: 'user',
                    },
                ],
                ...this.getMarkingPlacement(),
                ...(step.scope ? { scope: step.scope } : {}),
            }),
        );
        return choiceBlockReason(result, concept.id, this.allErrors);
    }

    /**
     * True when every visible concept in the step accepts a user-typed value
     * (text_input).
     */
    private isTextInputStep(step: StepDef): boolean {
        const visible = this.visibleConcepts(step);
        return visible.length > 0 && visible.every((c) => c.textInput != null);
    }

    /**
     * A step of value-taking concepts. One concept's box is the whole step,
     * with no label of its own; several each carry their concept's name.
     */
    private renderTextInputOptions(
        step: StepDef,
        optionsEl: HTMLElement,
        options: readonly StepOption[],
    ): void {
        const fields = options.filter(
            ({ concept, blocked }) => concept.textInput && !blocked,
        );
        const named = fields.length > 1;
        for (const { concept, readOnly } of fields) {
            const { input, after } = step.single
                ? this.valueField(step, concept, false)
                : this.linesField(step, concept);
            if (readOnly) input.readOnly = true;
            const wrap = document.createElement('div');
            wrap.className = 'ez-decision-flow__text-field-wrap';
            if (named) {
                const box = document.createElement('div');
                box.className = 'ez-decision-flow__value-box';
                const name = document.createElement('label');
                name.className = 'ez-decision-flow__value-name';
                name.htmlFor = input.id;
                name.textContent = concept.name;
                box.append(name, input);
                wrap.append(box, ...after);
            } else {
                wrap.append(input, ...after);
            }
            addTextClear(input);
            optionsEl.appendChild(wrap);
        }
    }

    /**
     * A chosen value-taking option: its own box in its place among the options,
     * the concept's name a small label on the box (the option itself, still the
     * choice) and the value under it.
     */
    private valueOption(
        step: StepDef,
        concept: ConceptDef,
        btn: HTMLButtonElement,
    ): HTMLElement {
        const option = document.createElement('div');
        option.className = 'ez-decision-flow__value-option';
        const box = document.createElement('div');
        box.className = 'ez-decision-flow__value-box';
        btn.classList.add('ez-decision-flow__value-name');
        const { input, after } = this.valueField(step, concept, true);
        box.append(btn, input);
        addTextClear(input);
        option.append(box, ...after);
        return option;
    }

    /**
     * A value-taking concept's input. Its accessible name is the concept's
     * field label; the form it expects shows once, in the empty box, or as a
     * line under the box when it does not fit there, and after typing only in
     * an error. A value the author chose from a step's options wants its value
     * before the flow leaves it.
     */
    private valueField(
        step: StepDef,
        concept: ConceptDef,
        chosen: boolean,
    ): { input: HTMLInputElement; after: HTMLElement[] } {
        const ti = concept.textInput!;
        const assertion = this.assertions.find(
            (a) =>
                a.conceptId === concept.id && a.categoryId === step.categoryId,
        );
        const pending = this.draftFor(step.categoryId, concept.id);
        const fieldId = `df-value-${step.categoryId}-${concept.id}`;

        const input = document.createElement('input');
        input.type = 'text';
        input.id = fieldId;
        input.dataset.conceptId = concept.id;
        input.readOnly = this.locked;
        input.className = 'ez-decision-flow__text-field';
        input.setAttribute('aria-label', ti.label ?? concept.name);
        input.required = chosen && ti.required !== false;
        applyTextInputAttributes(input, ti);
        input.value = pending
            ? pending.value
            : assertion?.value
              ? this.shownValue(step, concept, assertion.value)
              : '';

        const after: HTMLElement[] = [];
        if (ti.placeholder) {
            const hint = document.createElement('div');
            hint.className = 'ez-decision-flow__text-hint';
            hint.id = `${fieldId}-hint`;
            hint.textContent = ti.placeholder;
            hint.hidden = true;
            this.formatHints.set(input, hint);
            after.push(hint);
        }
        const errorEl = document.createElement('div');
        errorEl.className = 'ez-decision-flow__value-error';
        errorEl.id = `${fieldId}-error`;
        errorEl.setAttribute('role', 'alert');
        after.push(errorEl);

        const showError = (blurred: boolean) => {
            const message =
                (pending?.value === input.value
                    ? pending?.problem
                    : undefined) ??
                capturedValueProblem(input, ti, input.required && blurred);
            errorEl.textContent = message;
            if (message) input.setAttribute('aria-invalid', 'true');
            else input.removeAttribute('aria-invalid');
        };

        input.addEventListener('input', () => {
            if (this._destroyed || this.nativeLocked) return;
            showError(false);
            this.fitFormat(input);
            this.enterValue(step, concept, input);
        });
        input.addEventListener('blur', () => showError(true));
        // Enter moves on to the next step. Other keys stay in the field.
        input.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
                e.preventDefault();
                this.goToStep(this.currentStep + 1);
            }
        });
        showError(false);
        this.fitFormat(input);
        return { input, after };
    }

    /**
     * A multi-valued category's value-taking concept: one box holding a value
     * to a line. Each complete line is a value the marking states, in the order
     * typed, and the box shows every value the marking holds for the concept,
     * whoever stated it. Lines that do not fit the concept's form stay in the
     * box, unstated, with the problem named under it.
     */
    private linesField(
        step: StepDef,
        concept: ConceptDef,
    ): { input: HTMLTextAreaElement; after: HTMLElement[] } {
        const ti = concept.textInput!;
        const fieldId = `df-value-${step.categoryId}-${concept.id}`;

        const linesOf = (text: string): string[] =>
            text
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line !== '');

        const held = this.assertions
            .filter(
                (a) =>
                    a.conceptId === concept.id &&
                    a.categoryId === step.categoryId &&
                    a.value,
            )
            .map((a) => this.shownValue(step, concept, a.value!));
        // Settlement can leave rejected lines out of the facts. They still
        // belong to the author's draft until the field is edited or cleared.
        const draft = this.draftFor(step.categoryId, concept.id);
        const input = document.createElement('textarea');
        input.id = fieldId;
        input.rows = 3;
        input.dataset.conceptId = concept.id;
        input.readOnly = this.locked;
        input.className = 'ez-decision-flow__text-field';
        input.setAttribute('aria-label', ti.label ?? concept.name);
        input.value = draft?.value ?? held.join('\n');

        const hint = document.createElement('div');
        hint.className = 'ez-decision-flow__text-hint';
        hint.id = `${fieldId}-hint`;
        hint.textContent = ti.placeholder
            ? fill(t('decisionFlow.placeholderOnePerLine'), {
                  placeholder: ti.placeholder,
              })
            : t('decisionFlow.onePerLine');
        const errorEl = document.createElement('div');
        errorEl.className = 'ez-decision-flow__value-error';
        errorEl.id = `${fieldId}-error`;
        errorEl.setAttribute('role', 'alert');
        input.setAttribute('aria-describedby', `${hint.id} ${errorEl.id}`);

        const lines = (): string[] => linesOf(input.value);
        const showError = () => {
            const message =
                (draft?.value === input.value ? draft?.problem : undefined) ??
                '';
            errorEl.textContent = message;
            if (message) input.setAttribute('aria-invalid', 'true');
            else input.removeAttribute('aria-invalid');
        };

        input.addEventListener('input', () => {
            if (this._destroyed || this.nativeLocked) return;
            showError();
            this.enterValues(step, concept, input.value, lines());
        });
        // Enter starts the next line.
        input.addEventListener('keydown', (e) => e.stopPropagation());
        showError();
        return { input, after: [hint, errorEl] };
    }

    /**
     * The author edited a lines field. The concept's values become the complete
     * lines, in the order typed; a value already held keeps its own fact, and
     * the typed text stays in the field.
     */
    private enterValues(
        step: StepDef,
        concept: ConceptDef,
        typed: string,
        lines: string[],
    ): void {
        const held = this.assertions.filter(
            (a) =>
                a.conceptId === concept.id && a.categoryId === step.categoryId,
        );
        this.setDraft(step, concept, typed);
        const next = lines.map(
            (line) =>
                held.find((a) => a.value === line) ??
                statedCapture(
                    { conceptId: concept.id, categoryId: step.categoryId },
                    line,
                ),
        );
        if (held.length === next.length && held.every((a, i) => a === next[i]))
            return;
        const before = this.heldChoices();
        this.beginUserEdit();
        this._restoreFocusAfterRender = true;
        this.assertions = [
            ...this.assertions.filter((a) => !held.includes(a)),
            ...next,
        ];
        void this.readChoice(before);
    }

    /**
     * Show a value field's expected form once: in the empty box when it fits
     * there, or else as the line under the box while the box is empty.
     */
    private fitFormat(input: ValueControl): void {
        const hint = this.formatHints.get(input);
        if (!hint) return;
        const text = hint.textContent ?? '';
        const fits = formatFits(input, text);
        if (fits) input.placeholder = text;
        else input.removeAttribute('placeholder');
        hint.hidden = fits || input.value !== '';
        input.setAttribute(
            'aria-describedby',
            [hint.hidden ? '' : hint.id, `${input.id}-error`]
                .filter(Boolean)
                .join(' '),
        );
    }

    /** Fit each open value field's expected form now and as its box resizes. */
    private fitFormats(): void {
        this.formatObserver?.disconnect();
        const inputs = this.stepEl.querySelectorAll<ValueControl>(
            '.ez-decision-flow__text-field',
        );
        if (inputs.length === 0) return;
        if (!this.formatObserver && typeof ResizeObserver === 'function')
            this.formatObserver = new ResizeObserver((entries) => {
                for (const entry of entries)
                    this.fitFormat(entry.target as ValueControl);
            });
        for (const input of inputs) {
            this.fitFormat(input);
            this.formatObserver?.observe(input);
        }
    }

    /**
     * The author typed into a value field. The concept is stated once its value
     * is complete for the field (present and in the field's format), and
     * withdrawn while it is not; the typed text stays in the field either way.
     */
    private enterValue(
        step: StepDef,
        concept: ConceptDef,
        inputEl: HTMLInputElement,
    ): void {
        const value = inputEl.value;
        const complete = value.trim() !== '';
        this.setDraft(step, concept, value);
        const index = this.assertions.findIndex(
            (a) =>
                a.conceptId === concept.id && a.categoryId === step.categoryId,
        );
        if (!complete && index < 0) return;
        const before = this.heldChoices();
        this.beginUserEdit();
        // Restore focus to this field after the DOM rebuild that follows reprocess().
        this._restoreFocusAfterRender = true;
        if (complete && index >= 0) {
            const edited = statedCapture(this.assertions[index], value);
            this.assertions = this.assertions.map((a, i) =>
                i === index ? edited : a,
            );
        } else if (complete) {
            this.assertions = [
                ...this.assertions,
                statedCapture(
                    { conceptId: concept.id, categoryId: step.categoryId },
                    value,
                ),
            ];
        } else {
            this.assertions = this.assertions.filter((_, i) => i !== index);
        }
        void this.readChoice(before);
    }

    /**
     * The author chose a value-taking concept from a step's options. It is
     * pending, shown chosen with its value field, until a value is typed. In a
     * single-choice step it replaces the step's other choice. Pressing it again
     * un-chooses it.
     */
    private chooseValueConcept(
        step: StepDef,
        concept: ConceptDef,
    ): Promise<boolean> {
        const before = this.heldChoices();
        const held = this.assertions.some(
            (a) =>
                a.categoryId === step.categoryId && a.conceptId === concept.id,
        );
        const pendingHere = this.draftFor(step.categoryId, concept.id);
        if (held || pendingHere) {
            // A second press withdraws the choice.
            if (pendingHere)
                this.pendingText = this.pendingText.filter(
                    (draft) => draft !== pendingHere,
                );
            if (held)
                return this.toggleConcept(step.categoryId, concept.id, true);
            this.render();
            return Promise.resolve(true);
        }
        this._focusValueField = true;
        this.setDraft(step, concept, '');
        const replaced = step.single
            ? this.assertions.filter((a) => a.categoryId === step.categoryId)
            : [];
        if (replaced.length === 0) {
            this.render();
            return Promise.resolve(true);
        }
        for (const previous of replaced) this.withdrawReplaced(previous);
        return this.readChoice(before);
    }

    private renderCheckboxOptions(
        step: StepDef,
        optionsEl: HTMLElement,
        options: readonly StepOption[],
    ): void {
        const selectedIds = this.chosenIn(step);
        const inferred = this.inferredIn(step);
        const stop =
            options.find(
                ({ concept, readOnly }) =>
                    concept.id === this._lastFocusConceptId && !readOnly,
            ) ??
            options.find(
                ({ concept }) =>
                    selectedIds.has(concept.id) && !inferred.has(concept.id),
            ) ??
            options.find((o) => !o.blocked && !o.readOnly) ??
            options[0];

        for (const { concept, blocked, hint, readOnly } of options) {
            const isChecked =
                selectedIds.has(concept.id) && !inferred.has(concept.id);
            const btn = createChoiceButton(this.container.ownerDocument, {
                mode: 'checkbox',
                label: concept.label,
                reference: {
                    conceptId: concept.id,
                    categoryId: step.categoryId,
                },
                selected: isChecked,
                disabled: this.locked || readOnly,
                blocked,
                tabIndex: concept.id === stop?.concept.id ? 0 : -1,
                className:
                    'ez-decision-flow__option' +
                    (inferred.has(concept.id)
                        ? ' ez-decision-flow__option--inferred'
                        : ''),
                inferred: inferred.has(concept.id),
                onExplainBlocked: () =>
                    void this.showBlockReason(step, concept),
                onHideExplanation: () => {
                    if (this.explanation.target === concept.id)
                        this.hideBlockReason();
                },
                onActivate: () => {
                    if (this._destroyed || this.nativeLocked) return;
                    this._restoreFocusAfterRender = true;
                    this._lastFocusConceptId = concept.id;
                    this.pick(step, concept.id, () => {
                        const removed = isChecked
                            ? this.attachedText(concept.id, step.categoryId)
                            : undefined;
                        const made = concept.textInput
                            ? this.chooseValueConcept(step, concept)
                            : this.toggleConcept(
                                  step.categoryId,
                                  concept.id,
                                  isChecked,
                              );
                        this.announceChoice(
                            made,
                            removed ?? concept.label,
                            isChecked,
                        );
                    });
                },
            });
            btn.addEventListener('focus', () => this.rememberStepOption(btn));
            this.describeOption(
                btn,
                step,
                concept,
                optionsEl,
                inferred.get(concept.id),
            );
            const note =
                hint ??
                (isChecked
                    ? this.removalNote(concept.id, step.categoryId)
                    : undefined);
            if (note)
                attachOptionHint({
                    target: btn,
                    hint: note,
                    root: this.options.root,
                    visible: this.shouldShowTooltip(),
                });

            optionsEl.appendChild(
                concept.textInput && isChecked
                    ? this.valueOption(step, concept, btn)
                    : btn,
            );
        }
    }

    /**
     * Keep rejected and unjudged text when changing steps. Accepted values come
     * from the marking when the author returns. A jump from a dot keeps the
     * keyboard on the dots; any other move focuses the destination's first
     * selected item in render order, otherwise its first usable item.
     */
    private goToStep(
        index: number,
        from: 'dot' | 'step' = 'step',
        chosen?: string,
    ): boolean {
        const steps = this.steps;
        if (index < 0 || index >= steps.length) return false;
        this.pendingText = this.pendingText.filter(
            (draft) => !draft.accepted && draft.value.trim() !== '',
        );
        this.choiceFailed = false;
        this.openingBeforeOptions = false;
        this.currentStep = index;
        this.furthestStep = Math.max(this.furthestStep, index);
        this._currentCategoryId = steps[index].categoryId;
        this.dotFocus = index;
        this._restoreFocusAfterRender = from === 'step' ? 'step' : false;
        this.render();
        if (from === 'dot')
            this.dotsEl
                .querySelector<HTMLElement>(
                    `.ez-decision-flow__step-dot[data-index="${index}"]`,
                )
                ?.focus();
        // A choice that moved the flow on is one announcement, so the second
        // fact does not replace the first in the live region.
        announce(
            this.announcer,
            t(chosen === undefined ? 'flow.stepAnnounce' : 'flow.chosenAdvance')
                .replace('{choice}', () => chosen ?? '')
                .replace('{n}', () => String(index + 1))
                .replace('{label}', () => steps[index].label ?? ''),
        );
        return true;
    }

    /**
     * After a positive choice settles, move on unless a later user choice
     * replaced that intent or the author moved to another step. The choice is
     * announced here, with the move when there is one.
     *
     * @param chosen - The label of the option chosen
     */
    private async advanceFrom(
        categoryId: string,
        choice: number,
        chosen: string,
    ): Promise<void> {
        // Which step comes next is the engine's answer for the new marking: a
        // choice can bring steps or take them away. Wait for the options it
        // started loading, and for any load that one started in turn, a
        // bounded number of times.
        for (let i = 0; i < ADVANCE_SETTLE_ROUNDS; i++) {
            const loading = this.optionsLoading;
            await loading.catch(() => {});
            if (loading === this.optionsLoading) break;
        }
        if (this._destroyed || choice !== this.choiceSequence) return;
        if (
            this.open &&
            this._currentCategoryId === categoryId &&
            this.goToStep(this.currentStep + 1, 'step', chosen)
        )
            return;
        announce(
            this.announcer,
            t('a11y.selected').replace('{label}', () => chosen),
        );
    }

    /**
     * The previous or next step arrow, at the open step's inside edge. Both
     * stay; each is disabled at its end. Next advances from any step that has a
     * following one, answered or not; a required step passed without an answer
     * reads as missing, as it does when a dot jumps past it.
     */
    private renderNavigation(side: 'start' | 'end'): void {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `ez-decision-flow__nav-btn ez-decision-flow__nav-btn--${side}`;
        const glyph = document.createElement('span');
        glyph.setAttribute('aria-hidden', 'true');
        button.appendChild(glyph);
        if (side === 'start') {
            button.setAttribute('aria-label', t('flow.previous'));
            button.disabled = this.currentStep === 0;
            button.addEventListener('click', () => {
                if (this.currentStep > 0) this.goToStep(this.currentStep - 1);
            });
        } else {
            button.setAttribute('aria-label', t('flow.next'));
            button.disabled = this.currentStep >= this.steps.length - 1;
            button.addEventListener('click', () => {
                if (this.currentStep < this.steps.length - 1)
                    this.goToStep(this.currentStep + 1);
            });
        }
        this.stepEl.appendChild(button);
    }

    /**
     * Show the full marking under the step. For several scopes, label each
     * value and preserve its line breaks. While the flow is open, the caption
     * of the open step's scope reads as current. Under a value that has
     * something wrong, a line says what: the steps it is missing, each a way to
     * its step, and the engine's other messages.
     */
    private renderValues(): void {
        // The lines are drawn again whenever a judgment or a write lands, which
        // can be while the author is on one of their step buttons. That focus
        // goes to the same step's button in the new lines, or to the open
        // step, and its loss is no sign the author left the flow.
        const focused = document.activeElement;
        const focusedStep =
            focused instanceof HTMLElement && this.valuesEl.contains(focused)
                ? (focused.dataset.categoryId ?? '')
                : null;
        const rendering = this.rendering;
        this.rendering = true;
        try {
            this.drawValues();
        } finally {
            this.rendering = rendering;
        }
        if (
            focusedStep === null ||
            this.valuesEl.contains(document.activeElement)
        )
            return;
        const same = [
            ...this.valuesEl.querySelectorAll<HTMLElement>(
                '.ez-decision-flow__missing-step',
            ),
        ].find((go) => go.dataset.categoryId === focusedStep);
        if (same) same.focus({ preventScroll: true });
        else if (this.open) this.focusCurrentStep();
    }

    private drawValues(): void {
        this.valuesEl.replaceChildren();
        if (!this.multiScope) {
            this.valuesEl.appendChild(
                this.valueOf(this._lastRendered, this.problemsOf(undefined)),
            );
            return;
        }
        const key = this.factsKey();
        const texts = this.result?.key === key ? this.result.texts : null;
        const steps = this.steps;
        const current = this.open ? steps[this.currentStep]?.scope : undefined;
        for (const scope of this.stepScopes) {
            const text = texts?.get(scope) ?? '';
            const problems = this.problemsOf(scope);
            // A closed path has no value to enter. Keep any supplied text
            // and any report visible even when there is no step to edit.
            if (
                !text &&
                !problems &&
                !steps.some((step) => step.scope === scope)
            )
                continue;
            const block = document.createElement('div');
            block.className = 'ez-decision-flow__scope';
            block.dataset.scope = scope;
            const caption = document.createElement('div');
            caption.className = 'ez-decision-flow__scope-caption';
            const name = document.createElement('span');
            name.className = 'ez-decision-flow__scope-name';
            name.textContent = scopeLabel(scope, this.schemeMeta);
            caption.appendChild(name);
            if (scope === current) {
                caption.dataset.current = '';
                caption.setAttribute('aria-current', 'step');
            }
            block.append(caption, this.valueOf(text, problems));
            this.valuesEl.appendChild(block);
        }
        if (this.result?.key === key && this.result.failed) {
            const failed = document.createElement('div');
            failed.className = 'ez-decision-flow__problem';
            failed.setAttribute('role', 'status');
            failed.textContent = t('flow.writeFailed');
            this.valuesEl.appendChild(failed);
        }
        if (!texts && this.resultWriting !== key) void this.writeResult(key);
    }

    protected override ruleFixHandler(): (fix: Fix) => void {
        const apply = super.ruleFixHandler();
        return (fix) => {
            if (this._destroyed || this.locked || this.nativeLocked) return;
            if (this.ruleFixesInput !== this.proofInputKey()) {
                this.clearRuleFixes();
                return;
            }
            const focus =
                this.open && this.flowEl.contains(document.activeElement);
            if (focus) this.focusCurrentStep();
            this.focusAfterRuleFix = focus;
            apply(fix);
        };
    }

    protected override focusAfterFix(): void {
        // The flow's action above owns focus across its asynchronous write.
    }

    /** Move between steps, options and remedies without trapping normal Tab. */
    private onSectionKeydown(event: KeyboardEvent): void {
        if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.isComposing
        )
            return;
        const target = event.target as HTMLElement;
        if (
            target ===
                this.suiteChrome?.status.querySelector('.ez-status-mark') &&
            event.key === 'ArrowDown'
        ) {
            event.preventDefault();
            event.stopPropagation();
            this.setOpen(true);
            this.focusCurrentStep();
            return;
        }
        const clear =
            this.suiteChrome?.element.querySelector('.ez-clear-button');
        if (target === clear && event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            this.setOpen(true);
            this.stepEl
                .querySelector<HTMLButtonElement>(
                    '.ez-decision-flow__nav-btn--end:not(:disabled)',
                )
                ?.focus({ preventScroll: true });
            return;
        }
        if (
            event.key === 'ArrowLeft' &&
            target === this.suiteChrome?.status.querySelector('.ez-status-mark')
        ) {
            const dots = [
                ...this.dotsEl.querySelectorAll<HTMLButtonElement>(
                    '.ez-decision-flow__step-dot',
                ),
            ];
            if (dots.length) {
                event.preventDefault();
                event.stopPropagation();
                dots.forEach(
                    (dot, index) =>
                        (dot.tabIndex = index === dots.length - 1 ? 0 : -1),
                );
                this.dotFocus = dots.length - 1;
                dots.at(-1)?.focus();
            }
            return;
        }
        const search = this.optionSearch;
        if (
            event.key === 'Escape' &&
            search?.value &&
            (target === search || target.matches('.ez-decision-flow__option'))
        ) {
            event.preventDefault();
            event.stopPropagation();
            search.value = '';
            search.dispatchEvent(new Event('input'));
            search.focus();
            return;
        }
        if (
            target === search &&
            !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)
        )
            return;
        if (target === search) {
            event.preventDefault();
            event.stopPropagation();
            const matches = this.stepEl.querySelectorAll<HTMLButtonElement>(
                '.ez-decision-flow__option[data-search-match]',
            );
            if (event.key === 'ArrowUp') {
                this.dotsEl
                    .querySelector<HTMLElement>('[aria-current="step"]')
                    ?.focus();
            } else if (
                event.key === 'Enter' &&
                search.value.trim() &&
                matches.length === 1 &&
                !matches[0].matches(':disabled, [aria-disabled="true"]')
            ) {
                matches[0].click();
            } else if (matches.length || event.key === 'ArrowDown') {
                this.stepEl
                    .querySelector<HTMLButtonElement>(
                        '.ez-decision-flow__option[tabindex="0"]',
                    )
                    ?.focus();
            }
            return;
        }
        // A blocked match can hold focus to explain itself. Arrows still
        // leave that button, skipping other blocked choices.
        const options = [
            ...this.stepEl.querySelectorAll<HTMLButtonElement>(
                '.ez-decision-flow__option:not([hidden]):not(:disabled):is(:focus, :not([aria-disabled="true"]))',
            ),
        ];
        const previous = this.stepEl.querySelector<HTMLButtonElement>(
            '.ez-decision-flow__nav-btn--start:not(:disabled)',
        );
        const next = this.stepEl.querySelector<HTMLButtonElement>(
            '.ez-decision-flow__nav-btn--end:not(:disabled)',
        );
        if (
            (target === previous || target === next) &&
            event.key === 'ArrowDown'
        ) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (
            (target === previous || target === next) &&
            event.key === 'ArrowUp'
        ) {
            event.preventDefault();
            event.stopPropagation();
            if (target === next) {
                this.suiteChrome?.element
                    .querySelector<HTMLButtonElement>(
                        '.ez-clear-button:not(:disabled):not([aria-disabled="true"])',
                    )
                    ?.focus();
            } else {
                const current = this.dotsEl.querySelector<HTMLButtonElement>(
                    '[aria-current="step"]',
                );
                if (current) {
                    this.dotsEl
                        .querySelectorAll<HTMLButtonElement>(
                            '.ez-decision-flow__step-dot',
                        )
                        .forEach(
                            (dot) => (dot.tabIndex = dot === current ? 0 : -1),
                        );
                    current.focus();
                }
            }
            return;
        }
        if (
            focusTextCaretNeighbor(event, (edge) => {
                const choices = [
                    ...this.stepEl.querySelectorAll<HTMLElement>(
                        '.ez-decision-flow__option:not(:disabled):not([aria-disabled="true"]), input:not(:disabled):not([aria-disabled="true"])',
                    ),
                ].filter(
                    (choice) =>
                        !choice.hidden &&
                        getComputedStyle(choice).display !== 'none',
                );
                return (
                    focusGridNeighbor(
                        choices,
                        target,
                        edge === 'left' ? 'ArrowLeft' : 'ArrowRight',
                    ) ?? (edge === 'left' ? previous : next)
                );
            })
        )
            return;
        if (target === previous && event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            (search ?? options[0])?.focus();
            return;
        }
        if (target === next && event.key === 'ArrowLeft') {
            event.preventDefault();
            event.stopPropagation();
            (options.at(-1) ?? search)?.focus();
            return;
        }
        const optionIndex = options.indexOf(target as HTMLButtonElement);
        if (
            optionIndex < 0 ||
            !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
                event.key,
            )
        )
            return;
        event.preventDefault();
        event.stopPropagation();
        let destination: HTMLElement | undefined;
        if (event.key === 'ArrowLeft')
            destination = options[optionIndex - 1] ?? previous ?? undefined;
        else if (event.key === 'ArrowRight')
            destination = options[optionIndex + 1] ?? next ?? undefined;
        else {
            const rows = focusGridRows(options);
            const row = rows.findIndex((items) =>
                items.includes(target as HTMLButtonElement),
            );
            const adjacent = rows[row + (event.key === 'ArrowUp' ? -1 : 1)];
            if (adjacent) {
                const current = target.getBoundingClientRect();
                const center = (current.left + current.right) / 2;
                destination = adjacent.reduce((best, candidate) => {
                    const distance = (option: HTMLElement) => {
                        const rect = option.getBoundingClientRect();
                        return Math.abs((rect.left + rect.right) / 2 - center);
                    };
                    return distance(candidate) < distance(best)
                        ? candidate
                        : best;
                });
            } else if (event.key === 'ArrowUp') {
                destination =
                    search ??
                    this.dotsEl.querySelector<HTMLElement>(
                        '[aria-current="step"]',
                    ) ??
                    undefined;
            }
        }
        if (destination?.matches('.ez-decision-flow__option'))
            this.rememberStepOption(destination as HTMLButtonElement);
        destination?.focus();
    }

    /**
     * A value, whole, breaking only at spaces, its own line ends and its
     * separators, then what is wrong with it, if anything.
     */
    private valueOf(text: string, problems: HTMLElement | null): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'ez-decision-flow__value-wrap';
        const line = document.createElement('div');
        line.className = 'ez-decision-flow__value';
        const shown = document.createElement('span');
        shown.className = 'ez-decision-flow__value-text';
        if (text) writeBreakable(shown, text, this.inferredRuns(text));
        else {
            shown.textContent = t('flow.notSet');
            shown.dataset.empty = '';
        }
        line.appendChild(shown);
        wrap.appendChild(line);
        if (problems) {
            line.dataset.invalid = '';
            wrap.appendChild(problems);
        }
        return wrap;
    }

    /** Mark the text runs backed by Runtime-derived assertions. */
    private inferredRuns(text: string): { start: number; end: number }[] {
        return locateTokenSpans(text, this.getTokenTree(), (node) =>
            this.printsToken(node),
        ).filter(
            ({ token }) =>
                !!token.assertion && derivedAssertion(token.assertion),
        );
    }

    /**
     * What is wrong with a scope's value, in words, or null when nothing is:
     * "Missing: " and the steps the engine wants answered, each a button to its
     * step, then each of the engine's other messages on a line of its own.
     * While the flow is open, what the author has not reached yet is not wrong
     * yet.
     */
    private problemsOf(scope: string | undefined): HTMLElement | null {
        const due = this.steps.filter(
            (step) => this.stepState(step) === 'missing',
        );
        const missing = due.filter(
            (step) => !this.multiScope || step.scope === scope,
        );
        // A message that names a missing step's category is said by naming
        // the step, under the value of the scope the step belongs to. A message
        // about other concepts says why, so it shows, without a second link to
        // a step the line already names.
        const report = this.shownReport;
        const dueCategories = new Set(due.map((step) => step.categoryId));
        const errorOf = (message: string) =>
            report.errors?.find((error) => error.message === message);
        const linkOf = (message: string) =>
            report.links?.[report.messages.indexOf(message)];
        const said = new Set(
            this.errorsIn(scope).filter((message) => {
                const error = errorOf(message);
                return (
                    !!error?.categoryId &&
                    dueCategories.has(error.categoryId) &&
                    // A part the whole does not cover is its own finding.
                    !comparesWithParts(error)
                );
            }),
        );
        const linked = (message: string) => {
            const error = errorOf(message);
            const to = linkOf(message)?.to;
            return (
                (!!to && dueCategories.has(to)) ||
                (!!error &&
                    errorCategories(error).some((category) =>
                        dueCategories.has(category),
                    ))
            );
        };
        const others = this.errorsIn(scope).filter((m) => !said.has(m));
        if (missing.length === 0 && others.length === 0) return null;

        const problems = document.createElement('div');
        problems.className = 'ez-decision-flow__problems';
        if (missing.length > 0) {
            const line = document.createElement('div');
            line.className = 'ez-decision-flow__missing';
            line.append(`${t('flow.missing')} `);
            missing.forEach((step, i) => {
                if (i > 0) line.append(', ');
                const go = document.createElement('button');
                go.type = 'button';
                go.className = 'ez-decision-flow__missing-step';
                go.dataset.categoryId = step.categoryId;
                go.textContent = step.label;
                go.setAttribute(
                    'aria-label',
                    t('finding.goTo').replace('{name}', () => step.label),
                );
                go.addEventListener('click', () => this.goToStepOf(step));
                line.appendChild(go);
            });
            problems.appendChild(line);
        }
        for (const message of others) {
            const line = document.createElement('div');
            line.className = 'ez-decision-flow__problem';
            const text = document.createElement('span');
            text.className = 'ez-decision-flow__problem-text';
            text.textContent = message;
            line.appendChild(text);
            const link = linkOf(message);
            // A missing step already links to its step above.
            if (link && !linked(message)) {
                const actions = document.createElement('div');
                actions.className = 'ez-validation-errors__actions';
                actions.appendChild(buildFindingLink(document, link));
                line.appendChild(actions);
            }
            problems.appendChild(line);
        }
        return problems;
    }

    /**
     * Bring the author to a step: open the flow there, or move to it. The
     * option it focuses shows no tooltip until the author next presses a key or
     * the pointer.
     */
    private goToStepOf(step: StepDef): void {
        if (this._destroyed) return;
        quietFocusUntilInput(this.flowEl);
        if (this.open) this.goToStep(this.steps.indexOf(step));
        else this.setOpen(true, step);
    }

    /**
     * An error about a category the flow asks for links to its step. A step the
     * flow holds back until its header or its concepts' parents are chosen
     * links to the step where they are, the way to it. A category the flow does
     * not write links to the control the page names for it.
     */
    protected override findingLink(
        categoryId: string,
    ): FindingLink | undefined {
        const own = this._allSteps.find((s) => s.categoryId === categoryId);
        if (!own) return super.findingLink(categoryId);
        // Its concepts' parents, and its header, are chosen on other steps.
        const before = new Set([
            ...(own.requiredHeader ? [own.requiredHeader.categoryId] : []),
            ...this.scheme.concepts
                .filter((c) => c.categories.includes(categoryId))
                .flatMap((c) => c.parents)
                .flatMap(
                    (parent) =>
                        conceptById(this.scheme.concepts, parent)?.categories ??
                        [],
                ),
        ]);
        const steps = this.steps;
        const step =
            steps.find((s) => s.categoryId === categoryId) ??
            steps.find((s) => before.has(s.categoryId));
        if (!step) return undefined;
        // The link names the step it opens. When the steps on offer change,
        // the flow resolves its links again (see loadOptions).
        return {
            label: t('finding.goTo').replace('{name}', () => step.label),
            to: step.categoryId,
            go: () => {
                if (this.steps.includes(step)) this.goToStepOf(step);
            },
        };
    }

    /**
     * The link to the step that writes a category, for an error another control
     * of the page shows. Undefined when the flow has no step on the way to it.
     *
     * @internal
     */
    linkToCategory(categoryId: string): FindingLink | undefined {
        return this._allSteps.some((s) => s.categoryId === categoryId)
            ? this.findingLink(categoryId)
            : undefined;
    }

    /**
     * The error messages for one scope's line: those the engine reported
     * judging the marking on that scope, for a flow of several; every one for a
     * flow of one.
     */
    private errorsIn(scope: string | undefined): string[] {
        const all =
            !this.multiScope || scope === undefined
                ? this.allErrors
                : (this.errorsByScope.get(scope) ?? []);
        const held = this.heldBack();
        return held.size === 0 ? all : all.filter((m) => !held.has(m));
    }

    /** The facts the scope lines are written for. */
    private factsKey(): string {
        return JSON.stringify(
            this.assertions
                .map((a) => [a.categoryId, a.conceptId, a.value ?? null])
                .sort(),
        );
    }

    /** Write each scope's facts in that scope's own output, then show them. */
    private async writeResult(key: string): Promise<void> {
        const sequence = ++this.resultSequence;
        this.resultWriting = key;
        const meta = this.schemeMeta;
        try {
            const written = await Promise.all(
                this.stepScopes.map(
                    async (scope): Promise<[string, string, ShownForm?]> => {
                        const facts = factsInScopes(
                            this.assertions,
                            this.scheme.categories,
                            [scope],
                            meta,
                        );
                        if (facts.length === 0) return [scope, ''];
                        const format = this.outputFor(scope);
                        const write = await Promise.resolve(
                            this.callRender(facts, { format }),
                        );
                        return renderViewRefused(write)
                            ? [scope, '']
                            : [
                                  scope,
                                  write.rendered,
                                  {
                                      formatId: format,
                                      assessment: write.assessment,
                                  },
                              ];
                    },
                ),
            );
            if (this._destroyed || sequence !== this.resultSequence) return;
            this.result = {
                key,
                texts: new Map(
                    written.map(([scope, text]) => [scope, text] as const),
                ),
                forms: written.flatMap(([, , form]) => (form ? [form] : [])),
            };
        } catch (error) {
            if (this._destroyed || sequence !== this.resultSequence) return;
            console.error('[DecisionFlow] writing the result failed:', error);
            this.result = { key, texts: new Map(), forms: [], failed: true };
            announce(this.announcer, t('flow.writeFailed'));
        }
        this.resultWriting = null;
        this.renderValues();
        // The mark explains changes to what the scope lines write.
        this.updateSuiteStatusMark();
    }

    /**
     * A flow of several scopes shows each scope's line, written in that scope's
     * own output, once those writings land for the facts it holds.
     */
    protected override shownForms(): ShownForm[] {
        return this.result?.key === this.factsKey() &&
            this.result.forms.length > 0
            ? this.result.forms
            : super.shownForms();
    }

    /**
     * Choose a concept in a single-choice step.
     *
     * @returns Settles once the engine's answer for the choice is applied
     */
    private selectConcept(
        categoryId: string,
        conceptId: string,
    ): Promise<boolean> {
        const before = this.heldChoices();
        this.pendingText = this.pendingText.filter(
            (draft) => draft.categoryId !== categoryId,
        );
        for (const previous of this.assertions.filter(
            (a) => a.categoryId === categoryId && a.conceptId !== conceptId,
        )) {
            this.withdrawReplaced(previous);
        }
        this.assertions = this.pickerPort.add(this.assertions, {
            conceptId,
            categoryId,
        });
        return this.readChoice(before);
    }

    /**
     * Take out the value another choice replaces. That is a swap, not a
     * removal: a value attached to it in another category stays.
     */
    private withdrawReplaced(previous: Assertion): void {
        this.assertions = removeAssertionCascade(
            this.assertions,
            previous.conceptId,
            previous.categoryId,
            this.scheme,
            this.schemeMeta,
        );
    }

    /** What a choice changes, kept so a read that fails can put it back. */
    private heldChoices(): {
        assertions: Assertion[];
        pendingText: PendingText[];
    } {
        return { assertions: this.assertions, pendingText: this.pendingText };
    }

    /**
     * Read the facts a choice left in place. When the read does not land the
     * choice was not made: the facts and the pending value go back to what they
     * were, the step shows that, and the author is told, once for the attempt.
     *
     * @returns Whether the choice stands
     */
    private async readChoice(
        before: ReturnType<DecisionFlow['heldChoices']>,
    ): Promise<boolean> {
        let failed = false;
        this.choiceFailed = false;
        this.stepEl.querySelector('.ez-decision-flow__choice-failed')?.remove();
        await this.reprocessNow(false, () => {
            failed = true;
        });
        if (!failed) return true;
        if (this._destroyed) return false;
        this.assertions = before.assertions;
        this.pendingText = before.pendingText;
        this.choiceFailed = true;
        this.render();
        announce(this.announcer, t('flow.choiceFailed'));
        return false;
    }

    /**
     * Say a choice was made once the read behind it has landed; a read that did
     * not land has said so itself.
     */
    private announceChoice(
        made: Promise<boolean>,
        label: string,
        removed: boolean,
    ): void {
        void made.then((stands) => {
            if (!stands || this._destroyed) return;
            announce(
                this.announcer,
                t(removed ? 'a11y.deselected' : 'a11y.selected').replace(
                    '{label}',
                    () => label,
                ),
            );
        });
    }

    /**
     * Toggle a concept in a multi-select category. `wasChecked` mirrors the
     * aria-checked state at the moment the button was clicked, avoids a
     * double-read of assertions after the DOM captures the closure value.
     */
    private toggleConcept(
        categoryId: string,
        conceptId: string,
        wasChecked: boolean,
    ): Promise<boolean> {
        const before = this.heldChoices();
        const ref = { conceptId, categoryId };
        this.assertions = wasChecked
            ? this.pickerPort.remove(this.assertions, ref)
            : this.pickerPort.add(this.assertions, ref);
        return this.readChoice(before);
    }
}

/**
 * Bound the wait for the choices refreshed by an edit and its store commit. A
 * subsequent change can start a new refresh without delaying navigation.
 */
const ADVANCE_SETTLE_ROUNDS = 3;

/** One option a step shows. */
interface StepOption {
    readonly concept: ConceptDef;
    /** Derived by the engine and unavailable as an explicit choice. */
    readonly readOnly?: boolean;
    /** Ruled out by what the marking holds; drawn with its reason. */
    readonly blocked: boolean;
    /** What choosing it would also need; it stays selectable. */
    readonly hint?: string;
}

/**
 * The category ids a `data-ezclassify-decisionflow-categories` value lists: a
 * JSON array of ids, or ids separated by commas or spaces.
 */
function parseCategoryList(value: string): string[] {
    const text = value.trim();
    if (text.startsWith('[')) {
        try {
            const parsed: unknown = JSON.parse(text);
            if (
                Array.isArray(parsed) &&
                parsed.every((id) => typeof id === 'string')
            )
                return parsed;
        } catch {
            /* reported below */
        }
        console.warn(
            `[ezclassify] DecisionFlow: data-ezclassify-decisionflow-categories is not a JSON array of category ids: ${text}`,
        );
        return [];
    }
    return text.split(/[\s,]+/).filter(Boolean);
}

/**
 * The top edge of what is visible of `el`: the viewport's, or the nearest
 * ancestor's that clips its overflow, whichever is lower.
 */
function visibleTop(el: HTMLElement): number {
    let top = 0;
    for (
        let node = el.parentElement;
        node && node !== document.documentElement;
        node = node.parentElement
    ) {
        const style = getComputedStyle(node);
        if (/(hidden|clip|auto|scroll)/.test(style.overflowY))
            top = Math.max(top, node.getBoundingClientRect().top);
    }
    return top;
}

/**
 * Write `text` into `el` so it breaks only at spaces, at its own line ends, and
 * after a run of separator slashes, never inside a token: a marking wraps at
 * its "//" and "/", and a block keeps each of its lines.
 */
function writeBreakable(
    el: HTMLElement,
    text: string,
    inferred: readonly { start: number; end: number }[] = [],
): void {
    let cursor = 0;
    for (const run of [...inferred].sort((a, b) => a.start - b.start)) {
        if (run.start < cursor) continue;
        writeBreakableRun(el, text.slice(cursor, run.start));
        const value = document.createElement('span');
        value.className = 'ez-decision-flow__value-inferred';
        writeBreakableRun(value, text.slice(run.start, run.end));
        el.appendChild(value);
        cursor = run.end;
    }
    writeBreakableRun(el, text.slice(cursor));
}

/** {@link writeBreakable} for one run of the text. */
function writeBreakableRun(el: HTMLElement, text: string): void {
    text.split('\n').forEach((line, index) => {
        if (index > 0) el.appendChild(document.createElement('br'));
        for (const part of line.split(/(?<=\/)(?!\/)/)) {
            if (part === '') continue;
            el.appendChild(document.createTextNode(part));
            if (part.endsWith('/'))
                el.appendChild(document.createElement('wbr'));
        }
    });
}

/**
 * Whether `text` fits whole in the empty `input` as its placeholder. An input
 * with no width yet (a closed step, or no layout) counts as fitting; it is
 * measured again once it has one.
 */
function formatFits(input: ValueControl, text: string): boolean {
    const style = getComputedStyle(input);
    const room =
        input.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0);
    if (room <= 0) return true;
    const probe = document.createElement('span');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.whiteSpace = 'pre';
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.style.fontStyle = style.fontStyle;
    probe.style.letterSpacing = style.letterSpacing;
    probe.textContent = text;
    (input.parentElement ?? document.body).appendChild(probe);
    const needed = probe.getBoundingClientRect().width;
    probe.remove();
    return needed <= room;
}
