# Changelog

Every release of NextTram, newest first. The version lives in `package.json` and shows in the app's footer.
Versions follow [semantic versioning](https://semver.org): a new feature bumps the middle number (2.1.0 → 2.2.0),
a fix bumps the last one (2.1.0 → 2.1.1). When `main` gets a new version, GitHub tags it and publishes a release.

## [2.1.0] - 2026-12-23

- New live map (map button in the header): trams move along their tracks (drawn in line colours), and tapping a stop shows its next departures. Positions are estimated from the timetable and live delays, not GPS.
- New opt-in setting "Direction when you open: By location": near your destination, the app opens on the trip back. The location stays on the device.
- The app now shows its version in the footer, linked to this changelog.
- Every new version on `main` gets a git tag and a GitHub release automatically.
- The Android and Wear OS apps carry the same version number.
- Saved favorites from cities the app no longer supports (the old Altenburg demo) are removed on the next open.

## [2.0.0] - 2026-12-20

The state of the app before releases were tracked, built up since the November 2026 rebuild:

- Live departures for Leipzig and Berlin with the catch rule (can I still make it, walking or running).
- Two built-in example routes, your own favorites, the trip back home and an optional second stop.
- Answers from Alexa (public skill), Siri, Claude and Gemini (MCP connector), with a step-by-step setup guide.
- First-run "How it works" intro, seconds countdown, watch layout, English, German and Brazilian Portuguese.
- Android and Wear OS apps, Tailwind CSS styling, and an Azure VM copy for learning.
