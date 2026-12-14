(function (root) {
    'use strict';

    const DEFAULT_END_MESSAGE = 'Have a great day!';

    const DEFAULT_AUTO_REFRESH_CONFIG = {
        enabled: true,
        times: ['07:15', '15:15'],
        staggerSeconds: 30,
        updatedAt: 0
    };

    function toArray(val) {
        if (Array.isArray(val)) return val;
        if (val && typeof val === 'object') {
            return Object.keys(val)
                .sort((a, b) => Number(a) - Number(b))
                .map(k => val[k]);
        }
        return [];
    }

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function formatDateKey(date) {
        const d = date instanceof Date ? date : new Date(date);
        const y = d.getFullYear();
        const m = pad2(d.getMonth() + 1);
        const day = pad2(d.getDate());
        return `${y}-${m}-${day}`;
    }

    function parseTimeToMinutes(timeStr) {
        if (typeof timeStr !== 'string') return null;
        const trimmed = timeStr.trim();
        const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
        if (!match) return null;
        const h = parseInt(match[1], 10);
        const m = parseInt(match[2], 10);
        if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
            return null;
        }
        const totalMinutes = h * 60 + m;
        return {
            h,
            m,
            totalMinutes,
            totalSeconds: totalMinutes * 60,
            normalized: `${pad2(h)}:${pad2(m)}`
        };
    }

    function normalizePeriod(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        const startParsed = parseTimeToMinutes(raw.start);
        const endParsed = parseTimeToMinutes(raw.end);
        if (!name || !startParsed || !endParsed) return null;
        if (endParsed.totalMinutes <= startParsed.totalMinutes) return null;

        return {
            name,
            start: startParsed.normalized,
            end: endParsed.normalized,
            startH: startParsed.h,
            startM: startParsed.m,
            endH: endParsed.h,
            endM: endParsed.m,
            startSec: startParsed.totalSeconds,
            endSec: endParsed.totalSeconds
        };
    }

    function normalizeTrack(periods) {
        return toArray(periods)
            .map(normalizePeriod)
            .filter(Boolean)
            .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    }

    function parseLegacyScheduleString(str) {
        if (typeof str !== 'string' || !str.trim()) return [];
        const rawPeriods = str.split(',').map(chunk => {
            const parts = chunk.split(';');
            if (parts.length === 3) {
                return { start: parts[0], name: parts[1], end: parts[2] };
            }
            if (parts.length === 2) {
                return { start: parts[0], name: 'Period', end: parts[1] };
            }
            return null;
        }).filter(Boolean);
        return normalizeTrack(rawPeriods);
    }

    function normalizeTracksContainer(tracks) {
        const arr = toArray(tracks);
        return [
            normalizeTrack(arr[0]),
            normalizeTrack(arr[1])
        ];
    }

    function validateScheduleObject(sched) {
        const errors = [];
        const warnings = [];
        if (!sched || typeof sched !== 'object') {
            return { valid: false, errors: ['Schedule object is missing.'], warnings };
        }
        const name = typeof sched.name === 'string' ? sched.name.trim() : '';
        if (!name) {
            errors.push('Schedule name is required.');
        }

        if (!sched.noSchool) {
            const rawTracks = toArray(sched.tracks);
            [0, 1].forEach(trackIdx => {
                const label = trackIdx === 0 ? 'Track 1' : 'Track 2';
                const list = toArray(rawTracks[trackIdx]);
                const normalized = [];
                list.forEach((p, idx) => {
                    const rowLabel = `${label} row ${idx + 1}`;
                    const pName = p && typeof p.name === 'string' ? p.name.trim() : '';
                    if (!pName) {
                        errors.push(`${rowLabel}: period name is required.`);
                    }
                    const s = parseTimeToMinutes(p && p.start);
                    const e = parseTimeToMinutes(p && p.end);
                    if (!s) {
                        errors.push(`${rowLabel}: invalid start time.`);
                    }
                    if (!e) {
                        errors.push(`${rowLabel}: invalid end time.`);
                    }
                    if (s && e) {
                        if (e.totalMinutes <= s.totalMinutes) {
                            errors.push(`${rowLabel} ("${pName || 'Untitled'}"): end time must be after start time.`);
                        } else {
                            normalized.push({ name: pName || 'Untitled', startSec: s.totalSeconds, endSec: e.totalSeconds });
                        }
                    }
                });

                normalized.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
                for (let i = 1; i < normalized.length; i++) {
                    if (normalized[i].startSec < normalized[i - 1].endSec) {
                        warnings.push(`${label}: "${normalized[i - 1].name}" overlaps with "${normalized[i].name}".`);
                    }
                }
            });
        }

        return {
            valid: errors.length === 0,
            errors,
            warnings
        };
    }

    function buildDefaultPresets() {
        const oddT1 = parseLegacyScheduleString(
            '7:00;Good Morning!;7:50,7:50;Period 1;9:25,9:25;Passing Period;9:30,9:30;Period 2;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 3;13:15,13:15;Passing Period;13:20,13:20;Period 4;14:55'
        );
        const oddT2 = parseLegacyScheduleString(
            '11:05;Period 3;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15'
        );

        const evenT1 = parseLegacyScheduleString(
            '7:00;Good Morning!;7:50,7:50;Period 5;9:25,9:25;Homeroom;9:35,9:35;Passing Period;9:40,9:40;SAS (9/10);10:10,10:10;Eagle Time (All);11:00,11:00;Passing Period;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 6;13:15,13:15;Passing Period;13:20,13:20;Period 7;14:55'
        );
        const evenT2 = parseLegacyScheduleString(
            '9:40;Eagle Time (11/12);10:10,11:05;Period 6;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15'
        );

        const lateStartT1 = parseLegacyScheduleString(
            '7:00;Good Morning!;9:15,9:15;Passing Period;9:20,9:20;Period 5;10:55,10:55;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 6;13:15,13:15;Passing Period;13:20,13:20;Period 7;14:55'
        );
        const lateStartT2 = parseLegacyScheduleString(
            '10:55;Passing Period;11:00,11:00;Period 6;12:35,12:35;B Lunch;13:15'
        );

        const fridayT1 = parseLegacyScheduleString(
            '7:00;Happy Friday!;7:35,7:35;PLC;8:35,8:35;Period 1;9:20,9:20;Passing Period;9:25,9:25;Period 2;10:10,10:10;Passing Period;10:15,10:15;Period 3;11:00,11:00;Passing Period;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 4;12:25,12:25;Passing Period;12:30,12:30;Period 5;13:15,13:15;Passing Period;13:20,13:20;Period 6;14:05,14:05;Passing Period;14:10,14:10;Period 7;14:55'
        );
        const fridayT2 = parseLegacyScheduleString(
            '11:05;Period 4;11:50,11:50;Passing Period;11:55,11:55;B Lunch;12:25'
        );

        return {
            'odd-day': {
                id: 'odd-day',
                name: 'Odd Day (1-4)',
                shortName: 'Odd',
                color: '#10b981',
                noSchool: false,
                endMessage: '',
                tracks: [oddT1, oddT2]
            },
            'even-day': {
                id: 'even-day',
                name: 'Even Day (5-7 + ET)',
                shortName: 'Even',
                color: '#3b82f6',
                noSchool: false,
                endMessage: '',
                tracks: [evenT1, evenT2]
            },
            'late-start-even': {
                id: 'late-start-even',
                name: 'Late Start (Even 5-7)',
                shortName: 'Late',
                color: '#b1953a',
                noSchool: false,
                endMessage: '',
                tracks: [lateStartT1, lateStartT2]
            },
            'friday-plc': {
                id: 'friday-plc',
                name: 'Friday PLC (All 1-7)',
                shortName: 'Fri PLC',
                color: '#8b5cf6',
                noSchool: false,
                endMessage: '',
                tracks: [fridayT1, fridayT2]
            },
            'no-school': {
                id: 'no-school',
                name: 'No School',
                shortName: 'Off',
                color: '#6b7280',
                noSchool: true,
                endMessage: 'No School — Have a great day!',
                tracks: [[], []]
            }
        };
    }

    function getDefaultScheduleConfig() {
        return {
            version: 2,
            updatedAt: 0,
            weeklyDefaults: {
                '0': 'no-school',
                '1': 'odd-day',
                '2': 'even-day',
                '3': 'odd-day',
                '4': 'late-start-even',
                '5': 'friday-plc',
                '6': 'no-school'
            },
            presets: buildDefaultPresets(),
            dateOverrides: {}
        };
    }

    function normalizePreset(id, raw) {
        const safe = raw && typeof raw === 'object' ? raw : {};
        const name = typeof safe.name === 'string' && safe.name.trim() ? safe.name.trim() : id;
        const shortName = typeof safe.shortName === 'string' && safe.shortName.trim()
            ? safe.shortName.trim().slice(0, 12)
            : name.slice(0, 8);
        const color = typeof safe.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(safe.color.trim())
            ? safe.color.trim()
            : '#10b981';
        const noSchool = !!safe.noSchool;
        const endMessage = typeof safe.endMessage === 'string' ? safe.endMessage : '';
        const tracks = noSchool ? [[], []] : normalizeTracksContainer(safe.tracks);

        return {
            id,
            name,
            shortName,
            color,
            noSchool,
            endMessage,
            tracks
        };
    }

    function normalizeScheduleConfig(raw) {
        const defaults = getDefaultScheduleConfig();
        if (!raw || typeof raw !== 'object') return defaults;

        const presets = {};
        const rawPresets = raw.presets && typeof raw.presets === 'object' ? raw.presets : defaults.presets;
        Object.keys(rawPresets).forEach(id => {
            if (!id) return;
            presets[id] = normalizePreset(id, rawPresets[id]);
        });
        if (Object.keys(presets).length === 0) {
            Object.assign(presets, defaults.presets);
        }

        const fallbackPresetId = presets['no-school'] ? 'no-school' : Object.keys(presets)[0];
        const weeklyDefaults = {};
        const rawWeekly = raw.weeklyDefaults && typeof raw.weeklyDefaults === 'object' ? raw.weeklyDefaults : {};
        for (let d = 0; d <= 6; d++) {
            const key = String(d);
            const candidate = rawWeekly[key] || defaults.weeklyDefaults[key];
            weeklyDefaults[key] = presets[candidate] ? candidate : fallbackPresetId;
        }

        const dateOverrides = {};
        const rawOverrides = raw.dateOverrides && typeof raw.dateOverrides === 'object' ? raw.dateOverrides : {};
        Object.keys(rawOverrides).forEach(dateKey => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
            const entry = rawOverrides[dateKey];
            if (!entry || typeof entry !== 'object') return;
            if (entry.custom && typeof entry.custom === 'object') {
                dateOverrides[dateKey] = {
                    custom: normalizePreset(`custom-${dateKey}`, entry.custom)
                };
            } else if (typeof entry.presetId === 'string' && presets[entry.presetId]) {
                dateOverrides[dateKey] = {
                    presetId: entry.presetId
                };
            }
        });

        return {
            version: 2,
            updatedAt: Number(raw.updatedAt) || 0,
            weeklyDefaults,
            presets,
            dateOverrides
        };
    }

    function resolveScheduleForDate(config, date) {
        const safeConfig = normalizeScheduleConfig(config);
        const dateKey = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
            ? date
            : formatDateKey(date || new Date());
        const dateObj = typeof date === 'string'
            ? new Date(`${dateKey}T12:00:00`)
            : (date instanceof Date ? date : new Date());
        const dayKey = String(dateObj.getDay());

        const override = safeConfig.dateOverrides[dateKey];
        if (override) {
            if (override.custom) {
                return {
                    source: 'override-custom',
                    dateKey,
                    presetId: null,
                    name: override.custom.name,
                    shortName: override.custom.shortName,
                    color: override.custom.color,
                    noSchool: override.custom.noSchool,
                    endMessage: override.custom.endMessage,
                    tracks: override.custom.noSchool ? [[], []] : override.custom.tracks
                };
            }
            if (override.presetId && safeConfig.presets[override.presetId]) {
                const p = safeConfig.presets[override.presetId];
                return {
                    source: 'override-preset',
                    dateKey,
                    presetId: p.id,
                    name: p.name,
                    shortName: p.shortName,
                    color: p.color,
                    noSchool: p.noSchool,
                    endMessage: p.endMessage,
                    tracks: p.noSchool ? [[], []] : p.tracks
                };
            }
        }

        const defaultPresetId = safeConfig.weeklyDefaults[dayKey];
        const preset = safeConfig.presets[defaultPresetId];
        if (preset) {
            return {
                source: 'weekly-default',
                dateKey,
                presetId: preset.id,
                name: preset.name,
                shortName: preset.shortName,
                color: preset.color,
                noSchool: preset.noSchool,
                endMessage: preset.endMessage,
                tracks: preset.noSchool ? [[], []] : preset.tracks
            };
        }

        return {
            source: 'fallback',
            dateKey,
            presetId: 'no-school',
            name: 'No School',
            shortName: 'Off',
            color: '#6b7280',
            noSchool: true,
            endMessage: DEFAULT_END_MESSAGE,
            tracks: [[], []]
        };
    }

    function normalizeAutoRefreshConfig(raw) {
        if (!raw || typeof raw !== 'object') {
            return {
                enabled: DEFAULT_AUTO_REFRESH_CONFIG.enabled,
                times: DEFAULT_AUTO_REFRESH_CONFIG.times.slice(),
                staggerSeconds: DEFAULT_AUTO_REFRESH_CONFIG.staggerSeconds,
                updatedAt: 0
            };
        }

        const enabled = raw.enabled !== false;
        const seen = new Set();
        const times = [];
        toArray(raw.times).forEach(t => {
            const parsed = parseTimeToMinutes(String(t || ''));
            if (parsed && !seen.has(parsed.normalized)) {
                seen.add(parsed.normalized);
                times.push(parsed.normalized);
            }
        });
        times.sort();

        let staggerSeconds = parseInt(raw.staggerSeconds, 10);
        if (Number.isNaN(staggerSeconds)) staggerSeconds = DEFAULT_AUTO_REFRESH_CONFIG.staggerSeconds;
        staggerSeconds = Math.max(0, Math.min(120, staggerSeconds));

        return {
            enabled,
            times,
            staggerSeconds,
            updatedAt: Number(raw.updatedAt) || 0
        };
    }

    const api = {
        DEFAULT_END_MESSAGE,
        DEFAULT_AUTO_REFRESH_CONFIG,
        formatDateKey,
        parseTimeToMinutes,
        parseLegacyScheduleString,
        normalizeTrack,
        validateScheduleObject,
        getDefaultScheduleConfig,
        normalizeScheduleConfig,
        resolveScheduleForDate,
        normalizeAutoRefreshConfig
    };

    root.MVHSSchedule = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
