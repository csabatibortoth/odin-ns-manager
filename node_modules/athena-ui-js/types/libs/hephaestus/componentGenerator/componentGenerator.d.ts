/**
 * Generates a link. External links open in a new tab and get `rel="noopener noreferrer"`.
 * With `onclick` and no `href` it behaves as an in-page action.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.text
 * @param {string} [options.href]
 * @param {boolean} [options.external]
 * @param {(event: Event) => void} [options.onclick]
 * @returns {HTMLAnchorElement}
 */
export function generateLink(options?: {
    parent?: string | Element;
    text: string;
    href?: string;
    external?: boolean;
    onclick?: (event: Event) => void;
}): HTMLAnchorElement;
/**
 * Generates a section with an optional heading. Returns the section, fill it through `content`
 * or append to it.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} [options.title]
 * @param {number} [options.level=2] heading level 1..6
 * @param {string|Node|Array|Function} [options.content]
 * @returns {HTMLElement}
 */
export function generateSection(options?: {
    parent?: string | Element;
    title?: string;
    level?: number;
    content?: string | Node | any[] | Function;
}): HTMLElement;
/**
 * Generates a card.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} [options.title]
 * @param {string} [options.image] image URL shown on top
 * @param {string} [options.imageAlt]
 * @param {string|Node|Array|Function} [options.content]
 * @param {string|Node|Array|Function} [options.footer]
 * @returns {{element: HTMLElement, body: HTMLElement}} append to `body` to add more content
 */
export function generateCard(options?: {
    parent?: string | Element;
    title?: string;
    image?: string;
    imageAlt?: string;
    content?: string | Node | any[] | Function;
    footer?: string | Node | any[] | Function;
}): {
    element: HTMLElement;
    body: HTMLElement;
};
/**
 * Generates a small label.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.text
 * @param {"neutral"|"info"|"success"|"warning"|"error"} [options.variant="neutral"] the meaning (status colours)
 * @param {1|2|3|4|5|6|7|8} [options.tone] one of eight colour pairs (`--athena-tone-N`, 4.5:1 in light and dark) for words the application names itself
 *        (a status, a priority, a kind). The colour is not the meaning: the text says it. Replaces `variant`; any other value is ignored.
 * @param {boolean} [options.pill]
 * @returns {HTMLElement}
 */
export function generateBadge(options?: {
    parent?: string | Element;
    text: string;
    variant?: "neutral" | "info" | "success" | "warning" | "error";
    tone?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
    pill?: boolean;
}): HTMLElement;
export function initialsOf(name?: string): string;
/**
 * Generates an avatar: the image, or the initials of the name when there is no (working) image.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} [options.name]
 * @param {string} [options.src]
 * @param {"small"|"large"} [options.size]
 * @returns {HTMLElement}
 */
export function generateAvatar(options?: {
    parent?: string | Element;
    name?: string;
    src?: string;
    size?: "small" | "large";
}): HTMLElement;
/**
 * Generates a KPI tile: a label, a big value and an optional change.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.label
 * @param {string|number} options.value
 * @param {number} [options.delta] change in percent, shown with an arrow
 * @param {boolean} [options.invertDelta] a falling value is good news (costs, errors)
 * @param {"ok"|"warn"|"bad"} [options.tone] colours the tile (the class is-ok / is-warn / is-bad) and adds the word to the screen reader text
 * @param {string} [options.note] small text under the value ("of 120 hosts", "updated 2 min ago")
 * @param {string} [options.href] the tile is a link (an `<a>`; a keyboard user tabs to it, it has a focus ring and a hover)
 * @param {(event: Event) => void} [options.onclick] the tile is an in-page action (a link without an address) or, with `href`, also runs this
 * @returns {{element: HTMLElement, setValue: Function, setNote: Function, setTone: Function}}
 */
export function generateStat(options?: {
    parent?: string | Element;
    label: string;
    value: string | number;
    delta?: number;
    invertDelta?: boolean;
    tone?: "ok" | "warn" | "bad";
    note?: string;
    href?: string;
    onclick?: (event: Event) => void;
}): {
    element: HTMLElement;
    setValue: Function;
    setNote: Function;
    setTone: Function;
};
/**
 * Generates a responsive grid. The columns collapse to one on small screens.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {number} [options.columns=3]
 * @param {string} [options.gap] any CSS length
 * @returns {HTMLElement} append the cells to it
 */
export function generateGrid(options?: {
    parent?: string | Element;
    columns?: number;
    gap?: string;
}): HTMLElement;
/**
 * Adds a tooltip to an element. It shows on hover and on keyboard focus, and Esc hides it.
 * It is a native popover (`popover="manual"`), so it is drawn above everything and never cut off by a parent with `overflow: hidden`. A touch
 * does not show it (a tap would hide the thing it describes). Browsers without the popover API show it with CSS, as before.
 *
 * @param {Element|string} target element or id
 * @param {string} text
 */
export function generateTooltip(target: Element | string, text: string): HTMLElement;
/**
 * Generates a chip: a small pill with a text and optionally a count and a remove button. With `pressed` it is a toggle (a filter that is on or off),
 * with `onclick` a button, otherwise plain text.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.text
 * @param {number|string} [options.count] a number after the text (how many)
 * @param {1|2|3|4|5|6|7|8} [options.tone] colour pair like the badge tones (the meaning stays in the text)
 * @param {boolean} [options.pressed] makes the chip a toggle button (`aria-pressed`); a click flips it
 * @param {(event: Event, pressed: boolean) => void} [options.onclick] a click (for a toggle: after it flipped)
 * @param {(event: Event) => void} [options.onRemove] shows a remove button (at least 44 px to hit on touch) that calls this
 * @param {string} [options.removeLabel] accessible name of the remove button (default: "Remove <text>")
 * @returns {{element: HTMLElement, setPressed: Function, setCount: Function, setText: Function}}
 */
export function generateChip(options?: {
    parent?: string | Element;
    text: string;
    count?: number | string;
    tone?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
    pressed?: boolean;
    onclick?: (event: Event, pressed: boolean) => void;
    onRemove?: (event: Event) => void;
    removeLabel?: string;
}): {
    element: HTMLElement;
    setPressed: Function;
    setCount: Function;
    setText: Function;
};
/**
 * Generates a toolbar: a row of fields, filters and buttons that wraps on a narrow screen. `content` stands at the start, `actions` at the end.
 * It is a labelled group, so a screen reader announces what the row is for.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} [options.label] accessible name of the group ("Filters")
 * @param {Node|string|Array|Function} [options.content] fields and filters (start)
 * @param {Node|string|Array|Function} [options.actions] buttons (end)
 * @returns {{element: HTMLElement, start: HTMLElement, end: HTMLElement}}
 */
export function generateToolbar(options?: {
    parent?: string | Element;
    label?: string;
    content?: Node | string | any[] | Function;
    actions?: Node | string | any[] | Function;
}): {
    element: HTMLElement;
    start: HTMLElement;
    end: HTMLElement;
};
/**
 * Generates two panels side by side (a list and the detail of what is selected in it) that stack, the list first, when the split is narrower
 * than `stackAt`. The detail is a live region: a screen reader hears when it changes.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {Node|string|Array|Function} [options.list]
 * @param {Node|string|Array|Function} [options.detail]
 * @param {string} [options.listLabel] accessible name of the list panel
 * @param {string} [options.detailLabel] accessible name of the detail panel
 * @param {[number, number]} [options.ratio=[1, 1.3]] the widths of the two panels
 * @param {number} [options.stackAt=720] the width in px below which the panels stack (it follows the width of the split, not of the window)
 * @returns {{element: HTMLElement, list: HTMLElement, detail: HTMLElement, setDetail: Function}}
 */
export function generateSplit(options?: {
    parent?: string | Element;
    list?: Node | string | any[] | Function;
    detail?: Node | string | any[] | Function;
    listLabel?: string;
    detailLabel?: string;
    ratio?: [number, number];
    stackAt?: number;
}): {
    element: HTMLElement;
    list: HTMLElement;
    detail: HTMLElement;
    setDetail: Function;
};
/**
 * Generates a button that copies a text to the clipboard (and says so in a toast, see `copyToClipboard`).
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} [options.text] the text to copy
 * @param {() => string} [options.getText] asks for the text when the button is pressed (wins over `text`)
 * @param {string} [options.label] text of the button (default: the translated "Copy")
 * @param {string} [options.ariaLabel] accessible name when the visible text is not enough ("Copy the key")
 * @param {string} [options.message] text of the toast
 * @param {(copied: boolean) => void} [options.onCopy] called with the result
 * @returns {{element: HTMLButtonElement}}
 */
export function generateCopyButton(options?: {
    parent?: string | Element;
    text?: string;
    getText?: () => string;
    label?: string;
    ariaLabel?: string;
    message?: string;
    onCopy?: (copied: boolean) => void;
}): {
    element: HTMLButtonElement;
};
/**
 * Generates a row for a value that is shown to be copied: a key, a token, an address. The value is a text in a box that selects with one click,
 * with a copy button; `masked` hides it until a person presses Show.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.label what it is ("API key")
 * @param {string} options.value
 * @param {boolean} [options.masked=false] shows 12 dots (not the length) until the person asks to see it (the copy button copies the real value)
 * @returns {{element: HTMLElement, setValue: Function}}
 */
export function generateSecretRow(options?: {
    parent?: string | Element;
    label: string;
    value: string;
    masked?: boolean;
}): {
    element: HTMLElement;
    setValue: Function;
};
/**
 * The top of a page: breadcrumbs, the title (a heading), a description and the actions of the page.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.title
 * @param {string} [options.description]
 * @param {{label: string, href?: string, onclick?: Function}[]} [options.breadcrumbs] see generateBreadcrumbs
 * @param {(Node|string)[]|Node} [options.actions] buttons, shown at the end of the header
 * @param {1|2|3} [options.level=1] heading level
 * @returns {{element: HTMLElement, setTitle: Function, setDescription: Function, actions: HTMLElement}}
 */
export function generatePageHeader(options?: {
    parent?: string | Element;
    title: string;
    description?: string;
    breadcrumbs?: {
        label: string;
        href?: string;
        onclick?: Function;
    }[];
    actions?: (Node | string)[] | Node;
    level?: 1 | 2 | 3;
}): {
    element: HTMLElement;
    setTitle: Function;
    setDescription: Function;
    actions: HTMLElement;
};
/**
 * A list of facts: a term and its description, in pairs (a <dl>).
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {{term: string, description: (string|number|Node|Array), title?: string}[]} options.items text is inserted as text
 * @param {boolean} [options.inline=false] terms and descriptions side by side
 * @returns {{element: HTMLElement, setItems: Function}}
 */
export function generateFacts(options?: {
    parent?: string | Element;
    items: {
        term: string;
        description: (string | number | Node | any[]);
        title?: string;
    }[];
    inline?: boolean;
}): {
    element: HTMLElement;
    setItems: Function;
};
/**
 * What a list shows when there is nothing in it: a title, a short explanation and what to do about it.
 *
 * @param {object} options
 * @param {string|Element} [options.parent]
 * @param {string} options.title
 * @param {string} [options.message]
 * @param {string|Node} [options.icon] decorative
 * @param {{text: string, onclick: Function, variant?: string}} [options.action] a button
 */
export function generateEmptyState(options?: {
    parent?: string | Element;
    title: string;
    message?: string;
    icon?: string | Node;
    action?: {
        text: string;
        onclick: Function;
        variant?: string;
    };
}): any;
/**
 * A skeleton: grey lines with a shimmer where text or a card will be, so the page does not jump when it arrives. It is a live region that says
 * "Loading..." to a screen reader; the shimmer stops under reduced motion.
 *
 * @param {object} [options]
 * @param {string|Element} [options.parent]
 * @param {number} [options.lines=3] the last of several lines is shorter
 * @param {string} [options.class] e.g. "skeleton-card" in your own CSS gives the box a height
 */
export function generateSkeleton(options?: {
    parent?: string | Element;
    lines?: number;
    class?: string;
}): any;
/**
 * A placeholder while something loads: a spinner and a text (a live region, so a screen reader says it).
 *
 * @param {object} [options]
 * @param {string|Element} [options.parent]
 * @param {string} [options.text] default: the translated "Loading..."
 */
export function generateLoading(options?: {
    parent?: string | Element;
    text?: string;
}): any;
