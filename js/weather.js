(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    const WARNING_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
    const WEATHER_EXPIRE_MS = 1800000; // 30 minutes
    const WEATHER_REFRESH_MS = 600000; // 10 minutes

    class WeatherManager {
        constructor({ container, iconEl, displayEl, onSnowWeatherChange }) {
            this.container = container;
            this.iconEl = iconEl;
            this.displayEl = displayEl;
            this.onSnowWeatherChange = onSnowWeatherChange || null;

            this.weatherInterval = null;
            this.lastWeatherFetchTs = 0;
            this.lastNwsFetchTs = 0;
            this.weatherSettingVisible = true;
            this.hasWeatherData = false;
            this.isOwmSnowing = false;
            this.isNwsSnowAlert = false;
            this.isWeatherSnowing = false;
            this.hasNwsAlert = false;
            this.nwsAlertLabel = "";
            this.lastWeatherCode = null;
            this.lastWeatherIconCode = null;

            this._iconCycleTimer = null;
            this._iconSwapTimeout = null;
            this._iconShowingWarning = false;
            this._iconCycleKey = "";
            this._lastRenderedSvg = null;
            this._lastRenderedWarning = null;
            this._lastContainerDisplay = null;
            this._lastTempStr = null;
            this._isFetching = false;
            this._pausedByHidden = false;
            this._activeCycleWeatherSvg = null;
        }

        init() {
            this.updateContainerVisibility();
            this.fetchWeather();
            this.weatherInterval = setInterval(() => {
                if (!document.hidden) {
                    this.fetchWeather();
                }
            }, WEATHER_REFRESH_MS);
            window.addEventListener('online', () => {
                this.fetchWeather();
            });
        }

        refreshIfStale() {
            if (navigator.onLine === false) return;
            const age = this.lastWeatherFetchTs > 0 ? (Date.now() - this.lastWeatherFetchTs) : Infinity;
            if (!this.hasWeatherData || age >= WEATHER_REFRESH_MS) {
                this.fetchWeather();
            }
        }

        setVisible(visible) {
            this.weatherSettingVisible = !!visible;
            this.updateContainerVisibility();
        }

        filterNwsAlerts(features) {
            if (!Array.isArray(features)) return [];
            return features.filter(f => {
                const props = f && f.properties;
                if (!props) return false;
                const status = String(props.status || '').toLowerCase();
                const msgType = String(props.messageType || '').toLowerCase();
                const event = String(props.event || '').toLowerCase();
                if (status !== 'actual' || msgType === 'cancel') return false;
                return (event.includes('warning') || event.includes('advisory')) && !event.includes('watch');
            });
        }

        isSnowNwsEvent(eventName) {
            const event = String(eventName || '').toLowerCase();
            if (!event) return false;
            return (
                event.includes('blizzard') ||
                event.includes('snow squall') ||
                event.includes('winter storm') ||
                event.includes('winter weather') ||
                event.includes('lake effect snow') ||
                event.includes('snow')
            );
        }

        selectWeatherCondition(weatherList) {
            if (!Array.isArray(weatherList) || weatherList.length === 0) {
                return { isSnowing: false, code: null, iconCode: null };
            }
            const snowEntry = weatherList.find(item => item && typeof item.id === 'number' && item.id >= 600 && item.id < 700);
            const chosen = snowEntry || weatherList[0];
            return {
                isSnowing: !!snowEntry,
                code: chosen && typeof chosen.id === 'number' ? chosen.id : null,
                iconCode: chosen && typeof chosen.icon === 'string' ? chosen.icon : null
            };
        }

        syncSnowWeatherFlag() {
            const next = !!(this.isOwmSnowing || this.isNwsSnowAlert);
            this.isWeatherSnowing = next;
            if (this.onSnowWeatherChange) {
                this.onSnowWeatherChange(next);
            }
        }

        updateContainerVisibility() {
            if (!this.container) return;
            const nextDisplay = (this.weatherSettingVisible && this.hasWeatherData) ? 'inline-flex' : 'none';
            if (this._lastContainerDisplay !== nextDisplay) {
                this.container.style.display = nextDisplay;
                this._lastContainerDisplay = nextDisplay;
            }
        }

        async fetchWeather() {
            if (this._isFetching) return;
            const CONFIG = MVHS.CONFIG;

            if (CONFIG.WEATHER_API_KEY === "YOUR_OPENWEATHERMAP_API_KEY") {
                if (this.displayEl) {
                    this.displayEl.textContent = "72°";
                    this.displayEl.style.display = 'inline-block';
                    this._lastTempStr = "72°";
                }
                this.hasWeatherData = true;
                this.lastWeatherCode = null;
                this.lastWeatherIconCode = null;
                this.isOwmSnowing = false;
                this.isNwsSnowAlert = false;
                this.hasNwsAlert = false;
                this.nwsAlertLabel = "";
                this.lastWeatherFetchTs = Date.now();
                this.syncSnowWeatherFlag();
                this.updateContainerVisibility();
                this.updateWeatherIcon();
                return;
            }

            this._isFetching = true;
            try {
                // Fetch OpenWeatherMap and NWS alerts in parallel to cut network latency
                const owmUrl = `https://api.openweathermap.org/data/2.5/weather?lat=${CONFIG.LAT}&lon=${CONFIG.LON}&appid=${CONFIG.WEATHER_API_KEY}&units=imperial`;
                const nwsUrl = `https://api.weather.gov/alerts/active?point=${CONFIG.LAT},${CONFIG.LON}`;

                const [owmResult, nwsResult] = await Promise.allSettled([
                    fetch(owmUrl).then(res => {
                        if (!res.ok) throw new Error(`Weather HTTP ${res.status}`);
                        return res.json();
                    }),
                    fetch(nwsUrl, { headers: { 'Accept': 'application/geo+json' } }).then(res => {
                        if (!res.ok) return null;
                        return res.json();
                    })
                ]);

                if (owmResult.status === 'fulfilled') {
                    const data = owmResult.value;
                    if (this.displayEl && data && data.main && typeof data.main.temp === 'number') {
                        const tempStr = `${Math.round(data.main.temp)}°`;
                        if (this._lastTempStr !== tempStr) {
                            this.displayEl.textContent = tempStr;
                            this._lastTempStr = tempStr;
                        }
                        this.displayEl.style.display = 'inline-block';
                        this.lastWeatherFetchTs = Date.now();
                        this.hasWeatherData = true;

                        const cond = this.selectWeatherCondition(data.weather);
                        this.lastWeatherCode = cond.code;
                        this.lastWeatherIconCode = cond.iconCode;
                        this.isOwmSnowing = cond.isSnowing;
                    } else {
                        this._expireOwmIfStale();
                    }
                } else {
                    console.warn("Weather fetch failed", owmResult.reason);
                    this._expireOwmIfStale();
                }

                if (nwsResult.status === 'fulfilled' && nwsResult.value) {
                    const nwsData = nwsResult.value;
                    const activeWarningsOrAdvisories = this.filterNwsAlerts(nwsData.features);
                    this.hasNwsAlert = activeWarningsOrAdvisories.length > 0;
                    this.nwsAlertLabel = activeWarningsOrAdvisories
                        .map(f => f.properties && f.properties.event)
                        .filter(Boolean)
                        .join(', ');
                    this.isNwsSnowAlert = activeWarningsOrAdvisories.some(
                        f => this.isSnowNwsEvent(f && f.properties && f.properties.event)
                    );
                    this.lastNwsFetchTs = Date.now();
                } else if (nwsResult.status === 'rejected') {
                    console.warn("NWS alert fetch failed", nwsResult.reason);
                }

                this.syncSnowWeatherFlag();
                this.updateContainerVisibility();
                this.updateWeatherIcon(this.lastWeatherCode, this.lastWeatherIconCode);
            } finally {
                this._isFetching = false;
            }
        }

        _expireOwmIfStale() {
            const hasFreshWeather = this.hasWeatherData && this.lastWeatherFetchTs > 0 && (Date.now() - this.lastWeatherFetchTs <= WEATHER_EXPIRE_MS);
            if (!hasFreshWeather) {
                this.hasWeatherData = false;
                this.lastWeatherCode = null;
                this.lastWeatherIconCode = null;
                this.isOwmSnowing = false;
            }
        }

        getWarningSvg() {
            return WARNING_SVG;
        }

        getWeatherSvg(code, iconCode) {
            if (typeof code !== 'number' || Number.isNaN(code)) return null;
            const isNight = typeof iconCode === 'string' && iconCode.endsWith('n');

            if (code >= 200 && code <= 232) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 16.9A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><polyline points="13 11 9 17 15 17 11 23"/></svg>';
            }
            if ((code >= 300 && code <= 321) || (code >= 500 && code <= 531)) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/></svg>';
            }
            if (code >= 600 && code <= 622) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M8 15h.01"/><path d="M8 19h.01"/><path d="M12 17h.01"/><path d="M12 21h.01"/><path d="M16 15h.01"/><path d="M16 19h.01"/></svg>';
            }
            if (code === 701 || code === 711 || code === 721 || code === 741) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M3 19h18"/><path d="M5 22h14"/></svg>';
            }
            if (code === 800) {
                if (isNight) {
                    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
                }
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
            }
            if (code === 801 || code === 802) {
                if (isNight) {
                    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 16a3 3 0 0 1 0 6H7a5 5 0 1 1 4.9-6z"/><path d="M18.376 14.512a6 6 0 0 0 3.461-4.127c.148-.625-.659-.97-1.248-.714a4 4 0 0 1-5.259-5.26c.255-.589-.09-1.395-.716-1.248a6 6 0 0 0-4.594 5.36"/></svg>';
                }
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/></svg>';
            }
            if (code === 803 || code === 804) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>';
            }
            return null;
        }

        stopWeatherIconCycle() {
            if (this._iconCycleTimer) {
                clearInterval(this._iconCycleTimer);
                this._iconCycleTimer = null;
            }
            if (this._iconSwapTimeout) {
                clearTimeout(this._iconSwapTimeout);
                this._iconSwapTimeout = null;
            }
            this._iconCycleKey = "";
            this._activeCycleWeatherSvg = null;
            if (this.iconEl) {
                this.iconEl.classList.remove('weather-icon-fading');
            }
        }

        pauseIconCycle() {
            if (this._iconCycleTimer) {
                clearInterval(this._iconCycleTimer);
                this._iconCycleTimer = null;
                this._pausedByHidden = true;
            }
            if (this._iconSwapTimeout) {
                clearTimeout(this._iconSwapTimeout);
                this._iconSwapTimeout = null;
            }
        }

        resumeIconCycle() {
            if (this._pausedByHidden) {
                this._pausedByHidden = false;
                if (this.hasNwsAlert && this._activeCycleWeatherSvg) {
                    this._startIconCycleTimer(this._activeCycleWeatherSvg);
                }
            }
        }

        renderWeatherIconSlot(showWarning, weatherSvg) {
            if (!this.iconEl) return;
            const targetSvg = showWarning ? WARNING_SVG : (weatherSvg || '');
            const targetWarn = !!showWarning;
            if (this._lastRenderedSvg === targetSvg && this._lastRenderedWarning === targetWarn) {
                return;
            }
            this._lastRenderedSvg = targetSvg;
            this._lastRenderedWarning = targetWarn;

            if (showWarning) {
                this.iconEl.innerHTML = WARNING_SVG;
                this.iconEl.classList.add('weather-warning');
                this.iconEl.style.display = 'inline-flex';
                this.iconEl.dataset.iconState = 'warning';
            } else if (weatherSvg) {
                this.iconEl.innerHTML = weatherSvg;
                this.iconEl.classList.remove('weather-warning');
                this.iconEl.style.display = 'inline-flex';
                this.iconEl.dataset.iconState = 'weather';
            } else {
                this.iconEl.innerHTML = '';
                this.iconEl.classList.remove('weather-warning');
                this.iconEl.style.display = 'none';
                delete this.iconEl.dataset.iconState;
            }
        }

        _startIconCycleTimer(weatherSvg) {
            if (this._iconCycleTimer) clearInterval(this._iconCycleTimer);
            const swapIcon = () => {
                if (document.hidden) return;
                if (!this.hasNwsAlert || !this.iconEl) {
                    this.stopWeatherIconCycle();
                    return;
                }
                const nextShowWarning = !this._iconShowingWarning;
                this._iconShowingWarning = nextShowWarning;
                const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

                if (reducedMotion) {
                    this.renderWeatherIconSlot(nextShowWarning, weatherSvg);
                } else {
                    this.iconEl.classList.add('weather-icon-fading');
                    this._iconSwapTimeout = setTimeout(() => {
                        this._iconSwapTimeout = null;
                        if (!this.iconEl || !this.hasNwsAlert) return;
                        this.renderWeatherIconSlot(nextShowWarning, weatherSvg);
                        this.iconEl.classList.remove('weather-icon-fading');
                    }, 220);
                }
            };
            this._iconCycleTimer = setInterval(swapIcon, 3500);
        }

        updateWeatherIcon(code = this.lastWeatherCode, iconCode = this.lastWeatherIconCode) {
            if (!this.iconEl) return;
            const weatherSvg = this.getWeatherSvg(code, iconCode);

            if (this.hasNwsAlert) {
                const alertTitle = this.nwsAlertLabel
                    ? `Active Weather Alert: ${this.nwsAlertLabel}`
                    : 'Active NWS Weather Warning/Advisory';
                this.iconEl.title = alertTitle;

                if (weatherSvg) {
                    const cycleKey = `${code}|${iconCode || ''}|${this.nwsAlertLabel}`;
                    if ((this._iconCycleTimer || this._pausedByHidden) && this._iconCycleKey === cycleKey) {
                        return;
                    }

                    this.stopWeatherIconCycle();
                    this._iconCycleKey = cycleKey;
                    this._activeCycleWeatherSvg = weatherSvg;
                    this._iconShowingWarning = true;
                    this.renderWeatherIconSlot(true, weatherSvg);

                    if (!document.hidden) {
                        this._startIconCycleTimer(weatherSvg);
                    } else {
                        this._pausedByHidden = true;
                    }
                    return;
                }

                this.stopWeatherIconCycle();
                this.renderWeatherIconSlot(true, null);
                return;
            }

            this.stopWeatherIconCycle();
            this.iconEl.removeAttribute('title');
            this.renderWeatherIconSlot(false, weatherSvg);
        }

        checkExpiration(nowMs) {
            const now = nowMs || Date.now();
            if (this.lastNwsFetchTs > 0 && (now - this.lastNwsFetchTs > WEATHER_EXPIRE_MS)) {
                this.hasNwsAlert = false;
                this.nwsAlertLabel = "";
                this.isNwsSnowAlert = false;
                this.lastNwsFetchTs = 0;
                this.syncSnowWeatherFlag();
                this.updateWeatherIcon();
            }
            if (this.lastWeatherFetchTs > 0 && (now - this.lastWeatherFetchTs > WEATHER_EXPIRE_MS)) {
                this.hasWeatherData = false;
                this.lastWeatherFetchTs = 0;
                this.lastWeatherCode = null;
                this.lastWeatherIconCode = null;
                this.isOwmSnowing = false;
                this.hasNwsAlert = false;
                this.nwsAlertLabel = "";
                this.isNwsSnowAlert = false;
                this.lastNwsFetchTs = 0;
                this.stopWeatherIconCycle();
                this.updateContainerVisibility();
                this.updateWeatherIcon();
                this.syncSnowWeatherFlag();
            }
        }
    }

    MVHS.WeatherManager = WeatherManager;
})(window);
