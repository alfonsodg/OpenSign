// Inline-editable field controls (text inputs, selects, checkboxes, labels).
// Clicking them must select the widget, but repeated clicks inside a field
// must not open the signer-link modal.
const INLINE_FIELD_SELECTOR =
  "input, textarea, select, option, label, [contenteditable='true']";

export function isInlineFieldTarget(target) {
  return Boolean(
    target &&
    typeof target.closest === "function" &&
    target.closest(INLINE_FIELD_SELECTOR)
  );
}

export function shouldLinkSignerOnPlaceholderClick({
  currWidgetsDetailsKey,
  widgetKey,
  eventTarget
} = {}) {
  return (
    currWidgetsDetailsKey === widgetKey && !isInlineFieldTarget(eventTarget)
  );
}

// React portals (for example the datepicker calendar) bubble synthetic events
// through the component tree even though their DOM node lives outside the
// widget wrapper. Ignore those clicks so they neither select nor deselect.
export function isEventInsideWidget(event) {
  if (
    !event ||
    !event.currentTarget ||
    !event.target ||
    typeof event.currentTarget.contains !== "function"
  ) {
    return true;
  }
  return event.currentTarget.contains(event.target);
}
