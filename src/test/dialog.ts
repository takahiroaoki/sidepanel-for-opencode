/**
 * jsdom does not implement `HTMLDialogElement.showModal()` / `close()`.
 * This minimal polyfill mirrors the observable behavior used by the app:
 * toggling the `open` attribute and firing a `close` event.
 */
export function installDialogPolyfill(): void {
    const proto = HTMLDialogElement.prototype
    proto.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '')
    }
    proto.close = function close(this: HTMLDialogElement) {
        if (!this.hasAttribute('open')) return
        this.removeAttribute('open')
        this.dispatchEvent(new Event('close'))
    }
}
