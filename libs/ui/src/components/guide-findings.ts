/**
 * GuideFindings Component
 *
 * A decision aid for the guide matches in a document. It audits the text of an
 * element on the page against the Context's guides and shows each match as a
 * card: the guide, the rule's own words and the passage the match was found in.
 * The author answers whether the rule applies to that text. Both answers are
 * equal choices and neither is preselected.
 *
 * "It applies" first previews everything that would change (the part, the
 * whole, each other surface the scheme records, and the basis the marking rests
 * on) and waits for Confirm. "It does not apply" is recorded in one click. Only
 * the matches the runtime reports as not covered are asked. A match the
 * author's marking already covers is listed quietly, with one optional action
 * to cite the guide as a source. Rules a guide computes from the rules the
 * author confirmed are applied automatically and shown, with what each adds.
 * They are never asked.
 *
 * The component holds no marking logic and no guide vocabulary. Every marking,
 * label, rule term, citation and proposal it shows is the runtime's answer,
 * rendered as text. It never combines, compares or infers anything about a
 * marking. It is a decision aid and never in the author's way: an unreachable
 * runtime is shown as "Not checked" (the last matches stay on screen, marked as
 * not current, with a way to check again). An answer the runtime refused is
 * shown as "Not recorded". An answer the runtime never acknowledged is "Not
 * confirmed": it stands here, and it may or may not have been recorded. The
 * host keeps working in every case. Every wait is bounded, and an answer that
 * arrives after a newer request is dropped.
 *
 * Markup declares the rest. `text` names the element holding the document,
 * `actorId` and `actorName` the person the host identified, `documentDate` the
 * date durations count from, and `decisions` the answers to open with. Markup
 * the component cannot honor is refused whole.
 */

import {
    resolveVocabulary,
    roleNoun,
    type AssessmentLimitation,
    type DocumentAssessmentInput,
    type DocumentAuditReport,
    type DocumentPassage,
    type DocumentDecisionInput,
    type ContentEvidenceSpan,
    type GuideActor,
    type GuideComputedRule,
    type GuideDecisionRecord,
    type GuideUnitEvaluation,
    type DocumentGuideAssessment,
    type ProposedMarking,
    type ProposedWholeMarking,
    type GuideDuration,
    type GuideFindingDetermination,
    type GuideNomination,
    type GuideStructuralView,
    type GuideSummary,
    type MaybePromise,
    type RenderedSurface,
    type RuleReference,
} from '@ezclassify/types';
import {
    ReadOnlyComponentBase,
    type ComponentEngineSource,
    type ComponentOptions,
} from './component-base-readonly';
import { setMarkingText } from './marking-text';
import { createAnnouncer, announce } from './component-utils';
import { fill, t } from '../i18n';
import { getMountHost } from '../mount-host-registry';
import guideFindingsCss from './guide-findings.css?inline';

/** How long a request to the runtime may take before it counts as unanswered. */
const WAIT_LIMIT_MS = 10_000;

/** How long typing must pause before the text is audited again. */
const AUDIT_DEBOUNCE_MS = 400;

/**
 * The longest note this component accepts. The limit is the component's own, a
 * bound on what one answer's note field holds; the runtime sets none.
 */
const NOTE_MAX_LENGTH = 1000;

/** Control characters, which an actor's id or name may not carry. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

const ROOT_CLASS = 'ez-guide-findings';

/** The scope id the runtime gives the unit of the whole document. */
const WHOLE_SCOPE = 'document';

/** What the card says of an answer's record, by what is known of it. */
const RECORDING_LEAD = {
    'recorded': 'findings.recorded',
    'not-recorded': 'findings.notRecorded',
    'not-confirmed': 'findings.notConfirmed',
} as const;
const RECORDING_DETAIL = {
    'recorded': null,
    'not-recorded': 'findings.notRecordedDetail',
    'not-confirmed': 'findings.notConfirmedDetail',
} as const;

/** The nouns the page's locale gives the chrome when a guide names none. */
function guideFindingsDefaults() {
    return {
        rule: { singular: t('noun.rule.one'), plural: t('noun.rule.other') },
    };
}

/** Options specific to the GuideFindings component. */
export interface GuideFindingsOptions extends ComponentOptions {
    /**
     * DOM id of the element holding the document. A form control's `value` is
     * read, any other element's `textContent`. The text is audited again, after
     * a pause, whenever the element fires `input`.
     */
    text?: string;
    /** The identifier the host knows the person applying guidance by. */
    actorId?: string;
    /** The person's name, and position where the host has it. */
    actorName?: string;
    /** The document's date, YYYY-MM-DD, which a duration in years counts from. */
    documentDate?: string;
    /**
     * The answers to open with: a JSON array of stored answers (determinations,
     * each with its `recorded` when known), or the array itself. The host keeps
     * the `stored` answers the component reports in
     * `ezclassify:guide-decisions` and hands them back here.
     */
    decisions?: string | readonly GuideStoredDecision[];
    /** Show each rule's remarks on its card (default: true). */
    showRationale?: boolean;
}

/**
 * An answer as the host keeps it: the determination plus what became of the
 * runtime's record of it.
 */
export interface GuideStoredDecision extends GuideFindingDetermination {
    /**
     * True when the runtime recorded the answer, false when it answered that it
     * kept none, null when it did not answer at all. Absent when nothing is
     * known, as for an answer stored before it was submitted.
     */
    recorded?: boolean | null;
}

/** What `ezclassify:guide-decision` carries. */
export interface GuideDecisionEventDetail {
    /** The answer the author gave. */
    determination: GuideFindingDetermination;
    /**
     * True when the runtime wrote and synced its record of the answer, false
     * when it answered that it kept none, and null when it did not answer at
     * all and the record may or may not exist.
     */
    recorded: boolean | null;
    /** The runtime's record of the answer, when it made one. */
    record?: GuideDecisionRecord;
    /**
     * The scope id of the unit the answered match writes to: `document`, or the
     * part or unmarked span holding the match. Scope ids are the runtime's
     * names for the units of this one audit. They are not stable across audits,
     * so find the unit's place in your own document now and keep your own
     * record of what you wrote there.
     */
    scopeId: string;
    /**
     * The runtime's proposal for that unit with the answer applied. Write its
     * `rendered` when `status` is `raised`, and nothing otherwise. Null when
     * the runtime proposed none, and when `report` is null.
     */
    proposal: ProposedMarking | null;
    /**
     * The runtime's proposal for the whole, with every other surface it writes,
     * with the answer applied. Written as `proposal` is. Null when the runtime
     * proposed none, and when `report` is null.
     */
    proposedWhole: ProposedWholeMarking | null;
    /**
     * The audit with the answer applied. Null when the runtime gave none (it
     * did not answer the decision and no preview had audited the answer) and
     * when the text changed while the decision was in flight, so a result
     * computed for older text is never handed over.
     */
    report: DocumentAuditReport | null;
}

/**
 * What {@link GuideFindings.answer} and `EzClassifyUI.answerFinding` report.
 *
 * - `done`: the answer was given and is held here, whether or not the runtime
 *   recorded it (`ezclassify:guide-decision` says which).
 * - `unknown-finding`: the finding is not among the current matches, or the
 *   runtime holds no such finding any more because the text changed. Nothing
 *   was kept.
 * - `refused`: the answer is not one this panel accepts, such as a note over the
 *   length limit.
 * - `busy`: another answer is on the wire. Try again once it lands.
 * - `unavailable`: the panel has no current audit to answer against, or has been
 *   destroyed.
 * - `not-mounted`: only `EzClassifyUI.answerFinding` reports it: the element is
 *   not a guide panel this runtime mounted.
 */
export type GuideAnswerResult =
    | 'done'
    | 'unknown-finding'
    | 'refused'
    | 'busy'
    | 'unavailable'
    | 'not-mounted';

/** What `ezclassify:guide-decisions` carries. */
export interface GuideDecisionsEventDetail {
    /**
     * Every answer the author has given, as determinations: send these to the
     * runtime, which accepts exactly this shape.
     */
    decisions: GuideFindingDetermination[];
    /**
     * The same answers with what became of the runtime's record of each: keep
     * these, and pass them back as `decisions` to reopen the panel with the
     * same lines under the answers. Never send these to the runtime.
     */
    stored: GuideStoredDecision[];
}

/**
 * What `ezclassify:guide-compilation` carries. It fires whenever what the host
 * should write changes, from any cause: an answer given, changed or dropped
 * because its passage was edited away, computed rules changing, the text
 * changing, or nothing being determined any more. It does not repeat an
 * unchanged result.
 *
 * The host writes what the runtime proposes and computes nothing. In `report`:
 *
 * - `guideAssessment.proposedWhole` is the proposal for the whole. Write its
 *   `rendered` when its `status` is `raised`. Write each of its `surfaces`
 *   whose `valid` is true from its `assertions` when its `status` is `raised`
 *   or `unchanged`.
 * - Each `guideAssessment.evaluation.units[].proposed` is the proposal for one
 *   unit, found by `scopeId` in `parts` and `unmarkedSpans`. Write its
 *   `rendered` when its `status` is `raised`.
 * - Write nothing for a proposal with any other status. `needs-review` and
 *   `not-combined` ask the author to settle the marking, and the runtime's
 *   `errors` say why.
 *
 * Track what you wrote by your own units, such as the paragraph or field you
 * wrote into, and never by scope id: writing a mark into an unmarked span makes
 * it a part and renumbers the parts after it, so the next audit names the same
 * unit differently. When a proposal goes away, take back only what you wrote
 * there yourself, and only where it still holds what you wrote.
 */
export interface GuideCompilationEventDetail {
    /** The computed rules the confirmed answers activate now. */
    computedRules: GuideComputedRule[];
    /**
     * The audit that carries the proposals to write. Null when nothing is
     * determined: the host takes back what it wrote from this component, as
     * above. `computedRules` is then empty.
     */
    report: DocumentAuditReport | null;
}

/** Markup the component refuses, reported as an `ezclassify:host-error`. */
class RefusedMarkup extends Error {
    constructor(
        readonly code:
            | 'guide-target-missing'
            | 'guide-context-missing'
            | 'guide-decisions-refused'
            | 'guide-actor-refused'
            | 'guide-date-refused',
        message: string,
    ) {
        super(message);
    }
}

/** A runtime request that was not answered within {@link WAIT_LIMIT_MS}. */
class WaitLimitExceeded extends Error {}

/** What the markup declared, once every part of it has been read. */
interface FindingsMarkup {
    textElement: HTMLElement;
    actor: GuideActor;
    documentDate?: string;
    decisions: GuideStoredDecision[];
}

/** What the runtime proposes for one marking, with its errors as text. */
interface ProposalView {
    status: ProposedMarking['status'];
    rendered: string;
    messages: string[];
}

/**
 * What the accepted guidance requires of one marking, and what the runtime
 * proposes to write there.
 */
interface PreviewRequirement {
    label: string;
    /**
     * The minimum the runtime determined; absent when it computed none. An
     * empty string is a requirement of its own: the guidance states nothing on
     * this marking's surface and nothing is required of the marking.
     */
    required?: string;
    /** What the row says when `required` is empty. */
    nothing?: string;
    /** The runtime's proposal; absent when it made none. */
    proposal?: ProposalView;
    /** What the row says in place of a proposal the runtime did not make. */
    absent?: string;
}

/**
 * What a preview shows: what the guidance requires of the part and the whole
 * and what would be written there, then the other facts that would be written.
 */
interface PreviewModel {
    changes: PreviewRequirement[];
    surfaces: {
        label: string;
        rendered: string;
        /** The runtime could not settle the surface: it is not written. */
        review: boolean;
        problems: string[];
    }[];
    basis: string[];
    limits: string[];
}

/** One card's own state; the answer itself lives in the decisions. */
interface CardState {
    /** The author is looking at what an answer would change. */
    previewing: boolean;
    /** The preview's audit is on the wire. */
    previewLoading: boolean;
    /** The audit with the finding accepted, and the text it was run over. */
    preview: { report: DocumentAuditReport; text: string } | null;
    /** The author asked to answer again after answering. */
    reopened: boolean;
    note: string;
    noteOpen: boolean;
    /** What is known of the last answer's record, or null when none was asked. */
    recording: 'recorded' | 'not-recorded' | 'not-confirmed' | null;
    notice: 'not-checked' | 'text-changed' | null;
    /** Ticket of the preview audit in flight. */
    previewTicket: number;
}

/** A finding id as a token an element id can carry. */
function domToken(finding: string): string {
    return finding.replace(/[^\w-]/g, '');
}

/**
 * What a failed request says of the runtime's part in it: whether the runtime
 * answered by refusing (a 4xx status) and the stable detail it gave.
 */
function refusalOf(error: unknown): { refused: boolean; detail?: string } {
    if (typeof error !== 'object' || error === null) return { refused: false };
    const { status, detail } = error as { status?: unknown; detail?: unknown };
    return {
        refused: typeof status === 'number' && status >= 400 && status < 500,
        ...(typeof detail === 'string' ? { detail } : {}),
    };
}

/** Whether a value is an object with string keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is a calendar date written YYYY-MM-DD. */
function isCalendarDate(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const [year, month, day] = [match[1], match[2], match[3]].map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

/**
 * Read a `decisions` value, or return null when it is not a list of
 * determinations.
 */
function parseDecisions(
    value: string | readonly unknown[],
): GuideStoredDecision[] | null {
    let parsed: unknown = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        } catch {
            return null;
        }
    }
    if (!Array.isArray(parsed)) return null;
    const seen = new Set<string>();
    const decisions: GuideStoredDecision[] = [];
    for (const entry of parsed as unknown[]) {
        if (!isRecord(entry)) return null;
        const { findingId, decision, reason, proposalOrigin, recorded } = entry;
        if (typeof findingId !== 'string' || findingId === '') return null;
        if (decision !== 'accepted' && decision !== 'rejected') return null;
        if (seen.has(findingId)) return null;
        seen.add(findingId);
        if (
            reason !== undefined &&
            (typeof reason !== 'string' || reason.length > NOTE_MAX_LENGTH)
        )
            return null;
        if (
            proposalOrigin !== undefined &&
            proposalOrigin !== 'analyst-authored' &&
            proposalOrigin !== 'agent-drafted' &&
            proposalOrigin !== 'host-imported'
        )
            return null;
        if (
            recorded !== undefined &&
            recorded !== null &&
            typeof recorded !== 'boolean'
        )
            return null;
        decisions.push({
            findingId,
            decision,
            ...(reason !== undefined ? { reason } : {}),
            ...(proposalOrigin !== undefined ? { proposalOrigin } : {}),
            ...(recorded !== undefined ? { recorded } : {}),
        });
    }
    return decisions;
}

/** What a stored answer says of its record, as the card states it. */
function storedRecording(
    stored: GuideStoredDecision | undefined,
): CardState['recording'] {
    if (stored?.recorded === undefined) return null;
    return stored.recorded === null
        ? 'not-confirmed'
        : stored.recorded
          ? 'recorded'
          : 'not-recorded';
}

/**
 * The determination the runtime is given: the stored answer without its record
 * outcome.
 */
function determinationOf(
    stored: GuideStoredDecision,
): GuideFindingDetermination {
    const determination: GuideStoredDecision = { ...stored };
    delete determination.recorded;
    return determination;
}

/**
 * Run a request against the runtime with a time limit. The request may answer
 * at once or later, and may throw before it returns a promise.
 *
 * @throws {WaitLimitExceeded} When no answer comes within the limit.
 */
function bounded<T>(request: () => MaybePromise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new WaitLimitExceeded()),
            WAIT_LIMIT_MS,
        );
        Promise.resolve()
            .then(request)
            .then(
                (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                (error: unknown) => {
                    clearTimeout(timer);
                    reject(error);
                },
            );
    });
}

/** Whether two references name the same rule. */
function sameRule(a: RuleReference, b: RuleReference): boolean {
    return (
        a.ruleId === b.ruleId &&
        a.artifact.id === b.artifact.id &&
        a.artifact.version === b.artifact.version
    );
}

/** The key a computed rule and the rules that activated it are tracked under. */
function compilationKey(entry: GuideComputedRule): string {
    const activators = entry.activatedBy.map((rule) => rule.ruleId).sort();
    return `${entry.rule.artifact.id}@${entry.rule.artifact.version}#${entry.rule.ruleId}<${activators.join(',')}>`;
}

/**
 * What a host would write from an audit: each proposal's status and text, the
 * surfaces of the whole with their facts and whether each stands, and the
 * computed rules. Two audits with the same key ask the host to write the same
 * thing, so a proposal that changes status is reported like one that changes
 * text.
 */
function proposalKey(assessment: DocumentGuideAssessment | null): string {
    if (!assessment?.determinedRequiredWhole) return '';
    const proposal = (p: ProposedMarking | null) =>
        p ? [p.status, p.rendered, p.errors.map((e) => e.message)] : null;
    const whole = assessment.proposedWhole;
    return JSON.stringify([
        whole
            ? [
                  proposal(whole),
                  whole.surfaces.map((surface) => [
                      surface.scopeId,
                      surface.rendered,
                      surface.valid,
                      surface.assertions,
                      surface.errors.map((error) => error.message),
                  ]),
              ]
            : null,
        (assessment.evaluation?.units ?? []).map((unit) => [
            unit.scopeId,
            proposal(unit.proposed),
        ]),
        assessment.determinedRequiredWhole.computedRules.map(compilationKey),
    ]);
}

/** Where a guide audit stands, as the runtime's status and counts say. */
type GuideStanding =
    'no-guide' | 'not-evaluated' | 'incomplete' | 'no-findings' | 'matches';

/**
 * Read where the guide dimension of an audit stands, in the order the runtime
 * states it: no guide bound, not evaluated, incomplete (the audit carries fewer
 * matches than it counted), no findings, else matches.
 */
function standingOf(
    assessment: DocumentGuideAssessment | null | undefined,
): GuideStanding {
    if (!assessment) return 'no-guide';
    if (assessment.status === 'not-evaluated') return 'not-evaluated';
    if (
        !assessment.evaluation ||
        assessment.nominationCount !== assessment.evaluation.nominations.length
    )
        return 'incomplete';
    if (assessment.status === 'no-findings') return 'no-findings';
    return 'matches';
}

const STANDING_TEXT: Record<Exclude<GuideStanding, 'matches'>, string> = {
    'no-guide': 'findings.noGuide',
    'not-evaluated': 'findings.notEvaluated',
    'incomplete': 'findings.incomplete',
    'no-findings': 'findings.none',
};

/**
 * The character ranges of a passage the evidence points at. Evidence offsets
 * are UTF-8 byte offsets into the document, so the passage is measured in
 * bytes. A span that does not land on a character boundary is looked up by its
 * matched text instead, and skipped when that is not in the passage either.
 */
function emphasisRanges(
    passage: DocumentPassage,
    evidence: readonly ContentEvidenceSpan[],
): Array<[number, number]> {
    const text = passage.text ?? '';
    const bytes = new TextEncoder().encode(text);
    const strict = new TextDecoder('utf-8', { fatal: true });
    const ranges: Array<[number, number]> = [];
    for (const span of evidence) {
        const from = span.start - passage.start;
        const to = span.end - passage.start;
        let range: [number, number] | null = null;
        if (from >= 0 && to > from && to <= bytes.length) {
            try {
                const start = strict.decode(bytes.subarray(0, from)).length;
                const length = strict.decode(bytes.subarray(from, to)).length;
                range = [start, start + length];
            } catch {
                range = null;
            }
        }
        if (!range && span.matched) {
            const at = text.indexOf(span.matched);
            if (at >= 0) range = [at, at + span.matched.length];
        }
        if (range) ranges.push(range);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
        else merged.push([range[0], range[1]]);
    }
    return merged;
}

/** The words that state how long a rule's outcome lasts. */
function durationText(duration: GuideDuration): string {
    if (duration.years !== undefined) {
        return fill(
            t(
                duration.years === 1
                    ? 'findings.durationYears.one'
                    : 'findings.durationYears.other',
            ),
            { count: String(duration.years) },
        );
    }
    if (duration.until !== undefined)
        return fill(t('findings.durationUntil'), { date: duration.until });
    return fill(t('findings.durationEvent'), { event: duration.event ?? '' });
}

/** Join display words with the locale's separators. */
function joinWords(words: readonly string[]): string {
    if (words.length <= 1) return words.join('');
    return (
        words.slice(0, -1).join(t('findings.listJoin')) +
        t('findings.listLast') +
        words[words.length - 1]
    );
}

const GUIDE_FINDINGS_CSS: string = guideFindingsCss;

/**
 * Review of the guide matches in a document: the author answers whether each
 * rule applies, sees what an answer would write before it is written, and the
 * answer is recorded by the runtime.
 */
export class GuideFindings extends ReadOnlyComponentBase {
    private rootEl!: HTMLElement;
    private summaryEl!: HTMLElement;
    private listEl!: HTMLElement;
    private footerEl!: HTMLElement;
    private announcer!: HTMLElement;

    private markup!: FindingsMarkup;
    private decisions = new Map<string, GuideStoredDecision>();
    private cards = new Map<string, CardState>();
    /** The computed rules last reported to the host, as a key. */
    private reportedCompilation = '';
    private report: DocumentAuditReport | null = null;
    private reportJson = '';
    private phase: 'checking' | 'checked' | 'not-checked' = 'checking';
    /** The finding whose answer is on the wire; one answer at a time. */
    private answering: string | null = null;
    /** Rule views of the Context's guides, for rules a report only references. */
    private ruleViews: GuideStructuralView[] | null = null;
    private ruleViewsRequested = false;
    private lastSummary = '';
    private pendingFocus: { key: string; finding: string } | null = null;
    /** Whether the list of covered matches is open. */
    private coveredOpen = false;
    /** Rules whose answer was refused because the text had changed. */
    private changedRules: RuleReference[] = [];

    /**
     * Monotonic ticket for the audit in flight. Two audits can answer out of
     * order; only the one holding the current ticket is allowed to land.
     */
    private auditToken = 0;
    private previewToken = 0;
    private answerToken = 0;
    private auditTimer: ReturnType<typeof setTimeout> | null = null;
    private textListener: (() => void) | null = null;
    private uid = Math.random().toString(36).slice(2, 8);
    /** Set by {@link destroy}; guards every late answer against a teardown. */
    private _destroyed = false;

    /**
     * Initialize with GuideFindings-specific options.
     *
     * @param container - Element to render into
     * @param engineOrContext - The composed Context, which carries the guides
     * @param options - This component's options
     */
    override async init(
        container: HTMLDivElement,
        engineOrContext?: ComponentEngineSource | null,
        options?: GuideFindingsOptions,
    ): Promise<void> {
        await super.init(container, engineOrContext, options);
    }

    /** This component reads no native input; the document is elsewhere. */
    protected override nativeInputFor(): null {
        return null;
    }

    protected setup(): void {
        this.injectComponentStyles(GUIDE_FINDINGS_CSS);

        try {
            this.markup = this.readMarkup();
        } catch (error) {
            if (!(error instanceof RefusedMarkup)) throw error;
            this.refuseMarkup(error);
            return;
        }
        this.decisions = new Map(
            this.markup.decisions.map((d) => [d.findingId, d]),
        );

        const root = document.createElement('div');
        root.className = ROOT_CLASS;
        root.setAttribute('role', 'region');
        root.setAttribute('aria-label', t('findings.region'));

        this.summaryEl = document.createElement('p');
        this.summaryEl.className = `${ROOT_CLASS}__summary`;
        this.summaryEl.tabIndex = -1;
        this.listEl = document.createElement('div');
        this.listEl.className = `${ROOT_CLASS}__list`;
        this.listEl.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            const open = (event.target as HTMLElement).closest<HTMLElement>(
                `.${ROOT_CLASS}__card[data-state="preview"]`,
            );
            if (open?.dataset.findingId)
                this.cancelPreview(open.dataset.findingId);
        });
        this.footerEl = document.createElement('div');
        this.footerEl.className = `${ROOT_CLASS}__footer`;
        this.announcer = createAnnouncer();
        root.append(this.summaryEl, this.listEl, this.footerEl, this.announcer);
        this.rootEl = root;
        this.container.appendChild(root);

        this.textListener = () => this.scheduleAudit();
        this.markup.textElement.addEventListener('input', this.textListener);

        this.render();
        void this.refresh();
    }

    protected override get abandoned(): boolean {
        return this._destroyed;
    }

    destroy(): void {
        // Retire every ticket first: a request already on the wire holds a
        // reference to this instance and lands whenever the runtime answers.
        this._destroyed = true;
        this.auditToken = Number.MAX_SAFE_INTEGER;
        this.previewToken = Number.MAX_SAFE_INTEGER;
        this.answerToken = Number.MAX_SAFE_INTEGER;
        if (this.auditTimer !== null) clearTimeout(this.auditTimer);
        this.auditTimer = null;
        if (this.textListener)
            this.markup?.textElement.removeEventListener(
                'input',
                this.textListener,
            );
        this.textListener = null;
        this.report = null;
        this.cards.clear();
        this.decisions.clear();
        if (this.container) this.container.innerHTML = '';
    }

    /**
     * The answers the author has given, as determinations: what the runtime
     * accepts.
     */
    getDecisions(): GuideFindingDetermination[] {
        return [...this.decisions.values()].map(determinationOf);
    }

    /**
     * The answers the author has given, with what became of the runtime's
     * record of each, as the host keeps them to hand back as the `decisions`
     * option.
     */
    getStoredDecisions(): GuideStoredDecision[] {
        return [...this.decisions.values()].map((d) => ({ ...d }));
    }

    // ── Markup ────────────────────────────────────────────────────────────

    /**
     * Refuse markup the component cannot honor: say so on the page and tell the
     * host why, in the shape every other refused host reports.
     */
    private refuseMarkup(refusal: RefusedMarkup): void {
        console.error(refusal.message);
        const failed = document.createElement('div');
        failed.className = `${ROOT_CLASS}__unavailable`;
        failed.setAttribute('role', 'alert');
        failed.textContent = t('findings.unavailableSetup');
        this.container.appendChild(failed);
        (getMountHost(this.container) ?? this.container).dispatchEvent(
            new CustomEvent('ezclassify:host-error', {
                bubbles: true,
                composed: true,
                detail: { code: refusal.code, message: refusal.message },
            }),
        );
    }

    /**
     * Read everything the markup declares before anything is built.
     *
     * @throws {RefusedMarkup} When any part of it cannot be honored.
     */
    private readMarkup(): FindingsMarkup {
        const opts = this.options as GuideFindingsOptions;
        if (!this.context || typeof this.context.audit !== 'function') {
            throw new RefusedMarkup(
                'guide-context-missing',
                '[GuideFindings] needs a Context that audits documents; it was mounted without one.',
            );
        }

        const textId = opts.text ?? '';
        const root = this.container.getRootNode();
        const found =
            textId !== '' && 'getElementById' in root
                ? (root as Document | ShadowRoot).getElementById(textId)
                : null;
        if (!found) {
            throw new RefusedMarkup(
                'guide-target-missing',
                `[GuideFindings] "text" names "${textId}", which is not an element on the page.`,
            );
        }

        const id = opts.actorId ?? '';
        const name = opts.actorName ?? '';
        if (
            id.trim() === '' ||
            name.trim() === '' ||
            CONTROL_CHARACTERS.test(id) ||
            CONTROL_CHARACTERS.test(name)
        ) {
            throw new RefusedMarkup(
                'guide-actor-refused',
                '[GuideFindings] "actorId" and "actorName" are both required, may not be blank and may not hold control characters: the host names the person it signed in.',
            );
        }

        if (
            opts.documentDate !== undefined &&
            !isCalendarDate(opts.documentDate)
        ) {
            throw new RefusedMarkup(
                'guide-date-refused',
                `[GuideFindings] "documentDate" must be a date written YYYY-MM-DD, got: ${opts.documentDate}`,
            );
        }

        const decisions =
            opts.decisions === undefined ? [] : parseDecisions(opts.decisions);
        if (!decisions) {
            throw new RefusedMarkup(
                'guide-decisions-refused',
                `[GuideFindings] "decisions" must be a JSON array of { findingId, decision: "accepted" | "rejected", reason?, recorded? } with each finding once, got: ${String(opts.decisions)}`,
            );
        }

        return {
            textElement: found,
            actor: { id, name },
            documentDate: opts.documentDate,
            decisions,
        };
    }

    /** The document's text as it stands now. */
    private readText(): string {
        const el = this.markup.textElement;
        return 'value' in el
            ? String((el as HTMLInputElement).value)
            : (el.textContent ?? '');
    }

    // ── Talking to the runtime ────────────────────────────────────────────

    /** The audit request for `text` with `decisions` applied. */
    private auditInput(
        text: string,
        decisions: readonly GuideFindingDetermination[],
    ): DocumentAssessmentInput {
        return {
            text,
            guideDeterminations: {
                findings: decisions.map(determinationOf),
                manualSelections: [],
            },
            actor: this.markup.actor,
            ...(this.markup.documentDate
                ? { documentDate: this.markup.documentDate }
                : {}),
        };
    }

    /** The answers made so far, with `determination` in place of its finding's. */
    private decisionsWith(
        determination: GuideFindingDetermination,
    ): GuideFindingDetermination[] {
        return [
            ...[...this.decisions.values()]
                .filter((d) => d.findingId !== determination.findingId)
                .map(determinationOf),
            determination,
        ];
    }

    private scheduleAudit(): void {
        if (this.auditTimer !== null) clearTimeout(this.auditTimer);
        this.auditTimer = setTimeout(() => {
            this.auditTimer = null;
            void this.refresh();
        }, AUDIT_DEBOUNCE_MS);
    }

    /**
     * Audit the document as it stands and show the answer. The audit that lands
     * is the newest one asked for; an older answer is dropped.
     */
    private async refresh(): Promise<void> {
        if (this._destroyed) return;
        const text = this.readText();
        const token = ++this.auditToken;
        if (text.trim() === '') {
            this.adopt(null);
            return;
        }
        if (this.phase !== 'checked') {
            this.phase = 'checking';
            this.renderSummary();
        }
        try {
            const answer = await bounded(() =>
                this.context!.audit(
                    this.auditInput(text, [...this.decisions.values()]),
                ),
            );
            if (token !== this.auditToken || this._destroyed) return;
            this.adopt(answer.result);
        } catch (error) {
            if (token !== this.auditToken || this._destroyed) return;
            console.error('[GuideFindings] the audit was not answered:', error);
            this.markNotChecked();
        }
    }

    /**
     * The audit was not answered. The last report stays on screen, marked as
     * not current, so answers already given and matches already shown do not
     * vanish with the connection.
     */
    private markNotChecked(): void {
        if (this.phase === 'not-checked') return;
        this.phase = 'not-checked';
        this.render();
    }

    /**
     * Take an audit as the current one. A preview open on a card was computed
     * from an earlier audit, so it closes when the audit changes: Confirm only
     * ever writes what the author was shown.
     */
    private adopt(report: DocumentAuditReport | null): void {
        const json = report ? JSON.stringify(report) : '';
        if (this.phase === 'checked' && json === this.reportJson) return;
        this.phase = 'checked';
        this.report = report;
        this.reportJson = json;

        const live = new Set(this.nominations().map((n) => n.findingId));
        for (const [finding, card] of this.cards) {
            if (!live.has(finding)) this.cards.delete(finding);
            else if (card.previewing) {
                card.previewing = false;
                card.previewLoading = false;
                card.preview = null;
                card.notice = 'text-changed';
            }
        }
        this.carryChangedText();
        const pruned = this.pruneDecisions(live);
        this.render();
        if (pruned) this.emitDecisions();
        this.reportCompilation();
    }

    /**
     * Drop the answers for findings the document no longer holds. They would
     * otherwise be sent with every audit and handed back to the host forever.
     *
     * @returns Whether any answer was dropped.
     */
    private pruneDecisions(live: ReadonlySet<string>): boolean {
        let pruned = false;
        for (const finding of [...this.decisions.keys()]) {
            if (live.has(finding)) continue;
            this.decisions.delete(finding);
            pruned = true;
        }
        return pruned;
    }

    /**
     * A match whose answer the runtime refused because the text had moved on
     * comes back from the next audit under a new finding id. It is shown as
     * changed text, not as a match nobody had looked at.
     */
    private carryChangedText(): void {
        if (this.changedRules.length === 0) return;
        for (const nomination of this.nominations()) {
            if (this.cards.has(nomination.findingId)) continue;
            if (
                this.changedRules.some((rule) =>
                    sameRule(rule, nomination.rule),
                )
            )
                this.card(nomination.findingId).notice = 'text-changed';
        }
        this.changedRules = [];
    }

    /**
     * Tell the host what the guidance determines whenever that result changes,
     * whatever changed it, so it writes the result or takes back what it wrote
     * when nothing is determined any more. An unchanged result is not repeated,
     * and nothing is reported before anything was determined. Nothing is asked
     * of the author.
     */
    private reportCompilation(): void {
        const assessment = this.report?.guideAssessment ?? null;
        const key = proposalKey(assessment);
        if (key === this.reportedCompilation) return;
        this.reportedCompilation = key;
        this.emit<GuideCompilationEventDetail>('ezclassify:guide-compilation', {
            computedRules: this.computedRules(),
            report: assessment?.determinedRequiredWhole ? this.report : null,
        });
    }

    private nominations(): GuideNomination[] {
        return this.report?.guideAssessment?.evaluation?.nominations ?? [];
    }

    /**
     * The matches the author is asked about: those the runtime reports as not
     * covered and not answered, and any answered match the author reopened.
     */
    private outstandingIds(): Set<string> {
        const ids = new Set(
            this.report?.guideAssessment?.evaluation?.unresolvedFindingIds ??
                [],
        );
        for (const nomination of this.nominations())
            if (this.cards.get(nomination.findingId)?.reopened)
                ids.add(nomination.findingId);
        return ids;
    }

    /**
     * Whether a match is listed quietly: the runtime reports the author's
     * marking as already covering it, and the author has not answered that it
     * does not apply or asked to answer again.
     */
    private quiet(nomination: GuideNomination): boolean {
        return (
            nomination.covered &&
            this.decisions.get(nomination.findingId)?.decision !== 'rejected' &&
            this.cards.get(nomination.findingId)?.reopened !== true
        );
    }

    /** The unit a match writes to, in the report that holds the match. */
    private unitOf(
        nomination: GuideNomination,
        report: DocumentAuditReport,
    ): GuideUnitEvaluation | undefined {
        return report.guideAssessment?.evaluation?.units.find(
            (unit) => unit.scopeId === nomination.scopeId,
        );
    }

    /** The scheme's word for the role of the unit a match writes to. */
    private unitNoun(
        nomination: GuideNomination,
        report: DocumentAuditReport,
    ): string {
        return roleNoun(
            report.vocabulary,
            nomination.scopeId === WHOLE_SCOPE ? 'whole' : 'part',
        );
    }

    // ── Rendering ─────────────────────────────────────────────────────────

    protected render(): void {
        if (this._destroyed || !this.rootEl) return;
        // The panel is rebuilt on every change, so focus the author holds is
        // carried over to the same control in the new tree.
        this.pendingFocus ??= this.focusedControl();
        this.renderSummary();
        this.renderList();
        this.renderFooter();
        this.restoreFocus();
    }

    private card(finding: string): CardState {
        let card = this.cards.get(finding);
        if (!card) {
            card = {
                previewing: false,
                previewLoading: false,
                preview: null,
                reopened: false,
                note: this.decisions.get(finding)?.reason ?? '',
                noteOpen: false,
                recording: storedRecording(this.decisions.get(finding)),
                notice: null,
                previewTicket: 0,
            };
            this.cards.set(finding, card);
        }
        return card;
    }

    /** The one line that says where the panel stands. */
    private summaryText(): string {
        if (this.phase === 'not-checked') return t('findings.notChecked');
        if (this.phase === 'checking') return t('findings.checking');
        if (!this.report) return t('findings.noText');
        const standing = standingOf(this.report.guideAssessment);
        if (standing !== 'matches') return t(STANDING_TEXT[standing]);
        const open = this.outstandingIds().size;
        if (open === 0) return t('findings.allAnswered');
        return fill(
            t(
                open === 1
                    ? 'findings.unanswered.one'
                    : 'findings.unanswered.other',
            ),
            { count: String(open) },
        );
    }

    private renderSummary(): void {
        const text = this.summaryText();
        this.summaryEl.textContent = '';
        this.summaryEl.dataset.phase = this.phase;
        const lead = document.createElement('span');
        lead.className = `${ROOT_CLASS}__summary-lead`;
        lead.textContent = text;
        this.summaryEl.appendChild(lead);
        if (this.phase === 'not-checked') {
            const detail = document.createElement('span');
            detail.className = `${ROOT_CLASS}__summary-detail`;
            detail.textContent = this.report
                ? `${t('findings.notCheckedDetail')} ${t('findings.notCurrent')}`
                : t('findings.notCheckedDetail');
            this.summaryEl.appendChild(detail);
            const again = document.createElement('button');
            again.type = 'button';
            again.className = `${ROOT_CLASS}__link`;
            again.dataset.focus = 'check-again';
            again.textContent = t('findings.checkAgain');
            again.addEventListener('click', () => {
                this.pendingFocus = { key: 'check-again', finding: '' };
                void this.refresh();
            });
            this.summaryEl.appendChild(again);
        }
        if (text !== this.lastSummary) {
            this.lastSummary = text;
            announce(this.announcer, text);
        }
    }

    private renderFooter(): void {
        this.footerEl.textContent = '';
        const guides = this.report?.guideAssessment?.guides;
        if (guides && guides.length > 0) {
            const line = document.createElement('p');
            line.className = `${ROOT_CLASS}__guides`;
            const label = document.createElement('span');
            label.className = `${ROOT_CLASS}__guides-label`;
            label.textContent = t('findings.guidesSearched');
            line.appendChild(label);
            line.append(
                guides
                    .map((guide) =>
                        guide.issued
                            ? fill(t('findings.guideIssued'), {
                                  name: guide.name,
                                  issued: guide.issued,
                              })
                            : guide.name,
                    )
                    .join(t('findings.listJoin')),
            );
            this.footerEl.appendChild(line);
        }
        const note = document.createElement('p');
        note.className = `${ROOT_CLASS}__standing-note`;
        note.textContent = t('findings.standingNote');
        this.footerEl.appendChild(note);
    }

    private renderList(): void {
        const held = this.heldNoteCard();
        const wanted: HTMLElement[] = [];
        const covered: GuideNomination[] = [];
        for (const nomination of this.nominations()) {
            if (this.quiet(nomination)) {
                covered.push(nomination);
                continue;
            }
            const fresh = this.renderCard(nomination);
            wanted.push(
                held?.dataset.findingId === nomination.findingId
                    ? (this.patchCard(held, fresh) ?? fresh)
                    : fresh,
            );
        }
        if (covered.length > 0) wanted.push(this.renderCovered(covered));
        const computed = this.computedRules();
        if (computed.length > 0) wanted.push(this.renderCompilation(computed));
        const review = this.reviewItems();
        if (review.length > 0) wanted.push(this.renderReview(review));
        const limits = this.guideLimits();
        if (limits.length > 0) wanted.push(this.renderLimits(limits));
        this.listEl.dataset.stale = String(this.phase === 'not-checked');

        // Reconcile in place instead of clearing the list: removing the element
        // the author types in would end the caret, the selection and any IME
        // composition.
        wanted.forEach((el, index) => {
            const at = this.listEl.children[index];
            if (at !== el) this.listEl.insertBefore(el, at ?? null);
        });
        while (this.listEl.children.length > wanted.length)
            this.listEl.lastElementChild?.remove();
    }

    /**
     * The matches the author's marking already covers: collapsed, never asked
     * and never counted as needing an answer. Each carries one optional action,
     * to cite the guide as a source.
     */
    private renderCovered(covered: readonly GuideNomination[]): HTMLElement {
        const el = document.createElement('details');
        el.className = `${ROOT_CLASS}__covered`;
        el.open = this.coveredOpen;
        el.addEventListener('toggle', () => {
            this.coveredOpen = el.open;
        });
        const summary = document.createElement('summary');
        summary.className = `${ROOT_CLASS}__covered-summary`;
        summary.dataset.focus = 'covered-toggle';
        summary.textContent = fill(
            t(
                covered.length === 1
                    ? 'findings.covered.one'
                    : 'findings.covered.other',
            ),
            { count: String(covered.length) },
        );
        el.appendChild(summary);
        for (const nomination of covered)
            el.appendChild(this.renderCoveredItem(nomination));
        return el;
    }

    private renderCoveredItem(nomination: GuideNomination): HTMLElement {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const decision = this.decisions.get(finding);
        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__card ${ROOT_CLASS}__card--covered`;
        el.dataset.findingId = finding;
        el.dataset.state = 'covered';
        const headingId = `${ROOT_CLASS}-${this.uid}-${domToken(finding)}`;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-labelledby', headingId);

        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.tabIndex = -1;
        heading.dataset.focus = 'heading';
        heading.textContent = this.headingText(nomination, true);
        el.appendChild(heading);

        const text = nomination.description ?? nomination.ruleName;
        const rule = document.createElement('p');
        rule.className = `${ROOT_CLASS}__rule-text`;
        rule.textContent = text;
        el.appendChild(rule);
        const by = document.createElement('p');
        by.className = `${ROOT_CLASS}__covered-by`;
        by.textContent = fill(t('findings.coveredBy'), {
            unit: this.unitNoun(nomination, this.report!),
        });
        el.appendChild(by);

        if (decision) {
            const status = document.createElement('p');
            status.className = `${ROOT_CLASS}__status`;
            status.textContent = t('findings.cited');
            el.appendChild(status);
            el.appendChild(this.renderChange(finding, card));
        } else {
            const row = document.createElement('div');
            row.className = `${ROOT_CLASS}__actions`;
            const cite = document.createElement('button');
            cite.type = 'button';
            cite.className = `${ROOT_CLASS}__button`;
            cite.dataset.focus = 'cite';
            cite.textContent = t('findings.cite');
            if (this.answering !== null)
                cite.setAttribute('aria-disabled', 'true');
            cite.addEventListener('click', () => {
                if (cite.getAttribute('aria-disabled') === 'true') return;
                this.pendingFocus = { key: 'cite', finding };
                void this.submit(nomination, 'accepted');
            });
            row.appendChild(cite);
            el.appendChild(row);
        }
        return el;
    }

    /** The card whose note field has focus, which must not be rebuilt. */
    private heldNoteCard(): HTMLElement | null {
        const active = document.activeElement;
        if (
            !(active instanceof HTMLTextAreaElement) ||
            active.dataset.focus !== 'note' ||
            !this.listEl.contains(active)
        )
            return null;
        return active.closest<HTMLElement>(
            `.${ROOT_CLASS}__card[data-finding-id]`,
        );
    }

    /**
     * Bring a card on screen up to date around its note, which stays where it
     * is. Returns null when the new card holds no note to keep.
     */
    private patchCard(
        held: HTMLElement,
        fresh: HTMLElement,
    ): HTMLElement | null {
        const keep = held.querySelector<HTMLElement>(`.${ROOT_CLASS}__note`);
        const replacement = fresh.querySelector<HTMLElement>(
            `.${ROOT_CLASS}__note`,
        );
        if (!keep || !replacement) return null;
        for (const child of [...held.children])
            if (child !== keep) child.remove();
        for (const child of [...fresh.children])
            if (child !== replacement) held.insertBefore(child, keep);
        held.dataset.state = fresh.dataset.state ?? '';
        if (fresh.dataset.decision)
            held.dataset.decision = fresh.dataset.decision;
        else delete held.dataset.decision;
        return held;
    }

    /**
     * What the confirmed answers determine that the runtime did not propose to
     * write: the whole when it needs review or could not be combined with the
     * marking as written, and each of its surfaces that needs review, with the
     * runtime's reasons.
     */
    private reviewItems(): { label: string; reasons: string[] }[] {
        const assessment = this.report?.guideAssessment;
        const proposed = assessment?.proposedWhole;
        if (!assessment?.determinedRequiredWhole || !proposed) return [];
        const items = proposed.surfaces
            .filter((surface) => !surface.valid)
            .map((surface) => ({
                label: surface.label,
                reasons: surface.errors.map((error) => error.message),
            }));
        if (
            proposed.status === 'needs-review' ||
            proposed.status === 'not-combined'
        )
            items.unshift({
                label: this.wholeLabel(),
                reasons: proposed.errors.map((error) => error.message),
            });
        return items;
    }

    private wholeLabel(): string {
        return fill(t('findings.previewWhole'), {
            whole: roleNoun(this.report!.vocabulary, 'whole'),
        });
    }

    /**
     * What was determined but is not added: the author settles it, and the
     * runtime's reasons are stated as written.
     */
    private renderReview(
        items: readonly { label: string; reasons: string[] }[],
    ): HTMLElement {
        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__review-panel`;
        el.setAttribute('role', 'group');
        const headingId = `${ROOT_CLASS}-${this.uid}-review`;
        el.setAttribute('aria-labelledby', headingId);
        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.textContent = t('findings.reviewHeading');
        el.appendChild(heading);
        for (const item of items) {
            const entry = document.createElement('div');
            entry.className = `${ROOT_CLASS}__review-item`;
            const label = document.createElement('p');
            label.className = `${ROOT_CLASS}__review-label`;
            label.textContent = item.label;
            entry.appendChild(label);
            this.appendReasons(entry, item.reasons);
            el.appendChild(entry);
        }
        return el;
    }

    /** What the audit could not complete for the guides, in the runtime's words. */
    private guideLimits(): string[] {
        return (this.report?.limitations ?? [])
            .filter((limit: AssessmentLimitation) => limit.scope === 'guide')
            .map((limit) => limit.reason);
    }

    /**
     * The limits stated plainly: nothing is filled in for what was not
     * resolved.
     */
    private renderLimits(limits: readonly string[]): HTMLElement {
        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__limits-panel`;
        el.setAttribute('role', 'group');
        const headingId = `${ROOT_CLASS}-${this.uid}-limits`;
        el.setAttribute('aria-labelledby', headingId);
        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.textContent = t('findings.limits');
        const items = document.createElement('ul');
        items.className = `${ROOT_CLASS}__limits`;
        for (const reason of limits) {
            const item = document.createElement('li');
            item.textContent = reason;
            items.appendChild(item);
        }
        el.append(heading, items);
        return el;
    }

    /** The guide a nomination's rule belongs to, as the audit summarized it. */
    private guideOf(rule: RuleReference): GuideSummary | undefined {
        return this.report?.guideAssessment?.guides.find(
            (guide) =>
                guide.id === rule.artifact.id &&
                guide.version === rule.artifact.version,
        );
    }

    /**
     * The card's heading: the guide, the guide's word for a rule, its
     * reference.
     */
    private headingText(nomination: GuideNomination, answered = false): string {
        const guide = this.guideOf(nomination.rule);
        const term = resolveVocabulary(
            guide?.vocabulary,
            guideFindingsDefaults(),
        ).rule.singular;
        return fill(
            t(answered ? 'findings.headingAnswered' : 'findings.heading'),
            {
                guide: guide?.name ?? nomination.rule.artifact.id,
                rule: nomination.reference
                    ? fill(t('findings.ruleRef'), {
                          term,
                          reference: nomination.reference,
                      })
                    : nomination.ruleName,
            },
        );
    }

    private renderCard(nomination: GuideNomination): HTMLElement {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const decision = this.decisions.get(finding);
        const answered = decision !== undefined && !card.reopened;
        const state = card.previewing
            ? 'preview'
            : answered
              ? 'answered'
              : 'question';
        const opts = this.options as GuideFindingsOptions;

        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__card`;
        el.dataset.findingId = finding;
        el.dataset.state = state;
        if (decision) el.dataset.decision = decision.decision;
        const headingId = `${ROOT_CLASS}-${this.uid}-${domToken(finding)}`;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-labelledby', headingId);

        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.tabIndex = -1;
        heading.dataset.focus = 'heading';
        heading.textContent = this.headingText(nomination, answered);
        el.appendChild(heading);

        if (state === 'answered' && decision) {
            el.appendChild(this.renderAnswered(nomination, decision, card));
            return el;
        }

        if (nomination.passage.text) {
            el.appendChild(
                this.block(
                    t('findings.yourText'),
                    this.passageNode(nomination),
                ),
            );
        }
        el.appendChild(
            this.block(
                t('findings.inTheGuide'),
                this.guideTextNode(nomination, opts.showRationale !== false),
            ),
        );

        if (state === 'preview') {
            el.appendChild(this.renderPreviewSlot(nomination, card));
        }
        if (card.notice) {
            const notice = document.createElement('p');
            notice.className = `${ROOT_CLASS}__notice`;
            notice.textContent =
                card.notice === 'not-checked'
                    ? t('findings.previewNotChecked')
                    : t('findings.textChanged');
            el.appendChild(notice);
        }

        if (state === 'question') {
            const question = document.createElement('p');
            question.className = `${ROOT_CLASS}__question`;
            question.textContent = t('findings.question');
            el.appendChild(question);
        }
        el.appendChild(
            this.renderActions(nomination, card, state === 'preview'),
        );
        el.appendChild(this.renderNote(finding, card));
        return el;
    }

    private block(label: string, body: HTMLElement): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__block`;
        const title = document.createElement('div');
        title.className = `${ROOT_CLASS}__label`;
        title.textContent = label;
        wrap.append(title, body);
        return wrap;
    }

    /** The passage with the matched words emphasized, built as text nodes. */
    private passageNode(nomination: GuideNomination): HTMLElement {
        const quote = document.createElement('blockquote');
        quote.className = `${ROOT_CLASS}__passage`;
        const text = nomination.passage.text ?? '';
        let cursor = 0;
        for (const [from, to] of emphasisRanges(
            nomination.passage,
            nomination.evidence,
        )) {
            quote.append(text.slice(cursor, from));
            const mark = document.createElement('mark');
            mark.className = `${ROOT_CLASS}__match`;
            mark.textContent = text.slice(from, to);
            quote.appendChild(mark);
            cursor = to;
        }
        quote.append(text.slice(cursor));
        return quote;
    }

    /** What the guide says about the rule, in the guide's own words. */
    private guideTextNode(
        nomination: GuideNomination,
        showRationale: boolean,
    ): HTMLElement {
        const body = document.createElement('div');
        body.className = `${ROOT_CLASS}__guide-text`;
        const line = (className: string, text: string) => {
            const p = document.createElement('p');
            p.className = `${ROOT_CLASS}__${className}`;
            p.textContent = text;
            body.appendChild(p);
        };
        line('rule-text', nomination.description ?? nomination.ruleName);
        if (nomination.proposedRendered) {
            body.appendChild(this.marksAsLine(nomination.proposedRendered));
        }
        if (nomination.duration)
            line('duration', durationText(nomination.duration));
        if (showRationale && nomination.rationale) {
            line(
                'remarks',
                fill(t('findings.remarks'), { remarks: nomination.rationale }),
            );
        }
        const contact = this.guideOf(nomination.rule)?.contact;
        if (contact) line('contact', fill(t('findings.contact'), { contact }));
        return body;
    }

    /** "The guide marks this: X", with the marking set as a marking. */
    private marksAsLine(rendered: string): HTMLElement {
        const p = document.createElement('p');
        p.className = `${ROOT_CLASS}__marks-as`;
        const [lead, tail = ''] = t('findings.marksAs').split('{rendered}');
        const marking = document.createElement('span');
        marking.className = `${ROOT_CLASS}__marking`;
        setMarkingText(marking, rendered);
        p.append(lead, marking, tail);
        return p;
    }

    private renderActions(
        nomination: GuideNomination,
        card: CardState,
        previewing: boolean,
    ): HTMLElement {
        const finding = nomination.findingId;
        const answering = this.answering !== null;
        const row = document.createElement('div');
        row.className = `${ROOT_CLASS}__actions`;

        const button = (
            label: string,
            focus: string,
            disabled: boolean,
            onActivate: () => void,
        ) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `${ROOT_CLASS}__button`;
            b.dataset.focus = focus;
            b.textContent = label;
            // Not `disabled`: a disabled button drops focus out from under
            // the author while an answer is on the wire.
            if (disabled) b.setAttribute('aria-disabled', 'true');
            b.addEventListener('click', () => {
                if (b.getAttribute('aria-disabled') === 'true') return;
                onActivate();
            });
            row.appendChild(b);
        };

        if (previewing) {
            button(
                t('findings.confirm'),
                'confirm',
                answering || card.previewLoading,
                () => this.confirmPreview(nomination),
            );
            button(t('findings.cancel'), 'cancel', answering, () =>
                this.cancelPreview(finding),
            );
        } else {
            button(t('findings.applies'), 'applies', answering, () =>
                this.openPreview(nomination),
            );
            button(
                t('findings.doesNotApply'),
                'does-not-apply',
                answering,
                () => void this.submit(nomination, 'rejected'),
            );
        }
        return row;
    }

    private renderNote(finding: string, card: CardState): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__note`;
        const panelId = `${ROOT_CLASS}-${this.uid}-note-${domToken(finding)}`;

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = `${ROOT_CLASS}__note-toggle`;
        toggle.dataset.focus = 'note-toggle';
        toggle.setAttribute('aria-expanded', String(card.noteOpen));
        toggle.setAttribute('aria-controls', panelId);
        toggle.textContent = t('findings.addNote');
        toggle.addEventListener('click', () => {
            card.noteOpen = !card.noteOpen;
            this.pendingFocus = {
                key: card.noteOpen ? 'note' : 'note-toggle',
                finding,
            };
            this.render();
        });

        const panel = document.createElement('div');
        panel.id = panelId;
        panel.hidden = !card.noteOpen;
        const label = document.createElement('label');
        label.className = `${ROOT_CLASS}__note-label`;
        label.textContent = t('findings.noteLabel');
        const field = document.createElement('textarea');
        field.className = `${ROOT_CLASS}__note-field`;
        field.dataset.focus = 'note';
        field.maxLength = NOTE_MAX_LENGTH;
        field.rows = 2;
        field.value = card.note;
        field.id = `${panelId}-field`;
        label.htmlFor = field.id;
        field.addEventListener('input', () => {
            card.note = field.value;
        });
        panel.append(label, field);
        wrap.append(toggle, panel);
        return wrap;
    }

    private renderAnswered(
        nomination: GuideNomination,
        decision: GuideFindingDetermination,
        card: CardState,
    ): HTMLElement {
        const finding = nomination.findingId;
        const body = document.createElement('div');
        body.className = `${ROOT_CLASS}__answered`;
        const status = document.createElement('p');
        status.className = `${ROOT_CLASS}__status`;
        status.textContent = t(
            decision.decision === 'accepted'
                ? 'findings.answeredApplies'
                : 'findings.answeredDoesNotApply',
        );
        body.appendChild(status);
        if (decision.reason) {
            const note = document.createElement('p');
            note.className = `${ROOT_CLASS}__answered-note`;
            note.textContent = fill(t('findings.noteShown'), {
                note: decision.reason,
            });
            body.appendChild(note);
        }
        if (card.recording !== null) {
            const record = document.createElement('p');
            record.className = `${ROOT_CLASS}__record`;
            record.dataset.recording = card.recording;
            const lead = document.createElement('span');
            lead.className = `${ROOT_CLASS}__record-lead`;
            lead.textContent = t(RECORDING_LEAD[card.recording]);
            record.appendChild(lead);
            const detail = RECORDING_DETAIL[card.recording];
            if (detail) record.append(` ${t(detail)}`);
            body.appendChild(record);
        }
        if (decision.decision === 'accepted') {
            const outcome = this.outcomeOf(nomination);
            if (outcome && outcome.changes.length > 0) {
                const wrap = document.createElement('div');
                wrap.className = `${ROOT_CLASS}__outcome`;
                wrap.appendChild(this.changesNode(outcome));
                body.appendChild(wrap);
            }
        }
        body.appendChild(this.renderChange(finding, card));
        return body;
    }

    /** The control that reopens an answered match to be answered again. */
    private renderChange(finding: string, card: CardState): HTMLElement {
        const change = document.createElement('button');
        change.type = 'button';
        change.className = `${ROOT_CLASS}__link`;
        change.dataset.focus = 'change';
        change.textContent = t('findings.changeAnswer');
        change.addEventListener('click', () => {
            card.reopened = true;
            this.pendingFocus = { key: 'applies', finding };
            this.render();
        });
        return change;
    }

    // ── Preview ───────────────────────────────────────────────────────────

    private renderPreviewSlot(
        nomination: GuideNomination,
        card: CardState,
    ): HTMLElement {
        const slot = document.createElement('div');
        slot.className = `${ROOT_CLASS}__preview`;
        if (card.previewLoading || !card.preview) {
            slot.setAttribute('aria-busy', 'true');
            slot.textContent = t('findings.previewChecking');
            return slot;
        }
        slot.appendChild(
            this.previewNode(
                this.previewOf(nomination, card.preview.report),
                t('findings.previewHeading'),
            ),
        );
        return slot;
    }

    /**
     * What accepting `nomination` would write, as the audit with the finding
     * accepted proposes it: for the unit the match writes to and for the whole,
     * the minimum the guidance requires and the runtime's proposal, then the
     * other surfaces and the basis the proposal carries.
     */
    private previewOf(
        nomination: GuideNomination,
        accepted: DocumentAuditReport,
    ): PreviewModel {
        const model = this.modelOf(accepted, nomination);
        // A limit the panel already states for the current audit is not
        // repeated inside the preview.
        const stated = new Set(this.guideLimits());
        model.limits = model.limits.filter((reason) => !stated.has(reason));
        return model;
    }

    /**
     * What an answer wrote, shown on its card once given: the same rows the
     * preview showed, for the one marking the answer writes to, from the audit
     * the answer led to.
     */
    private outcomeOf(nomination: GuideNomination): PreviewModel | null {
        const report = this.report;
        if (!report?.guideAssessment?.determinedRequiredWhole) return null;
        const model = this.modelOf(report, nomination);
        model.surfaces = [];
        model.basis = [];
        model.limits = [];
        return model;
    }

    /**
     * The rows, surfaces, basis and limits an audit carries for a match. The
     * rows are the unit the match writes to (when it is not the whole) and the
     * whole. Nothing here compares or combines markings: every text is a field
     * of the audit.
     */
    private modelOf(
        audit: DocumentAuditReport,
        nomination: GuideNomination,
    ): PreviewModel {
        const assessment = audit.guideAssessment ?? null;
        const determined = assessment?.determinedRequiredWhole ?? null;
        const proposedWhole = assessment?.proposedWhole ?? null;
        const model: PreviewModel = {
            changes: [],
            surfaces: [],
            basis: [],
            limits: audit.limitations
                .filter(
                    (limit: AssessmentLimitation) => limit.scope === 'guide',
                )
                .map((limit) => limit.reason),
        };
        // A message already on the card is stated once, wherever it comes
        // first: the runtime reports the same constraint on the whole and on
        // each surface it reaches.
        const stated = new Set<string>();
        const unstated = (errors: RenderedSurface['errors']): string[] =>
            errors
                .filter((error) => {
                    const key = `${error.constraintId}\u0000${error.message}`;
                    if (stated.has(key)) return false;
                    stated.add(key);
                    return true;
                })
                .map((error) => error.message);
        const view = (proposal: ProposedMarking | null) =>
            proposal
                ? {
                      status: proposal.status,
                      rendered: proposal.rendered,
                      messages: unstated(proposal.errors),
                  }
                : undefined;
        const absent = (noun: string): string => {
            const standing = standingOf(assessment);
            return standing === 'matches' || standing === 'no-findings'
                ? fill(t('findings.noProposal'), { unit: noun })
                : t(STANDING_TEXT[standing]);
        };

        const unit =
            nomination.scopeId === WHOLE_SCOPE
                ? undefined
                : this.unitOf(nomination, audit);
        if (nomination.scopeId !== WHOLE_SCOPE) {
            const part = roleNoun(audit.vocabulary, 'part');
            model.changes.push({
                label: fill(t('findings.previewPart'), { part }),
                required: unit?.determined?.rendered,
                nothing: fill(t('findings.requiresNothingPart'), { part }),
                proposal: view(unit?.proposed ?? null),
                absent: absent(part),
            });
        }
        if (nomination.scopeId === WHOLE_SCOPE || determined || proposedWhole) {
            const whole = roleNoun(audit.vocabulary, 'whole');
            model.changes.push({
                label: fill(t('findings.previewWhole'), { whole }),
                required: determined?.rendered,
                nothing: fill(t('findings.requiresNothingWhole'), { whole }),
                proposal: view(proposedWhole),
                absent: absent(whole),
            });
        }
        // The surfaces the whole's proposal writes. One that stands states
        // the citations it carries (`statedOn`), so the basis lists only the
        // citations no standing surface states.
        const surfaces = proposedWhole?.surfaces ?? determined?.surfaces ?? [];
        model.surfaces = surfaces.map((surface: RenderedSurface) => ({
            label: surface.label,
            rendered: surface.rendered,
            review: !surface.valid,
            problems: surface.valid ? [] : unstated(surface.errors),
        }));
        const standing = new Set(
            surfaces.filter((s) => s.valid).map((s) => s.scopeId),
        );
        model.basis = (determined?.basis ?? [])
            .filter((basis) => !basis.statedOn.some((id) => standing.has(id)))
            .map((basis) => basis.citation);
        return model;
    }

    private previewNode(model: PreviewModel, heading: string): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__preview-body`;
        const title = document.createElement('p');
        title.className = `${ROOT_CLASS}__preview-heading`;
        title.textContent = heading;
        wrap.appendChild(title);
        wrap.appendChild(this.changesNode(model));
        return wrap;
    }

    /** The rows of a model as a description list. */
    private changesNode(model: PreviewModel): HTMLElement {
        const list = document.createElement('dl');
        list.className = `${ROOT_CLASS}__changes`;
        const row = (label: string): HTMLElement => {
            const entry = document.createElement('div');
            entry.className = `${ROOT_CLASS}__change`;
            const term = document.createElement('dt');
            term.textContent = label;
            const detail = document.createElement('dd');
            entry.append(term, detail);
            list.appendChild(entry);
            return detail;
        };
        const marking = (text: string, className: string) => {
            const span = document.createElement('span');
            span.className = `${ROOT_CLASS}__marking ${ROOT_CLASS}__marking--${className}`;
            setMarkingText(span, text);
            return span;
        };

        for (const change of model.changes) {
            const detail = row(change.label);
            if (change.required !== undefined) {
                const line = document.createElement('div');
                line.className = `${ROOT_CLASS}__requires`;
                if (change.required === '') {
                    line.append(change.nothing ?? '');
                } else {
                    line.append(
                        `${t('findings.requiresAtLeast')} `,
                        marking(change.required, 'required'),
                    );
                }
                detail.appendChild(line);
            }
            this.appendProposal(detail, change, marking);
        }
        for (const surface of model.surfaces) {
            if (surface.review) continue;
            const detail = row(
                fill(t('findings.added'), { label: surface.label }),
            );
            detail.appendChild(marking(surface.rendered, 'surface'));
        }
        for (const surface of model.surfaces) {
            if (!surface.review) continue;
            const detail = row(
                fill(t('findings.review'), { label: surface.label }),
            );
            detail.parentElement?.classList.add(
                `${ROOT_CLASS}__change--review`,
            );
            this.appendReasons(detail, surface.problems);
        }
        if (model.basis.length > 0) {
            const detail = row(t('findings.basis'));
            const items = document.createElement('ul');
            items.className = `${ROOT_CLASS}__basis`;
            for (const citation of model.basis) {
                const item = document.createElement('li');
                item.textContent = citation;
                items.appendChild(item);
            }
            detail.appendChild(items);
        }
        if (model.limits.length > 0) {
            const detail = row(t('findings.limits'));
            const items = document.createElement('ul');
            items.className = `${ROOT_CLASS}__limits`;
            for (const reason of model.limits) {
                const item = document.createElement('li');
                item.textContent = reason;
                items.appendChild(item);
            }
            detail.appendChild(items);
        }
        return list;
    }

    /**
     * Say what the runtime proposes for one marking, by its status: what will
     * be written, that nothing changes, or why nothing is written.
     */
    private appendProposal(
        detail: HTMLElement,
        change: PreviewRequirement,
        marking: (text: string, className: string) => HTMLElement,
    ): void {
        const line = document.createElement('div');
        line.className = `${ROOT_CLASS}__proposal`;
        const proposal = change.proposal;
        if (!proposal) {
            line.dataset.status = 'absent';
            line.textContent = change.absent ?? '';
            detail.appendChild(line);
            return;
        }
        line.dataset.status = proposal.status;
        switch (proposal.status) {
            case 'raised':
                line.append(
                    `${t('findings.becomes')} `,
                    marking(proposal.rendered, 'proposed'),
                );
                break;
            case 'unchanged':
                line.textContent = t('findings.alreadyCovers');
                break;
            case 'needs-review':
                detail.parentElement?.classList.add(
                    `${ROOT_CLASS}__change--review`,
                );
                this.appendCheckReport(
                    line,
                    t('findings.proposalReview'),
                    proposal.messages,
                );
                break;
            case 'not-combined':
                detail.parentElement?.classList.add(
                    `${ROOT_CLASS}__change--review`,
                );
                line.textContent = t('findings.notCombined');
                break;
        }
        detail.appendChild(line);
    }

    /**
     * Say that a result is not added and that the author sets it. The runtime's
     * reasons are engine diagnostics: they sit in a collapsed disclosure,
     * stated as written. Nothing of the result itself is shown, so it cannot be
     * read as written.
     */
    private appendReasons(parent: HTMLElement, reasons: string[]): void {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__reasons`;
        const lead = document.createElement('span');
        lead.textContent = t('findings.notAdded');
        wrap.appendChild(lead);
        this.appendReport(wrap, t('findings.setYourself'), reasons);
        parent.appendChild(wrap);
    }

    /**
     * Say plainly that the check found something the author settles. The
     * runtime's messages follow in a collapsed disclosure, as written.
     */
    private appendCheckReport(
        parent: HTMLElement,
        sentence: string,
        messages: string[],
    ): void {
        const wrap = document.createElement('div');
        wrap.className = `${ROOT_CLASS}__reasons`;
        this.appendReport(wrap, sentence, messages);
        parent.appendChild(wrap);
    }

    private appendReport(
        wrap: HTMLElement,
        sentence: string,
        messages: string[],
    ): void {
        const guidance = document.createElement('span');
        guidance.className = `${ROOT_CLASS}__reasons-guidance`;
        guidance.textContent = sentence;
        wrap.appendChild(guidance);
        if (messages.length === 0) return;
        const reported = document.createElement('details');
        reported.className = `${ROOT_CLASS}__reported`;
        const summary = document.createElement('summary');
        summary.textContent = t('findings.checkReported');
        const items = document.createElement('ul');
        for (const message of messages) {
            const item = document.createElement('li');
            item.textContent = message;
            items.appendChild(item);
        }
        reported.append(summary, items);
        wrap.appendChild(reported);
    }

    private openPreview(nomination: GuideNomination): void {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const text = this.readText();
        const token = ++this.previewToken;
        card.previewing = true;
        card.previewLoading = true;
        card.preview = null;
        card.notice = null;
        card.previewTicket = token;
        this.render();
        void (async () => {
            const accepted = this.determination(finding, 'accepted', card);
            try {
                const answer = await bounded(() =>
                    this.context!.audit(
                        this.auditInput(text, this.decisionsWith(accepted)),
                    ),
                );
                if (card.previewTicket !== token || this._destroyed) return;
                card.previewLoading = false;
                card.preview = { report: answer.result, text };
                this.pendingFocus = { key: 'confirm', finding };
            } catch (error) {
                if (card.previewTicket !== token || this._destroyed) return;
                console.error(
                    '[GuideFindings] the preview was not answered:',
                    error,
                );
                card.previewing = false;
                card.previewLoading = false;
                card.notice = 'not-checked';
                this.pendingFocus = { key: 'applies', finding };
                announce(this.announcer, t('findings.previewNotChecked'));
            }
            this.render();
        })();
    }

    private cancelPreview(finding: string): void {
        const card = this.card(finding);
        card.previewing = false;
        card.previewLoading = false;
        card.preview = null;
        card.previewTicket = ++this.previewToken;
        this.pendingFocus = { key: 'applies', finding };
        this.render();
    }

    private confirmPreview(nomination: GuideNomination): void {
        const finding = nomination.findingId;
        const card = this.card(finding);
        if (!card.preview) return;
        if (this.readText() !== card.preview.text) {
            card.previewing = false;
            card.preview = null;
            card.notice = 'text-changed';
            this.pendingFocus = { key: 'applies', finding };
            this.render();
            void this.refresh();
            return;
        }
        void this.submit(nomination, 'accepted', card.preview);
    }

    // ── Answering ─────────────────────────────────────────────────────────

    private determination(
        finding: string,
        decision: 'accepted' | 'rejected',
        card: CardState,
    ): GuideFindingDetermination {
        const note = card.note.trim();
        return {
            findingId: finding,
            decision,
            ...(note !== '' ? { reason: note } : {}),
        };
    }

    /**
     * Give an answer to the runtime to record, and keep it whether or not the
     * runtime answers: the author's answer is never lost to an outage. The
     * decision event fires once the audit the answer leads to is in hand.
     */
    private async submit(
        nomination: GuideNomination,
        decision: 'accepted' | 'rejected',
        preview?: { report: DocumentAuditReport; text: string },
    ): Promise<GuideAnswerResult> {
        const finding = nomination.findingId;
        const card = this.card(finding);
        const determination = this.determination(finding, decision, card);
        const text = preview?.text ?? this.readText();
        const token = ++this.answerToken;
        this.answering = finding;
        this.render();

        let recording: NonNullable<CardState['recording']> = 'not-confirmed';
        let record: GuideDecisionRecord | undefined;
        let report: DocumentAuditReport | null = preview?.report ?? null;
        if (typeof this.context?.decide !== 'function') {
            // The request never left, so the runtime certainly kept nothing.
            recording = 'not-recorded';
        } else {
            try {
                const input: DocumentDecisionInput = {
                    ...this.auditInput(text, this.decisionsWith(determination)),
                    actor: this.markup.actor,
                    guideDeterminations: {
                        findings: [...this.decisions.values()]
                            .filter((d) => d.findingId !== finding)
                            .map(determinationOf),
                        manualSelections: [],
                    },
                    determination,
                };
                const answer = await bounded(() => this.context!.decide(input));
                if (token !== this.answerToken || this._destroyed)
                    return 'unavailable';
                recording =
                    answer.result.recorded === true
                        ? 'recorded'
                        : 'not-recorded';
                record = answer.result.record;
                report = answer.result.report;
            } catch (error) {
                if (token !== this.answerToken || this._destroyed)
                    return 'unavailable';
                console.error(
                    '[GuideFindings] the answer was not recorded:',
                    error,
                );
                const refusal = refusalOf(error);
                if (refusal.detail === 'unknown-finding') {
                    this.reopenAsChanged(nomination, card);
                    return 'unknown-finding';
                }
                // A refusal is an answer: the runtime kept nothing. Anything
                // else leaves it unknown.
                if (refusal.refused) recording = 'not-recorded';
            }
        }

        this.answering = null;
        this.decisions.set(finding, {
            ...determination,
            recorded:
                recording === 'recorded'
                    ? true
                    : recording === 'not-recorded'
                      ? false
                      : null,
        });
        card.previewing = false;
        card.previewLoading = false;
        card.preview = null;
        card.reopened = false;
        card.notice = null;
        card.recording = recording;

        if (report && this.readText() === text) {
            this.adopt(report);
        } else {
            void this.refresh();
        }
        this.pendingFocus = { key: 'heading', finding };
        this.render();

        announce(
            this.announcer,
            fill(t('findings.announceDecided'), {
                heading: this.headingText(nomination, true),
                answer: t(
                    decision === 'accepted'
                        ? 'findings.answeredApplies'
                        : 'findings.answeredDoesNotApply',
                ),
            }) +
                (recording === 'recorded'
                    ? ''
                    : ` ${t(RECORDING_LEAD[recording])}`),
        );

        this.emitDecisions();
        // A result computed for text the author has since edited is not the
        // document's result.
        if (report && this.readText() !== text) report = null;
        const assessment = report?.guideAssessment ?? null;
        this.emit<GuideDecisionEventDetail>('ezclassify:guide-decision', {
            determination,
            recorded:
                recording === 'recorded'
                    ? true
                    : recording === 'not-recorded'
                      ? false
                      : null,
            ...(record ? { record } : {}),
            scopeId: nomination.scopeId,
            proposal:
                assessment?.evaluation?.units.find(
                    (unit) => unit.scopeId === nomination.scopeId,
                )?.proposed ?? null,
            proposedWhole: assessment?.proposedWhole ?? null,
            report,
        });
        return 'done';
    }

    /**
     * Give the answer for a match from outside the panel, such as a host's own
     * control beside the text the match was found in. It takes the same path as
     * the card's buttons: the runtime records it, the panel shows it, and
     * `ezclassify:guide-decision`, `ezclassify:guide-decisions` and
     * `ezclassify:guide-compilation` report it. The answer is final here; the
     * preview and Confirm are the card's own way of showing the author what an
     * answer writes, and a host that answers shows that itself.
     *
     * Never throws and waits at most as long as any other request to the
     * runtime: the result says what happened.
     *
     * A host reaches it through `EzClassifyUI.answerFinding`.
     *
     * @param findingId - The finding to answer, from the audit the panel shows
     * @param decision - `accepted` when the rule applies, `rejected` when not
     * @param note - Why, kept with the answer (at most 1000 characters)
     * @returns See {@link GuideAnswerResult}
     */
    async answer(
        findingId: string,
        decision: 'accepted' | 'rejected',
        note?: string,
    ): Promise<GuideAnswerResult> {
        if (this._destroyed || !this.rootEl || !this.report)
            return 'unavailable';
        if (decision !== 'accepted' && decision !== 'rejected')
            return 'refused';
        const reason = note?.trim() ?? '';
        if (reason.length > NOTE_MAX_LENGTH) return 'refused';
        const nomination = this.nominations().find(
            (n) => n.findingId === findingId,
        );
        if (!nomination) return 'unknown-finding';
        if (this.answering !== null) return 'busy';
        if (note !== undefined) this.card(findingId).note = reason;
        return this.submit(nomination, decision);
    }

    /**
     * The runtime holds no such finding: the passage changed between the audit
     * and the answer. Nothing is stored. The match is asked again from a fresh
     * audit, as changed text.
     */
    private reopenAsChanged(
        nomination: GuideNomination,
        card: CardState,
    ): void {
        const finding = nomination.findingId;
        this.answering = null;
        card.previewing = false;
        card.previewLoading = false;
        card.preview = null;
        card.notice = 'text-changed';
        this.changedRules.push(nomination.rule);
        this.pendingFocus = { key: 'applies', finding };
        this.render();
        announce(this.announcer, t('findings.textChanged'));
        void this.refresh();
    }

    private emitDecisions(): void {
        this.emit<GuideDecisionsEventDetail>('ezclassify:guide-decisions', {
            decisions: this.getDecisions(),
            stored: this.getStoredDecisions(),
        });
    }

    private emit<T>(name: string, detail: T): void {
        this.container.dispatchEvent(
            new CustomEvent<T>(name, { bubbles: true, composed: true, detail }),
        );
    }

    // ── Compilation ───────────────────────────────────────────────────────

    /** The computed rules the confirmed answers activated. */
    private computedRules(): GuideComputedRule[] {
        return (
            this.report?.guideAssessment?.determinedRequiredWhole
                ?.computedRules ?? []
        );
    }

    /**
     * The display words of a rule the report only references: its reference, or
     * its name. Nominations carry them; for a computed rule, which no
     * nomination names, the guide's own view of its rules does.
     */
    private ruleWords(ref: RuleReference): {
        label: string;
        text?: string;
        outcome?: string;
    } {
        const nominated = this.nominations().find((n) => sameRule(n.rule, ref));
        const guideView = this.ruleViews?.find((v) => v.id === ref.artifact.id);
        const view = this.viewOf(ref);
        const reference = nominated?.reference ?? view?.reference;
        const term = resolveVocabulary(
            this.guideOf(ref)?.vocabulary ?? guideView?.vocabulary,
            guideFindingsDefaults(),
        ).rule.singular;
        return {
            label: reference
                ? fill(t('findings.ruleRef'), { term, reference })
                : (nominated?.ruleName ?? view?.name ?? ref.ruleId),
            text: nominated?.description ?? view?.description,
            outcome:
                nominated?.proposedRendered ?? (view?.outcomeText || undefined),
        };
    }

    /** The guide's own view of a rule, once the guides have been asked. */
    private viewOf(ref: RuleReference) {
        const guideView = this.ruleViews?.find((v) => v.id === ref.artifact.id);
        return guideView
            ? [
                  ...guideView.categories.flatMap((c) => c.items),
                  ...guideView.uncategorized,
              ].find((r) => r.id === ref.ruleId)
            : undefined;
    }

    /** The reference a rule carries in its guide, when it has one. */
    private referenceOf(ref: RuleReference): string | undefined {
        return (
            this.nominations().find((n) => sameRule(n.rule, ref))?.reference ??
            this.viewOf(ref)?.reference
        );
    }

    /** Ask the guides for their rules once, so a computed rule can be named. */
    private loadRuleViews(): void {
        if (this.ruleViewsRequested) return;
        const guide = this.context?.guide;
        if (!guide || typeof guide.buildGuideViews !== 'function') return;
        this.ruleViewsRequested = true;
        void bounded(() => guide.buildGuideViews()).then(
            (views) => {
                if (this._destroyed) return;
                this.ruleViews = views;
                this.render();
            },
            (error: unknown) =>
                console.error(
                    '[GuideFindings] the rules could not be named:',
                    error,
                ),
        );
    }

    /**
     * Computed rules are applied for the author: the card says why, quotes the
     * rule and shows what it adds. It holds no controls.
     */
    private renderCompilation(computed: GuideComputedRule[]): HTMLElement {
        this.loadRuleViews();
        const el = document.createElement('section');
        el.className = `${ROOT_CLASS}__card ${ROOT_CLASS}__card--compilation`;
        el.dataset.state = 'applied';
        el.setAttribute('role', 'group');
        const headingId = `${ROOT_CLASS}-${this.uid}-compilation`;
        el.setAttribute('aria-labelledby', headingId);

        const heading = document.createElement('h3');
        heading.id = headingId;
        heading.className = `${ROOT_CLASS}__heading`;
        heading.textContent = computed
            .map((entry) =>
                fill(t('findings.compilation'), {
                    confirmed: joinWords(
                        entry.activatedBy.map(
                            (rule) => this.ruleWords(rule).label,
                        ),
                    ),
                    applying: this.ruleWords(entry.rule).label,
                }),
            )
            .join(' ');
        el.appendChild(heading);

        const added = document.createElement('div');
        added.className = `${ROOT_CLASS}__added`;
        const label = document.createElement('div');
        label.className = `${ROOT_CLASS}__label`;
        const determined =
            this.report?.guideAssessment?.determinedRequiredWhole;
        label.textContent = t(
            determined?.rendered === ''
                ? 'findings.appliedHeadingNoMarking'
                : 'findings.appliedHeading',
        );
        added.appendChild(label);
        const basis = determined?.basis;
        for (const entry of computed) {
            const words = this.ruleWords(entry.rule);
            if (words.text) {
                const line = document.createElement('p');
                line.className = `${ROOT_CLASS}__rule-text`;
                line.textContent = words.text;
                added.appendChild(line);
            }
            if (words.outcome)
                added.appendChild(this.marksAsLine(words.outcome));
            const citations = (basis ?? [])
                .filter((item) => sameRule(item.rule, entry.rule))
                .map((item) => item.citation);
            if (citations.length > 0) {
                const line = document.createElement('p');
                line.className = `${ROOT_CLASS}__basis-line`;
                line.textContent = fill(t('findings.basisLine'), {
                    citations: citations.join(t('findings.listJoin')),
                });
                added.appendChild(line);
            }
        }
        el.appendChild(added);

        const status = document.createElement('p');
        status.className = `${ROOT_CLASS}__status`;
        status.textContent = t('findings.compilationApplied');
        el.appendChild(status);
        return el;
    }

    // ── Focus ─────────────────────────────────────────────────────────────

    /** The control inside the panel that has focus, by card and role. */
    private focusedControl(): { key: string; finding: string } | null {
        const active = document.activeElement;
        if (
            !(active instanceof HTMLElement) ||
            !(this.listEl.contains(active) || this.summaryEl.contains(active))
        )
            return null;
        const key = active.dataset.focus;
        if (!key) return null;
        const card = active.closest<HTMLElement>(`.${ROOT_CLASS}__card`);
        return { key, finding: card?.dataset.findingId ?? '' };
    }

    /**
     * Put focus where the author's last action leads, once the panel is
     * redrawn.
     */
    private restoreFocus(): void {
        const target = this.pendingFocus;
        if (!target) return;
        this.pendingFocus = null;
        if (target.finding === '') {
            (
                this.summaryEl.querySelector<HTMLElement>(
                    `[data-focus="${target.key}"]`,
                ) ??
                this.listEl.querySelector<HTMLElement>(
                    `[data-focus="${target.key}"]:not(.${ROOT_CLASS}__card *)`,
                )
            )?.focus();
            return;
        }
        const scope = [
            ...this.listEl.querySelectorAll<HTMLElement>(
                `.${ROOT_CLASS}__card[data-finding-id]`,
            ),
        ].find((card) => card.dataset.findingId === target.finding);
        const el = scope?.querySelector<HTMLElement>(
            `[data-focus="${target.key}"]`,
        );
        el?.focus();
    }
}
