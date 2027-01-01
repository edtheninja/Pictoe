/**
 * Call before starting a drag. A focused text or colour field has an undo step open and ends it on
 * blur, which the browser fires after pointerdown: too late, as it would end the drag's step.
 */
export function leaveField() {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) active.blur();
}
