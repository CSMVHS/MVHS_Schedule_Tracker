(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});
    const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const BAR_STYLES = ['liquid', 'glow', 'pulse', 'solid'];

    class ScheduleTracker {
        constructor() {
            document.title = "Schedule Tracker";
            this.schedules = [];
            this.lastDay = -1;
            this.timeOffset = 0;
            this.serverOffset = 0;
            this.currentPeriodName = "";
            this.clock24h = localStorage.getItem('mvhs_clock_24h') === 'true';
            this.barStyle = "liquid";
            this.lowPerf = false;
            this.showDeviceIDFlash = false;
            this.updateTimer = null;
            this.lastDateDay = -1;
            this.lastDayOfWeek = -1;
            this._barStyleApplied = false;
            this._lowPerfApplied = false;
            this._overrideActive = false;
            this._isSolidBg = true;
            this._lastWeatherExpireCheck = 0;
            this._resizeRaf = null;

            // Cache DOM elements once at startup
            this.dateContainer = document.getElementById("date-container");
            this.dateDisplay = document.getElementById("date-display");
            this.clockDisplay = document.getElementById("clock-display");
            this.weatherContainer = document.getElementById("weather-container");
            this.weatherIconEl = document.getElementById("weather-icon");
            this.weatherDisplay = document.getElementById("weather-display");
            this.endMessage = document.getElementById('end');
            this.scheduleWrapper = document.querySelector('.schedule-wrapper');
            this.announcementContainer = document.getElementById("announcement-container");
            this.announcementTextEl = document.getElementById("announcement-text");
            this.snowCanvas = document.getElementById("snow-canvas");
            this.totalTimeRemaining = document.querySelector(".total-time-remaining");
            this.totalTimeContainer = document.getElementById("total-time-container");
            this.deviceIdDisplay = document.getElementById("device-id-display");
            this.overrideOverlay = document.getElementById("override-overlay");
            this.overrideText = document.getElementById("override-text");
            this.creditsEl = document.querySelector('.credits');

            // First Time User Prompt Elements
            this.identifyModal = document.getElementById("user-identify-modal");
            this.identifyInput = document.getElementById("identify-input");
            this.identifySubmitBtn = document.getElementById("identify-submit-btn");
            this.identifySkipBtn = document.getElementById("identify-skip-btn");
            this._identifyCleanup = null;

            this.trackerItems = Array.from(document.querySelectorAll('.tracker-item')).map(item => ({
                container: item,
                title: item.querySelector('.period'),
                bar: item.querySelector('.progress_bar'),
                time: item.querySelector('.progress_time'),
                rippleTimer: null
            }));

            this.lastState = {
                dateStr: "",
                clockStr: "",
                totalTimeStr: "",
                totalTimeVisible: false,
                endVisible: false,
                creditsVisible: true,
                items: [{ pct: -1 }, { pct: -1 }]
            };
            this.lastActivePeriods = [null, null];
            this.totalTimeSettingVisible = true;

            // Announcement State (cached effective announcement avoids per-second allocations)
            this.globalAnnouncement = { enabled: false, text: "" };
            this.deviceAnnouncementMode = "global";
            this.deviceAnnouncementText = "";
            this._effectiveAnnouncement = { enabled: false, text: "" };
            this._announcementVisible = false;
            this._lastFittedText = null;
            this._lastFittedWidth = 0;
            this._lastFittedHeight = 0;

            // Sub-controllers
            this.snow = new MVHS.SnowController(this.snowCanvas, () => {
                this._syncBodyPerfClasses();
            });

            this.weather = new MVHS.WeatherManager({
                container: this.weatherContainer,
                iconEl: this.weatherIconEl,
                displayEl: this.weatherDisplay,
                onSnowWeatherChange: (isSnowing) => {
                    this.snow.setWeatherSnowing(isSnowing);
                }
            });

            this.toast = new MVHS.ToastManager({
                toastEl: document.getElementById("clock-mode-toast"),
                textEl: document.getElementById("clock-mode-toast-text"),
                closeBtn: document.getElementById("clock-mode-toast-close"),
                liveRegion: document.getElementById("toast-live-region"),
                fallbackFocusEl: this.clockDisplay,
                isOverrideActive: () => this._overrideActive
            });
            this.toast.init();

            // Remote Management (initialized after sub-controllers so callbacks always work)
            this.remote = new MVHS.RemoteManager(this);

            this._setupClockToggle();
            this._setupResizeHandlers();
            this._syncBodyPerfClasses();
            this.updateDeviceIdDisplay();
            this.setupVisibilityHandler();
            this.setupFirstTimeIdentifyPrompt();
            this.setupEscKeyHandler();
            this.setupRippleListeners();
        }

        _setupClockToggle() {
            if (!this.clockDisplay) return;
            this.clockDisplay.style.cursor = 'pointer';
            this.updateClockTooltip();
            const toggleClockMode = () => {
                this.clock24h = !this.clock24h;
                try {
                    localStorage.setItem('mvhs_clock_24h', this.clock24h ? 'true' : 'false');
                } catch (e) {}
                this.updateClockTooltip();
                this.updateUI(true);
                const message = this.clock24h
                    ? 'Switched to 24-hour mode'
                    : 'Switched to 12-hour mode';
                this.toast.show(message, this.clockDisplay);
            };
            this.clockDisplay.addEventListener('click', toggleClockMode);
            this.clockDisplay.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleClockMode();
                }
            });
        }

        _setupResizeHandlers() {
            window.addEventListener('resize', () => {
                if (this._resizeRaf) return;
                this._resizeRaf = requestAnimationFrame(() => {
                    this._resizeRaf = null;
                    this.fitAnnouncementText();
                    this.snow.resize();
                });
            }, { passive: true });

            if (window.ResizeObserver && this.announcementContainer) {
                this._announcementObserver = new ResizeObserver(() => {
                    if (this._announcementVisible) {
                        this.fitAnnouncementText();
                    }
                });
                this._announcementObserver.observe(this.announcementContainer);
            }
        }

        _syncBodyPerfClasses() {
            const body = document.body;
            if (!body) return;
            body.classList.toggle('solid-bg', this._isSolidBg);
            body.classList.toggle('low-perf-mode', this.lowPerf);
        }

        setBackgroundSolid(isSolid) {
            this._isSolidBg = !!isSolid;
            this._syncBodyPerfClasses();
        }

        setupRippleListeners() {
            this.trackerItems.forEach((item, idx) => {
                if (item.time) {
                    item.time.title = "Click to trigger ripple";
                    item.time.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.triggerRipple(idx);
                    });
                }
            });
        }

        triggerRipple(idx) {
            const item = this.trackerItems[idx];
            if (!item || !item.bar || this.lowPerf) return;
            if (item.rippleTimer) {
                clearTimeout(item.rippleTimer);
                item.rippleTimer = null;
            }
            item.bar.classList.remove('ripple-active');
            // Use double-rAF instead of synchronous offsetWidth forced reflow
            requestAnimationFrame(() => {
                if (!item.bar) return;
                item.bar.classList.add('ripple-active');
                item.rippleTimer = setTimeout(() => {
                    item.rippleTimer = null;
                    if (item.bar) item.bar.classList.remove('ripple-active');
                }, 950);
            });
        }

        setupEscKeyHandler() {
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (this.identifyModal && this.identifyModal.style.display !== 'none') {
                        if (this.dismissIdentifyPrompt) {
                            this.dismissIdentifyPrompt(false);
                        } else {
                            this.identifyModal.style.display = 'none';
                        }
                    }
                }
            });
        }

        async init() {
            this.weather.init();
            this.loadSchedules();
            this.loadLocalCustomizations();
            this.startUpdateLoop();
        }

        loadLocalCustomizations() {
            const saved = localStorage.getItem('mvhs_local_customizations');
            if (!saved) return;
            try {
                const settings = JSON.parse(saved);
                this.applyLocalSettings(settings);
            } catch (e) {
                console.error("Failed to parse local customizations", e);
            }
        }

        applyLocalSettings(settings) {
            if (!settings) return;
            if (settings.bg) {
                document.body.style.background = settings.bg;
                document.documentElement.style.setProperty('--bg-color', settings.bg);
                this.remote.updateContrast(settings.bg);
                this.setBackgroundSolid(true);
            }
            if (settings.bar) {
                document.documentElement.style.setProperty('--bar-color', settings.bar);
            }
            if (settings.style) {
                this.setBarStyle(settings.style);
            }
            if (settings.format) {
                this.setUse24HourClock(settings.format === '24');
            }
            if (settings.weather !== undefined) {
                this.setWeatherVisible(settings.weather);
            }
            if (settings.totalTime !== undefined) {
                this.setTotalTimeVisible(settings.totalTime);
            }
        }

        reopenIdentifyPrompt() {
            if (this._identifyCleanup) {
                this._identifyCleanup();
            }
            if (this.identifyInput) {
                this.identifyInput.value = "";
            }
            this.setupFirstTimeIdentifyPrompt(true);
        }

        setupFirstTimeIdentifyPrompt(forceReopen = false) {
            if (!forceReopen) {
                const hasPrompted = localStorage.getItem("mvhs_identify_prompted");
                if (hasPrompted) return;
            }

            if (this._identifyCleanup) {
                this._identifyCleanup();
            }

            if (this.identifyModal) {
                this.identifyModal.style.display = "block";
            }

            const INITIAL_TIMEOUT_MS = 15000;
            const INTERACTION_TIMEOUT_MS = 30000;
            let dismissTimeout = null;

            const dismiss = (shouldSave = false, inputVal = undefined) => {
                if (this._identifyCleanup) {
                    this._identifyCleanup();
                }
                try {
                    localStorage.setItem("mvhs_identify_prompted", "true");
                } catch (e) {}
                if (this.identifyModal) {
                    this.identifyModal.style.display = "none";
                }
                if (shouldSave) {
                    const finalVal = inputVal !== undefined ? inputVal : (this.identifyInput ? this.identifyInput.value : "");
                    if (finalVal && finalVal.trim()) {
                        this.remote.setDeviceName(finalVal);
                    }
                }
            };

            this.dismissIdentifyPrompt = dismiss;

            const scheduleDismiss = (ms) => {
                if (dismissTimeout) clearTimeout(dismissTimeout);
                dismissTimeout = setTimeout(() => dismiss(false), ms);
            };

            const onInteract = () => scheduleDismiss(INTERACTION_TIMEOUT_MS);
            scheduleDismiss(INITIAL_TIMEOUT_MS);

            const onSubmitClick = () => {
                const val = this.identifyInput ? this.identifyInput.value : "";
                dismiss(true, val);
            };
            const onSkipClick = () => dismiss(false);
            const onInputKeyDown = (e) => {
                if (e.key === "Enter") {
                    dismiss(true, this.identifyInput ? this.identifyInput.value : "");
                } else {
                    onInteract();
                }
            };
            const onModalKeyDown = (e) => {
                if (e.key !== "Enter") onInteract();
            };

            if (this.identifyInput) {
                this.identifyInput.addEventListener("focus", onInteract);
                this.identifyInput.addEventListener("input", onInteract);
                this.identifyInput.addEventListener("click", onInteract);
                this.identifyInput.addEventListener("pointerdown", onInteract);
                this.identifyInput.addEventListener("keydown", onInputKeyDown);
            }
            if (this.identifyModal) {
                this.identifyModal.addEventListener("pointerdown", onInteract);
                this.identifyModal.addEventListener("click", onInteract);
                this.identifyModal.addEventListener("keydown", onModalKeyDown);
            }
            if (this.identifySubmitBtn) {
                this.identifySubmitBtn.addEventListener("click", onSubmitClick);
            }
            if (this.identifySkipBtn) {
                this.identifySkipBtn.addEventListener("click", onSkipClick);
            }

            this._identifyCleanup = () => {
                if (dismissTimeout) {
                    clearTimeout(dismissTimeout);
                    dismissTimeout = null;
                }
                if (this.identifyInput) {
                    this.identifyInput.removeEventListener("focus", onInteract);
                    this.identifyInput.removeEventListener("input", onInteract);
                    this.identifyInput.removeEventListener("click", onInteract);
                    this.identifyInput.removeEventListener("pointerdown", onInteract);
                    this.identifyInput.removeEventListener("keydown", onInputKeyDown);
                }
                if (this.identifyModal) {
                    this.identifyModal.removeEventListener("pointerdown", onInteract);
                    this.identifyModal.removeEventListener("click", onInteract);
                    this.identifyModal.removeEventListener("keydown", onModalKeyDown);
                }
                if (this.identifySubmitBtn) {
                    this.identifySubmitBtn.removeEventListener("click", onSubmitClick);
                }
                if (this.identifySkipBtn) {
                    this.identifySkipBtn.removeEventListener("click", onSkipClick);
                }
                this._identifyCleanup = null;
            };
        }

        setShowDeviceIDFlash(show) {
            this.showDeviceIDFlash = show;
            this.updateUI(true);
        }

        updateDeviceIdDisplay() {
            if (!this.deviceIdDisplay) return;
            this.deviceIdDisplay.textContent = this.remote.id;
            this.deviceIdDisplay.title = "Click to copy Device ID";
            const creditItem = this.deviceIdDisplay.closest('.credit-item');
            this.deviceIdDisplay.addEventListener('click', () => {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(this.remote.id).catch(() => {});
                } else {
                    const temp = document.createElement('textarea');
                    temp.value = this.remote.id;
                    document.body.appendChild(temp);
                    temp.select();
                    try { document.execCommand('copy'); } catch (e) {}
                    document.body.removeChild(temp);
                }
                clearTimeout(this._deviceIdCopyTimeout);
                this.deviceIdDisplay.classList.add('device-id-copied');
                if (creditItem) creditItem.classList.add('device-id-copied');
                this._deviceIdCopyTimeout = setTimeout(() => {
                    this.deviceIdDisplay.classList.remove('device-id-copied');
                    if (creditItem) creditItem.classList.remove('device-id-copied');
                }, 500);
            });
        }

        setupVisibilityHandler() {
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) {
                    this.snow.resume();
                    this.weather.resumeIconCycle();
                    this.updateUI(true);
                    this.scheduleNextTick();
                    this.weather.refreshIfStale();
                } else {
                    if (this.updateTimer) {
                        clearTimeout(this.updateTimer);
                        this.updateTimer = null;
                    }
                    this.snow.pause();
                    this.weather.pauseIconCycle();
                    if (this.remote && typeof this.remote.flushActivity === 'function') {
                        this.remote.flushActivity();
                    }
                }
            });
        }

        getExactNow() {
            return new Date(Date.now() + this.serverOffset + (this.timeOffset * 60000));
        }

        parseScheduleString(str) {
            return MVHS.Schedules.parseScheduleString(str);
        }

        getDefaultSchedules(day) {
            return MVHS.Schedules.getDefaultSchedules(day);
        }

        parseTime(timeStr, baseDate) {
            return MVHS.Schedules.parseTime(timeStr, baseDate);
        }

        formatTimeRemaining(seconds) {
            return MVHS.Schedules.formatTimeRemaining(seconds);
        }

        loadSchedules() {
            const now = this.getExactNow();
            this.schedules = this.getDefaultSchedules(now.getDay());
        }

        getCurrentPeriodName() {
            const now = this.getExactNow();
            if (this.schedules && this.schedules[0]) {
                const currentSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
                const currentPeriod = MVHS.Schedules.findActivePeriod(this.schedules[0], currentSeconds);
                if (currentPeriod) return currentPeriod.name;
            }
            return this.currentPeriodName || "None";
        }

        startUpdateLoop() {
            this.updateUI(true);
            this.scheduleNextTick();
        }

        scheduleNextTick() {
            if (this.updateTimer) {
                clearTimeout(this.updateTimer);
                this.updateTimer = null;
            }
            if (document.hidden) return;

            const currentMs = Date.now() + this.serverOffset + (this.timeOffset * 60000);
            const msIntoSecond = ((currentMs % 1000) + 1000) % 1000;
            const delay = msIntoSecond === 0 ? 1000 : (1000 - msIntoSecond + 1);

            this.updateTimer = setTimeout(() => {
                this.updateTimer = null;
                if (!document.hidden) {
                    this.updateUI();
                    this.scheduleNextTick();
                }
            }, delay);
        }

        updateTotalTimeRemaining(now, currentSeconds) {
            if (!this.totalTimeRemaining || !this.totalTimeContainer) return;
            if (this.totalTimeSettingVisible === false) {
                if (this.lastState.totalTimeVisible !== false) {
                    this.totalTimeContainer.style.display = 'none';
                    this.lastState.totalTimeVisible = false;
                }
                return;
            }

            const dayOfWeek = now.getDay();
            const primary = this.schedules[0];
            if (dayOfWeek === 0 || dayOfWeek === 6 || !primary || primary.length === 0) {
                if (this.lastState.totalTimeVisible !== false) {
                    this.totalTimeContainer.style.display = 'none';
                    this.lastState.totalTimeVisible = false;
                }
                return;
            }

            const lastPeriod = primary[primary.length - 1];
            const endSec = lastPeriod.endSec !== undefined
                ? lastPeriod.endSec
                : (lastPeriod.endH * 3600 + lastPeriod.endM * 60);
            const diffSec = endSec - currentSeconds;

            if (diffSec <= 0) {
                if (this.lastState.totalTimeVisible !== false) {
                    this.totalTimeContainer.style.display = 'none';
                    this.lastState.totalTimeVisible = false;
                }
                return;
            }

            if (this.lastState.totalTimeVisible !== true) {
                this.totalTimeContainer.style.display = 'flex';
                this.lastState.totalTimeVisible = true;
            }

            const totalMinutes = Math.ceil(diffSec / 60);
            const h = (totalMinutes / 60) | 0;
            const m = totalMinutes % 60;
            const str = `${h}h ${m}m`;

            if (this.lastState.totalTimeStr !== str) {
                this.totalTimeRemaining.textContent = str;
                this.lastState.totalTimeStr = str;
            }
        }

        _setBarPercent(barEl, state, pct, force) {
            // Skip sub-pixel transform updates (< 0.05% is < 1px even on 1080p)
            if (!force && state.pct >= 0 && Math.abs(pct - state.pct) < 0.05 && pct > 0 && pct < 100) {
                return;
            }
            if (state.pct === pct && !force) return;
            state.pct = pct;
            const translatePct = (pct - 100).toFixed(2);
            barEl.style.transform = `translate3d(${translatePct}%, 0, 0)`;
        }

        updateUI(force = false) {
            const now = this.getExactNow();
            const realNowMs = Date.now();

            // Check weather expiration at most every 30s instead of every second
            if (force || realNowMs - this._lastWeatherExpireCheck >= 30000) {
                this._lastWeatherExpireCheck = realNowMs;
                this.weather.checkExpiration(realNowMs);
            }

            const dayOfWeek = now.getDay();
            if (dayOfWeek !== this.lastDay) {
                this.lastDay = dayOfWeek;
                this.loadSchedules();
            }

            // 1. Date with Day of Week (e.g. Mon Sep 14) - avoids Intl/toLocaleDateString overhead
            if (this.dateDisplay) {
                const dateNum = now.getDate();
                if (force || this.lastDateDay !== dateNum || this.lastDayOfWeek !== dayOfWeek) {
                    const dateStr = `${DAY_NAMES[dayOfWeek]} ${MONTH_NAMES[now.getMonth()]} ${dateNum}`;
                    if (force || this.lastState.dateStr !== dateStr) {
                        this.dateDisplay.textContent = dateStr;
                        this.lastState.dateStr = dateStr;
                    }
                    this.lastDateDay = dateNum;
                    this.lastDayOfWeek = dayOfWeek;
                }
            }

            const hours = now.getHours();
            const minutes = now.getMinutes();
            const seconds = now.getSeconds();
            const currentSeconds = hours * 3600 + minutes * 60 + seconds;
            const currentSecFloat = currentSeconds + (now.getMilliseconds() / 1000);

            // 2. Main Clock / Device ID Flash
            if (this.clockDisplay) {
                if (this.showDeviceIDFlash) {
                    const flashStr = this.remote.id;
                    if (force || this.lastState.clockStr !== flashStr) {
                        this.clockDisplay.textContent = flashStr;
                        this.lastState.clockStr = flashStr;
                    }
                } else {
                    const hNum = this.clock24h ? hours : (hours % 12 || 12);
                    const hh = hNum < 10 ? '0' + hNum : '' + hNum;
                    const mm = minutes < 10 ? '0' + minutes : '' + minutes;
                    const ss = seconds < 10 ? '0' + seconds : '' + seconds;
                    const clockStr = `${hh}:${mm}:${ss}`;

                    if (force || this.lastState.clockStr !== clockStr) {
                        this.clockDisplay.textContent = clockStr;
                        this.lastState.clockStr = clockStr;
                    }
                }
            }

            // 3. Total Time Remaining
            this.updateTotalTimeRemaining(now, currentSeconds);

            // 4. Period Updates (zero Date allocations)
            let anyVisible = false;
            for (let idx = 0; idx < this.schedules.length; idx++) {
                const periods = this.schedules[idx];
                const item = this.trackerItems[idx];
                if (!item) continue;

                const container = item.container;
                const titleEl = item.title;
                const barEl = item.bar;
                const timeEl = item.time;
                const state = this.lastState.items[idx];

                if (!periods || periods.length === 0) {
                    this.lastActivePeriods[idx] = null;
                    if (state.urgent) {
                        timeEl.classList.remove('urgent-minute');
                        state.urgent = false;
                    }
                    if (state.translucent) {
                        timeEl.classList.remove('pill-translucent');
                        state.translucent = false;
                    }
                    if (state.display !== 'none') {
                        container.style.display = 'none';
                        state.display = 'none';
                    }
                    continue;
                }

                const dayStartSec = periods[0].startSec;
                const dayEndSec = periods[periods.length - 1].endSec;

                let shouldDisplay = true;
                if (idx === 1 && (currentSeconds < dayStartSec || currentSeconds >= dayEndSec)) {
                    shouldDisplay = false;
                } else if (idx === 0 && currentSeconds >= dayEndSec) {
                    shouldDisplay = false;
                }

                if (!shouldDisplay) {
                    this.lastActivePeriods[idx] = null;
                    if (state.urgent) {
                        timeEl.classList.remove('urgent-minute');
                        state.urgent = false;
                    }
                    if (state.translucent) {
                        timeEl.classList.remove('pill-translucent');
                        state.translucent = false;
                    }
                    if (state.display !== 'none') {
                        container.style.display = 'none';
                        state.display = 'none';
                    }
                    continue;
                }

                if (state.display !== 'flex') {
                    container.style.display = 'flex';
                    state.display = 'flex';
                }
                anyVisible = true;

                const currentPeriod = MVHS.Schedules.findActivePeriod(periods, currentSeconds);
                if (currentPeriod) {
                    if (state.title !== currentPeriod.name) {
                        titleEl.textContent = currentPeriod.name;
                        state.title = currentPeriod.name;
                    }
                    if (idx === 0) this.currentPeriodName = currentPeriod.name;

                    if (this.lastActivePeriods[idx] !== currentPeriod.name) {
                        this.lastActivePeriods[idx] = currentPeriod.name;
                        this.triggerRipple(idx);
                    }

                    const totalSec = currentPeriod.durationSec;
                    const elapsedSec = currentSecFloat - currentPeriod.startSec;
                    const ratio = totalSec > 0 ? Math.min(1, Math.max(0, elapsedSec / totalSec)) : 0;
                    const percent = ratio * 100;

                    this._setBarPercent(barEl, state, percent, force);

                    const remaining = Math.max(0, Math.ceil(currentPeriod.endSec - currentSecFloat));
                    const timeStr = MVHS.Schedules.formatTimeRemaining(remaining);
                    if (state.time !== timeStr) {
                        timeEl.textContent = timeStr;
                        state.time = timeStr;
                    }

                    const isUnderMinute = remaining > 0 && remaining <= 60;
                    if (state.urgent !== isUnderMinute) {
                        timeEl.classList.toggle('urgent-minute', isUnderMinute);
                        state.urgent = isUnderMinute;
                    }

                    const isLast5Percent = totalSec > 0 && ratio >= 0.95;
                    if (state.translucent !== isLast5Percent) {
                        timeEl.classList.toggle('pill-translucent', isLast5Percent);
                        state.translucent = isLast5Percent;
                    }
                } else {
                    this.lastActivePeriods[idx] = null;
                    if (state.urgent) {
                        timeEl.classList.remove('urgent-minute');
                        state.urgent = false;
                    }
                    if (state.translucent) {
                        timeEl.classList.remove('pill-translucent');
                        state.translucent = false;
                    }
                    if (idx === 0) this.currentPeriodName = "None";

                    const nextPeriod = MVHS.Schedules.findNextPeriod(periods, currentSeconds);
                    if (nextPeriod) {
                        const nextTitle = `Next: ${nextPeriod.name}`;
                        if (state.title !== nextTitle) {
                            titleEl.textContent = nextTitle;
                            state.title = nextTitle;
                        }
                        this._setBarPercent(barEl, state, 0, force);

                        const remaining = Math.max(0, Math.floor(nextPeriod.startSec - currentSecFloat));
                        const timeStr = MVHS.Schedules.formatTimeRemaining(remaining);
                        if (state.time !== timeStr) {
                            timeEl.textContent = timeStr;
                            state.time = timeStr;
                        }
                    }
                }
            }

            // Toggle End of Day Message
            if (!anyVisible) {
                if (!this.lastState.endVisible) {
                    if (this.endMessage) this.endMessage.style.display = 'block';
                    if (this.scheduleWrapper) this.scheduleWrapper.style.display = 'none';
                    this.lastState.endVisible = true;
                }
            } else if (this.lastState.endVisible) {
                if (this.endMessage) this.endMessage.style.display = 'none';
                if (this.scheduleWrapper) this.scheduleWrapper.style.display = 'flex';
                this.lastState.endVisible = false;
            }

            // Toggle Announcement Card when second (lower) bar isn't shown
            const secondBarVisible = !!(this.lastState.items[1] && this.lastState.items[1].display === 'flex');
            this.updateAnnouncementVisibility(secondBarVisible, anyVisible);
        }

        setOverride(text, active) {
            const nextActive = !!(active && text);
            this._overrideActive = nextActive;
            if (!this.overrideOverlay || !this.overrideText) return;
            if (nextActive) {
                if (this.overrideText.textContent !== text) {
                    this.overrideText.textContent = text;
                }
                if (this.overrideOverlay.style.display !== 'flex') {
                    this.overrideOverlay.style.display = 'flex';
                }
            } else if (this.overrideOverlay.style.display !== 'none') {
                this.overrideOverlay.style.display = 'none';
            }
        }

        setLowPerf(active) {
            const next = !!active;
            if (this.lowPerf === next && this._lowPerfApplied) return;
            this.lowPerf = next;
            this._lowPerfApplied = true;
            this.trackerItems.forEach(item => {
                item.bar.classList.toggle('low-perf', next);
            });
            this.snow.setLowPerf(next);
            this._syncBodyPerfClasses();
        }

        setGlobalSnowOverride(mode) {
            this.snow.setGlobalOverride(mode);
        }

        setDeviceSnowOverride(mode) {
            this.snow.setDeviceOverride(mode);
        }

        _recomputeEffectiveAnnouncement() {
            if (this.deviceAnnouncementMode === 'off') {
                this._effectiveAnnouncement = { enabled: false, text: "" };
            } else if (this.deviceAnnouncementMode === 'custom') {
                const text = this.deviceAnnouncementText;
                this._effectiveAnnouncement = {
                    enabled: text.trim().length > 0,
                    text
                };
            } else {
                const ga = this.globalAnnouncement;
                this._effectiveAnnouncement = {
                    enabled: !!(ga.enabled && ga.text && ga.text.trim().length > 0),
                    text: ga.text || ""
                };
            }
        }

        setGlobalAnnouncement(data) {
            if (data && typeof data === 'object') {
                this.globalAnnouncement = {
                    enabled: !!data.enabled,
                    text: typeof data.text === 'string' ? data.text : ""
                };
            } else {
                this.globalAnnouncement = { enabled: false, text: "" };
            }
            this._recomputeEffectiveAnnouncement();
            this.refreshAnnouncementState();
        }

        setDeviceAnnouncement(mode, text) {
            const valid = ['global', 'custom', 'off'];
            this.deviceAnnouncementMode = valid.includes(mode) ? mode : 'global';
            this.deviceAnnouncementText = typeof text === 'string' ? text : "";
            this._recomputeEffectiveAnnouncement();
            this.refreshAnnouncementState();
        }

        getEffectiveAnnouncement() {
            return this._effectiveAnnouncement;
        }

        refreshAnnouncementState() {
            const secondBarVisible = !!(this.lastState.items[1] && this.lastState.items[1].display === 'flex');
            const anyVisible = !this.lastState.endVisible;
            this.updateAnnouncementVisibility(secondBarVisible, anyVisible);
        }

        updateAnnouncementVisibility(secondBarVisible, anyVisible) {
            if (!this.announcementContainer || !this.announcementTextEl) return;
            const eff = this._effectiveAnnouncement;
            const shouldShow = !!(anyVisible && !secondBarVisible && eff.enabled);
            if (shouldShow) {
                let needsFit = false;
                if (!this._announcementVisible) {
                    this.announcementContainer.style.display = 'flex';
                    this._announcementVisible = true;
                    needsFit = true;
                }
                if (this.announcementTextEl.textContent !== eff.text) {
                    this.announcementTextEl.textContent = eff.text;
                    needsFit = true;
                }
                if (needsFit) {
                    this.fitAnnouncementText(true);
                }
            } else if (this._announcementVisible) {
                this.announcementContainer.style.display = 'none';
                this._announcementVisible = false;
            }
        }

        fitAnnouncementText(force = false) {
            if (!this._announcementVisible || !this.announcementContainer || !this.announcementTextEl) return;
            const container = this.announcementContainer;
            const textEl = this.announcementTextEl;
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (w <= 0 || h <= 0) return;

            const currentText = textEl.textContent || "";
            if (!force && currentText === this._lastFittedText && w === this._lastFittedWidth && h === this._lastFittedHeight) {
                return;
            }

            const style = window.getComputedStyle(container);
            const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
            const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
            const maxW = Math.floor(w - padX);
            const maxH = Math.floor(h - padY);
            if (maxW <= 0 || maxH <= 0) return;

            let low = 8;
            let high = Math.min(72, Math.max(12, Math.floor(maxH * 0.62)));
            if (high < low) high = low;
            let best = low;

            while (low <= high) {
                const mid = (low + high) >> 1;
                textEl.style.fontSize = `${mid}px`;
                if (textEl.scrollHeight <= maxH && textEl.scrollWidth <= maxW) {
                    best = mid;
                    low = mid + 1;
                } else {
                    high = mid - 1;
                }
            }
            textEl.style.fontSize = `${best}px`;
            this._lastFittedText = currentText;
            this._lastFittedWidth = w;
            this._lastFittedHeight = h;
        }

        updateClockTooltip() {
            if (!this.clockDisplay) return;
            const label = this.clock24h
                ? '24-hour mode — Click to switch to 12-hour mode'
                : '12-hour mode — Click to switch to 24-hour mode';
            this.clockDisplay.title = label;
            this.clockDisplay.setAttribute('aria-label', label);
        }

        showClockModeToast(message, triggerEl = null) {
            this.toast.show(message, triggerEl);
        }

        hideClockModeToast(shouldRestoreFocus = false) {
            return this.toast.hide(shouldRestoreFocus);
        }

        setUse24HourClock(enabled) {
            this.clock24h = !!enabled;
            this.updateClockTooltip();
            this.updateUI(true);
        }

        setWeatherVisible(visible) {
            this.weather.setVisible(visible);
        }

        setTotalTimeVisible(visible) {
            this.totalTimeSettingVisible = !!visible;
            if (!this.totalTimeContainer) return;
            if (!this.totalTimeSettingVisible) {
                if (this.lastState.totalTimeVisible !== false) {
                    this.totalTimeContainer.style.display = 'none';
                    this.lastState.totalTimeVisible = false;
                }
            } else {
                const now = this.getExactNow();
                const currentSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
                this.updateTotalTimeRemaining(now, currentSeconds);
            }
        }

        setCreditsVisible(visible) {
            const next = !!visible;
            if (this.lastState.creditsVisible === next) return;
            this.lastState.creditsVisible = next;
            if (this.creditsEl) {
                this.creditsEl.style.display = next ? 'flex' : 'none';
            }
        }

        setBarStyle(style) {
            const chosen = BAR_STYLES.includes(style) ? style : 'liquid';
            if (this.barStyle === chosen && this._barStyleApplied) return;
            this.barStyle = chosen;
            this._barStyleApplied = true;

            this.trackerItems.forEach(item => {
                for (let i = 0; i < BAR_STYLES.length; i++) {
                    item.bar.classList.remove(`bar-style-${BAR_STYLES[i]}`);
                }
                item.bar.classList.add(`bar-style-${chosen}`);
            });
        }
    }

    MVHS.ScheduleTracker = ScheduleTracker;

    document.addEventListener('DOMContentLoaded', () => {
        const tracker = new ScheduleTracker();
        global.mvhsTracker = tracker;
        tracker.init();
    });
})(window);
