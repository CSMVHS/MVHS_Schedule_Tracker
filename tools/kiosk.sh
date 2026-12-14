#!/bin/sh

unclutter -idle 0 &
/usr/bin/chromium-browser --noerrdialogs --disable-infobars --kiosk https://csmvhs.github.io/
