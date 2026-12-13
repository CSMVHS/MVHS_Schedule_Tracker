(function (global) {
    'use strict';

    const MVHS = (global.MVHS = global.MVHS || {});

    MVHS.CONFIG = {
        WEATHER_API_KEY: "7a08aa9c10a1a7edae637fa85fc3ecae",
        CITY: "Highlands Ranch, CO",
        LAT: 39.522644613,
        LON: -104.965323092,
        SCHOOL_END_TIME: "14:50",
        APP_VERSION: "4.0",
        AUTHOR_NAME: "Austin Strong",
        FIREBASE: {
            apiKey: "AIzaSyDbnzWXHsqr6rOXEq99FMYyJEgVp5QSUAo",
            authDomain: "mvhs-st.firebaseapp.com",
            databaseURL: "https://mvhs-st-default-rtdb.firebaseio.com",
            projectId: "mvhs-st",
            storageBucket: "mvhs-st.firebasestorage.app",
            messagingSenderId: "156783766681",
            appId: "1:156783766681:web:ee2d859d4372859a909c08"
        }
    };
})(window);
