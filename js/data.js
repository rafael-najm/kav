// Tudo que vem de fora: rotas e horários (Transitous) e ônibus ao vivo (Open Bus Stride).
import { dist, decode, path, project } from './geo.js';

const API = 'https://api.transitous.org/api';
const STRIDE = 'https://open-bus-stride-api.hasadna.org.il';
export const TZ = 'Asia/Jerusalem';
export const MIN = 60000;
export const ms = t => new Date(t).getTime();

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('kav.' + k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem('kav.' + k, JSON.stringify(v)) } catch {} },
};
export { store };

async function getJSON(url, wait = 20000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), wait);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t) }
}
const iso = t => new Date(t).toISOString();

export const inIsrael = p => p.lat > 29.3 && p.lat < 33.5 && p.lon > 34.1 && p.lon < 36;
export const isBus = l => l.mode === 'BUS' || l.mode === 'COACH';
const tripRef = id => /MOT_(\d+)_/.exec(id || '')?.[1];
export const routeRef = id => /MOT_(\d+)$/.exec(id || '')?.[1];

// ---------- lugares ----------
const cityOf = p => (p.areas || []).find(a => a.default)?.name || (p.areas || []).at(-1)?.name || '';
const toPlace = p => ({ name: p.name + (p.houseNumber ? ' ' + p.houseNumber : ''), lat: p.lat, lon: p.lon, stop: p.type === 'STOP', city: cityOf(p) });

export async function search(q, near) {
  const u = new URLSearchParams({ text: q, language: /[\u0590-\u05ff]/.test(q) ? 'he' : 'en', place: near.lat + ',' + near.lon, placeBias: 4, numResults: 20 });
  const seen = new Set();
  return (await getJSON(`${API}/v1/geocode?${u}`)).filter(inIsrael).map(toPlace).filter(p => {
    const k = p.name + p.city; // o mesmo ponto costuma vir repetido, um por calçada
    return !seen.has(k) && seen.add(k);
  }).slice(0, 8);
}
export async function nameAt(lat, lon) {
  try {
    const r = await getJSON(`${API}/v1/reverse-geocode?place=${lat},${lon}&numResults=3`, 6000);
    return r[0] && dist([lat, lon], [r[0].lat, r[0].lon]) < 150 ? toPlace(r[0]).name : null;
  } catch { return null }
}

// ---------- rotas ----------
export async function plan(from, to, when, arrive) {
  const u = new URLSearchParams({
    fromPlace: from.lat + ',' + from.lon, toPlace: to.lat + ',' + to.lon, time: iso(when), arriveBy: !!arrive,
    numItineraries: 5, maxItineraries: 8, maxPreTransitTime: 1500, maxPostTransitTime: 1500,
  });
  const r = await getJSON(`${API}/v5/plan?${u}`, 30000);
  return [...(r.itineraries || []), ...(r.direct || []).slice(0, 1)].filter(i => i.legs?.length);
}

// ---------- o que passa perto ----------
// começa 8 min atrás: ônibus atrasado ainda vai passar
export async function departures(at, radius = 400, minutes = 33) {
  const u = new URLSearchParams({ center: at.lat + ',' + at.lon, radius, exactRadius: true, n: 1, window: minutes * 60, time: iso(Date.now() - 8 * MIN) });
  const rows = (await getJSON(`${API}/v5/stoptimes?${u}`)).stopTimes || [];
  const by = new Map();
  for (const r of rows) {
    if (r.cancelled || r.tripCancelled || r.pickupDropoffType === 'NOT_ALLOWED' || r.place.pickupType === 'NOT_ALLOWED') continue;
    const t = ms(r.place.departure || r.place.arrival), away = dist([at.lat, at.lon], [r.place.lat, r.place.lon]);
    const g = by.get(r.routeId);
    const item = { tripId: r.tripId, t };
    if (!g) by.set(r.routeId, { routeId: r.routeId, mode: r.mode, displayName: r.displayName || r.routeShortName, headsign: r.headsign, agencyName: r.agencyName, from: r.place, away, times: [item] });
    else if (away < g.away - 5) Object.assign(g, { from: r.place, away, times: [item] }); // fica com o ponto mais perto
    else if (r.place.stopId === g.from.stopId) g.times.push(item);
  }
  return [...by.values()].sort((a, b) => a.times[0].t - b.times[0].t);
}

// descobre uma viagem qualquer da linha, para ter o trajeto quando só temos o ônibus
export async function tripOfBus(bus) {
  const u = new URLSearchParams({ center: bus.lat + ',' + bus.lon, radius: 700, exactRadius: true, n: 150, time: iso(Date.now() - 6 * MIN) });
  const rows = (await getJSON(`${API}/v5/stoptimes?${u}`)).stopTimes || [];
  return rows.find(r => tripRef(r.tripId) === bus.jid) || rows.find(r => routeRef(r.routeId) === String(bus.line));
}

// ---------- trajeto e tabela de uma viagem ----------
const profiles = new Map();
export function profile(tripId) {
  if (!profiles.has(tripId)) {
    const p = loadProfile(tripId);
    p.catch(() => profiles.delete(tripId));
    profiles.set(tripId, p);
  }
  return profiles.get(tripId);
}
async function loadProfile(tripId) {
  const l = (await getJSON(`${API}/v5/trip?${new URLSearchParams({ tripId })}`)).legs[0];
  const line = path(decode(l.legGeometry.points, l.legGeometry.precision));
  let last = 0;
  const stops = [l.from, ...(l.intermediateStops || []), l.to].map(s => {
    const p = project(line, [s.lat, s.lon], a => (a - last) * .03, last);
    last = p.along;
    return { id: s.stopId, code: s.stopCode, name: s.name, lat: s.lat, lon: s.lon, along: p.along, t: ms(s.scheduledDeparture || s.scheduledArrival) };
  });
  return { line, stops, headsign: l.headsign };
}
export function schedAt(st, along) {
  if (along <= st[0].along) return st[0].t;
  for (let i = 1; i < st.length; i++) if (along <= st[i].along) {
    const a = st[i - 1], b = st[i], w = b.along - a.along;
    return a.t + (w ? (along - a.along) / w : 1) * (b.t - a.t);
  }
  return st.at(-1).t;
}
export function alongAt(st, t) {
  if (t <= st[0].t) return st[0].along;
  for (let i = 1; i < st.length; i++) if (t <= st[i].t) {
    const a = st[i - 1], b = st[i], w = b.t - a.t;
    return a.along + (w ? (t - a.t) / w : 1) * (b.along - a.along);
  }
  return st.at(-1).along;
}

// ---------- ônibus ao vivo ----------
const snapTime = s => { const p = String(s).split('/').map(Number); return Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4]) };
function readRow(r) {
  const ref = r.siri_ride__journey_ref || '';
  return {
    ref, jid: ref.split('-').pop(), day: ref.slice(0, 10).replace(/-/g, ''), line: r.siri_route__line_ref,
    lat: r.lat, lon: r.lon, bearing: r.bearing || 0, speed: r.velocity || 0, odo: r.distance_from_journey_start,
    // alguns ônibus têm o relógio errado; a hora da coleta serve de teto
    rec: Math.min(ms(r.recorded_at_time), snapTime(r.siri_snapshot__snapshot_id) + MIN),
    start: ms(r.siri_ride__scheduled_start_time),
  };
}
function newest(rows) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    if (r.lat == null || seen.has(r.siri_ride__journey_ref)) continue;
    seen.add(r.siri_ride__journey_ref);
    out.push(readRow(r));
  }
  return out;
}
const since = (now, m) => ({ order_by: 'id desc', recorded_at_time_from: iso(now - m * MIN), recorded_at_time_to: iso(now + 20 * MIN) });

export async function busesIn(box) {
  const now = Date.now();
  const u = new URLSearchParams({
    limit: 220, ...since(now, 6),
    lat__greater_or_equal: box.s.toFixed(4), lat__lower_or_equal: box.n.toFixed(4),
    lon__greater_or_equal: box.w.toFixed(4), lon__lower_or_equal: box.e.toFixed(4),
  });
  return newest(await getJSON(`${STRIDE}/siri_vehicle_locations/list?${u}`, 25000));
}
export async function busesOf(line) {
  const u = new URLSearchParams({ limit: 160, ...since(Date.now(), 10), siri_routes__line_ref: line });
  return newest(await getJSON(`${STRIDE}/siri_vehicle_locations/list?${u}`, 25000));
}

// número e destino de cada linha; muda pouco, então fica guardado
const names = new Map(Object.entries(store.get('lines', {})));
export const lineInfo = ref => names.get(String(ref));
export async function loadLines(refs) {
  const need = [...new Set(refs.map(String))].filter(r => !names.has(r)).slice(0, 90);
  if (!need.length) return;
  const day = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: TZ });
  const u = new URLSearchParams({ line_refs: need.join(','), date_from: day(Date.now() - 864e5), date_to: day(Date.now()), limit: need.length * 3, order_by: 'date desc' });
  for (const r of await getJSON(`${STRIDE}/gtfs_routes/list?${u}`)) {
    const k = String(r.line_ref);
    if (!names.has(k)) names.set(k, { n: r.route_short_name, to: destination(r.route_long_name), a: r.agency_name });
  }
  store.set('lines', Object.fromEntries([...names].slice(-900)));
}
const destination = long => (String(long || '').split('<->')[1] || '').replace(/-\d[^-]*$/, '').replace(/-([^-]*)$/, '_$1').split('_').reverse().join('_');

// encaixa o ônibus no trajeto: a partir daqui dá para converter posição em minutos
export function place(bus, pr, now = Date.now()) {
  const p = project(pr.line, [bus.lat, bus.lon], x => bus.odo == null ? 0 : Math.abs(x - bus.odo) * .05);
  const along = p.off > 400 && bus.odo != null ? bus.odo : p.along;
  const early = along < 200 && bus.start > bus.rec;
  return { ...bus, along, waiting: along < 200 && bus.start > now, base: (early ? bus.start : bus.rec) - schedAt(pr.stops, along) };
}
export const etaAt = (b, pr, i) => b.base + pr.stops[i].t;
// sinal velho de quem já devia ter passado: melhor não prometer esse ônibus
export function lost(b, pr, i, now = Date.now()) {
  if (b.waiting) return false;
  const age = now - b.rec;
  return age > 6 * MIN || (age > 3 * MIN && etaAt(b, pr, i) < now - MIN);
}
// entre um sinal e outro o ônibus continua andando: estimamos pela velocidade da tabela, no máximo 3 min
export function alongNow(b, pr, hold = Infinity, now = Date.now()) {
  if (b.waiting) return b.along;
  const ahead = alongAt(pr.stops, Math.min(now, b.rec + 3 * MIN) - b.base);
  return Math.max(b.along, b.along <= hold ? Math.min(ahead, hold) : ahead);
}

export async function track(leg) {
  const [rows, pr] = await Promise.all([busesOf(routeRef(leg.routeId)), profile(leg.tripId)]);
  const now = Date.now(), jid = tripRef(leg.tripId), day = leg.tripId.slice(0, 8);
  const buses = rows.filter(b => now - b.rec < 10 * MIN).map(b => place(b, pr, now));
  return { at: now, pr, buses, mine: buses.find(b => b.jid === jid && b.day === day) || null };
}
export const sameTrip = (b, tripId) => b.jid === tripRef(tripId) && b.day === tripId.slice(0, 8);
