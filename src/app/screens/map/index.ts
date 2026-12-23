/**
 * Live map: trams moving along their tracks, and stops that show their next departures when tapped.
 * Loaded on demand from the header's map button (Leaflet and map.css only load then).
 *
 * Positions are estimated (see src/transit/live-map.ts): Transitous gives each tram's stop-to-stop
 * hops with live-delay times, and we slide the tram along the track once a second.
 */
import L from 'leaflet';
import { t } from '../../../i18n/index.ts';
import { lineColor } from '../../../data/lines.ts';
import { CITIES } from '../../../data/stops.ts';
import { createMapClient, positionAt, type Bounds, type MapDeparture, type MapHop, type MapStop, type MapVehicle } from '../../../transit/live-map.ts';
import { delayLabel } from '../../../transit/display.ts';
import type { CityKey, Product } from '../../../transit/types.ts';
import { badge, esc } from '../../dom.ts';
import { activeRoute } from '../../store.ts';

const client = createMapClient();

/** Below this zoom there are too many vehicles to draw and fetch; we ask to zoom in. */
const MIN_ZOOM_VEHICLES = 13;
const MIN_ZOOM_STOPS = 14;
const TRIPS_EVERY_MS = 30000;
// 10 minutes ahead: barely bigger replies than 3, and enough hops to draw most of the tracks at once.
const TRIPS_AHEAD_MS = 10 * 60000;

const ASSET = (path: string): string => new URL(path, document.baseURI).href;

function ensureStyles(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (document.getElementById('mapStyles')) return resolve();
    const link = document.createElement('link');
    link.id = 'mapStyles';
    link.rel = 'stylesheet';
    link.href = ASSET('map.css');
    link.onload = link.onerror = () => resolve();
    document.head.appendChild(link);
  });
}

function isDark(): boolean {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg);
  if (!m) return matchMedia('(prefers-color-scheme: dark)').matches;
  return (parseInt(m[1], 16) * 299 + parseInt(m[2], 16) * 587 + parseInt(m[3], 16) * 114) / 1000 < 128;
}

/** The punctuality chip, without the tap-for-info of the home screen. */
const delayChip = (min: number, size = ''): string => {
  const key = delayLabel(min).key;
  return `<span class="delay ${key} ${size}">${esc(t(`delay.${key}`))}</span>`;
};

const colorOf = (city: CityKey, product: Product, line: string, api?: string) =>
  lineColor(city, product, line, api ? { bg: `#${api.replace(/^#/, '')}` } : null);

function minutesText(depMs: number, now: number): string {
  const min = Math.floor((depMs - now) / 60000);
  if (min <= 0) return t('map.now');
  if (min < 60) return t('map.min', { n: min });
  return new Date(depMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

let open = false;

export async function openMap(): Promise<void> {
  if (open) return;
  open = true;
  await ensureStyles();

  const route = activeRoute();
  const city: CityKey = route?.city || 'leipzig';
  const first = route?.stops?.[0]?.stop;
  const center: [number, number] =
    first && Number.isFinite(first.lat) && Number.isFinite(first.lon) ? [first.lat as number, first.lon as number] : [CITIES[city].center.lat, CITIES[city].center.lon];
  const homeIds = new Set((route?.stops || []).map((s) => s.stop?.name).filter(Boolean) as string[]);

  const dialog = document.createElement('dialog');
  dialog.className = 'tmap';
  dialog.setAttribute('aria-labelledby', 'tmapTitle');
  dialog.innerHTML = `
    <div class="tmap-bar">
      <div class="tmap-head">
        <h2 id="tmapTitle">${esc(t('map.title'))}</h2>
        <p class="tmap-note">${esc(t('map.note'))}</p>
      </div>
      <label class="tmap-toggle"><input type="checkbox" class="tmap-bus" /> <span>${esc(t('map.buses'))}</span></label>
      <button class="icon-btn tmap-close" type="button" aria-label="${esc(t('map.close'))}" title="${esc(t('map.close'))}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="tmap-map"></div>
    <div class="tmap-hint" hidden></div>
`;
  document.body.appendChild(dialog);
  dialog.showModal();

  const $ = <T extends Element = HTMLElement>(sel: string) => dialog.querySelector(sel) as T;
  const hint = $<HTMLElement>('.tmap-hint');
  const busBox = $<HTMLInputElement>('.tmap-bus');

  const map = L.map($<HTMLElement>('.tmap-map'), { zoomControl: false, attributionControl: true, preferCanvas: true, renderer: L.canvas({ tolerance: 10 }) }).setView(center, 15);
  // "Where am I" sits above the zoom buttons, as a Leaflet control so they stack by themselves.
  const Locate = L.Control.extend({
    onAdd: () => {
      const btn = L.DomUtil.create('button', 'tmap-locate leaflet-bar');
      btn.type = 'button';
      btn.setAttribute('aria-label', t('map.locate'));
      btn.title = t('map.locate');
      btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
      L.DomEvent.disableClickPropagation(btn);
      btn.addEventListener('click', locate);
      return btn;
    },
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  new Locate({ position: 'bottomright' }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  // OpenStreetMap's own tiles: free, no API key (CARTO's now ask for one). In dark mode map.css darkens them.
  if (isDark()) dialog.classList.add('dark');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://transitous.org/sources/">Transitous</a>',
  }).addTo(map);

  // Stops draw on a canvas (the app's global svg rule would squash Leaflet's SVG layer), so CSS colours are read once here.
  const css = getComputedStyle(document.documentElement);
  const cssVar = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const ink = { go: cssVar('--go', '#12805c'), text: cssVar('--text-2', '#5d5f66'), surface: cssVar('--surface', '#ffffff') };

  const canHover = matchMedia('(hover: hover)').matches;
  // Tracks come from the same tram request (each hop carries its track), so they cost no extra request.
  // They pile up as you watch, drawn under the stops and trams.
  const trackLayer = L.layerGroup().addTo(map);
  const tracks = new Map<string, { line: L.Polyline; product: Product }>();
  const stopLayer = L.layerGroup().addTo(map);
  const vehicleLayer = L.layerGroup().addTo(map);
  const vehicles = new Map<string, L.Marker>();
  let hops: MapHop[] = [];
  let tripsAbort: AbortController | null = null;
  let stopsAbort: AbortController | null = null;
  let lastTrips = 0;
  let openStop: { stop: MapStop; list: MapDeparture[] | null; failed: boolean; popup: L.Popup } | null = null;

  const modes = (): string[] => (busBox.checked ? ['TRAM', 'BUS'] : ['TRAM']);
  const wanted = (p: Product) => p === 'tram' || (busBox.checked && p === 'bus');
  const bounds = (): Bounds => {
    const b = map.getBounds().pad(0.15);
    return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
  };

  // ── Vehicles ──

  function vehicleIcon(v: MapVehicle): L.DivIcon {
    const c = colorOf(city, v.product, v.line, v.apiColor);
    const late = v.delayMin >= 4 ? ' late' : '';
    return L.divIcon({
      className: `tmap-veh${v.waiting ? ' waiting' : ''}${late}`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      html: `<span class="tmap-arrow" style="transform:rotate(${Math.round(v.heading)}deg);border-bottom-color:${esc(c.bg)}"></span><span class="tmap-dot" style="background:${esc(c.bg)};color:${esc(c.fg)}">${esc(v.line)}</span>`,
    });
  }

  function vehiclePopup(v: MapVehicle): string {
    const c = colorOf(city, v.product, v.line, v.apiColor);
    const where = v.waiting ? t('map.waiting', { stop: v.nextStop }) : t('map.next', { stop: v.nextStop });
    const live = v.realTime ? delayChip(v.delayMin, 'sm') : `<span class="tmap-plan">${esc(t('map.planned'))}</span>`;
    return `<div class="tmap-pop"><div class="tmap-row">${badge({ product: v.product, line: v.line, color: c })}<span>${esc(where)}</span></div><div class="tmap-row">${live}<span class="tmap-est">${esc(t('map.estimated'))}</span></div></div>`;
  }

  function drawVehicles(): void {
    if (map.getZoom() < MIN_ZOOM_VEHICLES) {
      vehicleLayer.clearLayers();
      vehicles.clear();
      return;
    }
    const now = Date.now();
    const seen = new Set<string>();
    for (const v of positionAt(hops, now)) {
      if (!wanted(v.product)) continue;
      seen.add(v.tripId);
      const key = `${v.waiting ? 1 : 0}|${v.line}|${Math.round(v.heading / 15)}|${v.delayMin >= 4 ? 1 : 0}`;
      let m = vehicles.get(v.tripId);
      if (!m) {
        m = L.marker([v.lat, v.lon], { icon: vehicleIcon(v), keyboard: false, riseOnHover: true, zIndexOffset: v.waiting ? 0 : 500 });
        (m as L.Marker & { _k?: string })._k = key;
        m.bindPopup(() => vehiclePopup(v), { closeButton: false, offset: [0, -8] });
        m.addTo(vehicleLayer);
        vehicles.set(v.tripId, m);
      } else {
        m.setLatLng([v.lat, v.lon]);
        const mk = m as L.Marker & { _k?: string };
        if (mk._k !== key) {
          mk._k = key;
          m.setIcon(vehicleIcon(v));
        }
        m.setPopupContent(vehiclePopup(v));
      }
    }
    for (const [id, m] of vehicles) {
      if (!seen.has(id)) {
        vehicleLayer.removeLayer(m);
        vehicles.delete(id);
      }
    }
  }

  function drawTracks(): void {
    if (tracks.size > 2000) {
      trackLayer.clearLayers();
      tracks.clear();
    }
    for (const h of hops) {
      if (!wanted(h.product) || h.path.length < 2) continue;
      const key = `${h.product}|${h.line}|${h.fromName}|${h.toName}`;
      if (tracks.has(key)) continue;
      const c = colorOf(city, h.product, h.line, h.apiColor);
      const line = L.polyline(h.path, { color: c.bg, weight: h.product === 'tram' ? 4 : 3, opacity: h.product === 'tram' ? 0.5 : 0.35, interactive: false, lineCap: 'round' });
      line.addTo(trackLayer);
      tracks.set(key, { line, product: h.product });
    }
    for (const [key, tr] of tracks) {
      if (!wanted(tr.product)) {
        trackLayer.removeLayer(tr.line);
        tracks.delete(key);
      }
    }
  }

  async function loadTrips(): Promise<void> {
    if (map.getZoom() < MIN_ZOOM_VEHICLES) {
      hops = [];
      drawVehicles();
      updateHint();
      return;
    }
    tripsAbort?.abort();
    const ctl = (tripsAbort = new AbortController());
    const now = Date.now();
    // Counted when the request starts, so a slow or failed one is not repeated by the 1-second tick:
    // at most one request per 30 s while the map sits still, plus one after each pan or zoom.
    lastTrips = now;
    try {
      hops = await client.trips(bounds(), now - 60000, now + TRIPS_AHEAD_MS, map.getZoom(), ctl.signal);
      hint.hidden = true;
    } catch {
      if (ctl.signal.aborted) return;
      showHint(t('map.error'));
    }
    drawTracks();
    drawVehicles();
  }

  // ── Stops ──

  function departuresHtml(s: NonNullable<typeof openStop>): string {
    const now = Date.now();
    let body: string;
    if (s.failed) body = `<p class="tmap-muted">${esc(t('map.error'))}</p>`;
    else if (!s.list) body = `<p class="tmap-muted">${esc(t('map.loading'))}</p>`;
    else if (!s.list.length) body = `<p class="tmap-muted">${esc(t('map.none'))}</p>`;
    else
      body = `<ul class="tmap-deps">${s.list
        .filter((d) => d.depMs > now - 30000)
        .slice(0, 6)
        .map((d) => {
          const c = colorOf(city, d.product, d.line, d.apiColor);
          const when = d.cancelled ? `<s>${esc(minutesText(d.depMs, now))}</s>` : `<strong>${esc(minutesText(d.depMs, now))}</strong>`;
          const chip = d.cancelled ? `<span class="delay late3 sm">${esc(t('map.cancelled'))}</span>` : d.realTime ? delayChip(d.delayMin, 'sm') : '';
          return `<li>${badge({ product: d.product, line: d.line, color: c })}<span class="tmap-to">${esc(d.headsign)}</span>${chip}${when}</li>`;
        })
        .join('')}</ul>`;
    return `<div class="tmap-pop"><h3>${esc(s.stop.name)}</h3>${body}</div>`;
  }

  async function openStopPopup(stop: MapStop, at: L.LatLngExpression): Promise<void> {
    const popup = L.popup({ maxWidth: 300, minWidth: 220, offset: [0, -4] }).setLatLng(at);
    const s = { stop, list: null as MapDeparture[] | null, failed: false, popup };
    openStop = s;
    popup.setContent(departuresHtml(s)).openOn(map);
    popup.on('remove', () => {
      if (openStop === s) openStop = null;
    });
    try {
      s.list = await client.departures(stop, modes(), Date.now(), 10);
    } catch {
      s.failed = true;
    }
    if (openStop === s) popup.setContent(departuresHtml(s));
  }

  async function loadStops(): Promise<void> {
    stopsAbort?.abort();
    if (map.getZoom() < MIN_ZOOM_STOPS) {
      stopLayer.clearLayers();
      return;
    }
    const ctl = (stopsAbort = new AbortController());
    try {
      const list = await client.stops(bounds(), modes(), ctl.signal);
      stopLayer.clearLayers();
      for (const s of list) {
        const mine = homeIds.has(s.name);
        const m = L.circleMarker([s.lat, s.lon], {
          radius: mine ? 8 : 6,
          weight: mine ? 3 : 2,
          color: mine ? ink.go : ink.text,
          fillColor: ink.surface,
          fillOpacity: 1,
        });
        if (canHover) m.bindTooltip(esc(s.name), { direction: 'top', offset: [0, -6] });
        m.on('click', () => {
          m.closeTooltip();
          openStopPopup(s, [s.lat, s.lon]);
        });
        m.addTo(stopLayer);
      }
    } catch {
      /* stops are a nice-to-have: keep the old ones */
    }
  }

  // ── Hints, timers, buttons ──

  function showHint(text: string): void {
    hint.textContent = text;
    hint.hidden = false;
  }
  function updateHint(): void {
    if (map.getZoom() < MIN_ZOOM_VEHICLES) showHint(t('map.zoomIn'));
    else if (hint.textContent === t('map.zoomIn')) hint.hidden = true;
  }

  let moveTimer = 0;
  map.on('moveend', () => {
    clearTimeout(moveTimer);
    moveTimer = window.setTimeout(() => {
      updateHint();
      loadTrips();
      loadStops();
    }, 350);
  });
  // No sliding animation while Leaflet zooms, or markers fly across the screen.
  map.on('zoomstart', () => dialog.classList.add('zooming'));
  map.on('zoomend', () => setTimeout(() => dialog.classList.remove('zooming'), 50));

  busBox.addEventListener('change', () => {
    drawTracks();
    drawVehicles();
    loadStops();
  });

  let meMarker: L.CircleMarker | null = null;
  function locate(): void {
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const at: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        meMarker?.remove();
        meMarker = L.circleMarker(at, { radius: 7, weight: 3, color: '#fff', fillColor: '#2f7bff', fillOpacity: 1 }).addTo(map);
        map.setView(at, Math.max(map.getZoom(), 15));
      },
      () => showHint(t('map.noLocation')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  }

  const tick = window.setInterval(() => {
    if (document.hidden) return;
    drawVehicles();
    if (openStop?.list) openStop.popup.setContent(departuresHtml(openStop));
    if (Date.now() - lastTrips > TRIPS_EVERY_MS) loadTrips();
  }, 1000);

  const close = () => dialog.close();
  $('.tmap-close').addEventListener('click', close);
  dialog.addEventListener('close', () => {
    clearInterval(tick);
    clearTimeout(moveTimer);
    tripsAbort?.abort();
    stopsAbort?.abort();
    map.remove();
    dialog.remove();
    open = false;
  });

  // The dialog has its size now; let Leaflet measure it, then load.
  requestAnimationFrame(() => {
    map.invalidateSize();
    updateHint();
    loadTrips();
    loadStops();
  });
}
