(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    class RemoteManager {
        constructor(tracker) {
            this.tracker = tracker;
            this.id = this.getOrCreateId();
            this.firstSeen = this.getOrCreateFirstSeen();
            this.sessionStart = Date.now();
            this.totalUptime = parseInt(localStorage.getItem('mvhs_total_uptime') || '0', 10) || 0;
            this.lastTotalTick = Date.now();
            this.browserInfo = this.getBrowserInfo();
            this.maxTouchPoints = navigator.maxTouchPoints || 0;
            this.batteryInfo = "UNAVAIL";
            this.serverOffset = 0;
            this.lowPerf = false;
            this.statusInterval = null;
            this.uptimeInterval = null;
            this.deviceName = localStorage.getItem('mvhs_device_name') || null;
            this._hadRemoteName = false;
            this._staticStatusSent = false;

            // Activity tracking
            this.totalInteractions = parseInt(localStorage.getItem('mvhs_total_interactions') || '0', 10) || 0;
            this.lastInteraction = parseInt(localStorage.getItem('mvhs_last_interaction') || '0', 10) || 0;
            this._activityDirty = false;
            this._activitySaveTimeout = null;
            this._lastMouseMoveTs = 0;

            // Cached style state to avoid redundant full-document style recalculations
            this._lastContrastBg = null;
            this._lastBgKey = null;
            this._lastTextColor = null;
            this._lastBarColor = null;
            this._lastAnimAccentColor = null;
            this._lastSettingsJson = null;

            this.setupActivityTracking();

            this.db = null;
            this.deviceRef = null;
            this.connected = false;

            // Initialize Firebase safely so the tracker still runs if loaded completely offline
            if (typeof firebase !== 'undefined' && firebase && typeof firebase.initializeApp === 'function' && typeof firebase.database === 'function') {
                try {
                    if (!firebase.apps || firebase.apps.length === 0) {
                        firebase.initializeApp(MVHS.CONFIG.FIREBASE);
                    }
                    this.db = firebase.database();
                    this.deviceRef = this.db.ref(`devices/${this.id}`);
                } catch (e) {
                    console.warn("Firebase initialization failed (offline mode):", e);
                    this.db = null;
                    this.deviceRef = null;
                }
            } else {
                console.warn("Firebase SDK unavailable (offline mode)");
            }

            this.setupBatteryTracking();
            this.setupSync();
        }

        setupActivityTracking() {
            const record = () => {
                this.totalInteractions++;
                this.lastInteraction = Date.now();
                this._activityDirty = true;

                if (this.tracker && typeof this.tracker.onUserInteraction === 'function') {
                    this.tracker.onUserInteraction();
                }

                if (!this._activitySaveTimeout) {
                    this._activitySaveTimeout = setTimeout(() => {
                        this._activitySaveTimeout = null;
                        this.flushActivity();
                    }, 3000);
                }
            };

            // Throttle mousemove to at most once per second to avoid 60-120Hz handler overhead
            const onMouseMove = () => {
                const now = Date.now();
                if (now - this._lastMouseMoveTs < 1000) return;
                this._lastMouseMoveTs = now;
                record();
            };

            window.addEventListener('mousemove', onMouseMove, { passive: true });
            window.addEventListener('mousedown', record, { passive: true });
            window.addEventListener('keydown', record, { passive: true });
            window.addEventListener('touchstart', record, { passive: true });

            const flush = () => this.flushActivity();
            window.addEventListener('beforeunload', flush);
            window.addEventListener('pagehide', flush);
        }

        flushActivity() {
            if (!this._activityDirty) return;
            this._activityDirty = false;
            if (this._activitySaveTimeout) {
                clearTimeout(this._activitySaveTimeout);
                this._activitySaveTimeout = null;
            }
            try {
                localStorage.setItem('mvhs_total_interactions', this.totalInteractions.toString());
                localStorage.setItem('mvhs_last_interaction', this.lastInteraction.toString());
            } catch (e) {
                console.error("Failed to save activity tracking:", e);
            }
        }

        async setupBatteryTracking() {
            if (navigator.getBattery) {
                try {
                    const batt = await navigator.getBattery();
                    const update = () => {
                        this.batteryInfo = `${Math.round(batt.level * 100)}% (${batt.charging ? 'Charging' : 'Discharging'})`;
                    };
                    batt.addEventListener('levelchange', update);
                    batt.addEventListener('chargingchange', update);
                    update();
                } catch (e) {
                    this.batteryInfo = "UNAVAIL";
                }
            }
        }

        getOrCreateId() {
            let id = localStorage.getItem('mvhs_device_id');
            if (!id) {
                id = Math.random().toString(36).substring(2, 8).toUpperCase();
                localStorage.setItem('mvhs_device_id', id);
            }
            return id;
        }

        getOrCreateFirstSeen() {
            let fs = localStorage.getItem('mvhs_first_seen');
            if (!fs) {
                fs = Date.now();
                localStorage.setItem('mvhs_first_seen', fs);
            }
            return parseInt(fs, 10);
        }

        getBrowserInfo() {
            const ua = navigator.userAgent;
            let b = "Unknown Browser";
            if (ua.indexOf("Chrome") > -1) b = "Chrome";
            else if (ua.indexOf("Safari") > -1) b = "Safari";
            else if (ua.indexOf("Firefox") > -1) b = "Firefox";
            else if (ua.indexOf("MSIE") > -1 || !!document.documentMode) b = "IE";

            let os = "Unknown OS";
            if (ua.indexOf("Win") > -1) os = "Windows";
            else if (ua.indexOf("Mac") > -1) os = "MacOS";
            else if (ua.indexOf("Linux") > -1) os = "Linux";
            else if (ua.indexOf("Android") > -1) os = "Android";
            else if (ua.indexOf("like Mac") > -1) os = "iOS";

            return `${b} on ${os}`;
        }

        getContrastColor(hex) {
            if (!hex || hex.length !== 7) return '#ffffff';
            const r = parseInt(hex.slice(1, 3), 16);
            const g = parseInt(hex.slice(3, 5), 16);
            const b = parseInt(hex.slice(5, 7), 16);
            const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            return luminance > 0.5 ? '#000000' : '#ffffff';
        }

        updateContrast(bgColor) {
            if (!bgColor || this._lastContrastBg === bgColor) return;
            this._lastContrastBg = bgColor;
            const contrastText = this.getContrastColor(bgColor);
            const rootStyle = document.documentElement.style;
            rootStyle.setProperty('--text-color', contrastText);
            this._lastTextColor = contrastText;

            if (contrastText === '#000000') {
                rootStyle.setProperty('--pill-bg', 'rgba(255, 255, 255, 0.85)');
                rootStyle.setProperty('--pill-border', 'rgba(0, 0, 0, 0.25)');
                rootStyle.setProperty('--text-shadow', '0 1px 3px rgba(255, 255, 255, 0.5)');
            } else {
                rootStyle.setProperty('--pill-bg', 'rgba(0, 0, 0, 0.55)');
                rootStyle.setProperty('--pill-border', 'rgba(255, 255, 255, 0.2)');
                rootStyle.setProperty('--text-shadow', '0 2px 8px rgba(0, 0, 0, 0.6)');
            }
        }

        setupSync() {
            if (!this.db || !this.deviceRef) return;

            // Track time drift
            this.db.ref(".info/serverTimeOffset").on("value", (snap) => {
                this.serverOffset = snap.val() || 0;
                this.tracker.serverOffset = this.serverOffset;
                if (this.tracker && this.tracker.updateTimer !== null && typeof this.tracker.scheduleNextTick === 'function') {
                    this.tracker.updateUI(true);
                    this.tracker.scheduleNextTick();
                }
            });

            // Track global "Hold to Show Device IDs" state
            this.db.ref("global/showDeviceIDs").on("value", (snap) => {
                this.tracker.setShowDeviceIDFlash(!!snap.val());
            });

            // Track global snow override ('auto' | 'on' | 'off')
            this.db.ref("global/snowOverride").on("value", (snap) => {
                const val = snap.val();
                if (val !== null) {
                    this.tracker.setGlobalSnowOverride(val);
                }
            });

            // Track global lower-bar announcement
            this.db.ref("global/announcement").on("value", (snap) => {
                const val = snap.val();
                if (val !== null) {
                    this.tracker.setGlobalAnnouncement(val);
                }
            });

            // Track global "Clear All Device Names" reset timestamp
            this.db.ref("global/resetNamesTs").on("value", (snap) => {
                this.handleNameResetTimestamp(snap.val());
            });

            // Handle connections/disconnections
            const connectedRef = this.db.ref(".info/connected");
            connectedRef.on("value", (snap) => {
                if (snap.val() === true) {
                    this.connected = true;
                    this._staticStatusSent = false;
                    this.deviceRef.child('status/isOnline').set(true);
                    this.deviceRef.child('status/isOnline').onDisconnect().set(false);
                    this.deviceRef.child('status/lastSeen').onDisconnect().set(firebase.database.ServerValue.TIMESTAMP);
                } else {
                    this.connected = false;
                }
            });

            // Check remote status/name once on boot without subscribing to every 5s status heartbeat
            this.deviceRef.child('status/name').once('value', (snap) => {
                if (snap.val()) {
                    this._hadRemoteName = true;
                }
            });

            // Subscribe ONLY to settings and command subtrees so 5s status heartbeats NEVER trigger style recalculations
            this.deviceRef.child('settings').on('value', (snap) => {
                this._applyRemoteSettings(snap.val() || {});
            });

            this.deviceRef.child('command').on('value', (snap) => {
                this._handleRemoteCommand(snap.val());
            });

            this.setupIntervals();
        }

        _applyRemoteSettings(settings) {
            const currentSettingsJson = JSON.stringify(settings);
            if (currentSettingsJson === this._lastSettingsJson) return;
            this._lastSettingsJson = currentSettingsJson;

            if (settings.name) {
                this._hadRemoteName = true;
                if (settings.name !== this.deviceName) {
                    this.deviceName = settings.name;
                    try {
                        localStorage.setItem('mvhs_device_name', settings.name);
                    } catch (e) {}
                }
            } else if (this._hadRemoteName && this.deviceName) {
                this._hadRemoteName = false;
                this.deviceName = null;
                try {
                    localStorage.removeItem('mvhs_device_name');
                } catch (e) {}
            }

            // Diff background before mutating document.body.style
            const bgMode = settings.bgMode || 'color';
            const effectiveBgColor = settings.bgColor || '#00401e';
            const g1 = settings.bgGradient1 || '#00401e';
            const g2 = settings.bgGradient2 || '#001a0c';
            const deg = settings.bgGradientAngle || '135';
            const bgImg = settings.bgImage || '';
            const bgKey = bgMode === 'gradient'
                ? `gradient|${deg}|${g1}|${g2}`
                : bgMode === 'image' && bgImg
                    ? `image|${bgImg}|${effectiveBgColor}`
                    : `color|${effectiveBgColor}`;

            if (this._lastBgKey !== bgKey) {
                this._lastBgKey = bgKey;
                const bodyStyle = document.body.style;
                bodyStyle.backgroundImage = 'none';
                bodyStyle.backgroundSize = '';
                bodyStyle.backgroundPosition = '';
                bodyStyle.backgroundRepeat = '';

                if (bgMode === 'gradient') {
                    bodyStyle.background = `linear-gradient(${deg}deg, ${g1}, ${g2})`;
                    this.updateContrast(g1);
                    if (this.tracker.setBackgroundSolid) this.tracker.setBackgroundSolid(false);
                } else if (bgMode === 'image' && bgImg) {
                    bodyStyle.backgroundImage = `url('${bgImg}')`;
                    bodyStyle.backgroundSize = 'cover';
                    bodyStyle.backgroundPosition = 'center';
                    bodyStyle.backgroundRepeat = 'no-repeat';
                    bodyStyle.backgroundColor = effectiveBgColor;
                    this.updateContrast(effectiveBgColor);
                    if (this.tracker.setBackgroundSolid) this.tracker.setBackgroundSolid(false);
                } else {
                    bodyStyle.background = effectiveBgColor;
                    document.documentElement.style.setProperty('--bg-color', effectiveBgColor);
                    this.updateContrast(effectiveBgColor);
                    if (this.tracker.setBackgroundSolid) this.tracker.setBackgroundSolid(true);
                }
            }

            // Check if local customizations apply contrast override
            const savedLocal = localStorage.getItem('mvhs_local_customizations');
            if (savedLocal) {
                try {
                    const localCustoms = JSON.parse(savedLocal);
                    if (localCustoms.bg) {
                        this.updateContrast(localCustoms.bg);
                    }
                } catch (e) {}
            }

            // Text Color Override if explicitly provided
            const rootStyle = document.documentElement.style;
            if (settings.textColor && settings.textColor !== '#ffffff') {
                if (this._lastTextColor !== settings.textColor) {
                    this._lastTextColor = settings.textColor;
                    rootStyle.setProperty('--text-color', settings.textColor);
                }
            }

            // Progress Bar Color & Accent Animation Color (diffed)
            const barColor = settings.barColor || '#b1953a';
            if (this._lastBarColor !== barColor) {
                this._lastBarColor = barColor;
                rootStyle.setProperty('--bar-color', barColor);
            }

            const animAccentColor = settings.animAccentColor || '#ffffff';
            if (this._lastAnimAccentColor !== animAccentColor) {
                this._lastAnimAccentColor = animAccentColor;
                rootStyle.setProperty('--anim-accent-color', animAccentColor);
            }

            // Apply Time Offset
            if (settings.timeOffset !== undefined) {
                const newOffset = parseInt(settings.timeOffset, 10) || 0;
                if (this.tracker.timeOffset !== newOffset) {
                    this.tracker.timeOffset = newOffset;
                    if (this.tracker.updateTimer !== null && typeof this.tracker.scheduleNextTick === 'function') {
                        this.tracker.updateUI(true);
                        this.tracker.scheduleNextTick();
                    }
                }
            }

            // Apply Override
            if (settings.overrideText) {
                this.tracker.setOverride(settings.overrideText, settings.overrideActive);
            } else {
                this.tracker.setOverride(null, false);
            }

            // Apply Low Perf Mode
            const newLowPerf = !!settings.lowPerf;
            if (this.lowPerf !== newLowPerf) {
                this.lowPerf = newLowPerf;
                this.setupIntervals();
                this.tracker.setLowPerf(this.lowPerf);
            }

            // Customization Options
            if (localStorage.getItem('mvhs_clock_24h') === null) {
                this.tracker.setUse24HourClock(!!settings.clock24h);
            }
            if (settings.globalSnowOverride !== undefined) {
                this.tracker.setGlobalSnowOverride(settings.globalSnowOverride || 'auto');
            }
            if (settings.globalAnnouncement !== undefined) {
                this.tracker.setGlobalAnnouncement(settings.globalAnnouncement);
            }
            this.tracker.setWeatherVisible(settings.showWeather !== false);
            this.tracker.setTotalTimeVisible(settings.showTotalTime !== false);
            this.tracker.setCreditsVisible(settings.showCredits !== false);
            this.tracker.setBarStyle(settings.barStyle || 'liquid');
            this.tracker.setDeviceSnowOverride(settings.snowOverride || 'global');
            this.tracker.setDeviceAnnouncement(settings.announcementMode || 'global', settings.announcementText || '');

            // Apply persistent local customizations if saved so local front-end changes override global settings
            this.tracker.loadLocalCustomizations();
        }

        _handleRemoteCommand(command) {
            if (!command) return;

            if (command.type === 'REFRESH') {
                const lastRefresh = localStorage.getItem('mvhs_last_refresh_ts');
                if (!lastRefresh || parseInt(lastRefresh, 10) < command.ts) {
                    localStorage.setItem('mvhs_last_refresh_ts', command.ts);
                    window.location.reload();
                }
            } else if (command.type === 'HARD_RELOAD') {
                const lastHardReload = localStorage.getItem('mvhs_last_hard_reload_ts');
                if (!lastHardReload || parseInt(lastHardReload, 10) < command.ts) {
                    localStorage.setItem('mvhs_last_hard_reload_ts', command.ts);
                    window.location.href = window.location.pathname + '?v=' + Date.now();
                }
            } else if (command.type === 'RESET_NAME') {
                this.handleNameResetTimestamp(command.ts);
            }
        }

        handleNameResetTimestamp(tsVal) {
            const ts = parseInt(tsVal, 10) || 0;
            if (ts <= 0) return;
            const lastSeenReset = parseInt(localStorage.getItem('mvhs_last_name_reset_ts') || '0', 10) || 0;
            if (ts <= lastSeenReset) return;

            const hadPromptedOrNamed = !!(
                localStorage.getItem('mvhs_identify_prompted') ||
                localStorage.getItem('mvhs_device_name')
            );
            const isRecentReset = ts >= (this.sessionStart + this.serverOffset - 5000);
            try {
                localStorage.setItem('mvhs_last_name_reset_ts', String(ts));
            } catch (e) {}

            if (hadPromptedOrNamed || isRecentReset) {
                try {
                    localStorage.removeItem('mvhs_device_name');
                    localStorage.removeItem('mvhs_identify_prompted');
                } catch (e) {}
                this.deviceName = null;
                this._hadRemoteName = false;
                if (this.deviceRef) {
                    this.deviceRef.child('status/name').remove().catch(() => {});
                }
                if (this.tracker && typeof this.tracker.reopenIdentifyPrompt === 'function') {
                    this.tracker.reopenIdentifyPrompt();
                }
            }
        }

        setDeviceName(name) {
            if (!name) return;
            const trimmed = name.trim();
            if (!trimmed) return;
            const formatted = trimmed.endsWith('(write-in)') ? trimmed : `${trimmed} (write-in)`;
            this.deviceName = formatted;
            this._hadRemoteName = true;
            try {
                localStorage.setItem('mvhs_device_name', formatted);
            } catch (e) {}

            if (this.deviceRef) {
                this.deviceRef.child('status').update({
                    name: formatted
                }).catch(err => {
                    console.error("Failed to set device name in status:", err);
                });
                this.deviceRef.child('settings').update({
                    name: formatted
                }).catch(() => {});
            }
        }

        setupIntervals() {
            if (this.statusInterval) clearInterval(this.statusInterval);
            if (this.uptimeInterval) clearInterval(this.uptimeInterval);

            const statusTime = this.lowPerf ? 15000 : 5000;
            const uptimeTime = this.lowPerf ? 120000 : 30000;

            this.statusInterval = setInterval(() => this.updateStatus(), statusTime);
            this.uptimeInterval = setInterval(() => this.updateTotalUptime(), uptimeTime);
        }

        updateTotalUptime() {
            if (!this.connected || !this.deviceRef) return;
            const now = Date.now();
            const delta = Math.floor((now - this.lastTotalTick) / 1000);
            this.totalUptime += delta;
            this.lastTotalTick = now;

            try {
                localStorage.setItem('mvhs_total_uptime', String(this.totalUptime));
            } catch (e) {}
            this.deviceRef.child('status').update({
                totalUptime: this.totalUptime
            });
        }

        updateStatus() {
            if (!this.connected || !this.deviceRef || typeof firebase === 'undefined' || !firebase.database) return;
            this.flushActivity();
            const currentUptime = Math.floor((Date.now() - this.sessionStart) / 1000);
            const statusData = {
                lastSeen: firebase.database.ServerValue.TIMESTAMP,
                currentPeriod: (this.tracker && typeof this.tracker.getCurrentPeriodName === 'function')
                    ? this.tracker.getCurrentPeriodName()
                    : (this.tracker.currentPeriodName || "None"),
                currentUptime: currentUptime,
                battery: this.batteryInfo,
                visibility: document.visibilityState || "unknown",
                drift: this.serverOffset,
                totalInteractions: this.totalInteractions,
                lastInteraction: this.lastInteraction
            };

            // Send static hardware/browser metadata once per connection instead of every 5 seconds
            if (!this._staticStatusSent) {
                statusData.id = this.id;
                statusData.browser = this.browserInfo;
                statusData.firstSeen = this.firstSeen;
                statusData.touchPoints = this.maxTouchPoints;
                this._staticStatusSent = true;
            }
            if (this.deviceName) {
                statusData.name = this.deviceName;
            }
            this.deviceRef.child('status').update(statusData);
        }
    }

    MVHS.RemoteManager = RemoteManager;
})(window);
