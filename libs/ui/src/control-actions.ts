/**
 * What a marking control reports when a host asks it to act from outside: open
 * or close its helper, or take focus (see `EzClassifyUI.openHelper`,
 * `closeHelper` and `focusControl`).
 *
 * - `done`: the control did it, or was already there.
 * - `not-mounted`: the element is not a control this runtime has mounted.
 * - `disabled`: the control is disabled, so it takes no action.
 * - `unavailable`: the control is mounted but cannot do it now, such as a control
 *   still loading its Context or one that offers no helper.
 */
export type ControlActionResult =
    'done' | 'not-mounted' | 'disabled' | 'unavailable';
