(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    const TARGET_FRAME_MS = 1000 / 30; // 30 FPS cap: smooth snow at half the CPU/GPU cost
    const ALPHA_TIERS = [0.24, 0.36, 0.48];
    const TWO_PI = Math.PI * 2;

    class SnowController {
        constructor(canvas, onActiveChange) {
            this.canvas = canvas;
            this.onActiveChange = onActiveChange || null;
            this.ctx = null;

            this.globalOverride = 'auto';
            this.deviceOverride = 'global';
            this.isWeatherSnowing = false;
            this.lowPerf = false;
            this.perfThrottled = false;

            this._raf = null;
            this._active = false;
            this._pausedByHidden = false;
            this._particles = [];
            this._lastTs = 0;
            this._lastDrawTs = 0;
            this._slowFrames = 0;
            this._canvasWidth = 0;
            this._canvasHeight = 0;
            this._cssWidth = 0;
            this._cssHeight = 0;
            this._dpr = 1;

            this._motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
            if (this._motionQuery) {
                const onMotionChange = () => this.updateState();
                if (this._motionQuery.addEventListener) {
                    this._motionQuery.addEventListener('change', onMotionChange);
                } else if (this._motionQuery.addListener) {
                    this._motionQuery.addListener(onMotionChange);
                }
            }
        }

        isActive() {
            return this._active;
        }

        setLowPerf(active) {
            this.lowPerf = !!active;
            this.updateState();
        }

        setWeatherSnowing(snowing) {
            this.isWeatherSnowing = !!snowing;
            this.updateState();
        }

        setGlobalOverride(mode) {
            const valid = ['auto', 'on', 'off'];
            this.globalOverride = valid.includes(mode) ? mode : 'auto';
            this.updateState();
        }

        setDeviceOverride(mode) {
            const valid = ['global', 'auto', 'on', 'off'];
            this.deviceOverride = valid.includes(mode) ? mode : 'global';
            this.updateState();
        }

        getEffectiveMode() {
            return (this.deviceOverride && this.deviceOverride !== 'global')
                ? this.deviceOverride
                : this.globalOverride;
        }

        canRun() {
            if (this.lowPerf || this.perfThrottled) return false;
            if (this._motionQuery && this._motionQuery.matches) return false;
            if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) return false;
            if (navigator.deviceMemory && navigator.deviceMemory <= 2) return false;
            return true;
        }

        updateState() {
            const mode = this.getEffectiveMode();
            let shouldSnow = false;
            if (mode === 'on') {
                shouldSnow = this.canRun();
            } else if (mode === 'auto') {
                shouldSnow = this.isWeatherSnowing && this.canRun();
            }
            if (shouldSnow) {
                this.start();
            } else {
                this.stop();
            }
        }

        resize() {
            if (!this.canvas) return;
            const cssW = window.innerWidth;
            const cssH = window.innerHeight;
            // Cap backing resolution to <= 1920x1080 on 4K displays (4x less VRAM & fill-rate)
            const maxDpr = cssW >= 1280 ? 1 : 1.25;
            let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
            if (cssW * dpr > 1920) dpr = 1920 / cssW;
            if (cssH * dpr > 1080) dpr = Math.min(dpr, 1080 / cssH);

            const w = Math.max(1, Math.floor(cssW * dpr));
            const h = Math.max(1, Math.floor(cssH * dpr));

            this._cssWidth = cssW;
            this._cssHeight = cssH;
            this._dpr = dpr;

            if (this._canvasWidth !== w || this._canvasHeight !== h) {
                this.canvas.width = w;
                this.canvas.height = h;
                this._canvasWidth = w;
                this._canvasHeight = h;
            }
            if (this.ctx) {
                this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }
        }

        start() {
            if (!this.canvas) return;
            if (this._active) return;

            const ctx = this.ctx || this.canvas.getContext('2d');
            if (!ctx) return;
            this.ctx = ctx;

            this._active = true;
            this.canvas.style.display = 'block';
            this.resize();
            if (this.onActiveChange) this.onActiveChange(true);

            const w = this._cssWidth || window.innerWidth;
            const h = this._cssHeight || window.innerHeight;
            const count = Math.min(45, Math.max(20, Math.floor(w / 42)));

            // Group particles by alpha tier so we only issue 3 fill() calls per frame
            this._particles = [];
            for (let t = 0; t < ALPHA_TIERS.length; t++) {
                this._particles.push([]);
            }
            for (let i = 0; i < count; i++) {
                const tier = i % ALPHA_TIERS.length;
                this._particles[tier].push({
                    x: Math.random() * w,
                    y: Math.random() * h,
                    r: 1.4 + Math.random() * 2.2,
                    vy: 18 + Math.random() * 26,
                    vx: (Math.random() - 0.5) * 14,
                    phase: Math.random() * TWO_PI
                });
            }

            if (document.hidden) {
                this._pausedByHidden = true;
                return;
            }
            this._startLoop();
        }

        _startLoop() {
            if (this._raf || this._timer || !this._active) return;
            const ctx = this.ctx;
            const now0 = performance.now();
            this._lastTs = now0;
            this._slowFrames = 0;
            ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);

            const scheduleNext = () => {
                if (!this._active || document.hidden) return;
                this._timer = setTimeout(() => {
                    this._timer = null;
                    if (!this._active || document.hidden) return;
                    this._raf = requestAnimationFrame(draw);
                }, TARGET_FRAME_MS);
            };

            const draw = (now) => {
                this._raf = null;
                if (!this._active) return;
                if (document.hidden) {
                    this._pausedByHidden = true;
                    return;
                }

                const dtMs = now - this._lastTs;
                this._lastTs = now;

                // Watchdog: if frames consistently take > 75ms (< 13 FPS), disable snow
                if (dtMs > 75 && dtMs < 500) {
                    this._slowFrames++;
                    if (this._slowFrames >= 15) {
                        this.perfThrottled = true;
                        this.stop();
                        return;
                    }
                } else if (dtMs <= 75) {
                    if (this._slowFrames > 0) this._slowFrames--;
                }

                const dt = Math.min(dtMs / 1000, 0.06);
                const w = this._cssWidth;
                const h = this._cssHeight;

                ctx.clearRect(0, 0, w, h);
                ctx.fillStyle = '#ffffff';

                for (let t = 0; t < ALPHA_TIERS.length; t++) {
                    const bucket = this._particles[t];
                    ctx.globalAlpha = ALPHA_TIERS[t];
                    ctx.beginPath();
                    for (let i = 0; i < bucket.length; i++) {
                        const p = bucket[i];
                        p.phase += dt * 0.8;
                        p.x += (p.vx + Math.sin(p.phase) * 8) * dt;
                        p.y += p.vy * dt;

                        if (p.y > h + 6) {
                            p.y = -6;
                            p.x = Math.random() * w;
                        }
                        if (p.x > w + 6) p.x = -6;
                        else if (p.x < -6) p.x = w + 6;

                        ctx.moveTo(p.x + p.r, p.y);
                        ctx.arc(p.x, p.y, p.r, 0, TWO_PI);
                    }
                    ctx.fill();
                }

                scheduleNext();
            };

            this._raf = requestAnimationFrame(draw);
        }

        pause() {
            if (this._timer) {
                clearTimeout(this._timer);
                this._timer = null;
                this._pausedByHidden = true;
            }
            if (this._raf) {
                cancelAnimationFrame(this._raf);
                this._raf = null;
                this._pausedByHidden = true;
            }
        }

        resume() {
            if (this._active && this._pausedByHidden && !document.hidden) {
                this._pausedByHidden = false;
                this._startLoop();
            }
        }

        stop() {
            const wasActive = this._active;
            this._active = false;
            this._pausedByHidden = false;
            if (this._timer) {
                clearTimeout(this._timer);
                this._timer = null;
            }
            if (this._raf) {
                cancelAnimationFrame(this._raf);
                this._raf = null;
            }
            if (this.canvas) {
                if (this.ctx) {
                    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
                    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
                }
                this.canvas.style.display = 'none';
            }
            this._particles = [];
            if (wasActive && this.onActiveChange) {
                this.onActiveChange(false);
            }
        }
    }

    MVHS.SnowController = SnowController;
})(window);
