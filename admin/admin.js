// Firebase Config
const firebaseConfig = {
  apiKey: "AIzaSyDbnzWXHsqr6rOXEq99FMYyJEgVp5QSUAo",
  authDomain: "mvhs-st.firebaseapp.com",
  databaseURL: "https://mvhs-st-default-rtdb.firebaseio.com",
  projectId: "mvhs-st",
  storageBucket: "mvhs-st.firebasestorage.app",
  messagingSenderId: "156783766681",
  appId: "1:156783766681:web:ee2d859d4372859a909c08"
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;

let currentDeviceId = null;
let devicesData = {};
window.devicesData = devicesData;

let activeSearchQuery = "";
let activeFilter = "online";
let visibleLimit = PAGE_SIZE;
let currentFilteredIds = [];
const rowElements = new Map();

let isHydrating = true;
let listenersAttached = false;
let statsCoalesceTimer = null;
let statsRafId = null;

let currentGlobalSnow = "auto";
let currentGlobalAnnouncement = { enabled: false, text: "" };

// Pre-cached inline SVG strings so dynamic rows & toasts never trigger document-wide lucide scans
const INLINE_SVGS = {
    chevronRight: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide icon-xs" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
    checkCircle: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide icon-sm" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>',
    alertCircle: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide icon-sm" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
    alertTriangle: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide icon-sm" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>'
};

// UI Elements
const loginContainer = document.getElementById('login-container');
const adminDashboard = document.getElementById('admin-dashboard');
const deviceList = document.getElementById('device-list');
const deviceCount = document.getElementById('device-count');
const deviceListFooter = document.getElementById('device-list-footer');
const loadMoreBtn = document.getElementById('load-more-btn');
const controlModal = document.getElementById('control-modal');
const inspectorEmpty = document.getElementById('inspector-empty');
const inspectorContent = document.getElementById('inspector-content');
const toastContainer = document.getElementById('toast-container');
const errorEl = document.getElementById('login-error');

// Toast Notification Helper (uses cached SVG, zero lucide.createIcons rescans)
function showToast(message, type = 'info') {
    if (!toastContainer) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    let iconSvg = INLINE_SVGS.checkCircle;
    if (type === 'error') iconSvg = INLINE_SVGS.alertCircle;
    if (type === 'warning') iconSvg = INLINE_SVGS.alertTriangle;

    toast.innerHTML = `${iconSvg}<span>${escapeHtml(message)}</span>`;
    toastContainer.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.22s ease';
        setTimeout(() => toast.remove(), 220);
    }, 3000);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function setStatusText(id, text) {
    const el = document.getElementById(id);
    if (el && el.textContent !== text) {
        el.textContent = text;
    }
}

function getDeviceBucket(device, now = Date.now()) {
    const status = device?.status;
    const isOnline = !!status?.isOnline;
    if (!isOnline) return 'offline';
    const lastInteraction = status?.lastInteraction || 0;
    const isActive = !!(lastInteraction && (now - lastInteraction < WEEK_MS));
    return isActive ? 'online' : 'inactive';
}

function getBucketRank(bucket) {
    if (bucket === 'online') return 0;
    if (bucket === 'inactive') return 1;
    return 2;
}

function formatRelativeTime(ts, now = Date.now()) {
    if (!ts) return 'Never';
    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
}

function doesDeviceMatchQuery(id, device, query) {
    if (!query) return true;
    const settings = device?.settings || {};
    const status = device?.status || {};
    const targets = [
        id,
        settings.name || status.name,
        status.browser,
        status.isOnline ? 'online' : 'offline',
        status.currentPeriod,
        status.battery,
        settings.overrideText,
        settings.bgMode,
        settings.bgImage,
        settings.snowOverride,
        settings.announcementMode
    ];

    for (let i = 0; i < targets.length; i++) {
        const val = targets[i];
        if (val !== undefined && val !== null && String(val).toLowerCase().includes(query)) {
            return true;
        }
    }
    return false;
}

function renderSkeletonRows(count = 7) {
    if (!deviceList) return;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
        const row = document.createElement('div');
        row.className = 'skeleton-row';
        row.setAttribute('aria-hidden', 'true');
        row.innerHTML = `
            <div class="skeleton-left">
                <div class="skeleton-dot"></div>
                <div class="skeleton-lines">
                    <div class="skeleton-bar w-name"></div>
                    <div class="skeleton-bar w-id"></div>
                </div>
            </div>
            <div class="skeleton-bar w-meta"></div>
        `;
        fragment.appendChild(row);
    }
    deviceList.replaceChildren(fragment);
    if (deviceListFooter) deviceListFooter.style.display = 'none';
}

function updateSummaryStats() {
    const dataStore = window.devicesData || devicesData || {};
    const ids = Object.keys(dataStore);
    const now = Date.now();

    let onlineCount = 0;
    let inactiveCount = 0;
    let offlineCount = 0;

    if (isHydrating && ids.length === 0) {
        setStatusText('stat-total', '--');
        setStatusText('stat-online', '--');
        setStatusText('stat-inactive', '--');
        setStatusText('stat-offline', '--');
        setStatusText('filter-count-online', '--');
        setStatusText('filter-count-all', '--');
        setStatusText('filter-count-inactive', '--');
        setStatusText('filter-count-offline', '--');
    } else {
        for (let i = 0; i < ids.length; i++) {
            const bucket = getDeviceBucket(dataStore[ids[i]], now);
            if (bucket === 'online') onlineCount++;
            else if (bucket === 'inactive') inactiveCount++;
            else offlineCount++;
        }

        setStatusText('stat-total', String(ids.length));
        setStatusText('stat-online', String(onlineCount));
        setStatusText('stat-inactive', String(inactiveCount));
        setStatusText('stat-offline', String(offlineCount));

        setStatusText('filter-count-online', String(onlineCount));
        setStatusText('filter-count-all', String(ids.length));
        setStatusText('filter-count-inactive', String(inactiveCount));
        setStatusText('filter-count-offline', String(offlineCount));
    }

    const snowLabels = { auto: 'Auto', on: 'Force On', off: 'Force Off' };
    setStatusText('stat-snow', snowLabels[currentGlobalSnow] || 'Auto');

    const annActive = !!(currentGlobalAnnouncement && currentGlobalAnnouncement.enabled && currentGlobalAnnouncement.text && currentGlobalAnnouncement.text.trim());
    setStatusText('stat-announcement', annActive ? 'Active' : 'Off');
}

function scheduleStatsUpdate() {
    if (statsCoalesceTimer) return;
    statsCoalesceTimer = setTimeout(() => {
        statsCoalesceTimer = null;
        if (statsRafId) cancelAnimationFrame(statsRafId);
        statsRafId = requestAnimationFrame(() => {
            statsRafId = null;
            updateSummaryStats();
        });
    }, 200);
}

// Initialize Firebase
firebase.initializeApp(firebaseConfig);

// Render static Lucide icons once on initial load
if (window.lucide) {
    window.lucide.createIcons();
}

// Auth State Observer
firebase.auth().onAuthStateChanged((user) => {
    if (user && adminDashboard && adminDashboard.style.display === 'none') {
        initDashboard();
    }
});

// Login Logic
const loginForm = document.getElementById('login-form');
const performLogin = () => {
    const email = document.getElementById('admin-email').value.trim();
    const pwd = document.getElementById('admin-password').value;

    errorEl.textContent = "Signing in...";

    firebase.auth().signInWithEmailAndPassword(email, pwd)
        .catch((error) => {
            console.error("Login failed", error);
            errorEl.textContent = error.message;
        });
};

if (loginForm) {
    loginForm.addEventListener('submit', (e) => {
        e.preventDefault();
        performLogin();
    });
} else {
    const loginBtn = document.getElementById('login-btn');
    if (loginBtn) loginBtn.addEventListener('click', performLogin);
}

function setupGlobalControlsToggle() {
    const section = document.getElementById('global-controls-section');
    const toggleBtn = document.getElementById('global-controls-toggle');
    if (!section || !toggleBtn) return;

    toggleBtn.addEventListener('click', () => {
        const isCollapsed = section.classList.toggle('mobile-collapsed');
        toggleBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    });
}

function initDashboard() {
    if (loginContainer) loginContainer.style.display = 'none';
    if (adminDashboard) adminDashboard.style.display = 'flex';

    setupGlobalControlsToggle();
    setupScheduleCalendar(db);

    // Render static dashboard icons once and initialize custom selects/color pickers
    if (window.lucide) {
        window.lucide.createIcons();
    }
    if (window.enhanceAllCustomUi) {
        window.enhanceAllCustomUi(adminDashboard);
    }

    // Show immediate skeleton loading placeholders while Firebase hydrates
    isHydrating = true;
    updateSummaryStats();
    renderSkeletonRows(7);

    const db = firebase.database();

    // Global Mode Toggle Logic
    const globalBgMode = document.getElementById('global-bg-mode');
    const globalBgColorGroup = document.getElementById('global-bg-color-group');
    const globalBgGradientGroup = document.getElementById('global-bg-gradient-group');
    const globalBgImageGroup = document.getElementById('global-bg-image-group');

    const syncGlobalBgModeFields = () => {
        const mode = globalBgMode.value;
        globalBgColorGroup.style.display = mode === 'color' ? 'contents' : 'none';
        globalBgGradientGroup.style.display = mode === 'gradient' ? 'contents' : 'none';
        globalBgImageGroup.style.display = mode === 'image' ? 'block' : 'none';
    };
    globalBgMode.addEventListener('change', syncGlobalBgModeFields);
    syncGlobalBgModeFields();

    // Inspector Mode Toggle Logic
    const modalBgMode = document.getElementById('modal-bg-mode');
    const modalBgColorGroup = document.getElementById('modal-bg-color-group');
    const modalBgGradientGroup = document.getElementById('modal-bg-gradient-group');
    const modalBgImageGroup = document.getElementById('modal-bg-image-group');

    modalBgMode.addEventListener('change', () => {
        const mode = modalBgMode.value;
        modalBgColorGroup.style.display = mode === 'color' ? 'block' : 'none';
        modalBgGradientGroup.style.display = mode === 'gradient' ? 'block' : 'none';
        modalBgImageGroup.style.display = mode === 'image' ? 'block' : 'none';
    });

    // Inspector Device Announcement Mode Toggle
    const devAnnMode = document.getElementById('input-device-announcement-mode');
    const devAnnGroup = document.getElementById('modal-device-announcement-group');
    if (devAnnMode && devAnnGroup) {
        devAnnMode.addEventListener('change', () => {
            devAnnGroup.style.display = devAnnMode.value === 'custom' ? 'flex' : 'none';
        });
    }

    // Hold to Show Device IDs logic
    const holdIdentifyBtn = document.getElementById('hold-identify-btn');
    if (holdIdentifyBtn) {
        let isHolding = false;
        const setHoldState = (active) => {
            if (isHolding === active) return;
            isHolding = active;
            if (active) {
                holdIdentifyBtn.classList.add('active');
                db.ref('global/showDeviceIDs').set(true)
                    .catch(err => showToast("Failed to activate ID Flash: " + err.message, 'error'));
            } else {
                holdIdentifyBtn.classList.remove('active');
                db.ref('global/showDeviceIDs').set(false)
                    .catch(err => showToast("Failed to deactivate ID Flash: " + err.message, 'error'));
            }
        };

        holdIdentifyBtn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            holdIdentifyBtn.setPointerCapture(e.pointerId);
            setHoldState(true);
        });
        holdIdentifyBtn.addEventListener('pointerup', (e) => {
            e.preventDefault();
            setHoldState(false);
        });
        holdIdentifyBtn.addEventListener('pointercancel', () => setHoldState(false));
        holdIdentifyBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const applyUpdatesToDevices = (buildDeviceUpdates, bestEffortGlobal) => {
        const dataStore = window.devicesData || devicesData || {};
        const deviceIds = Object.keys(dataStore);
        const updates = {};
        deviceIds.forEach(id => buildDeviceUpdates(updates, id, dataStore[id]));

        if (typeof bestEffortGlobal === 'function') {
            Promise.resolve(bestEffortGlobal()).catch(() => {});
        }

        if (Object.keys(updates).length === 0) {
            return Promise.resolve({ count: 0, deviceIds, dataStore });
        }
        return db.ref().update(updates).then(() => ({ count: deviceIds.length, deviceIds, dataStore }));
    };

    // Clear All Device Names & Re-Prompt "Who's this?"
    const clearAllNamesBtn = document.getElementById('clear-all-names-btn');
    if (clearAllNamesBtn) {
        clearAllNamesBtn.addEventListener('click', () => {
            const dataStore = window.devicesData || devicesData || {};
            const deviceIds = Object.keys(dataStore);
            if (!confirm(`Clear ALL device names (${deviceIds.length} devices) and ask everyone "Who's this?" again?`)) {
                return;
            }
            const ts = Date.now();
            applyUpdatesToDevices(
                (updates, id, device) => {
                    updates[`devices/${id}/settings/name`] = null;
                    if (device && device.status && device.status.name !== undefined) {
                        updates[`devices/${id}/status/name`] = null;
                    }
                    updates[`devices/${id}/command`] = { type: 'RESET_NAME', ts };
                },
                () => db.ref('global/resetNamesTs').set(ts)
            )
                .then(({ dataStore: store, deviceIds: ids }) => {
                    ids.forEach(id => {
                        const dev = store[id];
                        if (!dev) return;
                        if (dev.settings) delete dev.settings.name;
                        if (dev.status) delete dev.status.name;
                    });
                    renderDevices({ preserveScroll: true });
                    if (currentDeviceId) {
                        updateModalData(currentDeviceId, true);
                    }
                    showToast("All device names cleared! Displays will re-prompt.");
                })
                .catch(e => showToast("Error: " + e.message, 'error'));
        });
    }

    // Reset Global Defaults
    const resetDefaultsBtn = document.getElementById('reset-defaults-btn');
    if (resetDefaultsBtn) {
        resetDefaultsBtn.addEventListener('click', () => {
            const dataStore = window.devicesData || devicesData || {};
            const deviceIds = Object.keys(dataStore);
            if (!confirm(`Reset global snow override and restore default green/gold MVHS theme on ALL (${deviceIds.length}) displays?`)) {
                return;
            }
            const ts = Date.now();
            const resetAnnPayload = { enabled: false, text: '', updatedAt: ts };
            applyUpdatesToDevices(
                (updates, id) => {
                    updates[`devices/${id}/settings/bgMode`] = 'color';
                    updates[`devices/${id}/settings/bgColor`] = '#00401e';
                    updates[`devices/${id}/settings/bgGradient1`] = '#00401e';
                    updates[`devices/${id}/settings/bgGradient2`] = '#001a0c';
                    updates[`devices/${id}/settings/bgGradientAngle`] = '135';
                    updates[`devices/${id}/settings/bgImage`] = '';
                    updates[`devices/${id}/settings/barColor`] = '#b1953a';
                    updates[`devices/${id}/settings/textColor`] = '#ffffff';
                    updates[`devices/${id}/settings/animAccentColor`] = '#ffffff';
                    updates[`devices/${id}/settings/barStyle`] = 'liquid';
                    updates[`devices/${id}/settings/clock24h`] = false;
                    updates[`devices/${id}/settings/snowOverride`] = 'global';
                    updates[`devices/${id}/settings/announcementMode`] = 'global';
                    updates[`devices/${id}/settings/globalSnowOverride`] = 'auto';
                    updates[`devices/${id}/settings/globalAnnouncement`] = resetAnnPayload;
                },
                () => Promise.all([
                    db.ref('global/snowOverride').set('auto').catch(() => {}),
                    db.ref('global/announcement').set(resetAnnPayload).catch(() => {})
                ])
            )
                .then(() => {
                    updateSnowButtonsUI('auto');
                    updateAnnouncementUI(resetAnnPayload);
                    document.querySelectorAll('.btn-reset').forEach(b => b.click());
                    globalBgMode.value = 'color';
                    syncGlobalBgModeFields();
                    if (globalBgMode._updateCustomSelect) globalBgMode._updateCustomSelect();
                    const barStyle = document.getElementById('global-bar-style');
                    barStyle.value = 'liquid';
                    if (barStyle._updateCustomSelect) barStyle._updateCustomSelect();
                    const clockFmt = document.getElementById('global-clock-format');
                    clockFmt.value = '12';
                    if (clockFmt._updateCustomSelect) clockFmt._updateCustomSelect();
                    setStatusText('global-theme-status', 'Defaults restored across all devices.');
                    showToast("Default MVHS theme and settings restored!");
                })
                .catch(e => showToast("Error: " + e.message, 'error'));
        });
    }

    // Snow Override Segmented Control
    const snowBtns = document.querySelectorAll('.seg-btn[data-snow]');
    let hasGlobalSnowFromRoot = false;
    const updateSnowButtonsUI = (mode) => {
        const valid = ['auto', 'on', 'off'];
        currentGlobalSnow = valid.includes(mode) ? mode : 'auto';
        snowBtns.forEach(b => {
            const active = b.getAttribute('data-snow') === currentGlobalSnow;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const descriptions = {
            auto: 'Mode: Auto (follows weather)',
            on: 'Mode: Force On (high-perf)',
            off: 'Mode: Force Off (disabled)'
        };
        setStatusText('snow-override-status', descriptions[currentGlobalSnow]);
        updateSummaryStats();
    };

    db.ref('global/snowOverride').on('value', (snap) => {
        const val = snap.val();
        if (val !== null) {
            hasGlobalSnowFromRoot = true;
            updateSnowButtonsUI(val);
        }
    });

    snowBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-snow');
            updateSnowButtonsUI(mode);
            applyUpdatesToDevices(
                (updates, id) => {
                    updates[`devices/${id}/settings/globalSnowOverride`] = mode;
                },
                () => db.ref('global/snowOverride').set(mode)
            )
                .then(() => showToast(`Snow override set to: ${mode.toUpperCase()}`))
                .catch(e => showToast("Error: " + e.message, 'error'));
        });
    });

    // Global Lower-Bar Announcement
    const annEnabledEl = document.getElementById('input-announcement-enabled');
    const annTextEl = document.getElementById('input-announcement-text');
    const saveAnnBtn = document.getElementById('save-announcement-btn');
    const clearAnnBtn = document.getElementById('clear-announcement-btn');
    let hasGlobalAnnFromRoot = false;

    const updateAnnouncementCounter = () => {
        const len = annTextEl ? annTextEl.value.length : 0;
        setStatusText('announcement-char-count', `${len} / 200`);
    };

    const updateAnnouncementUI = (val) => {
        const safeVal = (val && typeof val === 'object') ? val : { enabled: false, text: '' };
        currentGlobalAnnouncement = {
            enabled: !!safeVal.enabled,
            text: typeof safeVal.text === 'string' ? safeVal.text : ''
        };
        if (annEnabledEl) annEnabledEl.checked = currentGlobalAnnouncement.enabled;
        if (annTextEl && document.activeElement !== annTextEl) {
            annTextEl.value = currentGlobalAnnouncement.text;
        }
        updateAnnouncementCounter();
        const isLive = currentGlobalAnnouncement.enabled && currentGlobalAnnouncement.text.trim().length > 0;
        setStatusText(
            'announcement-status',
            isLive
                ? 'Active on lower bar'
                : (currentGlobalAnnouncement.enabled ? 'Enabled (empty text)' : 'Currently disabled')
        );
        updateSummaryStats();
    };

    if (annTextEl) {
        annTextEl.addEventListener('input', updateAnnouncementCounter);
    }

    db.ref('global/announcement').on('value', (snap) => {
        const val = snap.val();
        if (val !== null) {
            hasGlobalAnnFromRoot = true;
            updateAnnouncementUI(val);
        }
    });

    if (saveAnnBtn) {
        saveAnnBtn.addEventListener('click', () => {
            const enabled = annEnabledEl ? annEnabledEl.checked : false;
            const text = annTextEl ? annTextEl.value.trim() : '';
            const payload = { enabled, text, updatedAt: Date.now() };
            updateAnnouncementUI(payload);
            applyUpdatesToDevices(
                (updates, id) => {
                    updates[`devices/${id}/settings/globalAnnouncement`] = payload;
                },
                () => db.ref('global/announcement').set(payload)
            )
                .then(() => showToast(enabled && text ? "Announcement saved & enabled!" : "Announcement saved."))
                .catch(e => showToast("Error: " + e.message, 'error'));
        });
    }

    if (clearAnnBtn) {
        clearAnnBtn.addEventListener('click', () => {
            if (annEnabledEl) annEnabledEl.checked = false;
            if (annTextEl) annTextEl.value = '';
            const payload = { enabled: false, text: '', updatedAt: Date.now() };
            updateAnnouncementUI(payload);
            applyUpdatesToDevices(
                (updates, id) => {
                    updates[`devices/${id}/settings/globalAnnouncement`] = payload;
                },
                () => db.ref('global/announcement').set(payload)
            )
                .then(() => showToast("Announcement cleared."))
                .catch(e => showToast("Error: " + e.message, 'error'));
        });
    }

    // Filter Buttons
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const nextFilter = e.currentTarget.getAttribute('data-filter');
            if (!nextFilter || nextFilter === activeFilter) return;
            document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
            e.currentTarget.classList.add('active');
            activeFilter = nextFilter;
            visibleLimit = PAGE_SIZE;
            renderDevices();
        });
    });

    // Search Controls
    const searchInput = document.getElementById('search-input');
    const clearSearchBtn = document.getElementById('clear-search-btn');

    const performSearch = () => {
        activeSearchQuery = searchInput.value.trim().toLowerCase();
        clearSearchBtn.style.display = activeSearchQuery ? 'inline-flex' : 'none';
        visibleLimit = PAGE_SIZE;
        renderDevices();
    };

    searchInput.addEventListener('input', performSearch);
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        activeSearchQuery = '';
        clearSearchBtn.style.display = 'none';
        visibleLimit = PAGE_SIZE;
        renderDevices();
    });

    // Pagination Load More
    if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', () => {
            const prevLimit = visibleLimit;
            visibleLimit += PAGE_SIZE;
            appendPaginatedRows(prevLimit, visibleLimit);
        });
    }

    // Global Actions - Refresh All
    document.getElementById('refresh-all-btn').addEventListener('click', () => {
        const dataStore = window.devicesData || devicesData || {};
        const deviceIds = Object.keys(dataStore);
        if (deviceIds.length === 0) return;

        if (confirm(`Refresh ALL (${deviceIds.length}) connected displays?`)) {
            const updates = {};
            const ts = Date.now();
            deviceIds.forEach(id => {
                updates[`devices/${id}/command`] = { type: 'REFRESH', ts: ts };
            });
            db.ref().update(updates)
                .then(() => showToast("Refresh command sent to all devices!"))
                .catch(e => showToast("Error: " + e.message, 'error'));
        }
    });

    // Global Actions - Hard Reload All
    document.getElementById('hard-reload-all-btn').addEventListener('click', () => {
        const dataStore = window.devicesData || devicesData || {};
        const deviceIds = Object.keys(dataStore);
        if (deviceIds.length === 0) return;

        if (confirm(`Hard Reload ALL (${deviceIds.length}) connected displays?`)) {
            const updates = {};
            const ts = Date.now();
            deviceIds.forEach(id => {
                updates[`devices/${id}/command`] = { type: 'HARD_RELOAD', ts: ts };
            });
            db.ref().update(updates)
                .then(() => showToast("Hard reload command sent to all devices!"))
                .catch(e => showToast("Error: " + e.message, 'error'));
        }
    });

    // Save Global Theme to All
    document.getElementById('save-global-theme-btn').addEventListener('click', () => {
        const dataStore = window.devicesData || devicesData || {};
        const deviceIds = Object.keys(dataStore);
        if (deviceIds.length === 0) return;

        const mode = document.getElementById('global-bg-mode').value;
        const bg = document.getElementById('input-global-bg').value;
        const grad1 = document.getElementById('input-global-grad1').value;
        const grad2 = document.getElementById('input-global-grad2').value;
        const gradDeg = document.getElementById('input-global-grad-deg').value || "135";
        const bgImage = document.getElementById('input-global-bg-image').value.trim();
        const bar = document.getElementById('input-global-bar').value;
        const textColor = document.getElementById('input-global-text-color').value;
        const animAccent = document.getElementById('input-global-anim-accent').value;
        const barStyle = document.getElementById('global-bar-style').value;
        const clock24h = document.getElementById('global-clock-format').value === '24';

        if (confirm(`Apply this theme to ALL (${deviceIds.length}) displays?`)) {
            const updates = {};
            deviceIds.forEach(id => {
                updates[`devices/${id}/settings/bgMode`] = mode;
                updates[`devices/${id}/settings/bgColor`] = bg;
                updates[`devices/${id}/settings/bgGradient1`] = grad1;
                updates[`devices/${id}/settings/bgGradient2`] = grad2;
                updates[`devices/${id}/settings/bgGradientAngle`] = gradDeg;
                updates[`devices/${id}/settings/bgImage`] = bgImage;
                updates[`devices/${id}/settings/barColor`] = bar;
                updates[`devices/${id}/settings/textColor`] = textColor;
                updates[`devices/${id}/settings/animAccentColor`] = animAccent;
                updates[`devices/${id}/settings/barStyle`] = barStyle;
                updates[`devices/${id}/settings/clock24h`] = clock24h;
            });

            db.ref().update(updates)
                .then(() => {
                    setStatusText('global-theme-status', `Applied to ${deviceIds.length} displays`);
                    showToast("Theme applied to all devices!");
                })
                .catch(e => showToast("Error: " + e.message, 'error'));
        }
    });

    // Handle Reset Buttons
    document.querySelectorAll('.btn-reset').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const targetId = e.currentTarget.getAttribute('data-target');
            const defaultValue = e.currentTarget.getAttribute('data-default');
            const targetEl = document.getElementById(targetId);
            if (targetEl) {
                targetEl.value = defaultValue;
                targetEl.dispatchEvent(new Event('input', { bubbles: true }));
                targetEl.dispatchEvent(new Event('change', { bubbles: true }));
                if (targetEl._updateCustomColor) {
                    targetEl._updateCustomColor();
                }
            }
        });
    });

    // Hydrate once quickly, then listen incrementally with child_added / child_changed / child_removed
    const devicesRef = db.ref('devices');
    devicesRef.once('value', (snap) => {
        devicesData = snap.val() || {};
        window.devicesData = devicesData;
        isHydrating = false;

        if (!hasGlobalSnowFromRoot || !hasGlobalAnnFromRoot) {
            let fallbackSnow = null;
            let fallbackAnn = null;
            for (const dev of Object.values(devicesData)) {
                const s = dev && dev.settings;
                if (!s) continue;
                if (!fallbackSnow && s.globalSnowOverride !== undefined) {
                    fallbackSnow = s.globalSnowOverride;
                }
                if (!fallbackAnn && s.globalAnnouncement && typeof s.globalAnnouncement === 'object') {
                    fallbackAnn = s.globalAnnouncement;
                }
                if (fallbackSnow && fallbackAnn) break;
            }
            if (!hasGlobalSnowFromRoot && fallbackSnow) {
                updateSnowButtonsUI(fallbackSnow);
            }
            if (!hasGlobalAnnFromRoot && fallbackAnn) {
                updateAnnouncementUI(fallbackAnn);
            }
        }

        updateSummaryStats();
        renderDevices();

        if (!listenersAttached) {
            listenersAttached = true;

            devicesRef.on('child_added', (childSnap) => {
                const id = childSnap.key;
                if (Object.prototype.hasOwnProperty.call(devicesData, id)) {
                    return;
                }
                handleDeviceAdded(id, childSnap.val());
            });

            devicesRef.on('child_changed', (childSnap) => {
                handleDeviceChanged(childSnap.key, childSnap.val());
            });

            devicesRef.on('child_removed', (childSnap) => {
                handleDeviceRemoved(childSnap.key);
            });
        }
    }, (err) => {
        isHydrating = false;
        console.error("Failed to load devices:", err);
        showToast("Failed to load devices: " + err.message, 'error');
        updateSummaryStats();
        renderDevices();
    });
}

function handleDeviceAdded(id, device) {
    const dataStore = window.devicesData || devicesData;
    dataStore[id] = device || {};
    devicesData = dataStore;
    window.devicesData = dataStore;

    scheduleStatsUpdate();

    const now = Date.now();
    const bucket = getDeviceBucket(device, now);
    const matchesFilter = activeFilter === 'all' || bucket === activeFilter;
    const matchesSearch = doesDeviceMatchQuery(id, device, activeSearchQuery);

    if (matchesFilter && matchesSearch) {
        renderDevices({ preserveScroll: true });
    }
}

function handleDeviceChanged(id, newDevice) {
    const dataStore = window.devicesData || devicesData;
    const prevDevice = dataStore[id];
    if (!prevDevice) {
        handleDeviceAdded(id, newDevice);
        return;
    }

    const now = Date.now();
    const prevBucket = getDeviceBucket(prevDevice, now);
    const newBucket = getDeviceBucket(newDevice, now);
    const prevMatchesSearch = doesDeviceMatchQuery(id, prevDevice, activeSearchQuery);
    const newMatchesSearch = doesDeviceMatchQuery(id, newDevice, activeSearchQuery);

    dataStore[id] = newDevice || {};
    scheduleStatsUpdate();

    const bucketChanged = prevBucket !== newBucket;
    const searchMatchChanged = prevMatchesSearch !== newMatchesSearch;
    const affectsActiveView = (activeFilter === 'all') ||
        (prevBucket === activeFilter) ||
        (newBucket === activeFilter);

    if (!bucketChanged && !searchMatchChanged) {
        // Surgical in-place DOM patch of only this single row
        const existingRow = rowElements.get(id);
        if (existingRow) {
            patchDeviceRow(existingRow, id, newDevice, now);
        }
    } else if (affectsActiveView && (prevMatchesSearch || newMatchesSearch)) {
        renderDevices({ preserveScroll: true });
    }

    // Surgical Inspector Metadata update: never overwrite unsaved form inputs
    if (currentDeviceId === id) {
        updateModalData(id, false);
    }
}

function handleDeviceRemoved(id) {
    const dataStore = window.devicesData || devicesData;
    if (!Object.prototype.hasOwnProperty.call(dataStore, id)) return;

    delete dataStore[id];
    scheduleStatsUpdate();

    const existingRow = rowElements.get(id);
    if (existingRow) {
        existingRow.remove();
        rowElements.delete(id);
    }

    const idx = currentFilteredIds.indexOf(id);
    if (idx !== -1) {
        currentFilteredIds.splice(idx, 1);
        if (deviceCount) deviceCount.textContent = String(currentFilteredIds.length);
        updatePaginationFooter();
        if (currentFilteredIds.length === 0) {
            renderDevices();
        }
    }

    if (currentDeviceId === id) {
        closeInspector();
    }
}

function getRowSnapshot(id, device, now) {
    const bucket = getDeviceBucket(device, now);
    const status = device?.status || {};
    const settings = device?.settings || {};
    const name = settings.name || status.name || "Unnamed Device";

    const bgMode = settings.bgMode || 'color';
    const bgColor = (settings.bgColor || '#00401e').toLowerCase();
    const barColor = (settings.barColor || '#b1953a').toLowerCase();
    const textColor = (settings.textColor || '#ffffff').toLowerCase();
    const hasCustomTheme = bgMode !== 'color' || bgColor !== '#00401e' || barColor !== '#b1953a' || textColor !== '#ffffff';
    const swatchColor = bgColor !== '#00401e' ? (settings.bgColor || '#00401e') : (settings.barColor || '#b1953a');

    const hasOverrideMsg = !!(settings.overrideActive && settings.overrideText);
    const hasSnowOverride = !!(settings.snowOverride && settings.snowOverride !== 'global');
    const hasAnnOverride = !!(settings.announcementMode && settings.announcementMode !== 'global');
    const overrideLabel = hasOverrideMsg
        ? 'Override'
        : (hasSnowOverride ? `Snow:${settings.snowOverride}` : (hasAnnOverride ? `Ann:${settings.announcementMode}` : ''));

    const timeOffset = parseInt(settings.timeOffset, 10) || 0;
    const offsetLabel = timeOffset !== 0 ? `${timeOffset > 0 ? '+' : ''}${timeOffset}m` : '';

    const period = status.currentPeriod;
    const isOnline = bucket !== 'offline';
    const submeta = (isOnline && period && period !== 'None')
        ? period
        : formatRelativeTime(status.lastSeen || 0, now);

    return {
        bucket,
        name,
        hasCustomTheme,
        swatchColor,
        overrideLabel,
        offsetLabel,
        submeta
    };
}

function createDeviceRow(id, device, now) {
    const snap = getRowSnapshot(id, device, now);

    const row = document.createElement('div');
    row.className = 'device-row' + (currentDeviceId === id ? ' selected' : '');
    row.dataset.deviceId = id;
    row.tabIndex = 0;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', currentDeviceId === id ? 'true' : 'false');
    row.setAttribute('aria-label', `Configure ${snap.name} (${id})`);

    const left = document.createElement('div');
    left.className = 'row-left';

    const dot = document.createElement('span');
    dot.className = `status-dot ${snap.bucket}`;
    dot.setAttribute('aria-hidden', 'true');

    const main = document.createElement('div');
    main.className = 'row-main';

    const titleLine = document.createElement('div');
    titleLine.className = 'row-title-line';

    const nameEl = document.createElement('span');
    nameEl.className = 'row-name';
    nameEl.textContent = snap.name;

    const swatchEl = document.createElement('span');
    swatchEl.className = 'row-swatch';
    swatchEl.title = 'Custom theme active';
    if (snap.hasCustomTheme) {
        swatchEl.style.backgroundColor = snap.swatchColor;
    } else {
        swatchEl.style.display = 'none';
    }

    const overrideEl = document.createElement('span');
    overrideEl.className = 'row-override-tag';
    if (snap.overrideLabel) {
        overrideEl.textContent = snap.overrideLabel;
    } else {
        overrideEl.style.display = 'none';
    }

    titleLine.append(nameEl, swatchEl, overrideEl);

    const metaLine = document.createElement('div');
    metaLine.className = 'row-meta-line';

    const idEl = document.createElement('span');
    idEl.className = 'row-id';
    idEl.textContent = id;

    metaLine.appendChild(idEl);
    main.append(titleLine, metaLine);
    left.append(dot, main);

    const right = document.createElement('div');
    right.className = 'row-right';

    const offsetEl = document.createElement('span');
    offsetEl.className = 'row-offset';
    if (snap.offsetLabel) {
        offsetEl.textContent = snap.offsetLabel;
    } else {
        offsetEl.style.display = 'none';
    }

    const submetaEl = document.createElement('span');
    submetaEl.className = 'row-submeta';
    submetaEl.textContent = snap.submeta;

    const chevronEl = document.createElement('span');
    chevronEl.className = 'row-chevron';
    chevronEl.innerHTML = INLINE_SVGS.chevronRight;

    right.append(offsetEl, submetaEl, chevronEl);
    row.append(left, right);

    row._refs = { dot, nameEl, swatchEl, overrideEl, offsetEl, submetaEl };
    row._state = snap;

    row.addEventListener('click', () => openControlModal(id));
    row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openControlModal(id);
        }
    });

    return row;
}

function patchDeviceRow(row, id, device, now = Date.now()) {
    const refs = row._refs;
    const prev = row._state;
    if (!refs || !prev) return;

    const next = getRowSnapshot(id, device, now);

    if (next.bucket !== prev.bucket) {
        refs.dot.className = `status-dot ${next.bucket}`;
    }
    if (next.name !== prev.name) {
        refs.nameEl.textContent = next.name;
        row.setAttribute('aria-label', `Configure ${next.name} (${id})`);
    }
    if (next.hasCustomTheme !== prev.hasCustomTheme || next.swatchColor !== prev.swatchColor) {
        if (next.hasCustomTheme) {
            refs.swatchEl.style.display = '';
            refs.swatchEl.style.backgroundColor = next.swatchColor;
        } else {
            refs.swatchEl.style.display = 'none';
        }
    }
    if (next.overrideLabel !== prev.overrideLabel) {
        if (next.overrideLabel) {
            refs.overrideEl.style.display = '';
            refs.overrideEl.textContent = next.overrideLabel;
        } else {
            refs.overrideEl.style.display = 'none';
        }
    }
    if (next.offsetLabel !== prev.offsetLabel) {
        if (next.offsetLabel) {
            refs.offsetEl.style.display = '';
            refs.offsetEl.textContent = next.offsetLabel;
        } else {
            refs.offsetEl.style.display = 'none';
        }
    }
    if (next.submeta !== prev.submeta) {
        refs.submetaEl.textContent = next.submeta;
    }

    row._state = next;
}

function updatePaginationFooter() {
    if (!deviceListFooter || !loadMoreBtn) return;
    const renderedCount = Math.min(visibleLimit, currentFilteredIds.length);
    const remaining = currentFilteredIds.length - renderedCount;
    if (remaining > 0) {
        const nextBatch = Math.min(PAGE_SIZE, remaining);
        loadMoreBtn.textContent = `Load ${nextBatch} more (${remaining} remaining)`;
        deviceListFooter.style.display = 'block';
    } else {
        deviceListFooter.style.display = 'none';
    }
}

function appendPaginatedRows(startIndex, endIndex) {
    if (!deviceList) return;
    const dataStore = window.devicesData || devicesData;
    const now = Date.now();
    const slice = currentFilteredIds.slice(startIndex, endIndex);
    if (slice.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < slice.length; i++) {
        const id = slice[i];
        const row = createDeviceRow(id, dataStore[id], now);
        rowElements.set(id, row);
        fragment.appendChild(row);
    }
    deviceList.appendChild(fragment);
    updatePaginationFooter();
}

function renderDevices({ preserveScroll = false } = {}) {
    if (isHydrating || !deviceList) return;

    const prevScrollTop = preserveScroll ? deviceList.scrollTop : 0;
    const dataStore = window.devicesData || devicesData || {};
    const allIds = Object.keys(dataStore);
    const now = Date.now();

    const filtered = [];
    for (let i = 0; i < allIds.length; i++) {
        const id = allIds[i];
        const device = dataStore[id] || {};
        if (activeFilter !== 'all') {
            const bucket = getDeviceBucket(device, now);
            if (bucket !== activeFilter) continue;
        }
        if (activeSearchQuery && !doesDeviceMatchQuery(id, device, activeSearchQuery)) {
            continue;
        }
        filtered.push(id);
    }

    // Sort: Online, then Inactive, then Offline, then by ID
    filtered.sort((a, b) => {
        const rankA = getBucketRank(getDeviceBucket(dataStore[a], now));
        const rankB = getBucketRank(getDeviceBucket(dataStore[b], now));
        if (rankA !== rankB) return rankA - rankB;
        return a.localeCompare(b);
    });

    currentFilteredIds = filtered;
    if (deviceCount) deviceCount.textContent = String(filtered.length);

    rowElements.clear();

    if (filtered.length === 0) {
        const msg = activeSearchQuery || activeFilter !== 'all'
            ? 'No displays match the current filter or search.'
            : 'No displays found in database.';
        deviceList.innerHTML = `<p class="empty-msg">${msg}</p>`;
        updatePaginationFooter();
        return;
    }

    const sliceEnd = Math.min(visibleLimit, filtered.length);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < sliceEnd; i++) {
        const id = filtered[i];
        const row = createDeviceRow(id, dataStore[id], now);
        rowElements.set(id, row);
        fragment.appendChild(row);
    }

    deviceList.replaceChildren(fragment);
    updatePaginationFooter();

    if (preserveScroll) {
        deviceList.scrollTop = prevScrollTop;
    } else {
        deviceList.scrollTop = 0;
    }
}

function openControlModal(id) {
    if (!id) return;
    const prevId = currentDeviceId;
    currentDeviceId = id;

    if (prevId && prevId !== id && rowElements.has(prevId)) {
        const prevRow = rowElements.get(prevId);
        prevRow.classList.remove('selected');
        prevRow.setAttribute('aria-selected', 'false');
    }
    if (rowElements.has(id)) {
        const nextRow = rowElements.get(id);
        nextRow.classList.add('selected');
        nextRow.setAttribute('aria-selected', 'true');
    }

    updateModalData(id, true);

    if (inspectorEmpty) inspectorEmpty.style.display = 'none';
    if (inspectorContent) inspectorContent.style.display = 'flex';
    if (controlModal) controlModal.classList.add('mobile-open');

    if (window.enhanceAllCustomUi && controlModal) {
        window.enhanceAllCustomUi(controlModal);
    }
}

function closeInspector() {
    if (currentDeviceId && rowElements.has(currentDeviceId)) {
        const row = rowElements.get(currentDeviceId);
        row.classList.remove('selected');
        row.setAttribute('aria-selected', 'false');
    }
    currentDeviceId = null;

    if (controlModal) controlModal.classList.remove('mobile-open');
    if (inspectorContent) inspectorContent.style.display = 'none';
    if (inspectorEmpty) inspectorEmpty.style.display = 'flex';
}

function updateModalData(id, updateInputs = false) {
    const dataStore = window.devicesData || devicesData;
    const device = dataStore[id];
    if (!device) return;
    const settings = device.settings || {};
    const status = device.status || {};

    setStatusText('modal-device-name', settings.name || status.name || "Unnamed Device");
    setStatusText('modal-device-id', id);

    const badgeEl = document.getElementById('modal-status-badge');
    if (badgeEl) {
        const bucket = getDeviceBucket(device, Date.now());
        const badgeClass = bucket === 'online' ? 'online' : (bucket === 'inactive' ? 'online-inactive' : 'offline');
        const badgeText = bucket === 'online' ? 'Online' : (bucket === 'inactive' ? 'Inactive' : 'Offline');
        badgeEl.className = 'status-pill ' + badgeClass;
        badgeEl.textContent = badgeText;
    }

    if (updateInputs) {
        document.getElementById('input-name').value = settings.name || status.name || "";

        const mode = settings.bgMode || "color";
        const modalBgMode = document.getElementById('modal-bg-mode');
        modalBgMode.value = mode;

        document.getElementById('modal-bg-color-group').style.display = mode === 'color' ? 'block' : 'none';
        document.getElementById('modal-bg-gradient-group').style.display = mode === 'gradient' ? 'block' : 'none';
        document.getElementById('modal-bg-image-group').style.display = mode === 'image' ? 'block' : 'none';

        const elBgColor = document.getElementById('input-bg-color');
        const elGrad1 = document.getElementById('input-bg-grad1');
        const elGrad2 = document.getElementById('input-bg-grad2');
        const elBarColor = document.getElementById('input-bar-color');
        const elTextColor = document.getElementById('input-text-color');
        const elAnimAccent = document.getElementById('input-anim-accent');
        const elBarStyle = document.getElementById('input-bar-style');
        const elClockFmt = document.getElementById('input-clock-format');
        const elSnowOverride = document.getElementById('input-snow-override');
        const elDevAnnMode = document.getElementById('input-device-announcement-mode');
        const elDevAnnText = document.getElementById('input-device-announcement-text');
        const devAnnGroup = document.getElementById('modal-device-announcement-group');

        elBgColor.value = settings.bgColor || "#00401e";
        elGrad1.value = settings.bgGradient1 || "#00401e";
        elGrad2.value = settings.bgGradient2 || "#001a0c";
        document.getElementById('input-bg-grad-deg').value = settings.bgGradientAngle || "135";
        document.getElementById('input-bg-image').value = settings.bgImage || "";

        elBarColor.value = settings.barColor || "#b1953a";
        if (elTextColor) elTextColor.value = settings.textColor || "#ffffff";
        if (elAnimAccent) elAnimAccent.value = settings.animAccentColor || "#ffffff";
        elBarStyle.value = settings.barStyle || "liquid";
        elClockFmt.value = settings.clock24h ? "24" : "12";
        if (elSnowOverride) elSnowOverride.value = settings.snowOverride || "global";
        const devMode = settings.announcementMode || "global";
        if (elDevAnnMode) elDevAnnMode.value = devMode;
        if (elDevAnnText) elDevAnnText.value = settings.announcementText || "";
        if (devAnnGroup) devAnnGroup.style.display = devMode === 'custom' ? 'flex' : 'none';

        [modalBgMode, elBarStyle, elClockFmt, elSnowOverride, elDevAnnMode].forEach(el => {
            if (el && el._updateCustomSelect) el._updateCustomSelect();
        });
        [elBgColor, elGrad1, elGrad2, elBarColor, elTextColor, elAnimAccent].forEach(el => {
            if (el && el._updateCustomColor) el._updateCustomColor();
        });

        document.getElementById('input-offset').value = settings.timeOffset || 0;
        document.getElementById('input-show-weather').checked = settings.showWeather !== false;
        document.getElementById('input-show-total-time').checked = settings.showTotalTime !== false;
        document.getElementById('input-show-credits').checked = settings.showCredits !== false;
        document.getElementById('input-low-perf').checked = settings.lowPerf || false;

        document.getElementById('input-override-text').value = settings.overrideText || "";
        document.getElementById('input-override-active').checked = settings.overrideActive || false;
    }

    // Update Read-Only Metadata & Health
    setStatusText('modal-browser', status.browser || "Unknown");
    setStatusText('modal-first-seen', status.firstSeen ? new Date(status.firstSeen).toLocaleString() : "Unknown");

    if (status.currentUptime !== undefined) {
        const up = status.currentUptime;
        const h = Math.floor(up / 3600);
        const m = Math.floor((up % 3600) / 60);
        const s = up % 60;
        setStatusText('modal-uptime', `${h}h ${m}m ${s}s`);
    } else {
        setStatusText('modal-uptime', "Unknown");
    }

    if (status.totalUptime !== undefined) {
        const up = status.totalUptime;
        const h = Math.floor(up / 3600);
        const m = Math.floor((up % 3600) / 60);
        const s = up % 60;
        setStatusText('modal-total-uptime', `${h}h ${m}m ${s}s`);
    } else {
        setStatusText('modal-total-uptime', "Unknown");
    }

    setStatusText('modal-battery', status.battery || "Unknown");
    setStatusText('modal-touch', status.touchPoints !== undefined ? String(status.touchPoints) : "Unknown");
    setStatusText('modal-visibility', status.visibility || "Unknown");
    setStatusText('modal-drift', status.drift !== undefined ? `${status.drift}ms` : "Unknown");
    setStatusText('modal-activity-total', status.totalInteractions !== undefined ? String(status.totalInteractions) : "0");

    if (status.lastInteraction) {
        const last = status.lastInteraction;
        setStatusText('modal-activity-last', new Date(last).toLocaleString());
        const diffDays = (Date.now() - last) / (1000 * 60 * 60 * 24);
        setStatusText('modal-activity-7d', diffDays <= 7 ? "Yes" : "No");
    } else {
        setStatusText('modal-activity-last', "Never");
        setStatusText('modal-activity-7d', "No");
    }
}

// Inspector Close / Back Actions
const closeInspectorBtn = document.querySelector('.close-btn');
if (closeInspectorBtn) {
    closeInspectorBtn.addEventListener('click', closeInspector);
}

const inspectorBackBtn = document.getElementById('inspector-back-btn');
if (inspectorBackBtn) {
    inspectorBackBtn.addEventListener('click', closeInspector);
}

document.addEventListener('keydown', (e) => {
    const schedDialog = document.getElementById('schedule-calendar-dialog');
    if (schedDialog && schedDialog.open) return;
    if (e.key === 'Escape' && currentDeviceId) {
        if (document.querySelector('.custom-dropdown-container.open, .custom-picker-popover')) {
            return;
        }
        closeInspector();
    }
});

const saveAllDeviceBtn = document.getElementById('save-all-device-settings-btn');
if (saveAllDeviceBtn) {
    saveAllDeviceBtn.onclick = () => {
        if (!currentDeviceId) return;

        const name = document.getElementById('input-name').value;

        const mode = document.getElementById('modal-bg-mode').value;
        const bg = document.getElementById('input-bg-color').value;
        const grad1 = document.getElementById('input-bg-grad1').value;
        const grad2 = document.getElementById('input-bg-grad2').value;
        const gradDeg = document.getElementById('input-bg-grad-deg').value || "135";
        const bgImage = document.getElementById('input-bg-image').value.trim();

        const bar = document.getElementById('input-bar-color').value;
        const textColor = document.getElementById('input-text-color') ? document.getElementById('input-text-color').value : "#ffffff";
        const animAccent = document.getElementById('input-anim-accent') ? document.getElementById('input-anim-accent').value : "#ffffff";
        const barStyle = document.getElementById('input-bar-style').value;
        const clock24h = document.getElementById('input-clock-format').value === '24';
        const offset = document.getElementById('input-offset').value;
        const snowOverride = document.getElementById('input-snow-override') ? document.getElementById('input-snow-override').value : 'global';
        const announcementMode = document.getElementById('input-device-announcement-mode') ? document.getElementById('input-device-announcement-mode').value : 'global';
        const announcementText = document.getElementById('input-device-announcement-text') ? document.getElementById('input-device-announcement-text').value : '';

        const showWeather = document.getElementById('input-show-weather').checked;
        const showTotalTime = document.getElementById('input-show-total-time').checked;
        const showCredits = document.getElementById('input-show-credits').checked;
        const lowPerf = document.getElementById('input-low-perf').checked;

        const overrideText = document.getElementById('input-override-text').value;
        const overrideActive = document.getElementById('input-override-active').checked;

        firebase.database().ref('devices').child(currentDeviceId).child('settings').update({
            name: name,
            bgMode: mode,
            bgColor: bg,
            bgGradient1: grad1,
            bgGradient2: grad2,
            bgGradientAngle: gradDeg,
            bgImage: bgImage,
            barColor: bar,
            textColor: textColor,
            animAccentColor: animAccent,
            barStyle: barStyle,
            clock24h: clock24h,
            timeOffset: offset,
            snowOverride: snowOverride,
            announcementMode: announcementMode,
            announcementText: announcementText,
            showWeather: showWeather,
            showTotalTime: showTotalTime,
            showCredits: showCredits,
            lowPerf: lowPerf,
            overrideText: overrideText,
            overrideActive: overrideActive
        })
        .then(() => showToast("All device settings saved successfully!"))
        .catch(e => showToast("Error: " + e.message, 'error'));
    };
}

document.getElementById('refresh-device-btn').onclick = () => {
    if (!currentDeviceId) return;
    firebase.database().ref('devices').child(currentDeviceId).child('command').set({
        type: 'REFRESH',
        ts: Date.now()
    })
    .then(() => showToast("Refresh command sent!"))
    .catch(e => showToast("Error: " + e.message, 'error'));
};

document.getElementById('hard-reload-device-btn').onclick = () => {
    if (!currentDeviceId) return;
    firebase.database().ref('devices').child(currentDeviceId).child('command').set({
        type: 'HARD_RELOAD',
        ts: Date.now()
    })
    .then(() => showToast("Hard reload command sent!"))
    .catch(e => showToast("Error: " + e.message, 'error'));
};

document.getElementById('delete-device-btn').onclick = () => {
    if (!currentDeviceId) return;
    const targetId = currentDeviceId;
    if (confirm(`Are you sure you want to delete ${targetId}? It will disappear from the list until it connects again.`)) {
        firebase.database().ref('devices').child(targetId).remove()
            .then(() => {
                showToast("Device deleted");
                closeInspector();
            })
            .catch(e => {
                console.error("Delete failed", e);
                showToast("Failed to delete device: " + e.message, 'error');
            });
    }
};

document.getElementById('logout-btn').onclick = () => {
    firebase.auth().signOut().then(() => {
        window.location.reload();
    });
};

// ============================================================================
// Schedule Calendar & Period Editor
// ============================================================================
function setupScheduleCalendar(db) {
    const dialog = document.getElementById('schedule-calendar-dialog');
    const openBtn = document.getElementById('open-schedule-calendar-btn');
    if (!dialog || !openBtn || !window.ScheduleUtils) return;

    const SU = window.ScheduleUtils;
    const closeBtn = document.getElementById('close-schedule-dialog-btn');
    const cancelBtn = document.getElementById('sched-cancel-btn');
    const saveBtn = document.getElementById('sched-save-btn');
    const revertBtn = document.getElementById('sched-revert-btn');

    const modeDateBtn = document.getElementById('sched-mode-date-btn');
    const modeWeekdayBtn = document.getElementById('sched-mode-weekday-btn');
    const calendarPanel = document.getElementById('sched-calendar-panel');
    const weekdayPanel = document.getElementById('sched-weekday-panel');

    const calMonthLabel = document.getElementById('cal-month-label');
    const calPrevBtn = document.getElementById('cal-prev-month-btn');
    const calNextBtn = document.getElementById('cal-next-month-btn');
    const calTodayBtn = document.getElementById('cal-today-btn');
    const calGrid = document.getElementById('calendar-grid');
    const weekdayListEl = document.getElementById('weekday-defaults-list');
    const presetsListEl = document.getElementById('schedule-presets-list');
    const savePresetBtn = document.getElementById('save-as-preset-btn');

    const targetTitleEl = document.getElementById('sched-target-title');
    const sourceBadgeEl = document.getElementById('sched-source-badge');
    const dayLabelInput = document.getElementById('sched-day-label');
    const noSchoolCheckbox = document.getElementById('sched-no-school-checkbox');

    const trackPrimaryBtn = document.getElementById('sched-track-primary-btn');
    const trackSecondaryBtn = document.getElementById('sched-track-secondary-btn');
    const primaryCountEl = document.getElementById('sched-primary-count');
    const secondaryCountEl = document.getElementById('sched-secondary-count');

    const toggleImportBtn = document.getElementById('sched-toggle-import-btn');
    const importBox = document.getElementById('sched-import-box');
    const importTextarea = document.getElementById('sched-import-textarea');
    const importCancelBtn = document.getElementById('sched-import-cancel-btn');
    const importApplyBtn = document.getElementById('sched-import-apply-btn');
    const addPeriodBtn = document.getElementById('sched-add-period-btn');

    const periodsListEl = document.getElementById('sched-periods-list');
    const summaryTextEl = document.getElementById('sched-summary-text');
    const validationMsgEl = document.getElementById('sched-validation-msg');

    const today = new Date();
    let globalSchedules = { weekdays: {}, dates: {}, presets: {} };
    let mode = 'date'; // 'date' | 'weekday'
    let viewYear = today.getFullYear();
    let viewMonth = today.getMonth();
    let selectedDateKey = SU.formatDateKey(today);
    let selectedWeekday = (today.getDay() >= 1 && today.getDay() <= 5) ? today.getDay() : 1;
    let activeTrack = 'primary'; // 'primary' | 'secondary'
    let isDirty = false;

    let draft = {
        label: '',
        isNoSchool: false,
        primary: [],
        secondary: []
    };

    const markDirty = (dirty = true) => {
        isDirty = dirty;
        if (saveBtn) {
            saveBtn.disabled = false;
        }
    };

    const confirmDiscardIfDirty = () => {
        if (!isDirty) return true;
        return confirm('You have unsaved schedule changes. Discard them?');
    };

    const loadTargetIntoDraft = () => {
        if (mode === 'date') {
            const resolved = SU.resolveScheduleForDate(selectedDateKey, globalSchedules);
            draft = {
                label: resolved.label || '',
                isNoSchool: !!resolved.isNoSchool,
                primary: (resolved.primary || []).map(p => ({ start: p.start, end: p.end, name: p.name })),
                secondary: (resolved.secondary || []).map(p => ({ start: p.start, end: p.end, name: p.name }))
            };
        } else {
            const wkMap = globalSchedules.weekdays || {};
            const customWk = wkMap[String(selectedWeekday)];
            const entry = customWk ? SU.normalizeScheduleEntry(customWk) : SU.getBuiltinWeekdaySchedule(selectedWeekday);
            draft = {
                label: entry.label || SU.WEEKDAY_NAMES[selectedWeekday],
                isNoSchool: !!entry.isNoSchool,
                primary: (entry.primary || []).map(p => ({ start: p.start, end: p.end, name: p.name })),
                secondary: (entry.secondary || []).map(p => ({ start: p.start, end: p.end, name: p.name }))
            };
        }
        isDirty = false;
        renderEditor();
    };

    const renderCalendar = () => {
        if (!calGrid) return;
        const monthDate = new Date(viewYear, viewMonth, 1);
        if (calMonthLabel) {
            calMonthLabel.textContent = monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        }

        const firstDayOfWeek = monthDate.getDay();
        const gridStart = new Date(viewYear, viewMonth, 1 - firstDayOfWeek);
        const todayKey = SU.formatDateKey(new Date());
        const datesMap = globalSchedules.dates || {};

        const fragment = document.createDocumentFragment();
        for (let i = 0; i < 42; i++) {
            const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
            const cellKey = SU.formatDateKey(cellDate);
            const isOutside = cellDate.getMonth() !== viewMonth;
            const isWeekend = cellDate.getDay() === 0 || cellDate.getDay() === 6;
            const isToday = cellKey === todayKey;
            const isSelected = mode === 'date' && cellKey === selectedDateKey;
            const override = datesMap[cellKey];

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cal-day-btn';
            if (isOutside) btn.classList.add('is-outside');
            if (isWeekend) btn.classList.add('is-weekend');
            if (isToday) btn.classList.add('is-today');
            if (isSelected) btn.classList.add('is-selected');
            btn.dataset.dateKey = cellKey;
            btn.setAttribute('aria-label', cellDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));

            const numSpan = document.createElement('span');
            numSpan.textContent = String(cellDate.getDate());
            btn.appendChild(numSpan);

            const dotsDiv = document.createElement('div');
            dotsDiv.className = 'cal-day-dots';
            if (override) {
                const dot = document.createElement('span');
                const norm = SU.normalizeScheduleEntry(override);
                const emptyOverride = norm.isNoSchool || (norm.primary.length === 0 && norm.secondary.length === 0);
                dot.className = emptyOverride ? 'cal-dot cal-dot-noschool' : 'cal-dot cal-dot-override';
                btn.title = norm.label || (emptyOverride ? 'No School Override' : 'Custom Schedule Override');
                dotsDiv.appendChild(dot);
            }
            btn.appendChild(dotsDiv);

            btn.addEventListener('click', () => {
                if (cellKey === selectedDateKey && mode === 'date') return;
                if (!confirmDiscardIfDirty()) return;
                mode = 'date';
                selectedDateKey = cellKey;
                viewYear = cellDate.getFullYear();
                viewMonth = cellDate.getMonth();
                syncModeUI();
                loadTargetIntoDraft();
                renderCalendar();
            });

            fragment.appendChild(btn);
        }

        calGrid.replaceChildren(fragment);
    };

    const renderWeekdayDefaults = () => {
        if (!weekdayListEl) return;
        const wkMap = globalSchedules.weekdays || {};
        const fragment = document.createDocumentFragment();

        for (let d = 1; d <= 5; d++) {
            const isCustom = !!wkMap[String(d)];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'weekday-row-btn';
            if (mode === 'weekday' && selectedWeekday === d) {
                btn.classList.add('is-selected');
            }

            const nameSpan = document.createElement('span');
            nameSpan.textContent = SU.WEEKDAY_NAMES[d];

            const badge = document.createElement('span');
            badge.className = isCustom ? 'weekday-badge is-custom' : 'weekday-badge';
            badge.textContent = isCustom ? 'Custom Default' : 'Built-in';

            btn.appendChild(nameSpan);
            btn.appendChild(badge);

            btn.addEventListener('click', () => {
                if (mode === 'weekday' && selectedWeekday === d) return;
                if (!confirmDiscardIfDirty()) return;
                mode = 'weekday';
                selectedWeekday = d;
                syncModeUI();
                renderWeekdayDefaults();
                loadTargetIntoDraft();
            });

            fragment.appendChild(btn);
        }

        weekdayListEl.replaceChildren(fragment);
    };

    const renderPresets = () => {
        if (!presetsListEl) return;
        const customPresets = globalSchedules.presets || {};
        const fragment = document.createDocumentFragment();

        const appendPresetItem = (id, preset, isCustom) => {
            const row = document.createElement('div');
            row.className = 'preset-item';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'preset-item-name';
            nameSpan.textContent = preset.label || preset.name || 'Preset';
            nameSpan.title = nameSpan.textContent;

            const actions = document.createElement('div');
            actions.className = 'preset-item-actions';

            const applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'btn-ghost btn-xs';
            applyBtn.textContent = 'Apply';
            applyBtn.addEventListener('click', () => {
                const norm = SU.normalizeScheduleEntry(preset);
                draft.label = norm.label || preset.name || '';
                draft.isNoSchool = !!norm.isNoSchool;
                draft.primary = norm.primary.map(p => ({ start: p.start, end: p.end, name: p.name }));
                draft.secondary = norm.secondary.map(p => ({ start: p.start, end: p.end, name: p.name }));
                markDirty(true);
                renderEditor();
                showToast(`Applied preset "${nameSpan.textContent}" (click Save to publish)`);
            });
            actions.appendChild(applyBtn);

            if (isCustom) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-danger-outline btn-xs';
                delBtn.textContent = '×';
                delBtn.title = 'Delete custom preset';
                delBtn.addEventListener('click', () => {
                    if (!confirm(`Delete preset "${nameSpan.textContent}"?`)) return;
                    db.ref(`global/schedules/presets/${id}`).remove()
                        .then(() => showToast('Preset deleted'))
                        .catch(err => showToast('Error: ' + err.message, 'error'));
                });
                actions.appendChild(delBtn);
            }

            row.appendChild(nameSpan);
            row.appendChild(actions);
            fragment.appendChild(row);
        };

        SU.BUILTIN_PRESETS.forEach(p => appendPresetItem(p.id, p, false));
        Object.keys(customPresets).forEach(id => {
            if (customPresets[id]) {
                appendPresetItem(id, customPresets[id], true);
            }
        });

        presetsListEl.replaceChildren(fragment);
    };

    const syncModeUI = () => {
        if (modeDateBtn) {
            modeDateBtn.classList.toggle('active', mode === 'date');
            modeDateBtn.setAttribute('aria-pressed', mode === 'date' ? 'true' : 'false');
        }
        if (modeWeekdayBtn) {
            modeWeekdayBtn.classList.toggle('active', mode === 'weekday');
            modeWeekdayBtn.setAttribute('aria-pressed', mode === 'weekday' ? 'true' : 'false');
        }
        if (calendarPanel) calendarPanel.style.display = mode === 'date' ? 'flex' : 'none';
        if (weekdayPanel) weekdayPanel.style.display = mode === 'weekday' ? 'flex' : 'none';
    };

    const validateDraftPeriods = () => {
        const errors = [];
        ['primary', 'secondary'].forEach(track => {
            const list = draft[track] || [];
            list.forEach((p, idx) => {
                const sMin = SU.parseTimeToMinutes(p.start);
                const eMin = SU.parseTimeToMinutes(p.end);
                if (sMin === null || eMin === null) {
                    errors.push(`${track === 'primary' ? 'Primary' : 'Secondary'} row ${idx + 1}: invalid time`);
                } else if (sMin >= eMin) {
                    errors.push(`${track === 'primary' ? 'Primary' : 'Secondary'} row ${idx + 1}: start must be before end`);
                }
            });
        });
        return errors;
    };

    const updateSummaryBar = () => {
        const errors = validateDraftPeriods();
        if (validationMsgEl) {
            validationMsgEl.textContent = errors.length > 0 ? errors[0] : '';
        }
        if (summaryTextEl) {
            if (draft.isNoSchool || (draft.primary.length === 0 && draft.secondary.length === 0)) {
                summaryTextEl.textContent = 'No School / Empty Schedule';
            } else {
                const validPrimary = SU.normalizePeriodList(draft.primary);
                if (validPrimary.length > 0) {
                    const first = validPrimary[0];
                    const last = validPrimary[validPrimary.length - 1];
                    summaryTextEl.textContent = `${SU.formatMinutes12(first.startMin)} – ${SU.formatMinutes12(last.endMin)} · ${draft.primary.length} primary, ${draft.secondary.length} secondary`;
                } else {
                    summaryTextEl.textContent = `${draft.primary.length} primary, ${draft.secondary.length} secondary`;
                }
            }
        }
    };

    const renderPeriodsList = () => {
        if (!periodsListEl) return;
        const list = draft[activeTrack] || [];

        if (primaryCountEl) primaryCountEl.textContent = String(draft.primary.length);
        if (secondaryCountEl) secondaryCountEl.textContent = String(draft.secondary.length);

        if (trackPrimaryBtn) {
            trackPrimaryBtn.classList.toggle('active', activeTrack === 'primary');
            trackPrimaryBtn.setAttribute('aria-pressed', activeTrack === 'primary' ? 'true' : 'false');
        }
        if (trackSecondaryBtn) {
            trackSecondaryBtn.classList.toggle('active', activeTrack === 'secondary');
            trackSecondaryBtn.setAttribute('aria-pressed', activeTrack === 'secondary' ? 'true' : 'false');
        }

        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'sched-empty-periods';
            empty.textContent = draft.isNoSchool
                ? 'Marked as No School / Holiday. Displays will show "Have a great day!".'
                : `No periods on ${activeTrack} bar. Click "+ Add Period" to add one.`;
            periodsListEl.replaceChildren(empty);
            updateSummaryBar();
            return;
        }

        const fragment = document.createDocumentFragment();
        list.forEach((period, idx) => {
            const row = document.createElement('div');
            row.className = 'sched-period-row';

            const sMin = SU.parseTimeToMinutes(period.start);
            const eMin = SU.parseTimeToMinutes(period.end);
            if (sMin === null || eMin === null || sMin >= eMin) {
                row.classList.add('is-invalid');
            }

            const startInput = document.createElement('input');
            startInput.type = 'time';
            startInput.step = '60';
            startInput.value = period.start || '';
            startInput.setAttribute('aria-label', `Period ${idx + 1} start time`);
            startInput.addEventListener('change', () => {
                period.start = startInput.value;
                markDirty(true);
                const validRow = SU.parseTimeToMinutes(period.start) !== null &&
                    SU.parseTimeToMinutes(period.end) !== null &&
                    SU.parseTimeToMinutes(period.start) < SU.parseTimeToMinutes(period.end);
                row.classList.toggle('is-invalid', !validRow);
                updateSummaryBar();
            });

            const endInput = document.createElement('input');
            endInput.type = 'time';
            endInput.step = '60';
            endInput.value = period.end || '';
            endInput.setAttribute('aria-label', `Period ${idx + 1} end time`);
            endInput.addEventListener('change', () => {
                period.end = endInput.value;
                markDirty(true);
                const validRow = SU.parseTimeToMinutes(period.start) !== null &&
                    SU.parseTimeToMinutes(period.end) !== null &&
                    SU.parseTimeToMinutes(period.start) < SU.parseTimeToMinutes(period.end);
                row.classList.toggle('is-invalid', !validRow);
                updateSummaryBar();
            });

            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.value = period.name || '';
            nameInput.placeholder = 'Period Name (e.g. Period 1)';
            nameInput.setAttribute('aria-label', `Period ${idx + 1} name`);
            nameInput.addEventListener('input', () => {
                period.name = nameInput.value;
                markDirty(true);
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-danger-outline btn-xs';
            delBtn.title = 'Remove period';
            delBtn.setAttribute('aria-label', `Remove period ${idx + 1}`);
            delBtn.textContent = '×';
            delBtn.addEventListener('click', () => {
                list.splice(idx, 1);
                markDirty(true);
                renderPeriodsList();
            });

            row.appendChild(startInput);
            row.appendChild(endInput);
            row.appendChild(nameInput);
            row.appendChild(delBtn);
            fragment.appendChild(row);
        });

        periodsListEl.replaceChildren(fragment);
        updateSummaryBar();
    };

    const renderEditor = () => {
        const datesMap = globalSchedules.dates || {};
        const wkMap = globalSchedules.weekdays || {};

        if (mode === 'date') {
            const d = SU.parseDateKey(selectedDateKey) || new Date();
            if (targetTitleEl) {
                targetTitleEl.textContent = d.toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric'
                });
            }
            const hasDateOverride = Object.prototype.hasOwnProperty.call(datesMap, selectedDateKey);
            const hasWkOverride = Object.prototype.hasOwnProperty.call(wkMap, String(d.getDay()));
            if (sourceBadgeEl) {
                if (hasDateOverride) {
                    sourceBadgeEl.textContent = draft.isNoSchool ? 'No School Override' : 'Custom Date Override';
                    sourceBadgeEl.className = 'status-pill status-inactive';
                } else if (hasWkOverride) {
                    sourceBadgeEl.textContent = `Using ${SU.WEEKDAY_NAMES[d.getDay()]} Custom Default`;
                    sourceBadgeEl.className = 'status-pill status-online';
                } else {
                    sourceBadgeEl.textContent = `Using ${SU.WEEKDAY_NAMES[d.getDay()]} Built-in`;
                    sourceBadgeEl.className = 'status-pill';
                }
            }
            if (revertBtn) {
                revertBtn.disabled = !hasDateOverride;
                revertBtn.querySelector('span').textContent = 'Clear Date Override';
            }
        } else {
            if (targetTitleEl) {
                targetTitleEl.textContent = `Recurring ${SU.WEEKDAY_NAMES[selectedWeekday]} Default`;
            }
            const hasWkOverride = Object.prototype.hasOwnProperty.call(wkMap, String(selectedWeekday));
            if (sourceBadgeEl) {
                sourceBadgeEl.textContent = hasWkOverride ? 'Custom Weekday Default' : 'Built-in Default';
                sourceBadgeEl.className = hasWkOverride ? 'status-pill status-online' : 'status-pill';
            }
            if (revertBtn) {
                revertBtn.disabled = !hasWkOverride;
                revertBtn.querySelector('span').textContent = 'Reset to Built-in';
            }
        }

        if (dayLabelInput) dayLabelInput.value = draft.label || '';
        if (noSchoolCheckbox) noSchoolCheckbox.checked = !!draft.isNoSchool;

        renderPeriodsList();
    };

    // Event Listeners
    if (dayLabelInput) {
        dayLabelInput.addEventListener('input', () => {
            draft.label = dayLabelInput.value;
            markDirty(true);
        });
    }

    if (noSchoolCheckbox) {
        noSchoolCheckbox.addEventListener('change', () => {
            draft.isNoSchool = noSchoolCheckbox.checked;
            if (draft.isNoSchool && (draft.primary.length > 0 || draft.secondary.length > 0)) {
                if (confirm('Clear periods for this No School / Holiday day?')) {
                    draft.primary = [];
                    draft.secondary = [];
                }
            }
            markDirty(true);
            renderPeriodsList();
        });
    }

    if (modeDateBtn) {
        modeDateBtn.addEventListener('click', () => {
            if (mode === 'date') return;
            if (!confirmDiscardIfDirty()) return;
            mode = 'date';
            syncModeUI();
            renderCalendar();
            loadTargetIntoDraft();
        });
    }

    if (modeWeekdayBtn) {
        modeWeekdayBtn.addEventListener('click', () => {
            if (mode === 'weekday') return;
            if (!confirmDiscardIfDirty()) return;
            mode = 'weekday';
            syncModeUI();
            renderWeekdayDefaults();
            loadTargetIntoDraft();
        });
    }

    if (calPrevBtn) {
        calPrevBtn.addEventListener('click', () => {
            viewMonth--;
            if (viewMonth < 0) {
                viewMonth = 11;
                viewYear--;
            }
            renderCalendar();
        });
    }

    if (calNextBtn) {
        calNextBtn.addEventListener('click', () => {
            viewMonth++;
            if (viewMonth > 11) {
                viewMonth = 0;
                viewYear++;
            }
            renderCalendar();
        });
    }

    if (calTodayBtn) {
        calTodayBtn.addEventListener('click', () => {
            if (!confirmDiscardIfDirty()) return;
            const now = new Date();
            mode = 'date';
            viewYear = now.getFullYear();
            viewMonth = now.getMonth();
            selectedDateKey = SU.formatDateKey(now);
            syncModeUI();
            renderCalendar();
            loadTargetIntoDraft();
        });
    }

    if (trackPrimaryBtn) {
        trackPrimaryBtn.addEventListener('click', () => {
            activeTrack = 'primary';
            renderPeriodsList();
        });
    }

    if (trackSecondaryBtn) {
        trackSecondaryBtn.addEventListener('click', () => {
            activeTrack = 'secondary';
            renderPeriodsList();
        });
    }

    if (addPeriodBtn) {
        addPeriodBtn.addEventListener('click', () => {
            const list = draft[activeTrack];
            let nextStartMin = 8 * 60;
            if (list.length > 0) {
                const lastEnd = SU.parseTimeToMinutes(list[list.length - 1].end);
                if (lastEnd !== null && lastEnd < 23 * 60) {
                    nextStartMin = lastEnd;
                }
            }
            const nextEndMin = Math.min(23 * 60 + 59, nextStartMin + 45);
            draft.isNoSchool = false;
            if (noSchoolCheckbox) noSchoolCheckbox.checked = false;
            list.push({
                start: SU.formatMinutes24(nextStartMin),
                end: SU.formatMinutes24(nextEndMin),
                name: `Period ${list.length + 1}`
            });
            markDirty(true);
            renderPeriodsList();
        });
    }

    if (toggleImportBtn && importBox) {
        toggleImportBtn.addEventListener('click', () => {
            const open = importBox.style.display !== 'none';
            if (!open && importTextarea) {
                importTextarea.value = SU.formatPeriodsToText(draft[activeTrack]);
            }
            importBox.style.display = open ? 'none' : 'flex';
        });
    }

    if (importCancelBtn && importBox) {
        importCancelBtn.addEventListener('click', () => {
            importBox.style.display = 'none';
        });
    }

    if (importApplyBtn && importTextarea && importBox) {
        importApplyBtn.addEventListener('click', () => {
            const parsed = SU.parseScheduleText(importTextarea.value);
            if (parsed.length === 0 && importTextarea.value.trim() !== '') {
                showToast('Could not parse any valid periods. Check time format (e.g. 07:50 - 09:25 | Period 1).', 'error');
                return;
            }
            draft[activeTrack] = parsed.map(p => ({ start: p.start, end: p.end, name: p.name }));
            if (parsed.length > 0) {
                draft.isNoSchool = false;
                if (noSchoolCheckbox) noSchoolCheckbox.checked = false;
            }
            importBox.style.display = 'none';
            markDirty(true);
            renderPeriodsList();
            showToast(`Parsed ${parsed.length} periods into ${activeTrack} bar.`);
        });
    }

    if (savePresetBtn) {
        savePresetBtn.addEventListener('click', () => {
            const errors = validateDraftPeriods();
            if (errors.length > 0) {
                showToast(errors[0], 'error');
                return;
            }
            const defaultName = draft.label || 'Custom Schedule';
            const name = prompt('Enter a name for this reusable preset:', defaultName);
            if (!name || !name.trim()) return;
            const payload = SU.serializeScheduleEntry({
                ...draft,
                label: name.trim()
            });
            payload.name = name.trim();
            payload.updatedAt = Date.now();
            const presetId = 'preset_' + Date.now();
            db.ref(`global/schedules/presets/${presetId}`).set(payload)
                .then(() => showToast(`Saved preset "${name.trim()}"`))
                .catch(err => showToast('Error: ' + err.message, 'error'));
        });
    }

    if (saveBtn) {
        saveBtn.addEventListener('click', () => {
            const errors = validateDraftPeriods();
            if (errors.length > 0) {
                showToast(errors[0], 'error');
                return;
            }
            const payload = SU.serializeScheduleEntry(draft);
            payload.updatedAt = Date.now();

            const targetRef = mode === 'date'
                ? db.ref(`global/schedules/dates/${selectedDateKey}`)
                : db.ref(`global/schedules/weekdays/${selectedWeekday}`);

            Promise.all([
                targetRef.set(payload),
                db.ref('global/schedules/updatedAt').set(Date.now())
            ])
                .then(() => {
                    isDirty = false;
                    showToast(mode === 'date'
                        ? `Schedule saved for ${selectedDateKey}!`
                        : `${SU.WEEKDAY_NAMES[selectedWeekday]} default schedule saved!`);
                })
                .catch(err => showToast('Failed to save schedule: ' + err.message, 'error'));
        });
    }

    if (revertBtn) {
        revertBtn.addEventListener('click', () => {
            const label = mode === 'date' ? selectedDateKey : SU.WEEKDAY_NAMES[selectedWeekday];
            if (!confirm(`Remove custom schedule for ${label} and revert to default?`)) return;

            const targetRef = mode === 'date'
                ? db.ref(`global/schedules/dates/${selectedDateKey}`)
                : db.ref(`global/schedules/weekdays/${selectedWeekday}`);

            Promise.all([
                targetRef.remove(),
                db.ref('global/schedules/updatedAt').set(Date.now())
            ])
                .then(() => {
                    isDirty = false;
                    showToast(`Reverted ${label} to default.`);
                })
                .catch(err => showToast('Error: ' + err.message, 'error'));
        });
    }

    const requestCloseDialog = () => {
        if (!confirmDiscardIfDirty()) return;
        isDirty = false;
        dialog.close();
    };

    dialog.addEventListener('cancel', (e) => {
        if (isDirty) {
            e.preventDefault();
            requestCloseDialog();
        }
    });

    if (closeBtn) closeBtn.addEventListener('click', requestCloseDialog);
    if (cancelBtn) cancelBtn.addEventListener('click', requestCloseDialog);

    openBtn.addEventListener('click', () => {
        syncModeUI();
        renderCalendar();
        renderWeekdayDefaults();
        renderPresets();
        loadTargetIntoDraft();
        dialog.showModal();
    });

    // Live Firebase Sync
    db.ref('global/schedules').on('value', (snap) => {
        const val = snap.val();
        globalSchedules = (val && typeof val === 'object')
            ? {
                weekdays: val.weekdays || {},
                dates: val.dates || {},
                presets: val.presets || {}
            }
            : { weekdays: {}, dates: {}, presets: {} };

        if (dialog.open) {
            renderCalendar();
            renderWeekdayDefaults();
            renderPresets();
            if (!isDirty) {
                loadTargetIntoDraft();
            }
        }
    });
}
