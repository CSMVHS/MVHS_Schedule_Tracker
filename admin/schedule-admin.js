(function (root) {
    'use strict';

    const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const MONTH_NAMES = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
    ];

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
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

    function notify(msg, type = 'info') {
        if (typeof root.showToast === 'function') {
            root.showToast(msg, type);
        } else {
            console.log(`[${type}] ${msg}`);
        }
    }

    function computeDurationLabel(startStr, endStr) {
        const s = root.MVHSSchedule.parseTimeToMinutes(startStr);
        const e = root.MVHSSchedule.parseTimeToMinutes(endStr);
        if (!s || !e || e.totalMinutes <= s.totalMinutes) return '--';
        const diff = e.totalMinutes - s.totalMinutes;
        if (diff >= 60) {
            const h = Math.floor(diff / 60);
            const m = diff % 60;
            return m > 0 ? `${h}h ${m}m` : `${h}h`;
        }
        return `${diff}m`;
    }

    function initScheduleAdmin(db) {
        if (!root.MVHSSchedule || !db) return;

        const now = new Date();
        const state = {
            draftConfig: root.MVHSSchedule.getDefaultScheduleConfig(),
            autoRefresh: root.MVHSSchedule.normalizeAutoRefreshConfig(root.MVHSSchedule.DEFAULT_AUTO_REFRESH_CONFIG),
            dirty: false,
            calYear: now.getFullYear(),
            calMonth: now.getMonth(),
            rangeStart: root.MVHSSchedule.formatDateKey(now),
            rangeEnd: root.MVHSSchedule.formatDateKey(now),
            activePresetId: 'odd-day',
            editingCustomDateKey: null
        };

        const sources = {
            schedGlobal: null,
            schedConfig: null,
            refreshGlobal: null,
            refreshConfig: null
        };

        // DOM references
        const syncBadge = document.getElementById('schedule-sync-badge');
        const todayHeaderEl = document.getElementById('stat-today-schedule');
        const calMonthLabel = document.getElementById('cal-month-label');
        const calGrid = document.getElementById('cal-grid');
        const calSelectionLabel = document.getElementById('cal-selection-label');
        const calRangeStartInput = document.getElementById('cal-range-start');
        const calRangeEndInput = document.getElementById('cal-range-end');
        const calAssignSelect = document.getElementById('cal-assign-preset-select');
        const calEditCustomBtn = document.getElementById('cal-edit-custom-btn');
        const weeklyDefaultsGrid = document.getElementById('weekly-defaults-grid');

        const autoRefreshEnabledEl = document.getElementById('auto-refresh-enabled');
        const autoRefreshTimesList = document.getElementById('auto-refresh-times-list');
        const autoRefreshNewTimeEl = document.getElementById('auto-refresh-new-time');
        const autoRefreshStaggerEl = document.getElementById('auto-refresh-stagger');

        const customDateBanner = document.getElementById('custom-date-banner');
        const customDateBannerText = document.getElementById('custom-date-banner-text');
        const presetSelectorBar = document.getElementById('preset-selector-bar');
        const presetTabsEl = document.getElementById('preset-tabs');

        const editNameEl = document.getElementById('sched-edit-name');
        const editShortEl = document.getElementById('sched-edit-short');
        const editColorEl = document.getElementById('sched-edit-color');
        const editNoSchoolEl = document.getElementById('sched-edit-noschool');
        const editEndMsgEl = document.getElementById('sched-edit-endmsg');
        const validationBannerEl = document.getElementById('sched-validation-banner');
        const tracksContainerEl = document.getElementById('sched-tracks-container');
        const track0RowsEl = document.getElementById('track-0-rows');
        const track1RowsEl = document.getElementById('track-1-rows');

        const jsonModal = document.getElementById('sched-json-modal');
        const jsonTextarea = document.getElementById('sched-json-textarea');

        function setDirty(isDirty) {
            state.dirty = isDirty;
            if (syncBadge) {
                syncBadge.textContent = isDirty ? 'Unsaved changes' : 'Synced';
                syncBadge.classList.toggle('dirty', isDirty);
                syncBadge.classList.toggle('synced', !isDirty);
            }
        }

        function updateTodayHeaderPill() {
            if (!todayHeaderEl) return;
            const resolved = root.MVHSSchedule.resolveScheduleForDate(state.draftConfig, new Date());
            todayHeaderEl.textContent = resolved.shortName || resolved.name || '--';
            todayHeaderEl.style.color = resolved.color || '';
        }

        function getActiveScheduleTarget() {
            if (state.editingCustomDateKey) {
                const entry = state.draftConfig.dateOverrides[state.editingCustomDateKey];
                if (entry && entry.custom) {
                    return entry.custom;
                }
                state.editingCustomDateKey = null;
            }
            if (!state.draftConfig.presets[state.activePresetId]) {
                state.activePresetId = Object.keys(state.draftConfig.presets)[0];
            }
            return state.draftConfig.presets[state.activePresetId];
        }

        function enumerateDateRange(startKey, endKey) {
            if (!startKey) return [];
            const a = startKey <= (endKey || startKey) ? startKey : endKey;
            const b = startKey <= (endKey || startKey) ? (endKey || startKey) : startKey;
            const res = [];
            const cur = new Date(`${a}T12:00:00`);
            const end = new Date(`${b}T12:00:00`);
            let guard = 0;
            while (cur <= end && guard < 400) {
                res.push(root.MVHSSchedule.formatDateKey(cur));
                cur.setDate(cur.getDate() + 1);
                guard++;
            }
            return res;
        }

        function renderCalendar() {
            if (!calGrid || !calMonthLabel) return;
            calMonthLabel.textContent = `${MONTH_NAMES[state.calMonth]} ${state.calYear}`;

            const firstOfMonth = new Date(state.calYear, state.calMonth, 1);
            const startDayOfWeek = firstOfMonth.getDay();
            const daysInMonth = new Date(state.calYear, state.calMonth + 1, 0).getDate();
            const todayKey = root.MVHSSchedule.formatDateKey(new Date());

            const selA = state.rangeStart && state.rangeEnd
                ? (state.rangeStart <= state.rangeEnd ? state.rangeStart : state.rangeEnd)
                : state.rangeStart;
            const selB = state.rangeStart && state.rangeEnd
                ? (state.rangeStart <= state.rangeEnd ? state.rangeEnd : state.rangeStart)
                : state.rangeStart;

            const frag = document.createDocumentFragment();
            for (let i = 0; i < startDayOfWeek; i++) {
                const empty = document.createElement('div');
                empty.className = 'cal-cell cal-cell-empty';
                frag.appendChild(empty);
            }

            for (let day = 1; day <= daysInMonth; day++) {
                const dateObj = new Date(state.calYear, state.calMonth, day, 12, 0, 0);
                const dateKey = root.MVHSSchedule.formatDateKey(dateObj);
                const resolved = root.MVHSSchedule.resolveScheduleForDate(state.draftConfig, dateObj);
                const isOverride = resolved.source === 'override-preset' || resolved.source === 'override-custom';
                const isToday = dateKey === todayKey;
                const isSelected = selA && dateKey >= selA && dateKey <= (selB || selA);

                const cell = document.createElement('button');
                cell.type = 'button';
                cell.className = 'cal-cell';
                if (isToday) cell.classList.add('is-today');
                if (isSelected) cell.classList.add('is-selected');
                if (isOverride) cell.classList.add('has-override');
                cell.dataset.date = dateKey;
                cell.title = `${dateKey}: ${resolved.name}${isOverride ? ' (Override)' : ' (Weekly Default)'}`;

                cell.innerHTML = `
                    <span class="cal-day-num">${day}</span>
                    <span class="cal-day-pill" style="--pill-accent: ${escapeHtml(resolved.color)};">
                        <span class="cal-day-dot"></span>
                        <span class="cal-day-label">${escapeHtml(resolved.shortName || resolved.name)}</span>
                    </span>
                `;

                cell.addEventListener('click', (e) => {
                    if (e.shiftKey && state.rangeStart) {
                        state.rangeEnd = dateKey;
                    } else {
                        state.rangeStart = dateKey;
                        state.rangeEnd = dateKey;
                    }
                    renderCalendarSelectionPanel();
                    renderCalendar();
                });

                frag.appendChild(cell);
            }

            calGrid.replaceChildren(frag);
            renderCalendarSelectionPanel();
        }

        function renderCalendarSelectionPanel() {
            const dates = enumerateDateRange(state.rangeStart, state.rangeEnd);
            if (calRangeStartInput) calRangeStartInput.value = state.rangeStart || '';
            if (calRangeEndInput) calRangeEndInput.value = state.rangeEnd || state.rangeStart || '';

            if (calSelectionLabel) {
                if (dates.length === 0) {
                    calSelectionLabel.textContent = 'Select a date (Shift+Click for range)';
                } else if (dates.length === 1) {
                    calSelectionLabel.textContent = `Selected: ${dates[0]}`;
                } else {
                    calSelectionLabel.textContent = `Selected: ${dates[0]} to ${dates[dates.length - 1]} (${dates.length} days)`;
                }
            }

            if (calEditCustomBtn) {
                calEditCustomBtn.disabled = dates.length !== 1;
            }

            if (calAssignSelect) {
                const prev = calAssignSelect.value;
                calAssignSelect.innerHTML = '';
                Object.values(state.draftConfig.presets).forEach(p => {
                    const opt = document.createElement('option');
                    opt.value = p.id;
                    opt.textContent = p.name;
                    calAssignSelect.appendChild(opt);
                });
                if (prev && state.draftConfig.presets[prev]) {
                    calAssignSelect.value = prev;
                }
            }
        }

        function renderWeeklyDefaults() {
            if (!weeklyDefaultsGrid) return;
            const frag = document.createDocumentFragment();
            const presets = Object.values(state.draftConfig.presets);

            for (let d = 0; d <= 6; d++) {
                const key = String(d);
                const row = document.createElement('div');
                row.className = 'weekly-default-row';

                const label = document.createElement('label');
                label.textContent = WEEKDAY_NAMES[d];
                label.setAttribute('for', `weekly-default-${key}`);

                const select = document.createElement('select');
                select.id = `weekly-default-${key}`;
                select.className = 'sched-native-select';
                presets.forEach(p => {
                    const opt = document.createElement('option');
                    opt.value = p.id;
                    opt.textContent = p.name;
                    select.appendChild(opt);
                });
                select.value = state.draftConfig.weeklyDefaults[key] || (presets[0] && presets[0].id) || '';

                select.addEventListener('change', () => {
                    state.draftConfig.weeklyDefaults[key] = select.value;
                    setDirty(true);
                    renderCalendar();
                    updateTodayHeaderPill();
                });

                row.appendChild(label);
                row.appendChild(select);
                frag.appendChild(row);
            }

            weeklyDefaultsGrid.replaceChildren(frag);
        }

        function renderPresetTabs() {
            if (!presetTabsEl) return;
            const frag = document.createDocumentFragment();
            Object.values(state.draftConfig.presets).forEach(p => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'preset-tab-btn';
                if (!state.editingCustomDateKey && p.id === state.activePresetId) {
                    btn.classList.add('active');
                }
                btn.innerHTML = `<span class="preset-swatch-dot" style="background:${escapeHtml(p.color)}"></span><span>${escapeHtml(p.name)}</span>`;
                btn.addEventListener('click', () => {
                    state.editingCustomDateKey = null;
                    state.activePresetId = p.id;
                    renderEditor();
                });
                frag.appendChild(btn);
            });
            presetTabsEl.replaceChildren(frag);
        }

        function renderValidation(target) {
            if (!validationBannerEl) return;
            const result = root.MVHSSchedule.validateScheduleObject(target);
            if (result.errors.length === 0 && result.warnings.length === 0) {
                validationBannerEl.style.display = 'none';
                validationBannerEl.innerHTML = '';
                return;
            }
            const lines = [];
            result.errors.forEach(err => lines.push(`<div class="val-error">Error: ${escapeHtml(err)}</div>`));
            result.warnings.forEach(warn => lines.push(`<div class="val-warn">Warning: ${escapeHtml(warn)}</div>`));
            validationBannerEl.innerHTML = lines.join('');
            validationBannerEl.style.display = 'block';
        }

        function renderTrackRows(trackIdx, target) {
            const container = trackIdx === 0 ? track0RowsEl : track1RowsEl;
            if (!container) return;
            const list = Array.isArray(target.tracks[trackIdx]) ? target.tracks[trackIdx] : [];

            if (list.length === 0) {
                container.innerHTML = '<div class="track-empty">No periods configured on this track.</div>';
                return;
            }

            const frag = document.createDocumentFragment();
            list.forEach((period, idx) => {
                const row = document.createElement('div');
                row.className = 'period-row';

                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.className = 'period-name-input';
                nameInput.placeholder = 'Period Name';
                nameInput.value = period.name || '';

                const startInput = document.createElement('input');
                startInput.type = 'time';
                startInput.className = 'period-time-input';
                startInput.value = period.start || '';

                const endInput = document.createElement('input');
                endInput.type = 'time';
                endInput.className = 'period-time-input';
                endInput.value = period.end || '';

                const durBadge = document.createElement('span');
                durBadge.className = 'period-dur-badge';
                durBadge.textContent = computeDurationLabel(period.start, period.end);

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-danger-outline btn-xs period-del-btn';
                delBtn.title = 'Remove period';
                delBtn.textContent = '×';

                const syncRow = () => {
                    period.name = nameInput.value;
                    period.start = startInput.value;
                    period.end = endInput.value;
                    durBadge.textContent = computeDurationLabel(period.start, period.end);
                    setDirty(true);
                    renderValidation(target);
                };

                nameInput.addEventListener('input', syncRow);
                startInput.addEventListener('change', syncRow);
                endInput.addEventListener('change', syncRow);
                delBtn.addEventListener('click', () => {
                    list.splice(idx, 1);
                    setDirty(true);
                    renderTrackRows(trackIdx, target);
                    renderValidation(target);
                });

                row.appendChild(nameInput);
                row.appendChild(startInput);
                row.appendChild(endInput);
                row.appendChild(durBadge);
                row.appendChild(delBtn);
                frag.appendChild(row);
            });

            container.replaceChildren(frag);
        }

        function renderEditor() {
            const target = getActiveScheduleTarget();
            if (!target) return;

            if (customDateBanner && customDateBannerText && presetSelectorBar) {
                if (state.editingCustomDateKey) {
                    customDateBanner.style.display = 'flex';
                    customDateBannerText.textContent = `Editing custom schedule for ${state.editingCustomDateKey}`;
                    presetSelectorBar.style.display = 'none';
                } else {
                    customDateBanner.style.display = 'none';
                    presetSelectorBar.style.display = 'flex';
                }
            }

            renderPresetTabs();

            if (editNameEl) editNameEl.value = target.name || '';
            if (editShortEl) editShortEl.value = target.shortName || '';
            if (editColorEl) {
                editColorEl.value = target.color || '#10b981';
                if (editColorEl._updateCustomColor) editColorEl._updateCustomColor();
            }
            if (editNoSchoolEl) editNoSchoolEl.checked = !!target.noSchool;
            if (editEndMsgEl) editEndMsgEl.value = target.endMessage || '';
            if (tracksContainerEl) {
                tracksContainerEl.style.display = target.noSchool ? 'none' : 'flex';
            }

            renderTrackRows(0, target);
            renderTrackRows(1, target);
            renderValidation(target);
        }

        function renderAutoRefresh() {
            if (autoRefreshEnabledEl) autoRefreshEnabledEl.checked = !!state.autoRefresh.enabled;
            if (autoRefreshStaggerEl) autoRefreshStaggerEl.value = String(state.autoRefresh.staggerSeconds || 0);
            if (!autoRefreshTimesList) return;

            const frag = document.createDocumentFragment();
            if (state.autoRefresh.times.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'inline-status';
                empty.textContent = 'No refresh times configured.';
                frag.appendChild(empty);
            } else {
                state.autoRefresh.times.forEach((timeStr, idx) => {
                    const chip = document.createElement('div');
                    chip.className = 'refresh-time-chip';
                    chip.innerHTML = `<span>${escapeHtml(timeStr)}</span>`;
                    const rm = document.createElement('button');
                    rm.type = 'button';
                    rm.className = 'refresh-chip-remove';
                    rm.title = `Remove ${timeStr}`;
                    rm.textContent = '×';
                    rm.addEventListener('click', () => {
                        state.autoRefresh.times.splice(idx, 1);
                        renderAutoRefresh();
                    });
                    chip.appendChild(rm);
                    frag.appendChild(chip);
                });
            }
            autoRefreshTimesList.replaceChildren(frag);
        }

        function renderAll() {
            renderCalendar();
            renderWeeklyDefaults();
            renderEditor();
            renderAutoRefresh();
            updateTodayHeaderPill();
        }

        // Metadata input bindings
        if (editNameEl) {
            editNameEl.addEventListener('input', () => {
                const target = getActiveScheduleTarget();
                if (!target) return;
                target.name = editNameEl.value;
                setDirty(true);
                renderPresetTabs();
                renderWeeklyDefaults();
                renderCalendar();
                renderValidation(target);
                updateTodayHeaderPill();
            });
        }
        if (editShortEl) {
            editShortEl.addEventListener('input', () => {
                const target = getActiveScheduleTarget();
                if (!target) return;
                target.shortName = editShortEl.value;
                setDirty(true);
                renderCalendar();
                updateTodayHeaderPill();
            });
        }
        if (editColorEl) {
            editColorEl.addEventListener('change', () => {
                const target = getActiveScheduleTarget();
                if (!target) return;
                target.color = editColorEl.value;
                setDirty(true);
                renderPresetTabs();
                renderCalendar();
                updateTodayHeaderPill();
            });
        }
        if (editNoSchoolEl) {
            editNoSchoolEl.addEventListener('change', () => {
                const target = getActiveScheduleTarget();
                if (!target) return;
                target.noSchool = editNoSchoolEl.checked;
                setDirty(true);
                if (tracksContainerEl) {
                    tracksContainerEl.style.display = target.noSchool ? 'none' : 'flex';
                }
                renderValidation(target);
            });
        }
        if (editEndMsgEl) {
            editEndMsgEl.addEventListener('input', () => {
                const target = getActiveScheduleTarget();
                if (!target) return;
                target.endMessage = editEndMsgEl.value;
                setDirty(true);
            });
        }

        // Track add & sort buttons
        document.querySelectorAll('.track-add-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const trackIdx = parseInt(btn.dataset.track, 10) || 0;
                const target = getActiveScheduleTarget();
                if (!target) return;
                if (!Array.isArray(target.tracks)) target.tracks = [[], []];
                if (!Array.isArray(target.tracks[trackIdx])) target.tracks[trackIdx] = [];
                const list = target.tracks[trackIdx];
                const last = list[list.length - 1];
                const start = last && last.end ? last.end : '08:00';
                const parsedStart = root.MVHSSchedule.parseTimeToMinutes(start);
                const endMin = parsedStart ? Math.min(23 * 60 + 55, parsedStart.totalMinutes + 45) : 8 * 60 + 45;
                const end = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
                list.push({ name: `Period ${list.length + 1}`, start, end });
                setDirty(true);
                renderTrackRows(trackIdx, target);
                renderValidation(target);
            });
        });

        document.querySelectorAll('.track-sort-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const trackIdx = parseInt(btn.dataset.track, 10) || 0;
                const target = getActiveScheduleTarget();
                if (!target || !Array.isArray(target.tracks[trackIdx])) return;
                target.tracks[trackIdx].sort((a, b) => {
                    const sa = root.MVHSSchedule.parseTimeToMinutes(a.start);
                    const sb = root.MVHSSchedule.parseTimeToMinutes(b.start);
                    return (sa ? sa.totalMinutes : 0) - (sb ? sb.totalMinutes : 0);
                });
                setDirty(true);
                renderTrackRows(trackIdx, target);
                renderValidation(target);
            });
        });

        // Calendar navigation & assignment
        const calPrevBtn = document.getElementById('cal-prev-btn');
        const calNextBtn = document.getElementById('cal-next-btn');
        const calTodayBtn = document.getElementById('cal-today-btn');
        if (calPrevBtn) {
            calPrevBtn.addEventListener('click', () => {
                state.calMonth--;
                if (state.calMonth < 0) {
                    state.calMonth = 11;
                    state.calYear--;
                }
                renderCalendar();
            });
        }
        if (calNextBtn) {
            calNextBtn.addEventListener('click', () => {
                state.calMonth++;
                if (state.calMonth > 11) {
                    state.calMonth = 0;
                    state.calYear++;
                }
                renderCalendar();
            });
        }
        if (calTodayBtn) {
            calTodayBtn.addEventListener('click', () => {
                const t = new Date();
                state.calYear = t.getFullYear();
                state.calMonth = t.getMonth();
                const tk = root.MVHSSchedule.formatDateKey(t);
                state.rangeStart = tk;
                state.rangeEnd = tk;
                renderCalendar();
            });
        }
        if (calRangeStartInput) {
            calRangeStartInput.addEventListener('change', () => {
                state.rangeStart = calRangeStartInput.value;
                if (!state.rangeEnd || state.rangeEnd < state.rangeStart) {
                    state.rangeEnd = state.rangeStart;
                }
                renderCalendar();
            });
        }
        if (calRangeEndInput) {
            calRangeEndInput.addEventListener('change', () => {
                state.rangeEnd = calRangeEndInput.value;
                renderCalendar();
            });
        }

        const calApplyBtn = document.getElementById('cal-apply-preset-btn');
        if (calApplyBtn) {
            calApplyBtn.addEventListener('click', () => {
                const dates = enumerateDateRange(state.rangeStart, state.rangeEnd);
                const presetId = calAssignSelect ? calAssignSelect.value : null;
                if (dates.length === 0 || !presetId) return;
                dates.forEach(dk => {
                    state.draftConfig.dateOverrides[dk] = { presetId };
                });
                setDirty(true);
                renderCalendar();
                updateTodayHeaderPill();
                notify(`Assigned preset to ${dates.length} day(s).`);
            });
        }

        const calClearBtn = document.getElementById('cal-clear-override-btn');
        if (calClearBtn) {
            calClearBtn.addEventListener('click', () => {
                const dates = enumerateDateRange(state.rangeStart, state.rangeEnd);
                if (dates.length === 0) return;
                dates.forEach(dk => {
                    delete state.draftConfig.dateOverrides[dk];
                    if (state.editingCustomDateKey === dk) {
                        state.editingCustomDateKey = null;
                    }
                });
                setDirty(true);
                renderCalendar();
                renderEditor();
                updateTodayHeaderPill();
                notify(`Cleared overrides for ${dates.length} day(s).`);
            });
        }

        if (calEditCustomBtn) {
            calEditCustomBtn.addEventListener('click', () => {
                const dates = enumerateDateRange(state.rangeStart, state.rangeEnd);
                if (dates.length !== 1) return;
                const dk = dates[0];
                const existing = state.draftConfig.dateOverrides[dk];
                if (!existing || !existing.custom) {
                    const resolved = root.MVHSSchedule.resolveScheduleForDate(state.draftConfig, dk);
                    state.draftConfig.dateOverrides[dk] = {
                        custom: {
                            id: `custom-${dk}`,
                            name: `${resolved.name} (${dk})`,
                            shortName: resolved.shortName || 'Custom',
                            color: '#f59e0b',
                            noSchool: !!resolved.noSchool,
                            endMessage: resolved.endMessage || '',
                            tracks: clone(resolved.tracks || [[], []])
                        }
                    };
                    setDirty(true);
                }
                state.editingCustomDateKey = dk;
                renderCalendar();
                renderEditor();
            });
        }

        const customBackBtn = document.getElementById('custom-date-back-btn');
        if (customBackBtn) {
            customBackBtn.addEventListener('click', () => {
                state.editingCustomDateKey = null;
                renderEditor();
            });
        }

        // Preset CRUD
        const presetNewBtn = document.getElementById('preset-new-btn');
        const presetDupBtn = document.getElementById('preset-dup-btn');
        const presetDelBtn = document.getElementById('preset-del-btn');

        if (presetNewBtn) {
            presetNewBtn.addEventListener('click', () => {
                const id = `preset-${Date.now().toString(36)}`;
                state.draftConfig.presets[id] = {
                    id,
                    name: 'New Schedule',
                    shortName: 'New',
                    color: '#10b981',
                    noSchool: false,
                    endMessage: '',
                    tracks: [[{ name: 'Period 1', start: '08:00', end: '09:00' }], []]
                };
                state.editingCustomDateKey = null;
                state.activePresetId = id;
                setDirty(true);
                renderAll();
            });
        }
        if (presetDupBtn) {
            presetDupBtn.addEventListener('click', () => {
                const src = state.draftConfig.presets[state.activePresetId];
                if (!src) return;
                const id = `preset-${Date.now().toString(36)}`;
                const copy = clone(src);
                copy.id = id;
                copy.name = `${src.name} (Copy)`;
                state.draftConfig.presets[id] = copy;
                state.editingCustomDateKey = null;
                state.activePresetId = id;
                setDirty(true);
                renderAll();
            });
        }
        if (presetDelBtn) {
            presetDelBtn.addEventListener('click', () => {
                const keys = Object.keys(state.draftConfig.presets);
                if (keys.length <= 1) {
                    notify('Cannot delete the last remaining preset.', 'warning');
                    return;
                }
                const targetId = state.activePresetId;
                const target = state.draftConfig.presets[targetId];
                if (!target || !confirm(`Delete preset "${target.name}"?`)) return;

                delete state.draftConfig.presets[targetId];
                const fallbackId = state.draftConfig.presets['no-school']
                    ? 'no-school'
                    : Object.keys(state.draftConfig.presets)[0];

                Object.keys(state.draftConfig.weeklyDefaults).forEach(d => {
                    if (state.draftConfig.weeklyDefaults[d] === targetId) {
                        state.draftConfig.weeklyDefaults[d] = fallbackId;
                    }
                });
                Object.keys(state.draftConfig.dateOverrides).forEach(dk => {
                    if (state.draftConfig.dateOverrides[dk].presetId === targetId) {
                        state.draftConfig.dateOverrides[dk].presetId = fallbackId;
                    }
                });
                state.activePresetId = fallbackId;
                setDirty(true);
                renderAll();
            });
        }

        // Auto-Refresh Controls
        const addRefreshBtn = document.getElementById('auto-refresh-add-btn');
        const saveRefreshBtn = document.getElementById('auto-refresh-save-btn');
        if (autoRefreshEnabledEl) {
            autoRefreshEnabledEl.addEventListener('change', () => {
                state.autoRefresh.enabled = autoRefreshEnabledEl.checked;
            });
        }
        if (addRefreshBtn) {
            addRefreshBtn.addEventListener('click', () => {
                const val = autoRefreshNewTimeEl ? autoRefreshNewTimeEl.value : '';
                const parsed = root.MVHSSchedule.parseTimeToMinutes(val);
                if (!parsed) {
                    notify('Enter a valid time (HH:MM).', 'warning');
                    return;
                }
                if (!state.autoRefresh.times.includes(parsed.normalized)) {
                    state.autoRefresh.times.push(parsed.normalized);
                    state.autoRefresh.times.sort();
                    renderAutoRefresh();
                }
            });
        }
        if (saveRefreshBtn) {
            saveRefreshBtn.addEventListener('click', async () => {
                const stagger = autoRefreshStaggerEl ? parseInt(autoRefreshStaggerEl.value, 10) : 30;
                const payload = root.MVHSSchedule.normalizeAutoRefreshConfig({
                    enabled: autoRefreshEnabledEl ? autoRefreshEnabledEl.checked : true,
                    times: state.autoRefresh.times,
                    staggerSeconds: Number.isNaN(stagger) ? 30 : stagger,
                    updatedAt: Date.now()
                });
                const results = await Promise.allSettled([
                    db.ref('devices/__config__/autoRefreshConfig').set(payload),
                    db.ref('global/autoRefreshConfig').set(payload)
                ]);
                if (results.some(r => r.status === 'fulfilled')) {
                    state.autoRefresh = payload;
                    renderAutoRefresh();
                    notify('Auto hard-refresh settings saved!');
                } else {
                    notify('Failed to save auto-refresh settings.', 'error');
                }
            });
        }

        // Publish & Reset Defaults
        const publishBtn = document.getElementById('sched-publish-btn');
        const resetDefaultsBtn = document.getElementById('sched-reset-defaults-btn');

        if (publishBtn) {
            publishBtn.addEventListener('click', async () => {
                const allTargets = [
                    ...Object.values(state.draftConfig.presets),
                    ...Object.values(state.draftConfig.dateOverrides)
                        .filter(o => o && o.custom)
                        .map(o => o.custom)
                ];
                for (let i = 0; i < allTargets.length; i++) {
                    const check = root.MVHSSchedule.validateScheduleObject(allTargets[i]);
                    if (!check.valid) {
                        notify(`Cannot publish "${allTargets[i].name}": ${check.errors[0]}`, 'error');
                        return;
                    }
                }

                const normalized = root.MVHSSchedule.normalizeScheduleConfig(state.draftConfig);
                normalized.updatedAt = Date.now();

                const results = await Promise.allSettled([
                    db.ref('devices/__config__/scheduleConfig').set(normalized),
                    db.ref('global/scheduleConfig').set(normalized)
                ]);
                if (results.some(r => r.status === 'fulfilled')) {
                    state.draftConfig = normalized;
                    setDirty(false);
                    renderAll();
                    notify('Schedules published to all displays!');
                } else {
                    notify('Failed to publish schedules (check Firebase permissions).', 'error');
                }
            });
        }

        if (resetDefaultsBtn) {
            resetDefaultsBtn.addEventListener('click', () => {
                if (!confirm('Reset draft schedules to built-in MVHS defaults? (Click Publish Schedules to push live)')) return;
                state.draftConfig = root.MVHSSchedule.getDefaultScheduleConfig();
                state.editingCustomDateKey = null;
                state.activePresetId = 'odd-day';
                setDirty(true);
                renderAll();
                notify('Draft reset to MVHS defaults.');
            });
        }

        // JSON Import / Export Modal
        const openJsonBtn = document.getElementById('sched-import-export-btn');
        const closeJsonBtn = document.getElementById('sched-json-close-btn');
        const copyJsonBtn = document.getElementById('sched-json-copy-btn');
        const downloadJsonBtn = document.getElementById('sched-json-download-btn');
        const applyJsonBtn = document.getElementById('sched-json-apply-btn');

        if (openJsonBtn && jsonModal && jsonTextarea) {
            openJsonBtn.addEventListener('click', () => {
                jsonTextarea.value = JSON.stringify(state.draftConfig, null, 2);
                jsonModal.style.display = 'flex';
            });
        }
        if (closeJsonBtn && jsonModal) {
            closeJsonBtn.addEventListener('click', () => {
                jsonModal.style.display = 'none';
            });
        }
        if (copyJsonBtn && jsonTextarea) {
            copyJsonBtn.addEventListener('click', () => {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(jsonTextarea.value).then(() => notify('JSON copied to clipboard.'));
                }
            });
        }
        if (downloadJsonBtn && jsonTextarea) {
            downloadJsonBtn.addEventListener('click', () => {
                const blob = new Blob([jsonTextarea.value], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `mvhs-schedules-${root.MVHSSchedule.formatDateKey(new Date())}.json`;
                a.click();
                URL.revokeObjectURL(url);
            });
        }
        if (applyJsonBtn && jsonTextarea && jsonModal) {
            applyJsonBtn.addEventListener('click', () => {
                try {
                    const parsed = JSON.parse(jsonTextarea.value);
                    state.draftConfig = root.MVHSSchedule.normalizeScheduleConfig(parsed);
                    state.editingCustomDateKey = null;
                    setDirty(true);
                    renderAll();
                    jsonModal.style.display = 'none';
                    notify('Imported JSON into draft. Click Publish Schedules to go live.');
                } catch (e) {
                    notify('Invalid JSON: ' + e.message, 'error');
                }
            });
        }

        // Firebase listeners (dual-path)
        const syncScheduleFromSources = () => {
            if (state.dirty) return;
            const g = sources.schedGlobal;
            const c = sources.schedConfig;
            let chosen = null;
            if (g && c) {
                chosen = (Number(c.updatedAt) || 0) >= (Number(g.updatedAt) || 0) ? c : g;
            } else {
                chosen = c || g;
            }
            if (chosen) {
                state.draftConfig = root.MVHSSchedule.normalizeScheduleConfig(chosen);
                renderAll();
            }
        };

        db.ref('devices/__config__/scheduleConfig').on('value', snap => {
            const val = snap.val();
            if (val && typeof val === 'object') {
                sources.schedConfig = val;
                syncScheduleFromSources();
            }
        }, () => {});
        db.ref('global/scheduleConfig').on('value', snap => {
            const val = snap.val();
            if (val && typeof val === 'object') {
                sources.schedGlobal = val;
                syncScheduleFromSources();
            }
        }, () => {});

        const syncRefreshFromSources = () => {
            const g = sources.refreshGlobal;
            const c = sources.refreshConfig;
            let chosen = null;
            if (g && c) {
                chosen = (Number(c.updatedAt) || 0) >= (Number(g.updatedAt) || 0) ? c : g;
            } else {
                chosen = c || g;
            }
            if (chosen) {
                state.autoRefresh = root.MVHSSchedule.normalizeAutoRefreshConfig(chosen);
                renderAutoRefresh();
            }
        };

        db.ref('devices/__config__/autoRefreshConfig').on('value', snap => {
            const val = snap.val();
            if (val && typeof val === 'object') {
                sources.refreshConfig = val;
                syncRefreshFromSources();
            }
        }, () => {});
        db.ref('global/autoRefreshConfig').on('value', snap => {
            const val = snap.val();
            if (val && typeof val === 'object') {
                sources.refreshGlobal = val;
                syncRefreshFromSources();
            }
        }, () => {});

        renderAll();
    }

    root.initScheduleAdmin = initScheduleAdmin;
})(window);
