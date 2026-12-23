/** Start of the app: picks the language and theme, connects the buttons, and loads the first departures. */
import { renderFavs, renderRoute } from './components/route-bar.ts';
import { directionOnOpen } from './auto-direction.ts';
import { autoRefresh, refresh, scheduleRefresh } from './data.ts';
import { $, closest } from './dom.ts';
import { setupInstall } from './install.ts';
import { chooseLanguage, renderLangSwitch } from './language.ts';
import { render, setHeroLeftHandler } from './render.ts';
import { inkCache } from './components/monogram.ts';
import { countThisOpen, maybeShowIntro, showIntro } from './screens/intro-launcher.ts';
import { resumeWalkTimer } from './setup/walk-timer.ts';
import { scheduleSync, session, state } from './store.ts';
import { applyTheme, applyWatch } from './theme.ts';
import { wire } from './wiring/index.ts';
import { applyStaticText, detectLang, getLang, savedLang, setLang } from '../i18n/index.ts';

/** ?route=<id> and ?back=1 open a specific favorite (used by shortcuts and the watch). True when the link asked for one. */
export function applyUrlParams(): boolean {
  const p = new URLSearchParams(location.search);
  const id = p.get('route');
  if (id && state.routes.some((r) => r.id === id)) state.activeId = id;
  if (p.get('back') === '1') session.reversed = true;
  return Boolean(id || p.get('back'));
}

/** ?lang=de|en|pt opens the app in that language (a link shared in German stays German). */
function urlLang(): string {
  return new URLSearchParams(location.search).get('lang') || '';
}

export async function init(): Promise<void> {
  const fromUrl = urlLang();
  // A ?lang= link is remembered, so the app stays in that language after install.
  await setLang(detectLang(fromUrl || savedLang(), navigator.languages?.length ? navigator.languages : [navigator.language]), Boolean(fromUrl));
  applyStaticText();
  renderLangSwitch();
  document.fonts?.ready.then(() => { inkCache.clear(); render(); });
  setHeroLeftHandler(() => autoRefresh(true));
  const asked = applyUrlParams();
  applyTheme();
  applyWatch();
  wire();
  resumeWalkTimer();
  renderFavs();
  renderRoute();
  // A shortcut says where you're going; otherwise the location may turn the route (opt-in).
  if (asked) refresh();
  else void directionOnOpen().then(refresh);
  scheduleRefresh();
  setInterval(render, 1000);
  scheduleSync();
  setupInstall();
  countThisOpen();
  setTimeout(maybeShowIntro, 400); // after the first paint, so the app is already there behind it
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    countThisOpen();
    maybeShowIntro();
  });
  $('introBtn').addEventListener('click', () => showIntro(false));
  $('langSwitch').addEventListener('click', (e) => {
    const b = closest(e, '[data-lang]');
    const code = b?.dataset.lang;
    if (code && code !== getLang()) void chooseLanguage(code);
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

void init();
