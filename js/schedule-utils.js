/**
 * Shared Schedule Format, Parsing, Validation, and Date Resolution Utilities
 * Used by both the main Schedule Tracker display (js/bar.js) and Admin Panel (admin/admin.js).
 */
(function (root) {
    'use strict';

    const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    /**
     * Pad a number to 2 digits.
     */
    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    /**
     * Format a Date (or { year, month, day }) into a timezone-safe "YYYY-MM-DD" key
     * using local calendar fields (never UTC toISOString()).
     */
    function formatDateKey(dateInput) {
        if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
            return dateInput;
        }
        if (dateInput && typeof dateInput === 'object' && typeof dateInput.year === 'number') {
            return `${dateInput.year}-${pad2(dateInput.month)}-${pad2(dateInput.day)}`;
        }
        const d = dateInput instanceof Date ? dateInput : new Date();
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }

    /**
     * Parse a "YYYY-MM-DD" key into a local Date at midnight without UTC shift.
     */
    function parseDateKey(key) {
        if (typeof key !== 'string') return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
        if (!m) return null;
        const year = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        const day = parseInt(m[3], 10);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        const d = new Date(year, month - 1, day, 0, 0, 0, 0);
        if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
            return null;
        }
        return d;
    }

    /**
     * Parse a time string ("7:00", "07:50", "14:55", "2:55 PM", "7:05am") into minutes from midnight (0..1440).
     * Returns null if invalid.
     */
    function parseTimeToMinutes(timeStr) {
        if (typeof timeStr === 'number' && Number.isFinite(timeStr)) {
            const rounded = Math.round(timeStr);
            return (rounded >= 0 && rounded <= 1440) ? rounded : null;
        }
        if (typeof timeStr !== 'string') return null;
        const cleaned = timeStr.trim();
        if (!cleaned) return null;

        const match = /^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/i.exec(cleaned);
        if (!match) return null;

        let hours = parseInt(match[1], 10);
        const minutes = parseInt(match[2], 10);
        const meridiem = match[3] ? match[3].toLowerCase() : null;

        if (minutes < 0 || minutes > 59) return null;

        if (meridiem) {
            if (hours < 1 || hours > 12) return null;
            if (meridiem === 'am') {
                if (hours === 12) hours = 0;
            } else if (meridiem === 'pm') {
                if (hours !== 12) hours += 12;
            }
        } else {
            if (hours < 0 || hours > 24) return null;
            if (hours === 24 && minutes !== 0) return null;
        }

        return hours * 60 + minutes;
    }

    /**
     * Format minutes from midnight to "HH:MM" (24-hour, zero-padded).
     */
    function formatMinutes24(totalMinutes) {
        const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
        const h = Math.floor(clamped / 60);
        const m = clamped % 60;
        return `${pad2(h)}:${pad2(m)}`;
    }

    /**
     * Format minutes from midnight to "h:mm AM/PM" (12-hour).
     */
    function formatMinutes12(totalMinutes) {
        const clamped = Math.max(0, Math.min(1439, Math.round(totalMinutes)));
        const h24 = Math.floor(clamped / 60);
        const m = clamped % 60;
        const suffix = h24 >= 12 ? 'PM' : 'AM';
        const h12 = h24 % 12 || 12;
        return `${h12}:${pad2(m)} ${suffix}`;
    }

    /**
     * Normalize a single period object into the canonical runtime shape.
     * Returns null if invalid.
     */
    function normalizePeriod(raw) {
        if (!raw || typeof raw !== 'object') return null;

        const startMin = raw.startMin !== undefined
            ? parseTimeToMinutes(raw.startMin)
            : parseTimeToMinutes(raw.start);
        const endMin = raw.endMin !== undefined
            ? parseTimeToMinutes(raw.endMin)
            : parseTimeToMinutes(raw.end);

        if (startMin === null || endMin === null || startMin >= endMin) {
            return null;
        }

        const startH = Math.floor(startMin / 60);
        const startM = startMin % 60;
        const endH = Math.floor(endMin / 60);
        const endM = endMin % 60;
        const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';

        return {
            start: formatMinutes24(startMin),
            end: formatMinutes24(endMin),
            name: rawName || 'Period',
            startH,
            startM,
            endH,
            endM,
            startMin,
            endMin,
            startSec: startMin * 60,
            endSec: endMin * 60
        };
    }

    /**
     * Strip runtime-only fields when saving to Firebase so storage stays compact and clean.
     */
    function serializePeriod(period) {
        const norm = normalizePeriod(period);
        if (!norm) return null;
        return {
            start: norm.start,
            end: norm.end,
            name: norm.name
        };
    }

    /**
     * Parse a legacy semicolon/comma string ("7:00;Good Morning!;7:50,7:50;Period 1;9:25")
     * OR modern multi-line text ("07:00 - 07:50 | Good Morning!" or "7:00-7:50 Good Morning!")
     * into an array of normalized periods.
     */
    function parseScheduleText(input) {
        if (Array.isArray(input)) {
            return normalizePeriodList(input);
        }
        if (typeof input !== 'string') return [];
        const trimmed = input.trim();
        if (!trimmed) return [];

        // Check if JSON array/object was pasted
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    return normalizePeriodList(parsed);
                }
                if (parsed && typeof parsed === 'object' && Array.isArray(parsed.primary)) {
                    return normalizePeriodList(parsed.primary);
                }
            } catch (e) {
                // Fall through to text line parsing
            }
        }

        const periods = [];
        const hasNewlines = /[\r\n]/.test(trimmed);

        if (!hasNewlines && trimmed.includes(';')) {
            // Legacy comma+semicolon format: "7:00;Name;7:50,7:50;Name2;9:25"
            const chunks = trimmed.split(',');
            for (let i = 0; i < chunks.length; i++) {
                const parts = chunks[i].split(';').map(s => s.trim());
                if (parts.length === 3) {
                    const p = normalizePeriod({ start: parts[0], name: parts[1], end: parts[2] });
                    if (p) periods.push(p);
                } else if (parts.length === 2) {
                    const p = normalizePeriod({ start: parts[0], name: 'Period', end: parts[1] });
                    if (p) periods.push(p);
                }
            }
            return sortPeriods(periods);
        }

        // Line-based human-friendly format:
        // Supports:
        //   "07:00 - 07:50 | Good Morning!"
        //   "7:00 - 7:50: Period 1"
        //   "7:00-7:50 Period 1"
        //   "7:00;Good Morning!;7:50"
        const lines = trimmed.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('#') || line.startsWith('//')) continue;

            if (line.includes(';')) {
                const parts = line.split(';').map(s => s.trim());
                if (parts.length >= 3) {
                    const p = normalizePeriod({ start: parts[0], name: parts[1], end: parts[2] });
                    if (p) periods.push(p);
                    continue;
                }
            }

            const rangeMatch = /^(\d{1,2}:\d{2}(?:\s*(?:am|pm))?)\s*(?:-|to|–|—)\s*(\d{1,2}:\d{2}(?:\s*(?:am|pm))?)\s*(?:[|:\t-]\s*|\s+)(.+)$/i.exec(line);
            if (rangeMatch) {
                const p = normalizePeriod({
                    start: rangeMatch[1],
                    end: rangeMatch[2],
                    name: rangeMatch[3]
                });
                if (p) periods.push(p);
                continue;
            }

            const timeOnlyMatch = /^(\d{1,2}:\d{2}(?:\s*(?:am|pm))?)\s*(?:-|to|–|—)\s*(\d{1,2}:\d{2}(?:\s*(?:am|pm))?)$/i.exec(line);
            if (timeOnlyMatch) {
                const p = normalizePeriod({
                    start: timeOnlyMatch[1],
                    end: timeOnlyMatch[2],
                    name: 'Period'
                });
                if (p) periods.push(p);
            }
        }

        return sortPeriods(periods);
    }

    function sortPeriods(periods) {
        return periods.slice().sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
    }

    function normalizePeriodList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const p = normalizePeriod(list[i]);
            if (p) out.push(p);
        }
        return sortPeriods(out);
    }

    /**
     * Normalize a full day schedule object into { label, primary, secondary, isNoSchool }.
     */
    function normalizeScheduleEntry(entry) {
        if (!entry || typeof entry !== 'object') {
            return { label: '', primary: [], secondary: [], isNoSchool: false };
        }
        // Support Firebase object-map or array
        const primaryRaw = Array.isArray(entry.primary)
            ? entry.primary
            : (entry.primary && typeof entry.primary === 'object' ? Object.values(entry.primary) : []);
        const secondaryRaw = Array.isArray(entry.secondary)
            ? entry.secondary
            : (entry.secondary && typeof entry.secondary === 'object' ? Object.values(entry.secondary) : []);

        const primary = normalizePeriodList(primaryRaw.length ? primaryRaw : (typeof entry.s1 === 'string' ? parseScheduleText(entry.s1) : []));
        const secondary = normalizePeriodList(secondaryRaw.length ? secondaryRaw : (typeof entry.s2 === 'string' ? parseScheduleText(entry.s2) : []));

        return {
            label: typeof entry.label === 'string' ? entry.label.trim() : (typeof entry.name === 'string' ? entry.name.trim() : ''),
            primary,
            secondary,
            isNoSchool: !!entry.isNoSchool || (primary.length === 0 && secondary.length === 0 && entry.isNoSchool !== false && (entry.label || '').toLowerCase().includes('no school'))
        };
    }

    function serializeScheduleEntry(entry) {
        const norm = normalizeScheduleEntry(entry);
        return {
            label: norm.label || '',
            isNoSchool: !!norm.isNoSchool || (norm.primary.length === 0 && norm.secondary.length === 0),
            primary: norm.primary.map(serializePeriod),
            secondary: norm.secondary.map(serializePeriod)
        };
    }

    /**
     * Built-in MVHS default schedules by day-of-week (0 = Sun .. 6 = Sat).
     */
    const BUILTIN_SCHEDULES = {
        monWed: {
            label: 'Mon / Wed (Periods 1–4)',
            primary: [
                { start: '07:00', end: '07:50', name: 'Good Morning!' },
                { start: '07:50', end: '09:25', name: 'Period 1' },
                { start: '09:25', end: '09:30', name: 'Passing Period' },
                { start: '09:30', end: '11:05', name: 'Period 2' },
                { start: '11:05', end: '11:35', name: 'A Lunch' },
                { start: '11:35', end: '11:40', name: 'Passing Period' },
                { start: '11:40', end: '13:15', name: 'Period 3' },
                { start: '13:15', end: '13:20', name: 'Passing Period' },
                { start: '13:20', end: '14:55', name: 'Period 4' }
            ],
            secondary: [
                { start: '11:05', end: '12:40', name: 'Period 3' },
                { start: '12:40', end: '12:45', name: 'Passing Period' },
                { start: '12:45', end: '13:15', name: 'B Lunch' }
            ]
        },
        tuesday: {
            label: 'Tuesday (Periods 5–7 + Eagle Time)',
            primary: [
                { start: '07:00', end: '07:50', name: 'Good Morning!' },
                { start: '07:50', end: '09:25', name: 'Period 5' },
                { start: '09:25', end: '09:35', name: 'Homeroom' },
                { start: '09:35', end: '09:40', name: 'Passing Period' },
                { start: '09:40', end: '10:10', name: 'SAS (9/10)' },
                { start: '10:10', end: '11:00', name: 'Eagle Time (All)' },
                { start: '11:00', end: '11:05', name: 'Passing Period' },
                { start: '11:05', end: '11:35', name: 'A Lunch' },
                { start: '11:35', end: '11:40', name: 'Passing Period' },
                { start: '11:40', end: '13:15', name: 'Period 6' },
                { start: '13:15', end: '13:20', name: 'Passing Period' },
                { start: '13:20', end: '14:55', name: 'Period 7' }
            ],
            secondary: [
                { start: '09:40', end: '10:10', name: 'Eagle Time (11/12)' },
                { start: '11:05', end: '12:40', name: 'Period 6' },
                { start: '12:40', end: '12:45', name: 'Passing Period' },
                { start: '12:45', end: '13:15', name: 'B Lunch' }
            ]
        },
        thursday: {
            label: 'Thursday (Late Start, Periods 5–7)',
            primary: [
                { start: '07:00', end: '09:15', name: 'Good Morning!' },
                { start: '09:15', end: '09:20', name: 'Passing Period' },
                { start: '09:20', end: '10:55', name: 'Period 5' },
                { start: '10:55', end: '11:35', name: 'A Lunch' },
                { start: '11:35', end: '11:40', name: 'Passing Period' },
                { start: '11:40', end: '13:15', name: 'Period 6' },
                { start: '13:15', end: '13:20', name: 'Passing Period' },
                { start: '13:20', end: '14:55', name: 'Period 7' }
            ],
            secondary: [
                { start: '10:55', end: '11:00', name: 'Passing Period' },
                { start: '11:00', end: '12:35', name: 'Period 6' },
                { start: '12:35', end: '13:15', name: 'B Lunch' }
            ]
        },
        friday: {
            label: 'Friday (PLC + All 7 Periods)',
            primary: [
                { start: '07:00', end: '07:35', name: 'Happy Friday!' },
                { start: '07:35', end: '08:35', name: 'PLC' },
                { start: '08:35', end: '09:20', name: 'Period 1' },
                { start: '09:20', end: '09:25', name: 'Passing Period' },
                { start: '09:25', end: '10:10', name: 'Period 2' },
                { start: '10:10', end: '10:15', name: 'Passing Period' },
                { start: '10:15', end: '11:00', name: 'Period 3' },
                { start: '11:00', end: '11:05', name: 'Passing Period' },
                { start: '11:05', end: '11:35', name: 'A Lunch' },
                { start: '11:35', end: '11:40', name: 'Passing Period' },
                { start: '11:40', end: '12:25', name: 'Period 4' },
                { start: '12:25', end: '12:30', name: 'Passing Period' },
                { start: '12:30', end: '13:15', name: 'Period 5' },
                { start: '13:15', end: '13:20', name: 'Passing Period' },
                { start: '13:20', end: '14:05', name: 'Period 6' },
                { start: '14:05', end: '14:10', name: 'Passing Period' },
                { start: '14:10', end: '14:55', name: 'Period 7' }
            ],
            secondary: [
                { start: '11:05', end: '11:50', name: 'Period 4' },
                { start: '11:50', end: '11:55', name: 'Passing Period' },
                { start: '11:55', end: '12:25', name: 'B Lunch' }
            ]
        },
        noSchool: {
            label: 'No School / Holiday',
            isNoSchool: true,
            primary: [],
            secondary: []
        }
    };

    const BUILTIN_PRESETS = [
        { id: 'builtin_mon_wed', ...BUILTIN_SCHEDULES.monWed },
        { id: 'builtin_tuesday', ...BUILTIN_SCHEDULES.tuesday },
        { id: 'builtin_thursday', ...BUILTIN_SCHEDULES.thursday },
        { id: 'builtin_friday', ...BUILTIN_SCHEDULES.friday },
        { id: 'builtin_no_school', ...BUILTIN_SCHEDULES.noSchool }
    ];

    function getBuiltinWeekdaySchedule(dayOfWeek) {
        switch (dayOfWeek) {
            case 1: return normalizeScheduleEntry({ ...BUILTIN_SCHEDULES.monWed, label: 'Monday' });
            case 2: return normalizeScheduleEntry({ ...BUILTIN_SCHEDULES.tuesday, label: 'Tuesday' });
            case 3: return normalizeScheduleEntry({ ...BUILTIN_SCHEDULES.monWed, label: 'Wednesday' });
            case 4: return normalizeScheduleEntry({ ...BUILTIN_SCHEDULES.thursday, label: 'Thursday' });
            case 5: return normalizeScheduleEntry({ ...BUILTIN_SCHEDULES.friday, label: 'Friday' });
            default: return normalizeScheduleEntry({ label: 'Weekend', isNoSchool: true, primary: [], secondary: [] });
        }
    }

    /**
     * Resolve the effective schedule for a given Date using globalSchedules from Firebase.
     * Resolution order:
     *   1. globalSchedules.dates["YYYY-MM-DD"]
     *   2. globalSchedules.weekdays[dayOfWeek]
     *   3. Built-in weekday default
     */
    function resolveScheduleForDate(dateInput, globalSchedules) {
        const d = (typeof dateInput === 'string') ? (parseDateKey(dateInput) || new Date()) : (dateInput instanceof Date ? dateInput : new Date());
        const dateKey = formatDateKey(d);
        const dayOfWeek = d.getDay();

        const datesMap = (globalSchedules && globalSchedules.dates) || {};
        if (Object.prototype.hasOwnProperty.call(datesMap, dateKey) && datesMap[dateKey]) {
            const resolved = normalizeScheduleEntry(datesMap[dateKey]);
            return {
                source: 'date',
                dateKey,
                dayOfWeek,
                ...resolved
            };
        }

        const weekdaysMap = (globalSchedules && globalSchedules.weekdays) || {};
        const wkKey = String(dayOfWeek);
        if (Object.prototype.hasOwnProperty.call(weekdaysMap, wkKey) && weekdaysMap[wkKey]) {
            const resolved = normalizeScheduleEntry(weekdaysMap[wkKey]);
            return {
                source: 'weekday',
                dateKey,
                dayOfWeek,
                ...resolved
            };
        }

        const fallback = getBuiltinWeekdaySchedule(dayOfWeek);
        return {
            source: 'builtin',
            dateKey,
            dayOfWeek,
            ...fallback
        };
    }

    /**
     * Format a list of periods into clean human-readable lines for quick editing/export.
     */
    function formatPeriodsToText(periods) {
        if (!Array.isArray(periods) || periods.length === 0) return '';
        return periods
            .map(normalizePeriod)
            .filter(Boolean)
            .map(p => `${p.start} - ${p.end} | ${p.name}`)
            .join('\n');
    }

    const ScheduleUtils = {
        WEEKDAY_NAMES,
        WEEKDAY_SHORT,
        BUILTIN_PRESETS,
        formatDateKey,
        parseDateKey,
        parseTimeToMinutes,
        formatMinutes24,
        formatMinutes12,
        normalizePeriod,
        serializePeriod,
        normalizePeriodList,
        parseScheduleText,
        normalizeScheduleEntry,
        serializeScheduleEntry,
        getBuiltinWeekdaySchedule,
        resolveScheduleForDate,
        formatPeriodsToText
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ScheduleUtils;
    } else {
        root.ScheduleUtils = ScheduleUtils;
    }
})(typeof window !== 'undefined' ? window : globalThis);
