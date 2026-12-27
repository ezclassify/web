import { markedLabel } from '../concept-marking';
import { storeWarnings } from '../store/store-shared';
import { AppliedFixHistory } from './applied-fix-history';
import { conceptHint, conceptHintName, phraseHint } from './concept-hint';
/**
 * Interactive base class for form components that support editing.
 *
 * Extends ReadOnlyComponentBase with reprocessing, suggestion fetching,
 * assertion add/remove/toggle, token tree access, and tooltip attachment.
 * Interactive components like TagInput, SingleSelect, and CategoryChecklist
 * extend this class.
 */

import type {
    Assertion,
    Change,
    Fix,
    ProcessResult,
    RenderAssessment,
    ConceptSuggestion,
    ValidationError,
    Warning,
} from '@ezclassify/types';
import { categoryById, conceptById } from '../scheme-lookup';
import {
    attachedRuns,
    buildTokenTree,
    locateTokenSpans,
    type TokenSpan,
    type TokenTree,
} from '../token-tree/token-tree';
import { attachTooltip } from './component-utils';
import {
    ReadOnlyComponentBase,
    type ComponentEngineSource,
    type ComponentOptions,
} from './component-base-readonly';
import type { ClearButton } from './clear-button';
import { announce, createAnnouncer } from './accessibility-helpers';
import {
    isUndoChord,
    MarkingUndo,
    valueSignature,
    type UndoKind,
} from './marking-undo';
import { t } from '../i18n';
import { type FavoritesPanelHost } from './favorites-panel';
import { markingTarget } from './marking-target';
import { getMountHost } from '../mount-host-registry';
import {
    assertDescribesConcepts,
    createConceptDescriber,
} from './concept-description';
import { removeAttachedAssertions } from './assertion-removal';
import { filledDefaults, type FilledDefault } from './filled-defaults';
import {
    attachedPhraseOf,
    clearedWithCategory,
    phraseLabel,
    removalNoteText,
    type Phrase,
} from '../attached-phrases';
import {
    dismissStatusMarkPopover,
    explainedChanges,
    setStatusMarkFixes,
    type StatusMarkOptions,
} from './status-mark';
import { factsOfScopeSet, listedScopesOf, writesCategoryOf } from '../scopes';
import {
    applyFieldFrame,
    mirrorHostFrame,
    mountFieldChrome,
    type FieldChrome,
} from './field-chrome';
import {
    assertionFactKey,
    assertionSetsEqual,
    derivedAssertion,
    inferredFact,
    takenFromWhole,
} from '../assertion-identity';
import type { EzClassifyState } from '../store/ezclassify-store';
import { createComposerPort } from './composer/composer-port';
import { judgedAsHeld } from '../loaded-value';
import { renderViewRefused } from '../render-refusal';
import {
    coveredCategoriesOf,
    suggestionTarget,
    type SuggestionTarget,
} from '../format-resolver';
import {
    replacesStated,
    isBlankMarking,
    statedAssertions,
    type ComposerCommit,
    type ComposerDraftShape,
    type ComposerPort,
    type ComposerReading,
} from './composer/composer-controller';

// Re-export types from the read-only base so existing imports still work
export type {
    ComponentInstance,
    ComponentOptions,
} from './component-base-readonly';
export {
    CATEGORY_COLORS,
    ReadOnlyComponentBase,
    resolveProfile,
} from './component-base-readonly';

/**
 * A store commit can precede its delivery to the facet. A repeated judgment has
 * new fix objects, but the same marking, errors and proposals. Compare those
 * together because error ids belong to one report and a rendered marking can
 * omit facts held in another scope.
 */
function facetJudgment(state: EzClassifyState): string {
    return JSON.stringify([
        state.rendered,
        state.assertions,
        state.valid,
        state.stale,
        state.errors,
        state.proposedFixes,
    ]);
}

/**
 * Interactive foundation for form components, adding reprocessing, editing,
 * suggestion fetching, and tooltip support on top of the read-only base.
 */
export abstract class ComponentBase extends ReadOnlyComponentBase {
    /**
     * Sequence counter for reprocess: ensures only the latest mutation's result
     * is applied
     */
    private _reprocessSeq = 0;
    private clearControl?: ClearButton;
    private readonly updateClearButton = () => {
        queueMicrotask(() => this.clearControl?.update());
    };
    /**
     * The marking's undo (see marking-undo.ts). A field keeps one of its own
     * until the runtime binds it to a store marking and shares that marking's
     * (see {@link shareUndo}).
     */
    private undo = new MarkingUndo();
    /**
     * Whether the field tells its undo every value it settles on. A shared undo
     * hears the store instead, which sees every field's values.
     */
    private feedsUndo = true;
    private releaseUndo: (() => void) | null = null;
    private releaseRetryOnLeave: (() => void) | null = null;
    /** What the field held when the edit in progress began. */
    private editStart: {
        readonly facts: readonly Assertion[];
        /** Puts that value back. */
        readonly restore: () => Promise<void>;
    } | null = null;
    /**
     * The categories the author's last edit left to a default the marking does
     * not write. They stand until the value changes again.
     */
    private filled: readonly FilledDefault[] = [];
    /**
     * What a facet held before the author emptied it. Its own category is then
     * empty, and the default that fills it comes with the marking's next
     * commit, which is all this waits for.
     */
    private emptiedFrom: readonly Assertion[] | null = null;
    /** What a commit's value is compared with, once it answers an emptying. */
    private filledFrom: readonly Assertion[] | null = null;
    /** The value the field last settled on, as {@link valueSignature}. */
    private settledValue = '';
    /** Says what an undo did, and which default an edit left behind. */
    private undoAnnouncer: HTMLElement | null = null;
    /** Where the undo chord is heard: the whole field (see fieldScope). */
    private undoScope: HTMLElement | null = null;
    private readonly undoKey = (event: KeyboardEvent) => {
        if (!isUndoChord(event) || !this.undo.offer) return;
        // Text typed and not yet committed is the author's last action, so
        // the platform's own undo takes it back.
        if (this.hasTypedDraft(event)) return;
        event.preventDefault();
        event.stopPropagation();
        void this.performUndo();
    };

    override async init(
        container: HTMLDivElement,
        engine?: ComponentEngineSource | null,
        options?: ComponentOptions,
    ): Promise<void> {
        await super.init(container, engine, options);
        if (this._destroyed) return;
        this.settledValue = this.valueSignature();
        this.watchUndo();
        this.undoScope = this.fieldScope();
        this.undoScope.addEventListener('keydown', this.undoKey, true);
        const mount = this.clearButtonMount();
        this.undoAnnouncer = createAnnouncer();
        (mount ?? this.container).appendChild(this.undoAnnouncer);
        if (!mount) return;
        // Clear stays the last control of the chrome; the announcer sits
        // before it.
        this.clearControl = this.createFieldClear({
            label: this.clearLabel(),
            host: this.enhancedInput ?? undefined,
            empty: () => !this.hasClearValue(),
            clear: async () => {
                this.editStart = null;
                this.undo.make('clear', this, this.captureValue(true));
                this.discardDraft();
                await this.setValue('');
                this.discardDraft();
            },
            undoOffer: () => this.undo.offer,
            undo: () => this.undo.perform(),
            focusField: () => this.focusField(),
        });
        mount.appendChild(this.clearControl.button);
        mount.insertBefore(this.undoAnnouncer, this.clearControl.button);
        this.container.addEventListener('input', this.updateClearButton);
    }

    /**
     * Use the undo of the store marking this field is bound to, which every
     * field bound to it shares and the runtime feeds the marking's values. The
     * runtime calls this once the field is wired to the store.
     *
     * @internal
     */
    shareUndo(undo: MarkingUndo): void {
        if (undo === this.undo) return;
        this.undo.end(this);
        this.undo = undo;
        this.feedsUndo = false;
        this.watchUndo();
    }

    /** Follow the offer of the undo the field uses now. */
    private watchUndo(): void {
        this.releaseUndo?.();
        this.releaseUndo = this.undo.subscribe(() => {
            this.clearControl?.update();
        });
        this.clearControl?.update();
    }

    /**
     * The edit the author is making starts now: keep what the field holds, so
     * once the edit changes it, the marking can go back. Every path an author
     * edits the value through calls this first; a value the field takes from
     * its host or its store does not.
     */
    protected beginUserEdit(): void {
        this.editStart ??= {
            facts: this.assertions.map((a) => ({ ...a })),
            restore: this.captureValue(),
        };
    }

    /**
     * What the field holds now, and how to put it back. A value the engine read
     * completely goes back as its facts, so what the rules derived from them is
     * derived again and explained again; text the engine could not read all of
     * goes back as that text.
     *
     * @param clearing - Whether a clear is about to take it, which also takes
     *   whatever the field has in progress
     */
    protected captureValue(_clearing = false): () => Promise<void> {
        const assertions = this.assertions.map((a) => ({ ...a }));
        const rendered = this._lastRendered;
        const asText = this.unreadSpans.length > 0;
        return async () => {
            if (this._destroyed) return;
            this.discardDraft();
            if (asText) {
                await this.setValue(rendered);
                return;
            }
            this.invalidateValueRead();
            if (replacesStated(this.assertions, assertions))
                this._appliedFixes.clear();
            this.assertions = assertions;
            await this.reprocessNow();
        };
    }

    /**
     * Undo the marking's last action, then return to the field and say so.
     *
     * @returns Whether there was anything to undo
     */
    protected async performUndo(): Promise<boolean> {
        const kind: UndoKind | undefined = this.undo.offer?.kind;
        if (!(await this.undo.perform())) return false;
        if (this._destroyed) return true;
        this.focusField();
        if (this.undoAnnouncer)
            announce(
                this.undoAnnouncer,
                t(
                    kind === 'clear'
                        ? 'a11y.markingRestored'
                        : 'a11y.lastEditUndone',
                ),
            );
        return true;
    }

    /**
     * What the status mark needs to name the changes in the field's words and
     * end its list with the undo of the author's last edit while the marking
     * offers one.
     */
    protected statusMarkUndo(): Pick<
        StatusMarkOptions,
        'words' | 'undoLastEdit'
    > {
        return {
            words: this.changeWords(),
            undoLastEdit: () =>
                this.undo.offer ? () => void this.performUndo() : null,
        };
    }

    /**
     * Whether the key press lands on text the author has typed and not yet
     * committed: a box inside the field, other than the field's own input, that
     * holds text.
     */
    protected hasTypedDraft(event: KeyboardEvent): boolean {
        const target = event.target;
        return (
            (target instanceof HTMLInputElement ||
                target instanceof HTMLTextAreaElement) &&
            target !== this.enhancedInput &&
            target.value !== ''
        );
    }

    /**
     * The element that holds everything of the field the author works in: its
     * mount, unless the field draws itself around its host instead.
     */
    protected fieldScope(): HTMLElement {
        return this.container;
    }

    override focusControl(): boolean {
        this.focusField();
        return true;
    }

    /**
     * Put focus in the field itself: after a keyboard clear, and after an undo.
     * The first control in the field's frame that takes focus, outside its
     * chrome.
     */
    protected focusField(): void {
        const target = [
            ...this.fieldScope().querySelectorAll<HTMLElement>(
                'input:not([type="hidden"]), textarea, select, button, [tabindex]',
            ),
        ].find(
            (el) =>
                el.tabIndex >= 0 &&
                !el.matches(':disabled') &&
                !el.closest('.ez-field-chrome') &&
                el.offsetParent !== null,
        );
        target?.focus({ preventScroll: true });
    }

    /** The value the field holds, as one comparable string. */
    private valueSignature(): string {
        return valueSignature(this._lastRendered, this.assertions);
    }

    /** The clear control's tooltip and accessible name. */
    protected clearLabel(): string {
        return t('aria.clearMarking');
    }

    /**
     * Where clear goes: the component's suite chrome when it mounted one (see
     * {@link mountSuiteChrome}), else the container. A component whose header
     * already carries a clear action returns null.
     */
    protected clearButtonMount(): HTMLElement | null {
        return this.suiteChrome?.element ?? this.container;
    }

    /**
     * The suite's chrome for a control with a header row of its own: the status
     * mark and, once init finishes, clear, at the row's trailing end. Null
     * until the component mounts one.
     */
    protected suiteChrome: FieldChrome | null = null;
    private stopFrameMirror?: () => void;

    /** The root the component's styles and overlays live in. */
    private get styleRoot(): HTMLElement {
        return this.options.root ?? this.container;
    }

    /**
     * Give `frame` the suite's field frame (field-chrome.css): the box an
     * ordinary input draws, from the library's tokens.
     */
    protected applySuiteFrame(
        frame: HTMLElement,
        host?: HTMLElement | null,
    ): void {
        applyFieldFrame(frame, this.styleRoot);
        if (host) {
            this.stopFrameMirror?.();
            this.stopFrameMirror = mirrorHostFrame(frame, host, {
                container: this.container,
                styleInputs: this.options.styleInputs,
                explicitPalette: () => !!this.options.theme,
                paintOnly: true,
            });
        }
    }

    /**
     * Mount the suite's chrome at the trailing end of `row`: the same status
     * mark the text fields carry, and clear after it. A header row takes it in
     * flow (`'inline'`); a single-line field lays it over its trailing edge
     * (`'overlay'`), as the text fields do. The chrome is one element for the
     * component's life; a component that rebuilds its header moves
     * {@link suiteChrome} into the new row.
     */
    protected mountSuiteChrome(
        row: HTMLElement,
        placement: 'inline' | 'overlay' = 'inline',
        header?: () => HTMLElement | null,
        leadingSelect?: HTMLSelectElement,
    ): FieldChrome {
        if (this.suiteChrome) {
            row.appendChild(this.suiteChrome.element);
            return this.suiteChrome;
        }
        const chrome = mountFieldChrome(row, {
            root: this.styleRoot,
            placement,
            header,
            leadingSelect,
            fontSource: leadingSelect,
        });
        this.mountFieldTools(
            chrome.status,
            {
                correctionCategory: this.options.categoryId,
                keyboardRoot: this.container,
                root: this.styleRoot,
                shouldShowTooltip: () => this.shouldShowTooltip(),
                ...this.statusMarkUndo(),
            },
            () => this.fieldFavoritesHost(),
        );
        this.suiteChrome = chrome;
        this.updateSuiteStatusMark();
        return chrome;
    }

    /** Remove the suite's chrome; every component's destroy() calls this. */
    protected destroySuiteChrome(): void {
        this.destroyFieldTools();
        this.suiteChrome?.destroy();
        this.suiteChrome = null;
    }

    protected fieldFavoritesHost(
        focusField: () => void = () =>
            this.container
                .querySelector<HTMLElement>(
                    'input:not([type="hidden"]), select, button, [tabindex="0"]',
                )
                ?.focus(),
        root: HTMLElement | undefined = this.styleRoot,
    ): FavoritesPanelHost {
        return {
            root,
            schemeId: this.schemeId,
            scheme: this.scheme,
            scope: this.options.scope,
            formatId: this.formatId,
            config: this.options.favorites,
            read: (marking) =>
                this.callValidate(marking, {
                    outputFormat: this.formatId,
                    ...this.getMarkingPlacement(),
                }),
            applyPreset: (presetId) =>
                this.callApplyPreset(presetId, this.formatId),
            getCurrent: () => ({
                rendered: this._lastRendered,
                valid:
                    this.assertions.length > 0 &&
                    !this.container.hasAttribute('data-ezclassify-invalid'),
            }),
            ...markingTarget(this),
            onApply: (marking, signal) => {
                if (signal.aborted) return;
                this.discardDraft();
                const target = markingTarget(this);
                if (target) return target.onApply(marking, signal);
                this.beginUserEdit();
                return this.setValue(marking);
            },
            focusField,
        };
    }

    /**
     * Send the value a choice control holds again when focus leaves it while
     * the store has not taken it, so a failed publish can be retried without
     * choosing another value. A control with nothing unshared sends nothing.
     */
    protected retryShareOnLeave(): void {
        this.releaseRetryOnLeave?.();
        const container = this.container;
        const onLeave = (event: FocusEvent) => {
            const next = event.relatedTarget;
            if (next instanceof Node && container.contains(next)) return;
            if (!this._destroyed) this.shareAgain();
        };
        container.addEventListener('focusout', onLeave);
        this.releaseRetryOnLeave = () =>
            container.removeEventListener('focusout', onLeave);
    }

    /** A choice control that sends its value again when focus leaves it. */
    protected override shareRetryHint(): string | null {
        return this.releaseRetryOnLeave ? t('share.retryLeave') : null;
    }

    protected hasClearValue(): boolean {
        return !!this._lastRendered || this.assertions.length > 0;
    }

    protected discardDraft(): void {}

    protected destroyClearButton(): void {
        this.stopFrameMirror?.();
        this.stopFrameMirror = undefined;
        this.container.removeEventListener('input', this.updateClearButton);
        this.undoScope?.removeEventListener('keydown', this.undoKey, true);
        this.undoScope = null;
        // The snapshot goes with the field that took it.
        this.undo.end(this);
        this.releaseUndo?.();
        this.releaseUndo = null;
        this.releaseRetryOnLeave?.();
        this.releaseRetryOnLeave = null;
        this.undoAnnouncer?.remove();
        this.undoAnnouncer = null;
        this.clearControl?.destroy();
        this.clearControl = undefined;
        this.destroySuiteChrome();
    }

    /** What to say about a value that is a default an edit left behind. */
    protected filledDefaultNote(
        conceptId: string,
        categoryId: string,
    ): string | undefined {
        return this.filled.find(
            (one) =>
                one.categoryId === categoryId && one.conceptId === conceptId,
        )?.text;
    }

    protected override onAssertionsChanged(): void {
        const value = this.valueSignature();
        if (value !== this.settledValue) {
            this.settledValue = value;
            // The author's edit changed the value: the marking can go back
            // to what it held when the edit began. Offered before the field
            // publishes, so the store's commit of it is heard as its result.
            const { editStart } = this;
            if (editStart) this.undo.make('edit', this, editStart.restore);
            const before = editStart?.facts ?? this.filledFrom;
            this.filledFrom = null;
            this.emptiedFrom =
                this.options.facetOf && this.assertions.length === 0
                    ? (editStart?.facts ?? null)
                    : null;
            this.filled = before
                ? filledDefaults(
                      before,
                      this.assertions,
                      this.unprinted,
                      this.scheme,
                  )
                : [];
            this.editStart = null;
            // The value itself says it to a sighted author, in its tooltip.
            if (this.filled.length > 0 && this.undoAnnouncer)
                announce(
                    this.undoAnnouncer,
                    this.filled
                        .map(({ text }) => text)
                        .join(t('a11y.sentenceSeparator')),
                );
            if (this.feedsUndo) this.undo.observe(value);
        }
        super.onAssertionsChanged();
        this.clearControl?.update();
        // The mark says what EzClassify changed in the value the field holds.
        this.updateSuiteStatusMark();
    }

    /**
     * Show on the suite's status mark what EzClassify changed in what the
     * control's marking writes: every such change for a control that holds the
     * whole marking; for a facet, those that changed its own category, the
     * slice of the marking it holds.
     */
    protected updateSuiteStatusMark(): void {
        if (!this.suiteChrome) return;
        this.fieldFavorites?.updateHost(this.fieldFavoritesHost());
        const category = this.options.facetOf
            ? this.options.categoryId
            : undefined;
        setStatusMarkFixes(
            this.suiteChrome.status,
            explainedChanges(this.getAppliedFixes(), this.assertions, {
                writes: category ? (id) => id === category : undefined,
                written: this.writtenFact(),
                showsUnwritten: true,
            }),
        );
    }

    /**
     * Close the popover the suite's status mark opened, if it is open. A
     * control whose presses change what it shows without changing its value
     * calls this for a press anywhere but its chrome.
     */
    protected dismissSuiteStatusPopover(): void {
        const mark = this.suiteChrome?.status.querySelector<HTMLElement>(
            ':scope > .ez-status-mark',
        );
        if (mark) dismissStatusMarkPopover(mark);
    }

    /**
     * The changes a text or chip field's status mark explains for the value it
     * holds: those to what its marking writes that its scopes write or it
     * changed, and for a field that shows each fact as a chip, the written
     * facts a rule filled in (see explainedChanges).
     */
    protected fieldStatusChanges(): Change[] {
        return explainedChanges(this.getAppliedFixes(), this.assertions, {
            writes: writesCategoryOf(
                listedScopesOf(this.options),
                this.scheme.categories,
                this.schemeMeta,
            ),
            written: this.writtenFact(),
            showsUnwritten: !this.writesScopesAsText(),
        });
    }
    /**
     * Set to true by destroy(): prevents async callbacks from mutating
     * destroyed state
     */
    protected _destroyed = false;

    protected override get abandoned(): boolean {
        return this._destroyed;
    }

    /**
     * Concept-detail resolution and its result cache for this instance, shared
     * with every other field class via `createConceptDescriber`. Constructed
     * here even though `engine` and `schemeId` are not assigned until `init()`
     * runs; the describer reads those fields live on each call, not at
     * construction time.
     */
    private readonly _conceptDescriber = createConceptDescriber({
        engine: () => this.engine,
        options: () => this.options,
    });

    /** Every editable field shows concept detail, so it needs `describeConcept`. */
    protected override assertEngineCapabilities(componentLabel: string): void {
        assertDescribesConcepts(this.engine, componentLabel);
    }

    /** Keep each change once until the author clears or replaces the value. */
    private readonly _appliedFixes = new AppliedFixHistory();

    /** Changes the engine applied while producing the field's current value. */
    getAppliedFixes(): readonly Change[] {
        return this._appliedFixes.values();
    }

    protected override recordAppliedFixes(
        fixes: readonly Change[],
        reset = false,
    ): void {
        if (reset) this._appliedFixes.clear();
        this._appliedFixes.append(fixes);
    }

    /**
     * A picker holds the facts of its scope set: the scopes its host lists, the
     * scheme's default scope when it lists none. A fact of another scope
     * belongs to the controls that write that scope, so the picker neither
     * shows it nor states it back, and a value removed or cleared here leaves
     * it where it is. A facet holds its own category, whatever scope that is
     * in. A text field holds what its text reads as, which its format decides.
     */
    protected override heldFacts(
        assertions: readonly Assertion[],
    ): Assertion[] {
        if (
            !this.scheme ||
            !this.schemeMeta ||
            this.writesScopesAsText() ||
            this.options.facetOf ||
            this.options.resolveFacetSiblings
        )
            return [...assertions];
        return factsOfScopeSet(
            assertions,
            listedScopesOf(this.options),
            this.scheme.categories,
            this.schemeMeta,
        );
    }

    override setAssertions(assertions: Assertion[]): void | Promise<void> {
        // A value from the host or the store is nobody's edit here.
        this.editStart = null;
        this.filledFrom = this.emptiedFrom;
        this.emptiedFrom = null;
        this.invalidateValueRead();
        // A marking that drops something the field stated replaces its value,
        // and the fixes behind the old value no longer explain it.
        const held = this.heldFacts(assertions);
        if (replacesStated(this.assertions, held)) this._appliedFixes.clear();
        this.assertions = held;
        return this.reprocessNow();
    }

    /**
     * Let the store supply the first judgment of this field's native value.
     *
     * @internal
     */
    useStoreSeed(): void {
        this.readInitialValueFromStore = true;
    }

    /** @internal */
    readStoreSeedText(): string {
        return this.enhancedInput?.value ?? this._lastRendered;
    }

    /** @internal */
    showFailedStoreSeed(): void {
        if (!this.readInitialValueFromStore || this._destroyed) return;
        this.failedRead = this.readStoreSeedText();
        this.showReadFailure();
    }

    /**
     * Reflect an already evaluated marking, including unrecognized text and
     * facts its text leaves out, of those the field holds (see
     * {@link heldFacts}). Reprocessing only its assertions would erase the text
     * and publish a different marking back to the store. The store's judgment
     * of the marking comes with it, so every field bound to it shows the same
     * errors and ways to fix. The fixes the store's reading applied are
     * explained too; a state that echoes the value the field holds keeps the
     * field's own explanation of how that value came about.
     */
    applyStoreState(state: EzClassifyState): void {
        this.editStart = null;
        this.invalidateValueRead();
        ++this._reprocessSeq;
        if (this._destroyed) return;
        // A refused state's text is the engine's marker, not a marking: the
        // field keeps the value it holds and says why.
        const refused = renderViewRefused(state);
        const replacesValue = !refused && state.rendered !== this._lastRendered;
        this.assertions = this.heldFacts(state.assertions);
        this.failedRead = null;
        if (!refused) this._lastRendered = state.rendered;
        // A structured or computed state has no recognition: nothing was read.
        // A marking's text states its default scope.
        this.noteReading(refused ? {} : state, undefined, {
            surface: this.schemeMeta.defaultScope,
        });
        this.displayColor = state.displayColor;
        this.recordAppliedFixes(state.appliedFixes ?? [], replacesValue);
        if (refused)
            this.showRenderRefusal(state, state.errors, state.proposedFixes);
        else {
            const shown = this.storeFindingsHere(state);
            this.updateValidationErrors(
                shown.errors,
                shown.proposedFixes,
                storeWarnings.get(state),
            );
        }
        this.onAssertionsChanged();
        if (!refused && !state.assessment) this.assessHeldForm();
    }

    /**
     * Show the store's judgment of the marking: its errors, ways to fix and
     * warnings. The value and the facts the field holds stay as they are, so a
     * commit that changes only what the field does not print (another scope's
     * category, or the whole's validity) still reaches the field's report
     * without touching the text its author wrote. A blank marking shows nothing
     * (see `isBlankMarking`), as the field's own read of it does.
     *
     * @internal
     */
    applyStoreFindings(state: EzClassifyState): void {
        if (this._destroyed) return;
        if (isBlankMarking(state)) {
            this.updateValidationErrors([]);
            return;
        }
        const shown = this.storeFindingsHere(state);
        this.updateValidationErrors(
            shown.errors,
            shown.proposedFixes,
            storeWarnings.get(state),
        );
    }

    /**
     * The store's findings on the marking that this field shows: a field that
     * writes some scopes of a whole shows those about them, and the field for
     * the default scope the rest (see `findingsWrittenHere`).
     */
    private storeFindingsHere(state: EzClassifyState) {
        const shown = this.findingsWrittenHere({
            errors: state.errors,
            valid: state.valid,
            proposedFixes: state.proposedFixes ?? [],
        });
        return { errors: shown.errors, proposedFixes: shown.proposedFixes };
    }

    /** See {@link ComponentInstance.readsWhole}. */
    readsWhole(): boolean {
        return this.failedRead === null && !this.sourceUnresolved;
    }

    /**
     * Learn which of the held facts the field's form writes, for a state that
     * came with no assessment of a text: one composed from facts. Only a fact
     * the engine derived can go unwritten, so a value with none needs no
     * answer. The field draws its facts and explains its changes again once the
     * answer lands, unless a newer value has replaced the one it is for.
     */
    private assessHeldForm(): void {
        if (this.writesScopesAsText()) return;
        const held = [...this.assertions];
        if (!held.some(derivedAssertion)) return;
        const seq = this._reprocessSeq;
        const formatId = this.formatId;
        void Promise.resolve()
            .then(() => this.callRender(held, { format: formatId }))
            .then((written) => {
                if (seq !== this._reprocessSeq || this._destroyed) return;
                this.noteHeldForm({ formatId, assessment: written.assessment });
                this.render();
                this.updateSuiteStatusMark();
            })
            .catch(() => {
                // Without an answer every held fact counts as written.
            });
    }

    /**
     * Add an assertion. Re-processes through the engine to apply constraints,
     * inference, and defaults.
     */
    protected addAssertion(
        conceptId: string,
        categoryId: string,
        value?: string,
        insertIndex?: number,
    ): void {
        this.beginUserEdit();
        // Single-select categories: remove existing concept before adding the new one
        const category = categoryById(this.scheme.categories, categoryId);
        if (category?.single) {
            this.assertions = this.assertions.filter(
                (a) => a.categoryId !== categoryId,
            );
        }

        // Don't add duplicates; upgrade inferred to explicit
        const existing = this.assertions.find(
            (a) => a.conceptId === conceptId && a.categoryId === categoryId,
        );
        if (existing) {
            if (derivedAssertion(existing) && !takenFromWhole(existing)) {
                const authored: Assertion = {
                    ...existing,
                    confidence: 'certain',
                    source: 'user',
                };
                delete authored.sourceRule;
                delete authored.sourceCode;
                this.assertions = this.assertions.map((assertion) =>
                    assertion === existing ? authored : assertion,
                );
                this.reprocess();
            }
            return;
        }

        const assertion: Assertion = {
            conceptId,
            categoryId,
            confidence: 'certain',
            source: 'user',
            ...(value ? { value } : {}),
        };
        if (
            insertIndex !== undefined &&
            insertIndex >= 0 &&
            insertIndex < this.assertions.length
        ) {
            this.assertions.splice(insertIndex, 0, assertion);
        } else {
            this.assertions.push(assertion);
        }

        this.reprocess();
    }

    /**
     * A pressed fix changes the value the same way a pick does: the concepts it
     * keeps and adds become the author's marking, in one write, and the engine
     * settles everything they imply before the field writes the result back to
     * its host.
     */
    protected override ruleFixHandler(): (fix: Fix) => void {
        const facet = this.options.resolveFacetJudgment;
        const shown =
            facet && this.shownReport.fixes.length
                ? facetJudgment(facet())
                : undefined;
        return (fix) => {
            if (
                this._destroyed ||
                (getMountHost(this.container) ?? this.enhancedInput)?.matches(
                    ':disabled, [readonly]',
                )
            )
                return;
            if (facet) {
                if (!shown) return;
                const currentFix = () => {
                    const current = facet();
                    if (facetJudgment(current) !== shown) return;
                    return current.proposedFixes?.find(
                        (candidate) =>
                            candidate.rendered === fix.rendered &&
                            (candidate === fix ||
                                JSON.stringify(candidate) ===
                                    JSON.stringify(fix)),
                    );
                };
                const apply = markingTarget(this)?.applyFix;
                if (apply && currentFix()) {
                    void Promise.resolve()
                        .then(() => {
                            if (this._destroyed) return;
                            const live = currentFix();
                            if (live)
                                return apply(
                                    live,
                                    new AbortController().signal,
                                );
                        })
                        .catch(() => {
                            if (!this._destroyed && this.undoAnnouncer)
                                announce(
                                    this.undoAnnouncer,
                                    t('composer.actionFailed'),
                                );
                        });
                }
                return;
            }
            this.beginUserEdit();
            this.reprocessEdit(this.fixedAssertions(fix));
        };
    }

    /**
     * Toggle a suggestion: add if not present, remove if explicit, upgrade if
     * inferred
     */
    protected toggleSuggestion(s: {
        conceptId: string;
        categoryId: string;
        selected?: boolean;
    }): void {
        this.beginUserEdit();
        if (s.selected) {
            const assertion = this.assertions.find(
                (a) =>
                    a.conceptId === s.conceptId &&
                    a.categoryId === s.categoryId,
            );
            if (assertion && inferredFact(assertion)) {
                // Upgrade inferred to explicit
                assertion.confidence = 'certain';
                assertion.source = 'user';
                this.reprocess();
            } else {
                this.removeAssertion(s.conceptId, s.categoryId);
            }
        } else {
            this.addAssertion(s.conceptId, s.categoryId);
        }
    }

    /**
     * A new value replaces the old one: any read still in flight for the old
     * value (a reprocess, or a judging read started by a whole or parts change)
     * is for a marking the field no longer holds, and its errors and fixes must
     * not be painted over the new value's.
     */
    override async setValue(value: string): Promise<void> {
        ++this._reprocessSeq;
        return super.setValue(value);
    }

    /**
     * An editable field reads its value as the author's call: the proven fix
     * paths are the buttons under it.
     */
    /** Output requested when settling the field's own value. */
    protected valueOutputFormat(): string | undefined {
        return this.formatId;
    }

    protected override readValue(value: string): Promise<ProcessResult> {
        return Promise.resolve(
            this.callProcess(value, {
                outputFormat: this.valueOutputFormat(),
                ...this.getMarkingPlacement(),
            }),
        );
    }

    /**
     * The parts this field's whole covers changed: judge the current value
     * against them again and show what that finds. Only the errors and their
     * fixes are refreshed; the value itself is not rewritten or republished,
     * because nothing the author stated changed.
     */
    refreshParts(): void {
        if (!this.coversParts || this._destroyed) return;
        // A value that never read has nothing to judge yet: read it first.
        if (this.readFailed) {
            this.retryRead();
            return;
        }
        const userAssertions = statedAssertions(this.assertions);
        // An empty whole is judged only once a part is marked: then it is
        // missing everything the parts carry, and the field offers the fix.
        // An empty field still shows what the store's judgment of its whole
        // finds of it. No recognized assertions can also mean unread text;
        // keep its report.
        if (userAssertions.length === 0 && !this.partsMarked) {
            if (!this._lastRendered.trim()) {
                const whole = this.options.resolveWholeFindings?.([]);
                this.updateValidationErrors(
                    whole?.errors ?? [],
                    whole?.proposedFixes,
                );
            }
            return;
        }
        this.judgeAgain(userAssertions);
    }

    /**
     * The whole this part belongs to changed: judge the current value against
     * it again and show what that finds, the same way {@link refreshParts} does
     * for a whole. Only a field that reads in its whole's context has anything
     * to refresh.
     */
    refreshWhole(): void {
        if (this._destroyed) return;
        if (this.readFailed) {
            this.retryRead();
            return;
        }
        if (!this.getMarkingPlacement()) return;
        const userAssertions = statedAssertions(this.assertions);
        if (userAssertions.length === 0) return;
        this.judgeAgain(userAssertions);
    }

    /**
     * Read the author's assertions again and replace the errors, fixes and
     * warnings the field shows. The value itself is not rewritten or
     * republished, because nothing the author stated changed.
     */
    private judgeAgain(userAssertions: Assertion[]): void {
        // A reprocess already under way reads the parts itself; a newer one
        // started while this read runs makes this one stale.
        const seq = this._reprocessSeq;
        const current = () => seq === this._reprocessSeq && !this._destroyed;
        const read = (assertions: Assertion[]) =>
            this.callProcess('', {
                outputFormat: this.formatId,
                assertions,
                ...this.getMarkingPlacement(),
            });
        void Promise.resolve()
            .then(() =>
                judgedAsHeld(userAssertions, read(userAssertions), (settled) =>
                    read(statedAssertions(settled.assertions)),
                ),
            )
            .then((result) => {
                if (!current()) return;
                this.updateValidationErrors(
                    result.errors ?? [],
                    result.proposedFixes,
                    result.warnings,
                );
            })
            .catch(() => {
                if (current()) this.showReadFailure();
            });
    }

    /**
     * Re-process current assertions through the engine to apply all rules
     * (constraints, inference, defaults, repair). Updates assertions, rendered
     * string, and triggers onAssertionsChanged.
     */
    protected reprocess(): void {
        void this.reprocessNow();
    }

    /**
     * {@link reprocess}, returning a promise that settles once the result has
     * been applied (or discarded as stale, or failed). The composer's commit
     * awaits this so the stored value, the host write-back and its native
     * `input` event have all happened before it reports the commit.
     *
     * @param processEmpty - Evaluate empty category selections through the
     *   engine so its defaults apply; text controls may still clear to blank.
     * @param onFailure - Called instead of showing the read failure when the
     *   read raises, for a caller that reports the failure its own way
     */
    protected reprocessNow(
        processEmpty = false,
        onFailure?: () => void,
    ): Promise<void> {
        // Sequence guard: if another reprocess fires before this one completes,
        // the stale result is discarded (only the latest mutation wins).
        const seq = ++this._reprocessSeq;

        // Only render user-selected assertions. Inferred concepts are stripped so
        // the engine re-derives them from the current user set; removing a concept
        // also removes anything it implied.
        const userAssertions = statedAssertions(this.assertions);
        const facetCategory = this.options.resolveFacetSiblings
            ? this.options.categoryId
            : undefined;
        let siblings = this.options.resolveFacetSiblings?.() ?? [];
        // Emptying this category takes the rest of its attached phrase out of
        // the marking, so the result is judged without it.
        const committed =
            facetCategory && this.options.resolveFacetJudgment?.();
        if (committed) {
            const { categories } = clearedWithCategory(
                committed.assertions,
                facetCategory,
                userAssertions,
                this.schemeMeta,
            );
            if (categories.length > 0)
                siblings = siblings.filter(
                    (a) => !categories.includes(a.categoryId),
                );
        }

        // Skip the API call when there's nothing to process
        if (
            !processEmpty &&
            userAssertions.length === 0 &&
            this.assertions.length === 0
        ) {
            this._lastRendered = '';
            this.noteReading({});
            // Cleared field: back to the starless "enhanced" state.
            this._appliedFixes.clear();
            this.updateValidationErrors([]);
            this.onAssertionsChanged();
            // A cleared whole still has to cover its parts.
            this.refreshParts();
            return Promise.resolve();
        }

        const userByKey = new Map(
            userAssertions.map((a) => [assertionFactKey(a), a]),
        );

        const applyResult = (result: {
            assertions: Assertion[];
            rendered: string;
            errors?: ValidationError[];
            appliedFixes?: Change[];
            proposedFixes?: Fix[];
            warnings?: Warning[];
            assessment?: RenderAssessment;
        }) => {
            if (seq !== this._reprocessSeq || this._destroyed) return;
            this.assertions = this.heldFacts(result.assertions)
                .filter((assertion) =>
                    facetCategory
                        ? assertion.categoryId === facetCategory
                        : true,
                )
                .map((a) => {
                    const key = assertionFactKey(a);
                    const chosen = userByKey.get(key);
                    if (chosen) {
                        const settled = { ...a, ...chosen };
                        // An absent attribution is also part of the chosen provenance.
                        if (chosen.sourceRule === undefined)
                            delete settled.sourceRule;
                        if (chosen.sourceCode === undefined)
                            delete settled.sourceCode;
                        // The mark belongs to a reading, not to the choice. Kept
                        // from a refused one, it would have access refused to a
                        // marking that now stands.
                        if (a.refused === undefined) delete settled.refused;
                        return settled;
                    }
                    // Canonical values can differ from the chosen input. The
                    // reader retains their chosen origin without a local codec.
                    // A replacement stands for a value the author chose.
                    if (
                        a.source === 'user' ||
                        a.source === 'parse' ||
                        a.source === 'replacement'
                    )
                        return a;
                    // A value taken from the whole keeps its source: relabeled,
                    // it would read as the part's own and be stated on the
                    // next pass.
                    if (takenFromWhole(a)) return a;
                    // Defaults stay checked. The author can confirm an inference.
                    return {
                        ...a,
                        confidence:
                            a.source === 'default'
                                ? ('certain' as const)
                                : ('inferred' as const),
                    };
                });
            // The engine could not write this selection, so its text is the
            // refusal marker. The field keeps the value it holds; the selection
            // stays visible so the author can change it, and the status says
            // why it could not be written.
            const refused = renderViewRefused(result);
            if (!refused) this._lastRendered = result.rendered;
            this.noteReading(refused ? {} : result);
            this._appliedFixes.append(result.appliedFixes);
            if (refused)
                this.showRenderRefusal(
                    result,
                    result.errors,
                    result.proposedFixes,
                    result.warnings,
                );
            else if (result.errors)
                this.updateValidationErrors(
                    result.errors,
                    result.proposedFixes,
                    result.warnings,
                );
            this.onAssertionsChanged();
        };

        // A read that raises leaves the marking as it was and says why.
        const failed = () => {
            if (seq !== this._reprocessSeq || this._destroyed) return;
            if (onFailure) onFailure();
            else this.showReadFailure();
        };

        // Single process() call with pre-built assertions: skips the parse stage
        // and avoids a separate render() round-trip.
        // The facts the engine settles on are judged as the value the field
        // will hold (see judgedAsHeld), so a repair the engine made is not
        // offered back as a way to fix.
        const read = (assertions: Assertion[]) =>
            this.callProcess('', {
                outputFormat: this.valueOutputFormat(),
                assertions,
                ...this.getMarkingPlacement(),
            });
        const asked = [...siblings, ...userAssertions];
        let processResult: ProcessResult | Promise<ProcessResult>;
        try {
            processResult = judgedAsHeld<ProcessResult>(
                asked,
                read(asked),
                (settled) => read(statedAssertions(settled.assertions)),
            );
        } catch {
            failed();
            return Promise.resolve();
        }

        if (processResult && !('then' in processResult)) {
            applyResult(processResult);
            return Promise.resolve();
        }

        // Async engine: await the result
        return Promise.resolve(processResult).then(applyResult).catch(failed);
    }

    /**
     * Remove an assertion by concept+category. Re-processes through the engine
     * to apply cascades, inference, and defaults.
     */
    protected removeAssertion(conceptId: string, categoryId: string): void {
        this.beginUserEdit();
        this.reprocessEdit(
            removeAttachedAssertions(
                this.assertions,
                conceptId,
                categoryId,
                this.scheme,
                this.schemeMeta,
                this.markingFacts(),
            ),
        );
    }

    /** What the marking holds: a facet's own category beside the others. */
    protected markingFacts(): Assertion[] {
        return [
            ...(this.options.resolveFacetSiblings?.() ?? []),
            ...this.assertions,
        ];
    }

    /**
     * The one word this field writes a held value in together with others, for
     * saying what removing the value takes. Undefined for a value that stands
     * alone.
     */
    protected attachedText(
        conceptId: string,
        categoryId: string,
    ): string | undefined {
        const phrase = attachedPhraseOf(
            this.markingFacts(),
            { conceptId, categoryId },
            this.schemeMeta,
        );
        return phrase && phraseLabel(phrase, this.formatId);
    }

    /** What this field last drew its values as attached to. */
    private drawnAttachment = '';

    /**
     * A facet's values can become attached, or stop being, through a commit to
     * another category. Its own facts are the same then, so nothing else draws
     * it again.
     */
    override refreshFacetRefusal(): void {
        super.refreshFacetRefusal();
        // Nothing is left to fill a default beside: a later one answers
        // whatever is chosen then, not this.
        if (!this.options.resolveFacetJudgment?.().assertions.length)
            this.emptiedFrom = null;
        if (!this.options.facetOf || this._destroyed || !this.schemeMeta)
            return;
        const attachment = this.assertions
            .map((a) => this.attachedText(a.conceptId, a.categoryId) ?? '')
            .join('\n');
        if (attachment === this.drawnAttachment) return;
        this.drawnAttachment = attachment;
        this.render();
    }

    /** The note a chosen option carries when unticking it removes more. */
    protected removalNote(
        conceptId: string,
        categoryId: string,
    ): string | undefined {
        const text = this.attachedText(conceptId, categoryId);
        return text && removalNoteText(text);
    }

    /**
     * Store an edit made outside the composer (a tag removed, a pressed fix)
     * and reprocess it. An edit that drops something the field stated replaces
     * the value, the same rule a composer commit follows (see
     * `replacesStated`): the fixes behind the old value no longer describe the
     * field, so the record starts over and the reprocess records the repairs
     * that still apply. An edit that only adds keeps them.
     */
    protected reprocessEdit(
        next: Assertion[],
        options?: { processEmpty?: boolean; resetCorrections?: boolean },
    ): void {
        if (options?.resetCorrections || replacesStated(this.assertions, next))
            this._appliedFixes.clear();
        this.assertions = next;
        if (options?.processEmpty) void this.reprocessNow(true);
        else this.reprocess();
    }

    /**
     * Disambiguate suggestions with duplicate labels in the same group by
     * appending (parent)
     */
    protected disambiguateSuggestions(
        suggestions: ConceptSuggestion[],
    ): ConceptSuggestion[] {
        // Find labels that appear more than once in the same group
        const groupLabels = new Map<string, Map<string, number>>();
        for (const s of suggestions) {
            const labels =
                groupLabels.get(s.group) ?? new Map<string, number>();
            labels.set(s.label, (labels.get(s.label) ?? 0) + 1);
            groupLabels.set(s.group, labels);
        }

        // For duplicates, clone and append parent info
        const result: ConceptSuggestion[] = [];
        let conceptsById:
            Map<string, (typeof this.scheme.concepts)[number]> | undefined;
        for (const s of suggestions) {
            if ((groupLabels.get(s.group)?.get(s.label) ?? 0) > 1) {
                conceptsById ??= new Map(
                    this.scheme.concepts.map((concept) => [
                        concept.id,
                        concept,
                    ]),
                );
                const concept = conceptsById.get(s.conceptId);
                if (concept?.parents.length) {
                    const parent = conceptsById.get(concept.parents[0]);
                    const parentLabel =
                        parent?.views['default'] ?? parent?.id ?? '';
                    if (parentLabel) {
                        result.push({
                            ...s,
                            label: `${s.label} (${parentLabel})`,
                        });
                        continue;
                    }
                }
            }
            result.push(s);
        }
        return result;
    }

    /**
     * Resolve a concept's detail text: the one algorithm every dwell surface
     * (dropdown rows, painted tokens, chips) reads from, via
     * `createConceptDescriber`. Lazy-loads from the engine on first call, then
     * caches.
     */
    protected resolveConceptDescription(
        conceptId: string,
        categoryId: string,
    ): string | undefined {
        return this._conceptDescriber.resolve(conceptId, categoryId);
    }

    protected getConceptHint(
        conceptId: string,
        categoryId: string,
        reason?: string,
    ) {
        if (!this.shouldShowTooltip()) return undefined;
        const concept = conceptById(this.scheme.concepts, conceptId);
        if (!concept) return undefined;
        const category = categoryById(this.scheme.categories, categoryId);
        return conceptHint(
            category?.label ?? '',
            conceptHintName(concept, this.options.tooltipConceptProperty),
            markedLabel(concept, concept.definition ?? ''),
            reason,
        );
    }

    /** Attach native help without a dwell popup or focus side effects. */
    protected attachConceptTitle(
        el: HTMLElement,
        conceptId: string,
        categoryId: string,
        reason?: string,
    ): void {
        const hint = this.getConceptHint(
            conceptId,
            categoryId,
            reason ?? this.filledDefaultNote(conceptId, categoryId),
        );
        if (!hint) return;
        el.title = hint.title;
        el.setAttribute('aria-description', hint.description);
    }

    /**
     * Attach a concept tooltip to a DOM element. Shows on hover/focus with full
     * concept description including rules.
     *
     * @param reason - A line about this element's value that leads the
     *   description, such as why the marking holds it without writing it
     */
    protected attachConceptTooltip(
        el: HTMLElement,
        conceptId: string,
        categoryId: string,
        reason?: string,
    ): void {
        attachTooltip(
            el,
            () => {
                const description = this.resolveConceptDescription(
                    conceptId,
                    categoryId,
                );
                if (!reason) return description;
                return description ? `${reason}\n${description}` : reason;
            },
            this.options.root,
            () => this.shouldShowTooltip(),
        );
    }

    /**
     * Guard for tooltip display: honors the host's declarative opt-out
     * (`data-ezclassify-no-tooltips` → options.tooltips === false); subclasses
     * can override to suppress tooltips contextually.
     */
    protected shouldShowTooltip(): boolean {
        return this._conceptDescriber.enabled();
    }

    /**
     * The composer port for a field built on this base: every engine call the
     * shared composer makes goes through this component's own scheme, format,
     * role, document and suggestion scope.
     *
     * @param shape - 'whole' when the field's text is the whole marking,
     *   'additive' when it adds to the committed set (TagInput)
     */
    protected composerPort(shape: ComposerDraftShape): ComposerPort {
        return createComposerPort({
            shape,
            binding: {
                process: (text, request) =>
                    Promise.resolve(
                        this.callProcess(text, {
                            outputFormat: this.formatId,
                            scope: this.options.scope,
                            ...this.getMarkingPlacement(),
                            ...(request?.chosen
                                ? { assertions: [...request.chosen] }
                                : {}),
                        }),
                    ),
                validate: (text) =>
                    Promise.resolve(
                        this.callValidate(text, {
                            outputFormat: this.formatId,
                            scope: this.options.scope,
                            ...this.getMarkingPlacement(),
                        }),
                    ),
                coveredCategories: () =>
                    coveredCategoriesOf(
                        this.engine,
                        this.formatId,
                        this.options.scope,
                    ),
                write: (assertions) =>
                    Promise.resolve(
                        this.callRender([...assertions], {
                            format: this.formatId,
                        }),
                    ),
                readsInWhole: () =>
                    this.getMarkingPlacement()?.document?.whole !== undefined,
            },
            scheme: () => this.scheme,
            meta: () => this.schemeMeta,
            formatId: () => this.formatId,
            scope: () => this.options.scope,
            scopes: () => this.options.scopes ?? [],
            categoryId: () => this.options.categoryId,
            suggestions: (live) => this.composerSuggestions(live),
            gated: (query, live) => this.composerGated(query, live),
            committed: () => ({
                assertions: this.assertions,
                rendered: this._lastRendered,
            }),
            reentered: () => {
                this.recordAppliedFixes([], true);
                this.refreshFixStatus();
                this.options.onReentered?.();
            },
            kept: () => this.shareAgain(),
            store: (reading, commit) =>
                this.storeComposerReading(reading, commit),
            siblings: () => this.options.resolveFacetSiblings?.() ?? [],
            ownCategory: () =>
                this.options.resolveFacetSiblings
                    ? this.options.categoryId
                    : undefined,
        });
    }

    /**
     * Every concept this field offers, for the composer's catalog. Asked once
     * per open without the field's own assertions, retaining its whole context:
     * the list must show the other choices in a filled single-choice category
     * (a replace row), and which rows are checked comes from the composer's own
     * reading, not from the engine's `selected` flag. Asked again with `live`,
     * the draft's assertions, for what the scheme offers in their context (see
     * {@link offeredBeside}).
     */
    protected async composerSuggestions(
        live?: readonly Assertion[],
        requireComplete = false,
    ): Promise<ConceptSuggestion[]> {
        const categories = this.engine.getScheme().categories.map((c) => ({
            id: c.id,
            single: c.single === true,
        }));
        const suggestions = await this.offeredBeside(
            live ?? [],
            this.suggestionTarget(),
            categories,
            requireComplete,
        );
        const bound = this.options.categoryId;
        return this.disambiguateSuggestions(
            suggestions.filter((s) => !bound || s.categoryId === bound),
        );
    }

    /**
     * What the scheme offers for `categories` on one surface beside the facts
     * in `live`. The engine settles the facts first, so what its rules infer
     * from them (a parent concept a stated child implies) counts. A
     * single-choice category is then asked without its own facts, so it lists
     * every option the other categories allow, not only the one it holds: a
     * choice there replaces its value. Any other category is asked beside every
     * settled fact, so an option that conflicts with one it holds is not
     * offered beside it. A part is asked category by category in its whole's
     * context.
     */
    protected async offeredBeside(
        live: readonly Assertion[],
        options: SuggestionTarget,
        categories: readonly { id: string; single: boolean }[],
        requireComplete = false,
    ): Promise<ConceptSuggestion[]> {
        const context = this.getMarkingPlacement();
        const part = context?.role === 'part' || !!context?.document?.whole;
        if (
            live.length === 0 &&
            !part &&
            this.options.resolveParts?.() === undefined
        )
            return Promise.resolve(this.callSuggest([], options)).then(
                (result) =>
                    result.suggestions.filter((row) => row.kind === 'concept'),
            );
        // With no stated choices a replacement and an addition are the same
        // question. One process call covers every category with its parts.
        const alone =
            part || live.length === 0
                ? categories.map((c) => c.id)
                : categories.filter((c) => c.single).map((c) => c.id);
        const settled = await Promise.resolve(
            this.callProcess('', {
                ...options,
                ...context,
                assertions: [...live],
                ...(alone.length > 0 ? { suggestFor: alone } : {}),
            }),
        );
        // Keep the current steps if a requested category has no answer.
        if (
            requireComplete &&
            alone.some((id) => !settled.suggestionsFor?.[id]?.suggestions)
        )
            throw new Error('Incomplete category suggestions');
        const replacing = Object.values(settled.suggestionsFor ?? {}).flatMap(
            (answer) =>
                answer.suggestions.filter((row) => row.kind === 'concept'),
        );
        if (alone.length === categories.length) return replacing;
        const asked = new Set(alone);
        const beside = (
            await Promise.resolve(
                this.callSuggest(settled.assertions ?? [...live], options),
            )
        ).suggestions
            .filter((row) => row.kind === 'concept')
            .filter((s) => !asked.has(s.categoryId));
        // An additive list echoes selected values, even rejected ones, so
        // they can be deselected. A flow needs to distinguish those echoes
        // from a step that still has choices. Ask only on a conflict.
        if (requireComplete && settled.errors?.length) {
            const rejected = new Set(
                settled.errors.flatMap((e) =>
                    (e.affectedConcepts ?? []).map(
                        ({ categoryId, conceptId }) =>
                            JSON.stringify([categoryId, conceptId]),
                    ),
                ),
            );
            const check = new Set<string>();
            for (const row of beside) {
                if (
                    row.selected &&
                    rejected.has(
                        JSON.stringify([row.categoryId, row.conceptId]),
                    )
                )
                    check.add(row.categoryId);
            }
            for (const row of beside) {
                if (
                    !row.gated &&
                    !(
                        row.selected &&
                        rejected.has(
                            JSON.stringify([row.categoryId, row.conceptId]),
                        )
                    )
                )
                    check.delete(row.categoryId);
            }
            if (check.size) {
                const answer = await Promise.resolve(
                    this.callProcess('', {
                        ...options,
                        ...context,
                        assertions: [...live],
                        suggestFor: [...check],
                    }),
                );
                for (const id of check) {
                    const rows = answer.suggestionsFor?.[id]?.suggestions;
                    if (!rows)
                        throw new Error('Incomplete category suggestions');
                    if (rows.length) check.delete(id);
                }
                return [
                    ...beside.filter((s) => !check.has(s.categoryId)),
                    ...replacing,
                ];
            }
        }
        return [...beside, ...replacing];
    }

    /** Rows the scheme's rules gate for `query` given the live assertions. */
    protected async composerGated(
        query: string,
        live: readonly Assertion[],
    ): Promise<ConceptSuggestion[]> {
        const result = await this.callSuggest([...live], {
            ...this.suggestionTarget(),
            filter: query,
            includeGated: true,
        });
        return result.suggestions
            .filter((row) => row.kind === 'concept')
            .filter((row) => row.gated);
    }

    private suggestionTarget(): SuggestionTarget {
        return suggestionTarget(
            this.schemeMeta,
            this.formatId,
            this.options.scope,
            this.options.scopes,
        );
    }

    /**
     * Store a complete composer reading as this field's value: what the author
     * stated goes through the ordinary reprocess pipeline, so the host
     * write-back, its native `input` event, the store publish and validation
     * all happen exactly as for any other change. The resulting assertions are
     * the value being committed; diagnostic pre-repair facts never seed it.
     *
     * Reprocessing the statement cannot see how the draft's text was read, so
     * the fixes the engine applied to read it (case, separator, order,
     * spelling) are recorded here, before the reprocess adds any rule repair. A
     * commit that replaces the value (a whole marking, or an additive draft
     * that drops part of what the field held) starts the record over: the fixes
     * behind the value it replaces no longer describe anything, the same as for
     * `setValue`. A commit that only adds keeps them.
     *
     * @param reading - The complete reading the composer commits
     * @param commit - Whether the commit replaces the value or adds to it
     */
    protected async storeComposerReading(
        reading: ComposerReading,
        commit: ComposerCommit,
    ): Promise<void> {
        const assertions = this.assertions;
        const fixes = this._appliedFixes.snapshot();
        this.beginUserEdit();
        this.assertions = statedAssertions(this.heldFacts(reading.assertions));
        this.recordAppliedFixes(reading.appliedFixes, commit.replaces);
        let failed = false;
        await this.reprocessNow(false, () => {
            failed = true;
        });
        if (!failed) {
            // Other words for the same facts are the marking entered again.
            if (
                commit.replaces &&
                assertionSetsEqual(assertions, this.assertions)
            )
                this.options.onReentered?.();
            return;
        }
        // Nothing was stored: the field holds what it held, with its record
        // of fixes, and the composer keeps the draft and says why.
        this.assertions = assertions;
        this._appliedFixes.restore(fixes);
        throw new Error('[ezclassify] The marking could not be stored.');
    }

    /**
     * Publish the value the field holds again while the store has not taken it,
     * through the field's ordinary change.
     */
    protected override shareAgain(): void {
        if (this.valueNotShared) this.onAssertionsChanged();
    }

    /**
     * Show the field's record of fixes again after it changed without a new
     * value (see ComposerPort.reentered).
     */
    protected refreshFixStatus(): void {
        this.updateSuiteStatusMark();
    }

    /** Darken a hex color */
    protected darken(hex: string, amount: number): string {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const f = 1 - amount;
        return (
            '#' +
            Math.round(r * f)
                .toString(16)
                .padStart(2, '0') +
            Math.round(g * f)
                .toString(16)
                .padStart(2, '0') +
            Math.round(b * f)
                .toString(16)
                .padStart(2, '0')
        );
    }

    /** Which held value each run of the field's text stands for. */
    protected tokenSpans(text: string): TokenSpan[] {
        return locateTokenSpans(
            text,
            this.getTokenTree(),
            (node) => this.printsToken(node),
            attachedRuns(this.assertions, this.schemeMeta, this.formatId),
        );
    }

    /** The hint of a phrase, or undefined where the host shows none. */
    protected getPhraseHint(phrase: Phrase) {
        return this.shouldShowTooltip()
            ? phraseHint(
                  phrase,
                  this.scheme,
                  this.options.tooltipConceptProperty,
              )
            : undefined;
    }

    /** Attach a phrase's native help, as {@link attachConceptTitle} does. */
    protected attachPhraseTitle(el: HTMLElement, phrase: Phrase): void {
        const hint = this.getPhraseHint(phrase);
        if (!hint) return;
        el.title = hint.title;
        el.setAttribute('aria-description', hint.description);
    }

    /** Get token tree for current assertions */
    protected getTokenTree(): TokenTree {
        return buildTokenTree(
            this.assertions,
            this.scheme,
            this.schemeMeta,
            this.formatId,
        );
    }

    /**
     * Relevance score for a query against one candidate string.
     *
     * Tiered so a real, visible match always outranks a loose one: exact (100),
     * prefix (90), substring (70), then a bounded subsequence fallback for
     * abbreviations and dropped letters (e.g. "sld" -> "SEALED"). The
     * subsequence level is bounded because, unbounded, any short query matches
     * almost any long label by scattering its letters ("arch" spread across
     * "Lincoln Branch"), which floods the list with noise and hides the real
     * no-match / already-selected states. Bounding the matched span to at most
     * twice the query length keeps only tight subsequences and drops the
     * scatter.
     *
     * @param query - The user's filter text
     * @param target - A candidate label, name, or view string
     * @returns 0 for no match, 1 for an empty query, up to 100 for an exact hit
     */
    protected fuzzyMatch(query: string, target: string): number {
        if (!query) return 1;
        const q = query.toLowerCase();
        const t = target.toLowerCase();
        if (t === q) return 100;
        if (t.startsWith(q)) return 90;
        if (t.includes(q)) return 70;

        // Subsequence fallback: every query character appears in order. Track the
        // span of the matched run so a scattered match across a long label is
        // rejected rather than scored like a real one.
        let qi = 0;
        let firstIdx = -1;
        let lastIdx = -1;
        for (let ti = 0; ti < t.length && qi < q.length; ti++) {
            if (t[ti] === q[qi]) {
                if (firstIdx < 0) firstIdx = ti;
                lastIdx = ti;
                qi++;
            }
        }
        if (qi !== q.length) return 0;

        const span = lastIdx - firstIdx + 1;
        // A tight subsequence stays close to the query length; a scattered one
        // spreads far past it. Anything looser than 2x is noise, not a match.
        if (span > q.length * 2) return 0;

        // Tighter spans score higher, but the fallback never reaches the
        // substring level (70), so a genuine substring match always wins.
        return Math.round(40 * (q.length / span)) + 10;
    }
}
