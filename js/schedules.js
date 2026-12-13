(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    function parseScheduleString(str) {
        if (!str) return [];
        const raw = str.split(',');
        const result = [];
        for (let i = 0; i < raw.length; i++) {
            const parts = raw[i].split(';');
            let startStr, name, endStr;
            if (parts.length === 3) {
                startStr = parts[0];
                name = parts[1];
                endStr = parts[2];
            } else if (parts.length === 2) {
                startStr = parts[0];
                name = "Period";
                endStr = parts[1];
            } else {
                continue;
            }

            const colonStart = startStr.indexOf(':');
            const startH = parseInt(startStr.substring(0, colonStart), 10);
            const startM = parseInt(startStr.substring(colonStart + 1), 10);
            const colonEnd = endStr.indexOf(':');
            const endH = parseInt(endStr.substring(0, colonEnd), 10);
            const endM = parseInt(endStr.substring(colonEnd + 1), 10);

            if (Number.isNaN(startH) || Number.isNaN(startM) || Number.isNaN(endH) || Number.isNaN(endM)) {
                continue;
            }

            const startSec = startH * 3600 + startM * 60;
            const endSec = endH * 3600 + endM * 60;

            result.push({
                start: startStr,
                name,
                end: endStr,
                startH,
                startM,
                endH,
                endM,
                startSec,
                endSec,
                durationSec: endSec - startSec
            });
        }
        return result;
    }

    /*
    function getRegularSchedules(day) {
        let s1 = "", s2 = "";

        switch (day) {

            case 1: // Monday
                s1 = "7:00;Good Morning!;7:50,7:50;Period 1;9:25,9:25;Passing Period;9:30,9:30;Period 2;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 3;13:15,13:15;Passing Period;13:20,13:20;Period 4;14:55";
                s2 = "11:05;Period 3;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15";
                break;

            case 2: // Tuesday
                s1 = "7:00;Good Morning!;7:50,7:50;Period 5;9:25,9:25;Homeroom;9:35,9:35;Passing Period;9:40,9:40;SAS (9/10);10:10,10:10;Eagle Time (All);11:00,11:00;Passing Period;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 6;13:15,13:15;Passing Period;13:20,13:20;Period 7;14:55";
                s2 = "9:40;Eagle Time (11/12);10:10,11:05;Period 6;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15";
                break;

            case 3: // Wednesday
                s1 = "7:00;Good Morning!;7:50,7:50;Period 1;9:25,9:25;Passing Period;9:30,9:30;Period 2;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 3;13:15,13:15;Passing Period;13:20,13:20;Period 4;14:55";
                s2 = "11:05;Period 3;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15";
                break;

            case 4: // Thursday
                s1 = "7:00;Good Morning!;7:50,7:50;Period 5;9:25,9:25;Homeroom;9:35,9:35;Passing Period;9:40,9:40;SAS (9/10);10:10,10:10;Eagle Time (All);11:00,11:00;Passing Period;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 6;13:15,13:15;Passing Period;13:20,13:20;Period 7;14:55";
                s2 = "9:40;Eagle Time (11/12);10:10,11:05;Period 6;12:40,12:40;Passing Period;12:45,12:45;B Lunch;13:15";
                break;

            case 5: // Friday
                s1 = "7:00;Happy Friday!;7:35,7:35;PLC;8:35,8:35;Period 1;9:20,9:20;Passing Period;9:25,9:25;Period 2;10:10,10:10;Passing Period;10:15,10:15;Period 3;11:00,11:00;Passing Period;11:05,11:05;A Lunch;11:35,11:35;Passing Period;11:40,11:40;Period 4;12:25,12:25;Passing Period;12:30,12:30;Period 5;13:15,13:15;Passing Period;13:20,13:20;Period 6;14:05,14:05;Passing Period;14:10,14:10;Period 7;14:55";
                s2 = "11:05;Period 4;11:50,11:50;Passing Period;11:55,11:55;B Lunch;12:25";

                // s1 = "7:30;Happy Friday!;8:30,8:30;Passing Period;8:35,8:35;Period 1;9:55,9:55;Passing Period;10:00,10:00;Period 2;11:20,11:20;A Lunch;12:05,12:05;Passing Period;12:10,12:10;Period 3;13:30,13:30;Passing Period;13:35,13:35;Period 4;14:55";
                // s2 = "11:20;Passing Period;11:25,11:25;Period 3;12:45,12:45;Passing Period;12:50,12:50;B Lunch;13:30";

                break;

            default:
                s1 = "12:00;Weekend;12:01";
                s2 = "12:00;Weekend;12:01";
        }
        return [parseScheduleString(s1), parseScheduleString(s2)];
    }
    */

    function getDefaultSchedules(day) {
        let s1 = "", s2 = "";

        switch (day) {
            case 1: // Monday (Dec 14)
                s1 = "7:00;Good Morning!;7:50,7:50;Homeroom;8:35,8:35;Passing Period;8:40,8:40;Period 1;10:15,10:15;Passing Period;10:25,10:25;Period 2;12:00";
                s2 = "";
                break;

            case 2: // Tuesday (Dec 15)
                s1 = "7:00;Good Morning!;7:50,7:50;Homeroom;8:35,8:35;Passing Period;8:40,8:40;Period 6;10:15,10:15;Passing Period;10:25,10:25;Period 7;12:00";
                s2 = "";
                break;

            case 3: // Wednesday (Dec 16)
                s1 = "7:00;Good Morning!;7:50,7:50;Homeroom;8:35,8:35;Passing Period;8:40,8:40;Period 3;10:15,10:15;Passing Period;10:25,10:25;Period 4;12:00";
                s2 = "";
                break;

            case 4: // Thursday (Dec 17)
                s1 = "7:00;Good Morning!;7:50,7:50;Homeroom;8:35,8:35;Passing Period;8:40,8:40;Period 5;10:15,10:15;Passing Period;10:25,10:25;Homeroom;12:00";
                s2 = "10:25;Make Up Finals;12:00";
                break;

            case 5: // Friday (Dec 18 - Winter Break / No School)
                s1 = "";
                s2 = "";
                break;

            default:
                s1 = "12:00;Weekend;12:01";
                s2 = "12:00;Weekend;12:01";
        }
        return [parseScheduleString(s1), parseScheduleString(s2)];
    }

    function parseTime(timeStr, baseDate) {
        if (!timeStr) return null;
        const colonIdx = timeStr.indexOf(':');
        const h = parseInt(timeStr.substring(0, colonIdx), 10);
        const m = parseInt(timeStr.substring(colonIdx + 1), 10);
        const d = new Date(baseDate ? (baseDate.getTime ? baseDate.getTime() : baseDate) : Date.now());
        d.setHours(h, m, 0, 0);
        return d;
    }

    function formatTimeRemaining(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;

        if (h >= 1) {
            return `${h}h ${m}m ${s}s`;
        } else if (m >= 1) {
            return `${m}m ${s}s`;
        } else {
            return `${s}s`;
        }
    }

    function findActivePeriod(periods, currentSeconds) {
        for (let i = 0; i < periods.length; i++) {
            const p = periods[i];
            if (currentSeconds >= p.startSec && currentSeconds < p.endSec) {
                return p;
            }
        }
        return null;
    }

    function findNextPeriod(periods, currentSeconds) {
        for (let i = 0; i < periods.length; i++) {
            const p = periods[i];
            if (p.startSec > currentSeconds) {
                return p;
            }
        }
        return null;
    }

    MVHS.Schedules = {
        parseScheduleString,
        getDefaultSchedules,
        parseTime,
        formatTimeRemaining,
        findActivePeriod,
        findNextPeriod
    };
})(window);
