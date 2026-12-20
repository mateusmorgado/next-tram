# NextTram

**[app.nexttram.morgado.tech](https://app.nexttram.morgado.tech)**

<p align="center">
  <img src="docs/screenshots/phone-flow.gif" alt="NextTram on a phone: tracking a tram, then the trip back" width="260">
  &nbsp;
  <img src="docs/screenshots/watch-addto.gif" alt="NextTram on a watch, and the assistants you can ask" width="260">
</p>

I wanted to ask "when is the next tram?" and get one answer: which stop to walk to, which tram I can still catch, and when to leave the house. NextTram does that for Leipzig and Berlin, with live departures.

You set up your home stop(s), how long the walk takes and where you're going. The app checks the stops in parallel, drops trams you can't make in time, and tells you "leave in 4 min" or "run now". There's a trip back button for the way home, and a small layout for watches.

You can also ask it by voice or chat:

- **Alexa**: [NextTram in the Skills Store](https://www.amazon.de/dp/B0HQ7KN3S1/)
- **Siri**: a Shortcut that reads the answer out loud
- **Claude, ChatGPT, Gemini**: through an MCP server, just paste a link

The app has a step-by-step guide for each one. It works in English, German and Brazilian Portuguese.

## Run it locally

Needs Node 22.18 or newer.

```bash
npm install
npm start   # http://localhost:8080
npm test
```

Built with TypeScript and Tailwind CSS, hosted on Vercel. Departures come from [Transitous](https://transitous.org) and the DB/BVG APIs, no API keys needed.

More details (how it decides, the Android apps, the file layout) are in [README-internal.md](README-internal.md).
