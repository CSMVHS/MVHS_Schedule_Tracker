(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    class ToastManager {
        constructor({ toastEl, textEl, closeBtn, liveRegion, fallbackFocusEl, isOverrideActive }) {
            this.toastEl = toastEl;
            this.textEl = textEl;
            this.closeBtn = closeBtn;
            this.liveRegion = liveRegion;
            this.fallbackFocusEl = fallbackFocusEl;
            this.isOverrideActive = isOverrideActive || (() => false);

            this._dismissTimer = null;
            this._pausedByFocus = false;
            this._pausedByHover = false;
            this._priorFocus = null;
            this._supportsDisplayTransition = undefined;
            this._polyfillLoaded = false;
        }

        init() {
            if (!this.toastEl) return;

            this.toastEl.addEventListener('focusin', () => {
                this._pausedByFocus = true;
                this.clearDismissTimer();
            });

            this.toastEl.addEventListener('focusout', (e) => {
                if (!this.toastEl.contains(e.relatedTarget)) {
                    this._pausedByFocus = false;
                    if (this.isOpen()) {
                        this.scheduleDismiss();
                    }
                }
            });

            this.toastEl.addEventListener('mouseenter', () => {
                this._pausedByHover = true;
                this.clearDismissTimer();
            });

            this.toastEl.addEventListener('mouseleave', () => {
                this._pausedByHover = false;
                if (this.isOpen()) {
                    this.scheduleDismiss();
                }
            });

            this.toastEl.addEventListener('toggle', (e) => {
                if (e.newState === 'closed') {
                    this.clearDismissTimer();
                    this._pausedByFocus = false;
                    this._pausedByHover = false;
                }
            });

            if (this.closeBtn) {
                this.closeBtn.addEventListener('click', (e) => {
                    const hadFocus = this.toastEl.contains(document.activeElement);
                    if (!this.supportsTopLayerExit()) {
                        e.preventDefault();
                        this.hide(hadFocus);
                    } else if (hadFocus) {
                        requestAnimationFrame(() => this.restoreFocus());
                    }
                });
            }
        }

        _ensurePolyfill() {
            if (this._polyfillLoaded) return;
            this._polyfillLoaded = true;
            if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
                import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
            }
        }

        canTransitionDisplay() {
            if (this._supportsDisplayTransition !== undefined) {
                return this._supportsDisplayTransition;
            }
            if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
                this._supportsDisplayTransition = false;
                return false;
            }
            const probe = document.createElement('div');
            probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
            document.body.appendChild(probe);
            getComputedStyle(probe).display;
            probe.style.display = 'none';
            this._supportsDisplayTransition = getComputedStyle(probe).display === 'block';
            probe.remove();
            return this._supportsDisplayTransition;
        }

        supportsTopLayerExit() {
            return !!(window.CSS?.supports?.('overlay', 'auto') && this.canTransitionDisplay());
        }

        isOpen() {
            if (!this.toastEl) return false;
            try {
                return this.toastEl.matches(':popover-open');
            } catch (e) {
                return this.toastEl.classList.contains(':popover-open');
            }
        }

        clearDismissTimer() {
            if (this._dismissTimer) {
                clearTimeout(this._dismissTimer);
                this._dismissTimer = null;
            }
        }

        scheduleDismiss(delayMs = 3000) {
            this.clearDismissTimer();
            if (this._pausedByFocus || this._pausedByHover) return;
            this._dismissTimer = setTimeout(() => {
                if (!this._pausedByFocus && !this._pausedByHover) {
                    this.hide(false);
                }
            }, delayMs);
        }

        restoreFocus() {
            const target = this._priorFocus && this._priorFocus.isConnected
                ? this._priorFocus
                : this.fallbackFocusEl;
            if (target && typeof target.focus === 'function') {
                target.focus();
            }
        }

        announce(message) {
            if (typeof document.ariaNotify === 'function') {
                try {
                    document.ariaNotify(message);
                    return;
                } catch (e) {}
            }
            if (this.liveRegion) {
                this.liveRegion.textContent = '';
                requestAnimationFrame(() => {
                    if (this.liveRegion) {
                        this.liveRegion.textContent = message;
                    }
                });
            }
        }

        show(message, triggerEl = null) {
            if (!this.toastEl || !this.textEl) return;
            if (this.isOverrideActive()) return;

            this._ensurePolyfill();
            this._priorFocus = triggerEl || document.activeElement;
            this.toastEl.removeAttribute('data-closing');
            this.textEl.textContent = message;

            if (!this.isOpen()) {
                try {
                    if (typeof this.toastEl.showPopover === 'function') {
                        this.toastEl.showPopover();
                    } else {
                        this.toastEl.classList.add(':popover-open');
                    }
                } catch (e) {
                    this.toastEl.classList.add(':popover-open');
                }
            }

            this.announce(message);
            this.scheduleDismiss(3000);
        }

        async hide(shouldRestoreFocus = false) {
            if (!this.toastEl || !this.isOpen()) return;
            this.clearDismissTimer();

            const hadFocus = shouldRestoreFocus || this.toastEl.contains(document.activeElement);

            if (!this.supportsTopLayerExit()) {
                this.toastEl.setAttribute('data-closing', '');
                const animations = typeof this.toastEl.getAnimations === 'function'
                    ? this.toastEl.getAnimations({ subtree: true })
                    : [];
                if (animations.length > 0) {
                    await Promise.race([
                        Promise.allSettled(animations.map((a) => a.finished)),
                        new Promise((r) => setTimeout(r, 1000)),
                    ]);
                }
                if (!this.toastEl.hasAttribute('data-closing')) return;
                this.toastEl.removeAttribute('data-closing');
            }

            try {
                if (typeof this.toastEl.hidePopover === 'function') {
                    this.toastEl.hidePopover();
                } else {
                    this.toastEl.classList.remove(':popover-open');
                }
            } catch (e) {
                this.toastEl.classList.remove(':popover-open');
            }

            if (hadFocus) {
                this.restoreFocus();
            }
        }
    }

    MVHS.ToastManager = ToastManager;
})(window);
