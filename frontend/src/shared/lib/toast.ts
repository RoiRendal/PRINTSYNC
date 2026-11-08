/** Show short-lived feedback for a successfully completed user action. */
export function showSuccessToast(message: string): void {
  window.dispatchEvent(new CustomEvent('printsync:toast', {
    detail: { id: Date.now() + Math.random(), message },
  }));
}
