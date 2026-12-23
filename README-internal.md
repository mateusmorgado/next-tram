# NextTram: internal notes

The full reference: how the app decides, every integration, setup steps and the file map. The short public overview is [README.md](README.md).

<p align="center"><b><a href="https://app.nexttram.morgado.tech">👉 Open the app: app.nexttram.morgado.tech</a></b></p>
<p align="center"><a href="https://nexttram.morgado.tech">What it is and how it works: nexttram.morgado.tech</a></p>

<p align="center">
  <img src="docs/screenshots/phone-flow.gif" alt="Animation: tapping a stop card tracks that tram, back to fastest, then the trip back" width="270">
  &nbsp;
  <img src="docs/screenshots/phone-light.png" alt="NextTram on a phone, light mode: go to Torgauer Platz, Tram 3 in 6 minutes, leave in 2 minutes" width="270">
  &nbsp;
  <img src="docs/screenshots/watch-addto.gif" alt="Animation: an Add to watch face cycling through Google Assistant (soon), Claude, ChatGPT, Gemini, Alexa and Siri above the watch view stepping through the next trams" width="270">
</p>
<p align="center"><sub>Tracking a tram and the trip back, light mode, and the watch, which you can also ask through your assistant. Screenshots use sample departures.</sub></p>

**"When is the next tram?"** answered with zero friction: which nearby stop to walk to, which tram you can still catch, and when to leave the house.

Live departures for **Leipzig (LVB / MDV)** and **Berlin (BVG / VBB)**. No API keys needed. It comes as:

- an installable **PWA** for phones and Wear OS watches, plus native [Android and Wear OS apps](#android--wear-os-apps),
- an **MCP server**, so Claude, ChatGPT or any MCP client can answer "next tram",
- an **Alexa skill**, [live in the Alexa Skills Store](https://www.amazon.de/dp/B0HQ7KN3S1/),
- a **Siri Shortcut** that answers out loud on iPhone and Apple Watch.

All of them share one TypeScript module, [`src/transit/`](src/transit/).

## Languages

**English, Deutsch and Português (Brasil)**. The app starts in the browser's language; the footer switches it. Text lives in `src/i18n/{en,de,pt}.ts`; tests check that all three have the same keys and that the voice phrases (`voice.*`) match the Alexa models in `alexa/`. To add a language, copy `en.ts`, translate it, and register it in `src/i18n/index.ts`.

## How it decides

- **Two home stops in parallel.** **+ Add a second stop** gives a route another stop with its own walk time. Both are checked at once and merged.
- **Time your walk.** **⏱ Time my walk** is a stopwatch: Start at your door, Stop at the stop, and that becomes the stop's walk time.
- **Spare time.** Settings → *Spare time on each walk* adds none, 15 s, 30 s or 1 min to every walk. The app and all assistants plan with it.
- **Run or missed.** Running saves at most 1 minute (and at most half of a short walk). With 1 min left, a 2 min walk is "🏃 Run now"; a 3 min walk is missed, and missed trams disappear everywhere. Settings → *Run for a tram*: "If it's the only way" (default) or "Never".
- **Leave advice.** "🚶 Leave in 4 min", then "🏃 Leave now", then "🏃 Run now".
- **Punctuality as words.** early (yellow), on time, late (1–3 min), +late (4–7), ++late (8+).
- **Tap to track.** Tap a departure or stop card to lock the countdown onto that tram; "Back to fastest" returns to automatic.
- **Trip back (⇅).** From the destination to *both* home stops, so you take whichever gets you home first. Walk optional.
- **Direction by location.** Settings → *Direction when you open* → "By location" (off by default): within 1 km of the destination, and closer to it than to a home stop, the app opens on the trip back; near a home stop it opens on the way there. Checked on open and when you return after 2 minutes. Shortcuts and your own ⇅ taps win. The position never leaves the device.
- **Data sources.** Leipzig: [Transitous](https://transitous.org) (MOTIS), falling back to DB HAFAS (`v6.db.transport.rest`). Berlin: BVG HAFAS (`v6.bvg.transport.rest`), falling back to Transitous. Only departures from the exact stop you chose count.
- **Stop names.** `edlichstr`, `Edlichstrasse` and `Edlichstraße` all match; stop IDs are looked up once and cached on the device.

## Run the app

TypeScript (strict), Node 22.18+ (runs `.ts` directly), bundled with esbuild into `dist/`; styles built with Tailwind CSS v4:

```bash
npm start          # builds, then serves http://localhost:8080
npm run typecheck  # tsc, strict
npm test           # unit tests for the transit logic and the Alexa handler
npm run build      # dist/ (what Vercel deploys)
```

Deployed on **Vercel**: every push to `main` goes live, every pull request gets a preview URL (`vercel.json` builds `dist/` and serves the `api/` functions). Also runs on its own Azure VM with a virtual network, firewall and HTTPS: **[deploy/azure](deploy/azure/README.md)** (`npm run serve` is the self-hosting server). To install, open the URL in Chrome → menu → **Install app**. Long-press the icon for route shortcuts (`?route=lej-hbf`, `&back=1` for the trip back).

**Watch:** on screens 380 px wide or less the app switches to a round, glanceable layout. Tap the route name to cycle favorites, the countdown to refresh. The ⌚ button previews it on a phone or desktop.

## Releases

The version is in `package.json` and shows in the app's footer (linked to [CHANGELOG.md](CHANGELOG.md)). To release:

1. Bump `version` with `npm version minor --no-git-tag-version` (new feature) or `patch` (fix). This also updates `package-lock.json`.
2. Add a `## [x.y.z] - YYYY-MM-DD` section at the top of `CHANGELOG.md` (a test checks they match).
3. When that reaches `main`, the `release` workflow tags `vx.y.z` and publishes a GitHub release with those notes. The Android apps get the same version name.

## Android & Wear OS apps

Prebuilt APKs are on the [`android-latest`](https://github.com/mateusmorgado/next-tram/releases/tag/android-latest) release:

- **Phone (`NextTram.apk`):** the live PWA in a Trusted Web Activity, plus a home-screen widget, "Leave now" and delay alerts, a lock-screen countdown, a Quick Settings tile, app shortcuts, location-aware stop switching, Google Assistant / Gemini App Actions and an in-app updater. After installing, long-press the icon → **Alerts & sync** to paste your sync code.
- **Wear OS (`NextTram-wear.apk`):** standalone watch app with a countdown tile.

### Installing the watch app

Wear OS has no APK installer, so sideload it over Wi-Fi (watch and phone/PC on the same network):

1. **On the watch:** Settings → About watch → Software information → tap **Software version** 7 times. Then Settings → Developer options → turn on **ADB debugging** and **Wireless debugging** (it shows the `IP:port` and **Pair new device**).
2. **Install:**
   - **From your phone:** download [`NextTram-wear.apk`](https://github.com/mateusmorgado/next-tram/releases/download/android-latest/NextTram-wear.apk), open it in **Wear Installer 2** (or **Bugjaeger**) → Custom APK, enter the watch's IP/port and pairing code, tap **Install**.
   - **From a PC:**
     ```bash
     adb pair <watch-ip>:<pair-port>        # port from "Pair new device", enter the 6-digit code
     adb connect <watch-ip>:<connect-port>  # main Wireless debugging port
     adb install NextTram-wear.apk
     ```
3. **Finish:** turn Wireless debugging off again, open NextTram on the watch to enter your sync code (optional), and add the **NextTram** tile (swipe on the watch face → **+ Add tile**).

## Favorites

Two routes are built in (see [`src/data/stops.ts`](src/data/stops.ts)):

| id | route |
|---|---|
| `lej-hbf` | Edlichstraße / Torgauer Platz → Leipzig Hauptbahnhof |
| `ber-strassmann` | Straßmannstr. → U Eberswalder Str. (Berlin) |

Tap the active chip to edit a route, **+ New** to add one. Routes are stored in the browser (`localStorage`).

## Assistants follow your first favorite

The app saves your favorites online under a personal code. Tap **AI** in the app for a step-by-step guide for Claude, ChatGPT, Gemini, Siri and Alexa: each needs only a personal link (Alexa: a 2-digit number) and then answers for your first favorite. Without a code they use the built-in routes.

- `api/mcp.ts`: online MCP server (Streamable HTTP, stateless). Claude: Customize → Connectors → Add custom connector; ChatGPT: Developer mode → Create. URL `https://app.nexttram.morgado.tech/api/mcp/<code>`.
- `api/alexa.ts`: the Alexa skill endpoint; it verifies Amazon's request signature. `api/alexa-link.ts` pairs an Alexa with a code.

Storage is **Upstash Redis** connected to the Vercel project (`KV_REST_API_URL` / `KV_REST_API_TOKEN`). Only stop names, coordinates and walk times are stored; anyone with a code can read and replace its list.

## MCP server on your own computer (optional)

`mcp-server.mjs` serves the tools from `src/assistants/mcp-tools.ts` over stdio:

```json
{
  "mcpServers": {
    "next-tram": {
      "command": "node",
      "args": ["/path/to/next-tram/mcp-server.mjs"],
      "env": { "NEXT_TRAM_CODE": "your-code-from-the-app" }
    }
  }
}
```

Tools: `get_next_tram` (optional `route`, `back`, `from`/`from2`/`to`, `language`), `search_stops`, `list_routes`. `NEXT_TRAM_ROUTE` changes the default route.

## Alexa skill

**Enable it:** <https://www.amazon.de/dp/B0HQ7KN3S1/> (Alexa app: Skills & Games → search "NextTram"). Hosted on Vercel, no AWS. Console setup and certification: **[docs/alexa-skill.md](docs/alexa-skill.md)**.

- "Alexa, ask next tram when is the next tram" / "Alexa, frag next tram wann kommt die nächste Bahn". "…home" uses the trip back.
- "Alexa, open next tram": the first time it says a 2-digit number; type it in the app (AI → Alexa) to pair. "…for a new code" pairs again, "…forget my stops" undoes it.
- Optional env `ALEXA_SKILL_ID` limits the endpoint to your skill.

## Siri (Apple Shortcuts)

`api/say` returns one spoken sentence as plain text. The app's AI → Siri screen walks you through it:

1. **Shortcuts** → **+** → **Get Contents of URL** with `https://app.nexttram.morgado.tech/api/say?code=<your code>` (optional `&back=1`, `&route=<id>`, `&lang=de`).
2. Add **Speak Text** and name the shortcut **When is the next tram**. It works on iPhone, Apple Watch and CarPlay.

## Google Assistant / Gemini

Google ended custom voice actions in 2023, so Google speakers can't ask NextTram. On Android, the native app's App Actions or "Hey Google, open NextTram" work. Gemini can now add MCP servers as custom apps: the in-app Gemini guide walks through it step by step (gemini.google.com → Connectors → **+ Custom** → paste the `api/mcp/<code>` link, no sign-in). It is added once on the website and then works in the Gemini phone app too. Google still lists it as US, English and personal accounts only, and is rolling it out to more accounts.

## Files

| Folder / file | What it is |
|---|---|
| `src/app/` | The PWA: `main.ts` starts it; `screens/` (hero, compare, upcoming, intro, assistants), `setup/` (route editor), `components/`, `wiring/` (event handlers), `store.ts` (saved state) |
| `src/transit/` | API clients and parsers (`parse/`), stop matching, walk-buffer planning and catch rule, spoken summary. Shared by the app, MCP and Alexa |
| `src/data/` | Cities, stops, default routes, line colors |
| `src/i18n/` | English, German and Portuguese text |
| `src/assistants/` | MCP tools and the Alexa skill handler |
| `src/server/` | Pieces for the online endpoints: Alexa signature check, pairing, storage, local stdio MCP server |
| `src/sync/` | Favorites online under your code; call counts |
| `src/styles/` | Tailwind CSS, one file per part of the screen (see *Styling* below) |
| `api/` | Vercel functions: MCP, Alexa, Siri (`say`), favorites |
| `public/` | `index.html`, service worker, manifest, icons, privacy policy (`privacy.html`) |
| `android/` | Native Android (`:app`), Wear OS (`:wear`), and shared Kotlin transit (`:shared`) Gradle modules |
| `scripts/` | `build.ts` (esbuild bundle + Tailwind CSS) and `serve.ts` (local server) |
| `mcp-server.mjs` | Starts the local MCP server over stdio |
| `alexa/`, `docs/alexa-skill.md` | Alexa voice models and the publishing guide |
| `test/` | `node --test` suites |

Every source file starts with a one-line comment that says what it does.

### Styling

Tailwind CSS v4, built at `npm run build` into one static `dist/styles.css` (about 38 KB, no runtime JavaScript), so the app stays as light as before.

| File in `src/styles/` | What it styles |
|---|---|
| `index.css` | Entry file: loads Tailwind, maps the colours to Tailwind names (`bg-surface`, `text-ink-2`, `border-line` …), adds the `watch:` variant |
| `theme.css` | Colours, radii and font, for light and dark mode |
| `base.css` | Page defaults: body, buttons, icons, focus ring |
| `header.css` | Header buttons, favorite chips, route line, notices, install card |
| `hero.css` | The big countdown card, punctuality chips, "Leave in …" bar, stop watermark |
| `lists.css` | Line badges, the two stop cards, the Upcoming list, footer |
| `assistants.css` | "Add NextTram to your assistant" dialog and its drawings |
| `setup.css` | "Your stops" sheet, form fields and buttons |
| `watch.css` | The round watch face (automatic on tiny screens, or the ⌚ button) |
| `small-screens.css` | Narrow phones and Chrome's "Desktop site" mode |
| `intro.css` | The "How it works" intro, built separately and loaded only when it opens |

One-off layout is written as Tailwind classes in `public/index.html`. Parts that repeat, that the TypeScript draws, or that the watch face reshapes keep a named class in these files. There is no Tailwind reset ("preflight"); `base.css` sets the few defaults the app needs.
