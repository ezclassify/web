import type { MarkingPlacement } from '../scheme-parts';
/**
 * EzClassifyText: a visible-marking controller.
 *
 * Mounts on any element whose textContent IS the rendered marking, a scanner
 * card, a wrapped span, a code block, etc. The component reads textContent,
 * runs it through the engine, contributes the resulting assertions to the
 * page-aggregate store, and applies validation CSS classes to the host element.
 * It never reflows surrounding DOM (no error siblings, no innerHTML mutation),
 * consumer chooses tooltip/sidebar/summary UX.
 *
 * Imperative consumers that mutate textContent themselves call refresh() to
 * re-process. The component deliberately does not install a MutationObserver
 * (scan-and-wrap-page use case wraps hundreds of spans; one observer per span
 * would be a lot of churn).
 */

import { withoutRefusedMark } from '../assertion-identity';
import { setMarkingText } from './marking-text';
import { whenLoaded } from '../context-recovery';
import type {
    Assertion,
    RenderAssessment,
    ValidationError,
} from '@ezclassify/types';
import type {
    ComponentInstance,
    ComponentOptions,
    ComponentEngineSource,
    ComponentSchemeEngine,
} from './component-base-readonly';
import { resolveProfile, resolveSchemeEngine } from './component-base-readonly';
import type { EzClassifyState } from '../store/ezclassify-store';
import { t } from '../i18n';
import { schemeHasParts } from '../scheme-parts';
import {
    renderViewRefusalMessages,
    renderViewRefused,
} from '../render-refusal';
import textCss from './ezclassify-text.css?inline';
import { assertWritesScopes, viewOutputOf } from '../format-resolver';
import { adoptStyles, type AdoptedStyles } from '../styles/adopt';

const EZCLASSIFY_TEXT_CSS: string = textCss;

/** Caller-facing options for EzClassifyText. */
export interface EzClassifyTextOptions extends Omit<
    ComponentOptions,
    'onChange'
> {
    /**
     * Notified after every read: initial mount, refresh(), setValue(),
     * setAssertions(), and destroy(). Errors come from the engine's validate
     * result and are empty when the marking is valid or empty.
     */
    onChange?: (
        assertions: Assertion[],
        rendered: string,
        errors: ValidationError[],
    ) => void;

    /**
     * When true, skip the default aria-live="polite" that the component sets on
     * the host element. Set this for scan-and-wrap use cases where many
     * instances run in the background; without it, AT will announce every
     * classification change as the scan proceeds, which is noisy and unhelpful
     * to users.
     */
    noLive?: boolean;
}

type AnyOnChange = (
    assertions: Assertion[],
    rendered: string,
    errors?: ValidationError[],
) => void;

/**
 * Visible-element marking controller. The host element's `textContent` IS the
 * marking; this component contributes its parsed assertions to the page
 * aggregate and flags the host with `.ez-text--valid` / `.ez-text--invalid`.
 */
export class EzClassifyText implements ComponentInstance {
    private engine!: ComponentSchemeEngine;
    private host!: HTMLElement;
    private options: EzClassifyTextOptions = {};
    private formatId!: string;
    private schemeId!: string;
    /** The part context every read carries; undefined for a whole. */
    private resolveMarkingPlacement: (() => MarkingPlacement) | undefined;
    private assertions: Assertion[] = [];
    private rendered = '';
    private valid = true;
    private errors: ValidationError[] = [];
    private adoptedStyle: AdoptedStyles | null = null;
    private destroyed = false;
    /** The last write of the facts was refused, so `valid` says that. */
    private refused = false;

    async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: ComponentOptions,
    ): Promise<void> {
        // A host may hand a component a remote Context that has not loaded.
        const loading = whenLoaded(engineOrContext);
        if (loading) await loading;
        this.engine = resolveSchemeEngine(engineOrContext, 'EzClassifyText');
        this.host = container;
        this.options = (options ?? {}) as EzClassifyTextOptions;
        this.schemeId = resolveProfile(this.engine);

        // Roles come from structure: a host inside a whole, or one naming its
        // whole with `data-ezclassify-part-of`, holds a part. `role="part"`
        // remains only for a part whose whole is not on the page. Any other
        // host reads with no role, which the engine reads as a whole, and so
        // does every host under a scheme with no parts.
        const readsAsPart =
            container.getAttribute('data-ezclassify-role') === 'part' ||
            options?.holdsPart === true;
        this.resolveMarkingPlacement = !schemeHasParts(this.engine.getScheme())
            ? undefined
            : options?.resolveMarkingPlacement
              ? () => options.resolveMarkingPlacement?.() ?? { role: 'part' }
              : readsAsPart
                ? () => ({ role: 'part' })
                : undefined;

        const schemeMeta = this.engine.getSchemeMeta();
        const scopes = this.options.scopes ?? [];
        if (options?.formatId) {
            this.formatId = options.formatId;
        } else if (scopes.length > 0) {
            // A host that names scopes holds what they write.
            this.formatId = viewOutputOf(schemeMeta, scopes, readsAsPart);
        } else if (readsAsPart) {
            this.formatId =
                schemeMeta.defaultPartOutputFormat ??
                schemeMeta.defaultOutputFormat ??
                '';
        } else {
            this.formatId = schemeMeta.defaultOutputFormat ?? '';
        }
        // The host's text is one string, so several scopes need one format
        // that writes them all.
        assertWritesScopes(
            this.engine,
            this.engine.getScheme().categories,
            this.formatId,
            scopes,
            'EzClassifyText',
        );

        container.setAttribute('data-ezclassify', '');

        // For source-bound usage the host's textContent changes on every store update.
        // aria-live="polite" on the host announces those changes to AT users.
        // Suppressed by noLive: true (scan-and-wrap callers should set this to avoid AT
        // announcing every background classification change across hundreds of spans) or
        // when the host already carries an explicit aria-live value the consumer set.
        if (!this.options.noLive && !container.hasAttribute('aria-live')) {
            container.setAttribute('aria-live', 'polite');
        }

        this.injectStyles();

        const initial = options?.initialValue ?? this.readHostText();
        await this.readMarking(initial);
    }

    /**
     * Re-read textContent from the host and re-process. Use when the consumer
     * has imperatively mutated the host's contents and wants the contribution
     * to refresh. Framework consumers go through their normal binding helper
     * and don't need this.
     */
    async refresh(): Promise<void> {
        if (this.destroyed) return;
        await this.readMarking(this.readHostText());
    }

    /**
     * Parse `value` via the engine and replace the stored assertions with the
     * result. Does not mutate host textContent; the text component is a
     * producer; visible text is owned by the consumer.
     */
    async setValue(value: string): Promise<void> {
        if (this.destroyed) return;
        await this.readMarking(value);
    }

    /**
     * Show a marking the store has already judged, with no read of its own (see
     * the base class).
     */
    showJudged(
        text: string,
        judged: Pick<EzClassifyState, 'assertions' | 'errors' | 'displayColor'>,
        facts: readonly Assertion[] = judged.assertions,
    ): void {
        if (this.destroyed) return;
        this.refused = false;
        this.assertions = text ? [...facts] : [];
        this.rendered = text;
        this.errors = text ? [...judged.errors] : [];
        this.valid = this.errors.length === 0;
        setMarkingText(this.host, text);
        this.applyValidationClasses();
        this.emitChange();
    }

    /**
     * Replace the stored assertions and re-render without reprocessing (no
     * inference, no constraint repair). The new rendered string flows out via
     * onChange.
     */
    setAssertions(assertions: Assertion[]): void {
        if (this.destroyed) return;
        this.assertions = [...assertions];
        const result = this.callRender(this.assertions, {
            format: this.formatId,
        });
        if ('rendered' in result) {
            this.applyWrite(result);
            this.applyValidationClasses();
            this.emitChange();
        } else {
            result.then(
                (r) => {
                    if (this.destroyed) return;
                    this.applyWrite(r);
                    this.applyValidationClasses();
                    this.emitChange();
                },
                (err) => {
                    console.error(
                        '[EzClassifyText] render failed:',
                        err,
                        'assertions:',
                        assertions,
                        'format:',
                        this.formatId,
                    );
                    this.emitChange();
                },
            );
        }
    }

    getAssertions(): Assertion[] {
        return [...this.assertions];
    }

    getRendered(): string {
        return this.rendered;
    }

    /**
     * No-op: validation feedback is via CSS classes on the host, not a separate
     * error surface. Errors are emitted through onChange.
     */
    updateValidationErrors(_errors: ValidationError[]): void {
        /* intentionally empty */
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.host.classList.remove('ez-text--valid', 'ez-text--invalid');
        this.host.removeAttribute('aria-invalid');
        this.host.removeAttribute('data-ezclassify');
        this.assertions = [];
        this.rendered = '';
        this.errors = [];
        this.valid = true;
        // Clear any consumer-wired error target and remove the aria-errormessage
        // reference before teardown so AT doesn't announce stale error text on
        // elements that are about to be unmounted.
        this.applyErrorMessage();
        // Final empty publish so any aggregate that was holding this contribution
        // drops it on the floor. The framework runtime also empties the store
        // for this id during its own teardown, but standalone consumers rely
        // on this hook.
        this.emitChange();
        if (this.adoptedStyle) {
            this.adoptedStyle.release();
            this.adoptedStyle = null;
        }
    }

    private readHostText(): string {
        return (this.host.textContent ?? '').trim();
    }

    private async readMarking(text: string): Promise<void> {
        if (!text) {
            this.assertions = [];
            this.rendered = '';
            this.valid = true;
            this.errors = [];
            this.host.textContent = '';
            this.applyValidationClasses();
            this.emitChange();
            return;
        }
        try {
            const result = await Promise.resolve(
                this.callValidate(
                    text,
                    this.formatId ? { outputFormat: this.formatId } : undefined,
                ),
            );
            if (this.destroyed) return;
            this.assertions = result.assertions ?? [];
            this.valid = result.valid !== false;
            this.errors = result.errors ?? [];
            this.refused = false;
            // A refused write is the engine's marker: the text this host
            // holds stands, and the host says it could not be written.
            if (renderViewRefused(result)) {
                this.rendered = text;
                this.refuse(result, this.errors);
            } else {
                this.rendered = result.rendered ?? '';
            }
        } catch (err) {
            // Engine errors are treated as a hard-invalid marking: keep the prior
            // assertions empty so we don't leak stale state into the aggregate,
            // surface a localized message via onChange. The raw error stays in
            // the console: it is unlocalized and can carry the runtime URL.
            console.error(
                '[EzClassifyText] validate failed:',
                err,
                'text:',
                text,
                'format:',
                this.formatId,
            );
            this.assertions = [];
            this.rendered = '';
            this.valid = false;
            this.errors = [
                {
                    kind: 'process',
                    id: 'process',
                    message: t('composer.readFailed'),
                } as ValidationError,
            ];
        }
        setMarkingText(this.host, this.rendered);
        this.applyValidationClasses();
        this.emitChange();
    }

    /** Take a write of the facts; a refused one leaves the text standing. */
    private applyWrite(write: {
        rendered: string;
        assessment?: RenderAssessment;
    }): void {
        if (renderViewRefused(write)) {
            this.refuse(write);
            return;
        }
        this.rendered = write.rendered;
        if (this.refused) {
            this.refused = false;
            this.valid = true;
            this.errors = [];
        }
    }

    /** Hold the host invalid, with why its marking could not be written. */
    private refuse(
        write: { assessment?: RenderAssessment },
        errors: readonly ValidationError[] = [],
    ): void {
        this.refused = true;
        this.valid = false;
        this.errors = [
            ...errors,
            ...renderViewRefusalMessages(this.formatId, write).map(
                (message) => ({ kind: 'refused', id: 'refused', message }),
            ),
        ];
    }

    private applyValidationClasses(): void {
        // Empty text contributes nothing and has no validation state worth
        // flagging visually. This is also the destroy-time path.
        if (!this.rendered && this.assertions.length === 0) {
            this.host.classList.remove('ez-text--valid', 'ez-text--invalid');
            this.host.removeAttribute('aria-invalid');
            this.applyErrorMessage();
            return;
        }
        if (this.valid) {
            this.host.classList.add('ez-text--valid');
            this.host.classList.remove('ez-text--invalid');
            this.host.removeAttribute('aria-invalid');
        } else {
            this.host.classList.add('ez-text--invalid');
            this.host.classList.remove('ez-text--valid');
            this.host.setAttribute('aria-invalid', 'true');
        }
        this.applyErrorMessage();
    }

    /**
     * Wire or clear aria-errormessage based on current validity state.
     *
     * Consumers opt into this by placing a data-ezclassify-error-target="<id>"
     * attribute on the host element, pointing to a container they control. When
     * the marking is invalid the component writes the error text there and adds
     * aria-errormessage to the host so AT can read the description. When the
     * marking becomes valid (or empty, or on destroy) both are cleared.
     *
     * No-ops silently when the target attribute is absent or points to an
     * element that doesn't exist in the document yet; the convention is opt-in
     * and non-breaking for hosts that don't participate.
     */
    private applyErrorMessage(): void {
        const targetId = this.host.getAttribute('data-ezclassify-error-target');
        if (!targetId) return;
        const doc = this.host.ownerDocument ?? document;
        const target = doc.getElementById(targetId);
        if (!target) return;
        if (!this.valid && this.errors.length > 0) {
            target.textContent = this.errors.map((e) => e.message).join('; ');
            this.host.setAttribute('aria-errormessage', targetId);
        } else {
            target.textContent = '';
            this.host.removeAttribute('aria-errormessage');
        }
    }

    /**
     * Engine.validate with the host's role. The host displays a marking and
     * corrects nothing, so it asks the reader's call.
     */
    private callValidate(input: string, options?: { outputFormat?: string }) {
        const context = this.resolveMarkingPlacement?.();
        // A host that names one scope holds that scope's surface, and is read
        // as it; one naming several holds the marking they write together.
        const surface = this.options.scope;
        const merged = {
            ...options,
            ...context,
            ...(surface ? { scope: surface } : {}),
        };
        return this.engine.validate(
            input,
            Object.keys(merged).length > 0 ? merged : undefined,
        );
    }

    private callRender(assertions: Assertion[], options?: { format?: string }) {
        const format = options?.format;
        return this.engine.render(withoutRefusedMark(assertions), format);
    }

    private emitChange(): void {
        const cb = this.options.onChange as AnyOnChange | undefined;
        cb?.(this.getAssertions(), this.rendered, this.errors);
    }

    private injectStyles(): void {
        if (this.options.injectStyles === false) return;
        const root = this.options.root ?? this.host;
        // Reference counted: every controller under the root holds its own
        // handle, and the sheet detaches when the last one is released.
        this.adoptedStyle = adoptStyles(EZCLASSIFY_TEXT_CSS, root);
    }
}
