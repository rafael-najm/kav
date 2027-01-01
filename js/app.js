import { MIN, TZ, ms, store, inIsrael, isBus, search, nameAt, plan, departures, tripOfBus, profile, busesIn, loadLines, lineInfo, place, etaAt, lost, alongNow, track, routeRef, sameTrip } from './data.js';
import { dist, decode, path, project, pointAt, slice } from './geo.js';
import { map, initMap, setBuses, setRoute, setMe, fit, fly, box, tapped, pad, latin } from './map.js';
import { $, esc, icon, paint, setSheet, snap, refit, sheetHeight, onSheet, toast, bend, buzz, wide } from './ui.js';

// ---------- texto ----------
const hm = t => new Date(t).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const mins = d => Math.max(0, Math.round(d / MIN));
const dur = d => { const m = Math.max(1, mins(d)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '') };
const far = m => m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
const many = (n, a, b) => n + ' ' + (n === 1 ? a : b);
const walkTime = m => m * 1.3 / 75 * MIN;
const bdi = s => `<bdi>${esc(s)}</bdi>`;
const stopName = s => bdi(latin(s.name) || s.name);
const stopSub = s => [latin(s.name) ? bdi(s.name) : '', s.stopCode || s.code ? 'nº ' + esc(s.stopCode || s.code) : ''].filter(Boolean).join(', ');
const going = h => {
  const p = String(h || '').split('_').map(x => x.trim()).filter(Boolean), t = p.map(x => latin(x));
  if (t.every(Boolean)) return bdi(t.reverse().join(', '));
  if (p.length === 2 && t[1]) return bdi(t[1]);
  if (p.length === 2 && t[0]) return bdi(t[0]) + ', ' + bdi(p[1]); // cidade em letras latinas, bairro como está na placa
  return bdi(p.reverse().join(', '));
};
const KIND = { TRAM: ['tram-front', 'bonde'], SUBWAY: ['tram-front', 'metrô leve'], FUNICULAR: ['cable-car', 'funicular'], AERIAL_LIFT: ['cable-car', 'teleférico'], CABLE_CAR: ['cable-car', 'teleférico'] };
const kind = l => isBus(l) ? ['bus-front', 'ônibus'] : KIND[l.mode] || ['train-front', 'trem'];
const label = l => l.displayName || l.routeShortName || '';
const badge = l => label(l) ? `<span class="ln"><bdi>${esc(label(l))}</bdi></span>` : `<span class="ln">${icon(kind(l)[0])}</span>`;

// ---------- estado ----------
const S = {
  view: 'home', me: null, from: null, to: null, field: 'to', when: { m: 'now', t: '' }, whenOpen: false,
  near: [], deps: null, more: false, hits: null, list: null, it: null, steps: [], i: 0, line: null, free: false, menu: false, warned: {}, kept: {},
};
const live = new Map(); // tripId -> { pr, buses, mine }
const CENTER = { lat: 32.0745, lon: 34.7795 };
const here0 = () => S.me || (map && { lat: map.getCenter().lat, lon: map.getCenter().lng }) || CENTER;
const MINE = 'Minha localização';
const rides = it => it.legs.filter(l => l.tripId);

// ---------- o que sabemos de cada ônibus ----------
function ends(l, pr) {
  l.ix ??= (() => {
    const a = Math.max(0, pr.stops.findIndex(s => s.id === l.from.stopId));
    const b = l.to ? pr.stops.findIndex((s, i) => i > a && s.id === l.to.stopId) : -1;
    return [a, b < 0 ? pr.stops.length - 1 : b];
  })();
  return l.ix;
}
const passedStop = (b, s) => b.along > s.along + 70;
function info(l) {
  const v = live.get(l.tripId), now = Date.now();
  if (!v?.mine || now - v.mine.rec > 10 * MIN) return null;
  const b = v.mine, [i, j] = ends(l, v.pr), A = v.pr.stops[i], B = v.pr.stops[j];
  const passed = passedStop(b, A);
  if (lost(b, v.pr, passed ? j : i, now)) return null;
  const at = alongNow(b, v.pr, passed ? B.along : A.along, now);
  return {
    b, at, i, j, pr: v.pr, passed, done: passedStop(b, B), age: now - b.rec,
    eta: Math.max(now, etaAt(b, v.pr, i)), off: Math.max(now, etaAt(b, v.pr, j)),
    late: Math.round((etaAt(b, v.pr, i) - ms(l.startTime || A.t)) / MIN),
  };
}
const dep = l => { const x = info(l); return x && !x.passed ? x.eta : ms(l.startTime) };
const arr = l => { const x = info(l); return x && !x.done ? x.off : ms(l.endTime) };
function status(l) {
  if (!isBus(l)) return ['off', 'Pela tabela'];
  const x = info(l), v = live.get(l.tripId);
  if (!x) return ms(l.startTime) - Date.now() > 60 * MIN ? ['off', 'Pela tabela'] : !v ? ['off', 'Procurando o ônibus'] : ['off', v.err ? 'Pela tabela, rastreio fora do ar' : v.mine ? 'Pela tabela, sinal perdido' : 'Pela tabela, ainda sem sinal'];
  if (x.done) return ['off', 'Já passou do destino'];
  if (x.passed) return ['bad', 'Já passou do seu ponto'];
  if (x.b.waiting) return ['ok', 'No ponto inicial, sai às ' + hm(x.b.start)];
  return x.late > 1 ? ['late', x.late + ' min atrasado'] : x.late < -1 ? ['late', -x.late + ' min adiantado'] : ['ok', 'No horário'];
}
const stat = l => { const [c, t] = status(l); return `<span class="st ${c}">${c === 'off' ? '' : '<i></i>'}${esc(t)}</span>` };
const seen = d => d < 45000 ? 'visto agora' : `visto há ${Math.max(1, mins(d))} min`;

// pista: o ônibus vindo, ponto a ponto, até você
function lane(pr, b, i, at, end, from = Math.max(0, i - 6)) {
  const st = pr.stops.slice(from, i + 1), A = st[0].along, L = Math.max(1, st.at(-1).along - A), pc = x => Math.max(0, Math.min(100, (x - A) / L * 100));
  const away = pr.stops.filter((s, k) => k <= i && s.along > at + 30), p = pc(at).toFixed(1);
  const txt = b.waiting ? 'No ponto inicial' : !away.length ? 'Chegando' : 'a ' + many(away.length, 'ponto', 'pontos');
  return `<div class="lane" role="img" aria-label="Ônibus ${esc(txt)}"><div class="rail">${st.slice(0, -1).map(s => `<i style="left:${pc(s.along).toFixed(1)}%"></i>`).join('')}<u style="width:${p}%"></u><b class="goal"></b><span class="veh" style="left:${p}%">${icon('bus-front')}</span></div>
    <div class="cap"><span>${txt}, ${seen(Date.now() - b.rec)}</span><span>${end}</span></div></div>`;
}

// ---------- rodízio de dados ----------
function watching() {
  const soon = l => isBus(l) && l.tripId && routeRef(l.routeId) && ms(l.startTime) - Date.now() < 60 * MIN && ms(l.endTime) - Date.now() > -20 * MIN;
  if (S.view === 'line') return [S.line.leg];
  if (S.view === 'list') return (S.list || []).slice(0, 3).map(it => rides(it)[0]).filter(l => l && soon(l));
  if (S.it) return S.it.legs.filter(soon).slice(0, 3);
  return [];
}
async function poll() {
  if (document.hidden) return;
  const legs = [...new Map(watching().map(l => [l.tripId, l])).values()];
  await Promise.all([
    S.view === 'home' || S.view === 'pick' ? nearby() : 0,
    ...legs.map(async l => {
      const before = live.get(l.tripId)?.mine;
      try { live.set(l.tripId, await track(l)); if (!before && info(l) && !S.free && (S.view === 'trip' || (S.view === 'list' && rides(S.list[0] || { legs: [] })[0] === l))) setTimeout(camera, 50) }
      catch (e) { console.warn('rastreio', e); live.set(l.tripId, { ...(live.get(l.tripId) || { buses: [] }), err: true }) }
      if (S.view === 'line' && S.line?.leg === l) lineReady();
      render(); moveBuses();
    }),
  ]);
}
async function nearby() {
  if (map && map.getZoom() < 12.2) { S.near = []; return moveBuses() }
  const b = box(here0()), h = (b.n - b.s) * .3, w = (b.e - b.w) * .3;
  try {
    S.near = await busesIn({ s: b.s - h, n: b.n + h, w: b.w - w, e: b.e + w });
    moveBuses();
    await loadLines(S.near.map(x => x.line));
    moveBuses();
    await liveDeps();
    render();
  } catch {}
}
// próxima passagem que dá tempo de pegar: ao vivo quando há sinal, pela tabela quando não há
function nextFor(d, now) {
  const reach = now + Math.max(0, walkTime(d.away) - 45000);
  const on = (d.etas || []).filter(e => e.t >= reach).map(e => ({ t: e.t, on: true }));
  const off = d.times.filter(x => x.t >= reach && !d.etas?.some(e => sameTrip(e, x.tripId))).map(x => ({ t: x.t }));
  return [...on, ...off].sort((a, b) => a.t - b.t)[0];
}
const board = now => (S.deps || []).filter(d => walkTime(d.away) < 15 * MIN).map(d => ({ d, x: nextFor(d, now) })).filter(r => r.x).sort((a, b) => a.x.t - b.x.t);
const shapes = new Map(); // um trajeto por linha basta
async function liveDeps() {
  const now = Date.now(), near = (S.deps || []).filter(d => d.away < 200).slice(0, 5);
  const top = new Set([...board(now).slice(0, 9).map(r => r.d), ...near]);
  await Promise.all([...top].map(async d => {
    const list = S.near.filter(b => String(b.line) === routeRef(d.routeId) && now - b.rec < 8 * MIN);
    if (!list.length) return d.etas = [];
    try {
      if (!shapes.has(d.routeId)) shapes.set(d.routeId, profile(d.times[0].tripId));
      const pr = await shapes.get(d.routeId), i = pr.stops.findIndex(s => s.id === d.from.stopId);
      d.etas = i < 0 ? [] : list.map(b => place(b, pr, now)).filter(b => !passedStop(b, pr.stops[i]) && !lost(b, pr, i, now)).map(b => ({ jid: b.jid, day: b.day, t: Math.max(now, etaAt(b, pr, i)) }));
    } catch { shapes.delete(d.routeId) }
  }));
}
let depAt = null, depTime = 0;
async function loadDeps(force) {
  const at = here0();
  if (!force && depAt && Date.now() - depTime < 90000 && dist([at.lat, at.lon], [depAt.lat, depAt.lon]) < 120) return;
  depAt = { ...at }; depTime = Date.now();
  try {
    let d = await departures(at);
    if (d.length < 5) d = await departures(at, 900, 100);
    const old = new Map((S.deps || []).map(x => [x.routeId + x.from.stopId, x.etas]));
    d.forEach(x => x.etas = old.get(x.routeId + x.from.stopId));
    S.deps = d; S.depErr = false;
  } catch { S.depErr = !S.deps; depTime = 0 }
  render(); nearby();
}

// ---------- ônibus no mapa ----------
function moveBuses() {
  const now = Date.now(), out = [];
  const put = (b, pr, l, x = {}) => { const p = pr ? pointAt(pr.line, alongNow(b, pr, x.hold, now)) : b; out.push({ id: b.ref, lat: p.lat, lon: p.lon, bearing: pr ? p.bearing : b.bearing, label: l, ...x }) };
  if (S.view === 'home' || S.view === 'pick') {
    for (const b of S.near) { const n = lineInfo(b.line); if (n && now - b.rec < 8 * MIN) put(b, null, n.n, { dim: now - b.rec > 4 * MIN, still: !b.bearing && !b.speed }) }
  } else if (S.view === 'line') {
    const v = live.get(S.line.leg.tripId), next = coming()[0];
    for (const b of v?.buses || []) if (now - b.rec < 6 * MIN || b.waiting) put(b, v.pr, label(S.line.leg), { mine: b === next, hold: S.line.stop != null && !passedStop(b, v.pr.stops[S.line.stop]) ? v.pr.stops[S.line.stop].along : undefined });
  } else {
    const legs = S.view === 'list' ? [S.list?.[0] && rides(S.list[0])[0]].filter(Boolean) : S.it ? rides(S.it) : [];
    for (const l of legs) {
      const v = live.get(l.tripId);
      if (!v?.pr) continue;
      const [i, j] = ends(l, v.pr);
      for (const b of v.buses) {
        const me = b === v.mine;
        if (now - b.rec > 6 * MIN && !b.waiting) continue;
        if (passedStop(b, v.pr.stops[j]) || (!me && (S.view !== 'trip' || passedStop(b, v.pr.stops[i])))) continue;
        put(b, v.pr, label(l), { mine: me, dim: !me, hold: !passedStop(b, v.pr.stops[i]) ? v.pr.stops[i].along : v.pr.stops[j].along });
      }
    }
  }
  setBuses(out);
}

// ---------- mapa de cada tela ----------
const legPts = l => l.pts ??= l.legGeometry?.points ? decode(l.legGeometry.points, l.legGeometry.precision) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
function drawTrip(it, only) {
  const r = it.legs.filter(l => l.tripId), on = l => !only || only === l;
  setRoute({
    rides: r.map(l => ({ pts: legPts(l), dim: !on(l) })), walks: it.legs.filter(l => !l.tripId && on(l)).map(legPts),
    stops: r.filter(on).flatMap(l => l.intermediateStops || []), ends: [...r.flatMap(l => [l.from, l.to]), ...(S.to ? [S.to] : [])],
  });
}
// enquadra a viagem e, se estiver por perto, o ônibus que vem
const tripPts = it => {
  const pts = it.legs.flatMap(legPts), l = rides(it)[0], x = l && info(l);
  if (x && !x.passed && x.pr.stops[x.i].along - x.at < 6000) { const p = pointAt(x.pr.line, x.at); pts.push([p.lat, p.lon]) }
  return pts;
};
function camera(slow) {
  if (!map) return;
  const s = S.steps[S.i], me = S.me && [S.me.lat, S.me.lon];
  if (S.view === 'guide' && s?.l) {
    const x = s.l.tripId && info(s.l), bus = x && !x.done ? pointAt(x.pr.line, x.at) : null, to = s.k === 'wait' ? s.l.from : s.l.to;
    const pts = [[to.lat, to.lon]];
    if (s.k === 'walk') pts.push(me && dist(me, pts[0]) < 4000 ? me : [s.l.from.lat, s.l.from.lon]);
    if (s.k === 'wait' && bus && !x.passed) pts.push([bus.lat, bus.lon]);
    if (s.k === 'ride') pts.push(x?.passed ? [bus.lat, bus.lon] : me && dist(me, pts[0]) < 60000 ? me : [s.l.from.lat, s.l.from.lon]);
    return fit(pts, { max: 16.6, pitch: s.k === 'ride' ? 0 : 42, slow });
  }
  if (S.view === 'trip') return fit(tripPts(S.it), { slow });
  if (S.view === 'list' && S.list?.[0]) return fit(tripPts(S.list[0]), { slow });
  if (S.view === 'line') return lineCamera(slow);
  if (me && inIsrael(S.me)) fly(S.me);
}
onSheet(() => {
  pad.bottom = wide() ? 40 : sheetHeight() + 34; pad.left = wide() ? 470 : 34;
  pad.top = $('safetop').offsetHeight + (S.view === 'guide' && !wide() ? 150 : 60);
});

// ---------- telas ----------
let frame = 0;
function render() { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
function draw() {
  const v = VIEWS[S.view];
  if (v.head) paint($('head'), v.head());
  if (v.body) paint($('inner'), v.body());
  const g = S.view === 'guide' ? guideCard() : '';
  $('guide').hidden = !g;
  if (g) { paint($('guide'), g); $('guide').classList.toggle('alert', !!S.alert) }
}
document.addEventListener('kav:names', render);

function enter(view, sheet, start = 0) {
  const from = S.view;
  S.view = view; S.menu = false; S.free = false;
  if (view !== 'home' && !history.state?.kav) history.pushState({ kav: 1 }, '');
  document.body.dataset.view = view;
  $('aim').hidden = view !== 'pick';
  if (from !== view) { $('head').replaceChildren(); $('inner').replaceChildren(); $('sheet').classList.remove('swap'); void $('sheet').offsetWidth; $('sheet').classList.add('swap') }
  draw(); setSheet(sheet, start); moveBuses();
  requestAnimationFrame(() => { bend($('locate')); if (!$('guide').hidden) bend($('guide')) });
}
addEventListener('popstate', back);
function back() {
  const v = S.view;
  if (v === 'search') { S.from = S.kept.from; S.to = S.kept.to; return S.list && S.field !== 'casa' ? openList() : home() }
  if (v === 'pick') return openSearch(S.field);
  if (v === 'trip') return S.list?.length ? openList() : home();
  if (v === 'guide') return stopGuide();
  if (v !== 'home') home();
}

const credits = '<p class="credits">Rotas: <a href="https://transitous.org/sources/">Transitous</a>. Ônibus ao vivo: <a href="https://open-bus-stride-api.hasadna.org.il/docs">Hasadna</a>. Mapa: <a href="https://openfreemap.org">OpenFreeMap</a> e <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>. <a href="https://github.com/rafael-najm/kav">Código e contato</a>.</p>';
function shabbat(t) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(t);
  const d = p.find(x => x.type === 'weekday').value, h = +p.find(x => x.type === 'hour').value % 24;
  return (d === 'Fri' && h >= 13) || (d === 'Sat' && h < 20);
}
const moon = `<div class="tip">${icon('moon')}<p>Shabat: quase nada roda até sábado à noite. Veja a volta antes de sair.</p></div>`;
const bones = n => Array(n).fill('<div class="bone"><i></i><span></span><b></b></div>').join('');
const round_ = (a, n, t) => `<button class="round soft" data-a="${a}" aria-label="${t}">${icon(n)}</button>`;

const VIEWS = {
  home: {
    head() {
      const casa = store.get('casa', null), rec = store.get('recent', []);
      return `<button class="ask" data-a="ask">${icon('search')}<span>Para onde?</span></button>
        <div class="slide chips"><button data-a="casa">${icon('house')}${casa ? 'Casa' : 'Definir casa'}</button>${rec.map((p, i) => `<button data-a="recent" data-i="${i}">${icon('clock')}<bdi>${esc(latin(p.name) || p.name)}</bdi></button>`).join('')}</div>`;
    },
    body() {
      const now = Date.now(), list = board(now);
      const rows = list.slice(0, S.more ? 40 : 8).map(({ d, x }) => {
        const m = mins(x.t - now), on = x.on;
        return `<button class="dep" data-a="dep" data-r="${esc(d.routeId)}" data-k="${esc(d.routeId)}">${badge(d)}<span class="mid"><b>${going(d.headsign)}</b><small>${stopName(d.from)}, ${far(d.away)}</small></span><span class="eta ${on ? 'on' : ''}">${m < 1 ? '<b class="now">Agora</b>' : `<b>${m}</b><small>min</small>`}</span></button>`;
      }).join('');
      return `${shabbat(now) ? moon : ''}${S.denied ? `<button class="tip go" data-a="locate">${icon('navigation')}<p><b>Ative a localização</b>Para ver o que passa perto de você e receber o guia passo a passo.</p></button>` : ''}
        <h2>${S.me && inIsrael(S.me) ? 'Saindo perto de você' : 'Saindo no centro do mapa'}</h2>
        ${S.deps ? rows || '<p class="none">Nada sai daqui nos próximos minutos. Arraste o mapa ou busque um destino.</p>' : S.depErr ? '<p class="none">Os horários não carregaram. <button class="link" data-a="again">Tentar de novo</button></p>' : bones(5)}
        ${list.length > 8 && !S.more ? '<button class="wide" data-a="more">Ver mais linhas</button>' : ''}
        <p class="key"><i></i>Em verde, o ônibus está sendo visto ao vivo.</p>${credits}`;
    },
  },
  search: {
    head() {
      const home_ = S.field === 'casa';
      return `<div class="bar" data-k="bar">${round_('back', 'chevron-left', 'Voltar')}<strong>${home_ ? 'Onde é sua casa?' : 'Para onde?'}</strong></div>
        <div class="fields" data-k="${home_ ? 'casa' : 'rota'}">${home_ ? '' : `<label><i class="from"></i><input id="from" placeholder="${MINE}" aria-label="De onde" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></label>`}
        <label><i class="to"></i><input id="${home_ ? 'casa' : 'to'}" placeholder="${home_ ? 'Endereço ou ponto' : 'Lugar, rua ou ponto'}" aria-label="Para onde" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></label>
        ${home_ ? '' : `<button class="round soft swap" data-a="swap" aria-label="Inverter origem e destino">${icon('arrow-up-down')}</button>`}</div>`;
    },
    body() {
      const row = (a, n, t, s = '', i = '') => `<button class="hit" data-a="${a}" data-i="${i}"><span class="dot">${icon(n)}</span><span class="mid"><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span></button>`;
      if (S.hits === 'wait') return bones(4);
      if (S.hits === 'err') return '<p class="none">A busca não respondeu. Confira a internet e digite de novo.</p>';
      if (S.hits) return S.hits.map((p, i) => row('hit', p.stop ? 'bus-front' : 'map-pin', bdi(latin(p.name) || p.name), [latin(p.name) && latin(p.name) !== p.name ? bdi(p.name) : '', bdi(latin(p.city) || p.city)].filter(Boolean).join(', '), i)).join('') || `<p class="none">Nada com esse nome em Israel. Tente em inglês ou hebraico, ou escolha no mapa.</p>${row('pick', 'map', 'Escolher no mapa')}`;
      const casa = store.get('casa', null), f = S.field;
      return (f === 'from' || f === 'casa' ? row('usegps', 'navigation', MINE) : '') + row('pick', 'map', 'Escolher no mapa')
        + (f !== 'casa' ? row('casa', 'house', 'Casa', casa ? bdi(latin(casa.name) || casa.name) : 'Toque para definir') : '')
        + store.get('recent', []).map((p, i) => row('recent', 'clock', bdi(latin(p.name) || p.name), bdi(latin(p.city || '') || p.city || ''), i)).join('')
        + (f !== 'casa' && casa ? '<button class="link pad" data-a="newcasa">Trocar endereço de casa</button>' : '');
    },
  },
  pick: {
    head: () => `<div class="bar">${round_('back', 'chevron-left', 'Voltar')}<strong>Arraste o mapa até o lugar</strong></div><button class="cta" data-a="picked">Usar este ponto</button>`,
    body: () => '',
  },
  list: {
    head() {
      const w = S.when, t = w.m === 'now' ? 'Sair agora' : (w.m === 'arr' ? 'Chegar até ' : 'Sair às ') + whenText();
      return `<div class="bar">${round_('back', 'x', 'Fechar')}<button class="title" data-a="edit"><strong><bdi>${esc(latin(S.to.name) || S.to.name)}</bdi></strong><small>de <bdi>${esc(latin(S.from?.name || '') || S.from?.name || MINE)}</bdi></small></button><button class="pill ${S.whenOpen ? 'on' : ''}" data-a="when">${S.whenOpen ? 'Pronto' : icon('clock') + esc(t)}</button></div>
        ${S.whenOpen ? `<div class="when"><div class="seg">${[['now', 'Agora'], ['dep', 'Sair às'], ['arr', 'Chegar até']].map(([m, n]) => `<button data-a="mode" data-m="${m}" aria-pressed="${w.m === m}">${n}</button>`).join('')}</div>${w.m === 'now' ? '' : `<input type="datetime-local" id="time" aria-label="Data e hora" value="${esc(w.t)}">`}</div>` : ''}`;
    },
    body() {
      if (S.listErr) return `<p class="none">${esc(S.listErr)}</p><button class="wide" data-a="again">Tentar de novo</button>`;
      if (!S.list) return bones(4);
      const t0 = S.when.m === 'now' ? Date.now() : ilDate(S.when.t);
      if (!S.list.length) return `${shabbat(t0) ? moon : ''}<p class="none">Nenhuma rota nesse horário.${shabbat(t0) ? ' Toque no relógio acima e escolha sábado à noite.' : ' Tente outro horário ou um lugar mais perto de uma avenida.'}</p>`;
      return S.list.map((it, i) => {
        const r = rides(it), f = r[0], x = f && info(f), d = f ? dep(f) : 0, m = mins(d - Date.now());
        const run = x && S.from?.gps && d - Date.now() < (it.legs[0].tripId ? 0 : it.legs[0].duration * 1000) - MIN / 2; // só de correndo
        return `<button class="opt" data-a="open" data-i="${i}" data-k="${esc(it.startTime + (label(f || {}) || ''))}"><span class="top"><b>${dur(it.duration * 1000)}</b><span>${hm(it.startTime)} – ${hm(endOf(it))}</span></span>
          <span class="mix">${it.legs.filter(l => l.tripId || l.duration >= 60).map(l => l.tripId ? `<span class="ride" style="flex-grow:${l.duration}">${label(l) ? bdi(label(l)) : icon(kind(l)[0])}</span>` : `<span class="foot" style="flex-grow:${l.duration}">${icon('walk')}${mins(l.duration * 1000)}</span>`).join('')}</span>
          <span class="sub">${!f ? 'Dá para ir a pé' : `${x ? '<i class="pulse"></i>' : ''}<span class="${run ? 'run' : x ? 'on' : ''}">${run ? 'Só correndo: ' : ''}${bdi(label(f) || kind(f)[1])} ${m < 1 ? 'passa agora' : m < 60 ? 'passa em ' + m + ' min' : 'passa às ' + hm(d)}</span>, ${stopName(f.from)}`}</span></button>`;
      }).join('') + credits;
    },
  },
  trip: {
    head: () => `<div class="bar">${round_('back', 'chevron-left', 'Voltar')}<div class="title"><strong>${dur(S.it.duration * 1000)}</strong><small>chega às ${hm(endOf(S.it))}</small></div><button class="start" data-a="start">${icon('navigation')}Iniciar</button></div>`,
    body() {
      const it = S.it, f = rides(it)[0], r = risk();
      let h = '';
      if (r) h += warn(`Pelo rastreio, você pode perder o ${esc(label(r) || kind(r)[1])}.`);
      else if (f && info(f)?.passed) h += warn('Este ônibus já passou do seu ponto.');
      else if (f && ms(f.startTime) - Date.now() < 90 * MIN) {
        const walk = it.legs[0].tripId ? 0 : it.legs[0].duration * 1000, leave = dep(f) - walk - 2 * MIN, spare = dep(f) - walk - Date.now();
        h += `<div class="lead"><b>${spare < 0 ? 'Corra' : leave < Date.now() + MIN ? 'Saia agora' : 'Saia às ' + hm(leave)}</b><span>${spare < 0 ? 'No passo normal você chega depois do ônibus.' : leave < Date.now() + MIN ? (mins(spare) ? `${mins(spare) === 1 ? 'Sobra' : 'Sobram'} ${many(mins(spare), 'minuto', 'minutos')} no ponto.` : 'Está em cima da hora.') : 'Assim você chega 2 min antes do ônibus.'}</span></div>`;
      }
      h += '<ol class="steps">' + it.legs.map((l, k) => {
        if (!l.tripId) return l.duration < 60 && k < it.legs.length - 1 ? '' : `<li class="w"><time>${k ? '' : hm(l.startTime)}</time><div><b>Ande ${dur(l.duration * 1000)}</b><small>${l.distance ? far(l.distance) + ', ' : ''}até ${l.to.name === 'END' ? bdi(latin(S.to.name) || S.to.name) : stopName(l.to)}</small></div></li>`;
        const x = info(l), n = (l.intermediateStops || []).length + 1, wait = k && it.legs.slice(0, k).some(y => y.tripId) ? waitAt(k) : null;
        return `<li class="r"><time>${hm(dep(l))}</time><div><b class="h">${badge(l)}${going(l.headsign)}</b>${stat(l)}
          <p>${stopName(l.from)}<small>${stopSub(l.from)}</small></p>${wait != null ? `<small>Espera de ${dur(Math.max(0, wait))} no ponto</small>` : ''}
          ${x && !x.passed ? lane(x.pr, x.b, x.i, x.at, 'Seu ponto') : ''}
          <details><summary>${many(n, 'ponto', 'pontos')}, ${dur(l.duration * 1000)}${icon('chevron-right')}</summary><ul>${(l.intermediateStops || []).map(s => `<li>${stopName(s)}</li>`).join('')}</ul></details>
          <p class="off">Desça em ${stopName(l.to)}<small>${[stopSub(l.to), hm(arr(l))].filter(Boolean).join(', ')}</small></p></div></li>`;
      }).join('') + `<li class="e"><time>${hm(endOf(it))}</time><div><b>${bdi(latin(S.to.name) || S.to.name)}</b></div></li></ol>`;
      return h + credits;
    },
  },
  line: {
    head: () => `<div class="bar">${round_('back', 'x', 'Fechar')}<div class="title row">${badge(S.line.leg)}<div><strong>${going(S.line.leg.headsign)}</strong><small>${esc(AGENCY[S.line.leg.agencyName] || S.line.leg.agencyName || '')}</small></div></div></div>`,
    body() {
      const v = live.get(S.line.leg.tripId), pr = v?.pr || S.line.pr, i = S.line.stop;
      if (!pr || i == null) return v?.err ? '<p class="none">O trajeto não carregou. <button class="link" data-a="again">Tentar de novo</button></p>' : bones(4);
      const s = pr.stops[i], next = coming(), b = next[0], now = Date.now();
      const plan_ = (S.line.times || []).map(x => x.t).filter(t => t > now), t = b ? Math.max(now, etaAt(b, pr, i)) : plan_[0];
      return `<div class="hero"><div><small>${i ? 'Próximo em' : 'Sai de'}</small><strong>${stopName(s)}</strong><small>${stopSub(s)}</small></div>${t ? `<div class="num ${b ? 'on' : ''}">${mins(t - now) < 1 ? '<b class="now">Agora</b>' : `<b>${mins(t - now)}</b><span>min</span>`}</div>` : ''}</div>
        ${b ? lane(pr, b, i, alongNow(b, pr, s.along), 'Este ponto') : `<p class="none">${v?.err ? 'O rastreio não respondeu agora.' : v ? 'Nenhum ônibus desta linha vindo para este ponto agora.' : 'Procurando os ônibus.'}${t ? ' O horário é o da tabela.' : ''}</p>`}
        ${next.length > 1 ? `<p class="then">Depois: ${next.slice(1, 4).map(x => `<b>${mins(etaAt(x, pr, i) - now) || 'menos de 1'} min</b>`).join(', ')}</p>` : ''}
        <h2>Pontos da linha</h2><ol class="stops">${pr.stops.map((q, k) => `<li><button data-a="stop" data-i="${k}" aria-pressed="${k === i}"><i></i><span>${stopName(q)}</span>${v?.buses?.some(z => { const a = alongNow(z, pr); return a <= q.along + 30 && a > (pr.stops[k - 1]?.along ?? -1) + 30 }) ? icon('bus-front', 'here') : ''}</button></li>`).join('')}</ol>${credits}`;
    },
  },
  guide: { head: () => '', body: () => guideBody() },
};
const AGENCY = { 'דן': 'Dan', 'אגד': 'Egged', 'מטרופולין': 'Metropoline', 'קווים': 'Kavim', 'סופרבוס': 'Superbus', 'נתיב אקספרס': 'Nateev Express', 'אלקטרה אפיקים': 'Electra Afikim', 'אלקטרה אפיקים תחבורה': 'Electra Afikim', 'רכבת ישראל': 'Israel Railways', 'דן בדרום': 'Dan BaDarom', 'דן באר שבע': "Dan Be'er Sheva", 'אקסטרה': 'Extra', 'תבל': 'Tevel', 'אגד תעבורה': 'Egged Taavura' };
const warn = t => `<div class="tip bad">${icon('triangle-alert')}<p>${t}</p><button class="pill" data-a="replan">Recalcular</button></div>`;

// ---------- contas da viagem ----------
function endOf(it) {
  const L = it.legs; let i = L.length - 1, t = 0;
  while (i >= 0 && !L[i].tripId) t += L[i--].duration * 1000;
  return i < 0 ? ms(it.endTime) : arr(L[i]) + t;
}
function waitAt(k) { // folga na baldeação
  const L = S.it.legs; let t = 0, j = k - 1;
  while (j >= 0 && !L[j].tripId) t += L[j--].duration * 1000;
  return j < 0 ? null : dep(L[k]) - arr(L[j]) - t;
}
function risk() {
  const from = S.view === 'guide' ? S.steps[S.i]?.n ?? 99 : 0;
  return S.it.legs.find((l, k) => k > from && l.tripId && S.it.legs.slice(0, k).some(x => x.tripId && info(x)) && waitAt(k) < -MIN / 2);
}
const ilNow = t => new Date(t).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
function ilDate(v) { const u = Date.parse(v + ':00Z'), shift = t => Date.parse(ilNow(t) + ':00Z') - t; return u - shift(u - shift(u)) }
function whenText() {
  if (!S.when.t) return '';
  const today = ilNow(Date.now()).slice(0, 10) === S.when.t.slice(0, 10), h = S.when.t.slice(11);
  return today ? h : new Date(ilDate(S.when.t)).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'short' }).replace('.', '') + ' ' + h;
}

// ---------- ir de uma tela a outra ----------
function home() {
  Object.assign(S, { list: null, it: null, line: null, hits: null, from: null, to: null, when: { m: 'now', t: '' }, whenOpen: false });
  setRoute(); enter('home', ['head', .5, 'full'], 1); poll(); loadDeps();
}
function openSearch(field) {
  if (S.view !== 'pick' && S.view !== 'search') S.kept = { from: S.from, to: S.to };
  S.field = field; S.hits = null;
  enter('search', ['full']);
  if (field !== 'casa') { $('from').value = S.from && !S.from.gps ? latin(S.from.name) || S.from.name : ''; $('to').value = S.to ? latin(S.to.name) || S.to.name : '' }
  $(field).focus(); $(field).select?.();
}
function openList() {
  S.it = null;
  enter('list', ['head', .55, 'full'], 1);
  if (S.list?.[0]) { drawTrip(S.list[0]); camera() }
}
function openTrip(it) {
  S.it = it; S.steps = [];
  it.legs.forEach((l, n) => {
    if (l.tripId) S.steps.push({ k: 'wait', l, n }, { k: 'ride', l, n });
    else if (l.duration >= 60 || n === it.legs.length - 1) S.steps.push({ k: 'walk', l, n });
  });
  S.steps.push({ k: 'end' });
  enter('trip', ['head', .55, 'full'], 1); drawTrip(it); camera(); poll();
}
async function openLine(leg, times, focus) {
  S.line = { leg, times, focus, stop: null };
  setRoute(); enter('line', ['head', .52, 'full'], 1); poll();
  try { S.line.pr = await profile(leg.tripId); lineReady(); render() } catch {}
}
function lineReady() {
  const L = S.line, pr = live.get(L.leg.tripId)?.pr || L.pr;
  if (!pr || L.stop != null) return;
  const near = S.me && inIsrael(S.me) ? pr.stops.map((s, i) => [dist([S.me.lat, S.me.lon], [s.lat, s.lon]), i]).sort((a, b) => a[0] - b[0])[0] : null;
  const from = L.leg.from ? pr.stops.findIndex(s => s.id === L.leg.from.stopId) : -1;
  L.stop = from >= 0 ? from : near && near[0] < 1500 ? near[1] : 0;
  const bus = L.focus && S.near.find(b => b.ref === L.focus);
  if (bus) { // tocou num ônibus que já passou por ali: mostra o próximo ponto dele
    const at = place(bus, pr).along;
    if (pr.stops[L.stop].along < at || from < 0) { const i = pr.stops.findIndex(s => s.along > at + 30); if (i >= 0) L.stop = i }
  }
  lineDraw(pr); lineCamera();
}
function lineDraw(pr) { setRoute({ rides: [{ pts: pr.line.pts }], stops: pr.stops, ends: [pr.stops[S.line.stop]] }) }
function coming() {
  const v = live.get(S.line?.leg.tripId), i = S.line?.stop;
  if (!v?.pr || i == null) return [];
  const first = b => b.ref === S.line.focus ? 0 : 1;
  return v.buses.filter(b => !passedStop(b, v.pr.stops[i]) && !lost(b, v.pr, i)).sort((a, b) => first(a) - first(b) || etaAt(a, v.pr, i) - etaAt(b, v.pr, i));
}
function lineCamera(slow) {
  const v = live.get(S.line.leg.tripId), pr = v?.pr || S.line.pr;
  if (!pr || S.line.stop == null) return;
  const s = pr.stops[S.line.stop], b = v?.buses?.find(x => x.ref === S.line.focus) || coming()[0];
  fit(b ? slice(pr.line, Math.min(b.along, s.along), Math.max(b.along, s.along)) : [[s.lat, s.lon], ...pr.stops.slice(Math.max(0, S.line.stop - 3), S.line.stop + 3).map(q => [q.lat, q.lon])], { max: 16, slow });
}
async function openBus(id) {
  const b = S.near.find(x => x.ref === id), n = b && lineInfo(b.line);
  if (!b) return;
  buzz(8);
  const d = (S.deps || []).find(x => routeRef(x.routeId) === String(b.line));
  if (d) return openLine({ ...d, tripId: d.times[0].tripId }, d.times, b.ref);
  toast(`Abrindo a linha ${n?.n || ''}`, 'bus-front');
  const r = await tripOfBus(b).catch(() => null);
  if (!r) return toast('Não achei o trajeto deste ônibus. Tente outro da mesma linha.');
  openLine({ tripId: r.tripId, routeId: r.routeId, mode: 'BUS', displayName: n?.n || r.displayName, headsign: r.headsign, agencyName: r.agencyName }, [], b.ref);
}

// ---------- busca e rotas ----------
function setPlace(p) {
  if (S.field === 'casa') { store.set('casa', p); toast('Casa salva', 'check'); return home() }
  S[S.field] = p;
  if (S.field === 'from' && !S.to) { openSearch('to'); return }
  go();
}
async function go() {
  if (!S.to) return openSearch('to');
  S.list = null; S.listErr = ''; S.it = null;
  setRoute({ ends: [S.to] });
  enter('list', ['head', .55, 'full'], 1);
  try {
    if (!S.from || S.from.gps) {
      try { S.from = await here() } catch { S.from = null; openSearch('from'); return toast('Sem sua localização. Diga de onde você sai.', 'navigation') }
    }
    if (!inIsrael(S.from)) { S.from = null; openSearch('from'); return toast('Você está fora de Israel. Diga de onde vai sair.', 'navigation') }
    if (!S.to.gps) store.set('recent', [S.to, ...store.get('recent', []).filter(p => p.name !== S.to.name)].slice(0, 6));
    const asked = S.to, r = await plan(S.from, S.to, S.when.m === 'now' ? Date.now() : ilDate(S.when.t), S.when.m === 'arr');
    if (S.to !== asked || S.view !== 'list') return;
    S.list = r;
    draw(); refit();
    if (r[0]) { drawTrip(r[0]); camera() }
    poll();
  } catch (e) { console.error(e); S.listErr = navigator.onLine === false ? 'Você está sem internet.' : 'O servidor de rotas não respondeu.' }
  render();
}
let typing, turn = 0;
document.addEventListener('input', e => {
  if (!['from', 'to', 'casa'].includes(e.target.id)) return;
  const q = e.target.value.trim(), n = ++turn;
  S.field = e.target.id; if (S.field !== 'casa') S[S.field] = null;
  clearTimeout(typing);
  if (q.length < 2) { S.hits = null; return render() }
  if (!Array.isArray(S.hits)) { S.hits = 'wait'; render() }
  typing = setTimeout(async () => {
    let r; try { r = await search(q, here0()) } catch { r = 'err' }
    if (n === turn && S.view === 'search') { S.hits = r; render() }
  }, 260);
});
document.addEventListener('focusin', e => { if (['from', 'to'].includes(e.target.id) && S.field !== e.target.id) { S.field = e.target.id; S.hits = null; e.target.select(); render() } });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.fields input') && S.hits?.[0]?.lat) { e.target.blur(); setPlace(S.hits[0]) }
  if (e.key === 'Escape') back();
});
document.addEventListener('change', e => { if (e.target.id === 'time' && e.target.value) { S.when.t = e.target.value; go() } });

// ---------- guia ----------
let sound, lock, watchId = null;
function beep() {
  buzz([300, 120, 300]);
  if (sound) [0, .26].forEach(d => { const o = sound.createOscillator(), g = sound.createGain(); o.frequency.value = 880; g.gain.value = .25; o.connect(g).connect(sound.destination); o.start(sound.currentTime + d); o.stop(sound.currentTime + d + .16) });
}
async function awake() { try { if (S.view === 'guide' && !document.hidden) lock = await navigator.wakeLock?.request('screen') } catch {} }
const save = () => store.set('trip', S.view === 'guide' ? { it: { ...S.it, legs: S.it.legs.map(({ pts, ix, way, ...l }) => l) }, i: S.i, from: S.from, to: S.to } : null);
function startGuide(i = 0) {
  S.i = i; S.warned = {}; S.alert = false;
  try { sound ??= new (window.AudioContext || window.webkitAudioContext)(); sound.resume() } catch {}
  enter('guide', ['fit']); awake(); watch(); showStep();
}
function showStep() { S.alert = false; S.free = false; S.menu = false; const s = S.steps[S.i]; drawTrip(S.it, s.l); draw(); setSheet(['fit']); save(); setTimeout(() => { bend($('guide')); camera(true) }, 60); if (s.k === 'end') store.set('trip', null) }
function step(d) { S.i = Math.max(0, Math.min(S.steps.length - 1, S.i + d)); buzz(12); showStep() }
function stopGuide() { store.set('trip', null); lock?.release?.(); const it = S.it; S.steps[S.i]?.k === 'end' ? home() : openTrip(it) }

// pontos que faltam: GPS do celular primeiro, posição do ônibus depois
function remaining(l) {
  l.way ??= path(legPts(l));
  const x = info(l), fresh = S.me && Date.now() - S.me.t < MIN;
  let q = fresh ? project(l.way, [S.me.lat, S.me.lon]) : null;
  if ((!q || q.off > 200) && x?.passed) { const p = pointAt(x.pr.line, x.at); q = project(l.way, [p.lat, p.lon]) }
  if (!q || q.off > 250) return null;
  let last = 0;
  const all = [l.from, ...(l.intermediateStops || []), l.to].map(s => { const p = project(l.way, [s.lat, s.lon], a => (a - last) * .03, last); last = p.along; return { s, along: p.along } });
  const rest = all.slice(1).filter(k => k.along > q.along + 25);
  return { n: rest.length, next: rest[0]?.s, all, at: q.along };
}
function guideCard() {
  const s = S.steps[S.i], l = s.l;
  if (s.k === 'walk') { const end = l.to.name === 'END'; return `<span class="ic">${icon('walk')}</span><div><b>Ande até ${end ? bdi(latin(S.to.name) || S.to.name) : stopName(l.to)}</b><small>${end ? '' : stopSub(l.to)}</small></div>` }
  if (s.k === 'wait') return `<span class="ic">${icon(kind(l)[0])}</span><div><b>Espere o ${label(l) ? badge(l) : kind(l)[1]}</b><small>Letreiro: ${bdi(String(l.headsign || '').replace(/_/g, ' '))}</small></div>`;
  if (s.k === 'ride') return S.alert ? `<span class="ic">${icon('bell-ring')}</span><div><b>Desça no próximo ponto</b><small>${stopName(l.to)}. Aperte o botão para descer.</small></div>` : `<span class="ic">${icon(kind(l)[0])}</span><div><b>Desça em ${stopName(l.to)}</b><small>${stopSub(l.to)}</small></div>`;
  return `<span class="ic">${icon('flag')}</span><div><b>Você chegou</b><small>${bdi(latin(S.to?.name || '') || S.to?.name || '')}</small></div>`;
}
function guideBody() {
  const s = S.steps[S.i], l = s.l, n = S.steps[S.i + 1], now = Date.now(), r = risk();
  const num = (v, u, on) => `<div class="num ${on ? 'on' : ''}"><b class="${String(v).length > 3 ? 'now' : ''}">${v}</b><span>${u}</span></div>`;
  let h = r ? warn(`Você pode perder o ${esc(label(r) || kind(r)[1])}.`) : '', cta = '';
  if (s.k === 'walk') {
    const d = S.me && now - S.me.t < MIN ? dist([S.me.lat, S.me.lon], [l.to.lat, l.to.lon]) : null, t = d != null && d < 5000 ? walkTime(d) : l.duration * 1000;
    h += `<div class="hero">${num(Math.max(1, mins(t)), 'min a pé')}<div class="side"><strong>${far(d != null && d < 5000 ? d * 1.15 : l.distance || 0)}</strong><a href="https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${l.to.lat},${l.to.lon}">Ver ruas no Google Maps</a></div></div>`;
    if (n?.k === 'wait') {
      const gap = mins(Math.abs(dep(n.l) - now - t)), ok = dep(n.l) - now >= t;
      h += `<div class="next">${badge(n.l)}<div><b>${mins(dep(n.l) - now) < 1 ? 'Passa agora' : 'Passa em ' + dur(dep(n.l) - now)}</b>${stat(n.l)}</div><span class="gap ${ok ? '' : 'bad'}">${ok ? (gap ? `Você chega ${gap} min antes` : 'Em cima da hora') : `Você chega ${gap || 1} min depois`}</span></div>`;
      const x = info(n.l); if (x && !x.passed) h += lane(x.pr, x.b, x.i, x.at, 'Seu ponto');
    }
    cta = n?.k === 'end' ? 'Cheguei' : 'Cheguei no ponto';
  }
  if (s.k === 'wait') {
    const x = info(l), m = mins(dep(l) - now), gone = !x && ms(l.startTime) < now - 2 * MIN;
    h += x?.passed ? warn('O ônibus já passou deste ponto. Não entrou?') : gone ? warn('Passou da hora e não há sinal dele.') : '';
    if (!x?.passed) h += `<div class="hero">${m < 1 ? num('Agora', '', x) : num(m, 'min', x)}<div class="side"><strong>${hm(dep(l))}</strong>${stat(l)}</div></div>`;
    if (x && !x.passed) h += lane(x.pr, x.b, x.i, x.at, 'Você');
    const v = live.get(l.tripId), others = v?.pr ? v.buses.filter(b => b !== v.mine && !passedStop(b, v.pr.stops[ends(l, v.pr)[0]]) && !lost(b, v.pr, l.ix[0])).map(b => etaAt(b, v.pr, l.ix[0])).filter(t => t > now).sort((a, b) => a - b).slice(0, 2) : [];
    if (others.length) h += `<p class="then">Outros ${bdi(label(l))}: ${others.map(t => `<b>${hm(t)}</b>`).join(' e ')}</p>`;
    cta = 'Entrei';
  }
  if (s.k === 'ride') {
    const q = remaining(l), x = info(l);
    h += `<div class="hero">${q ? num(q.n, q.n === 1 ? 'ponto' : 'pontos', x) : num(mins(arr(l) - now), 'min', x)}<div class="side"><strong>${hm(arr(l))}</strong><small>${q?.next && q.n > 1 ? 'Próximo: ' + stopName(q.next) : 'Hora de descer'}</small></div></div>`;
    if (q) { const L = q.all.at(-1).along || 1, p = Math.min(100, q.at / L * 100).toFixed(1); h += `<div class="lane"><div class="rail">${q.all.slice(0, -1).map(k => `<i style="left:${(k.along / L * 100).toFixed(1)}%"></i>`).join('')}<u style="width:${p}%"></u><b class="goal"></b><span class="veh" style="left:${p}%">${icon(kind(l)[0])}</span></div></div>` }
    cta = 'Desci';
  }
  if (s.k === 'end') return '<div class="acts"><button class="cta" data-a="home">Nova rota</button></div>';
  return h + `<div class="acts">${round_('stop', 'x', 'Encerrar')}<button class="cta" data-a="next">${cta}</button>${round_('menu', 'ellipsis', 'Mais opções')}</div>
    ${S.menu ? `<div class="menu"><button data-a="replan">${icon('rotate-cw')}Recalcular</button><button data-a="stop">${icon('route')}Ver rota</button>${S.i ? `<button data-a="prev">${icon('chevron-left')}Passo anterior</button>` : ''}</div>` : ''}`;
}
function auto() { // avança sozinho pelo GPS
  if (S.view !== 'guide' || !S.me || S.me.acc > 80) return;
  const s = S.steps[S.i], me = [S.me.lat, S.me.lon], to = p => dist(me, [p.lat, p.lon]);
  if (s.k === 'walk' && to(s.l.to) < 30) { beep(); return step(1) }
  if (s.k === 'wait') { const x = info(s.l); if (x?.passed && to(s.l.from) > 150 && dist(me, [x.b.lat, x.b.lon]) < 700) return step(1) }
  if (s.k === 'ride') {
    const q = remaining(s.l);
    if (q && q.n <= 1 && !S.warned[S.i]) { S.warned[S.i] = 1; S.alert = true; beep(); render() }
    if (S.warned[S.i] && to(s.l.to) < 35 && S.me.v < 2) return step(1);
  }
}

// ---------- localização ----------
function gotMe(p) {
  const first = !S.me;
  S.me = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, v: p.coords.speed || 0, t: Date.now() };
  S.denied = false; setMe(S.me); auto();
  if (first && S.view === 'home' && inIsrael(S.me)) { fly(S.me); setTimeout(poll, 900) }
  if (S.view === 'home') loadDeps();
}
const here = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error('sem GPS'));
  if (S.me && Date.now() - S.me.t < 20000) return ok({ name: MINE, lat: S.me.lat, lon: S.me.lon, gps: true });
  navigator.geolocation.getCurrentPosition(p => { gotMe(p); ok({ name: MINE, lat: S.me.lat, lon: S.me.lon, gps: true }) }, no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
});
function watch() {
  if (watchId == null && navigator.geolocation) watchId = navigator.geolocation.watchPosition(gotMe, e => { if (e.code === 1) { S.denied = true; watchId = null; loadDeps(); render() } }, { enableHighAccuracy: true, maximumAge: 5000 });
}

// ---------- toques ----------
const DO = {
  ask: () => openSearch('to'), edit: () => openSearch('to'), back,
  casa() { const c = store.get('casa', null); if (!c) return openSearch('casa'); S.field = 'to'; setPlace(c) },
  newcasa: () => openSearch('casa'),
  recent(d) { const p = store.get('recent', [])[d.i]; if (S.view === 'home') S.field = 'to'; if (p) setPlace(p) },
  hit: d => setPlace(S.hits[d.i]),
  async usegps() { try { const p = await here(); setPlace(S.field === 'casa' ? { ...p, gps: false, name: await nameAt(p.lat, p.lon) || 'Casa' } : p) } catch { toast('Libere a localização para este site nas configurações do navegador.', 'navigation') } },
  swap() { [S.from, S.to] = [S.to, S.from?.gps ? null : S.from]; $('from').value = S.from?.name || ''; $('to').value = S.to?.name || ''; if (S.from && S.to) go(); else $(S.to ? 'from' : 'to').focus() },
  pick() { if (!map) return toast('O mapa não abriu neste navegador.'); enter('pick', ['fit']); aim(); poll() },
  async picked() {
    const c = map.unproject(aimAt()), name = await nameAt(c.lat, c.lng);
    setPlace({ name: name || 'Ponto no mapa', lat: c.lat, lon: c.lng, city: '' });
  },
  when() { S.whenOpen = !S.whenOpen; draw() },
  mode(d) { S.when.m = d.m; if (d.m !== 'now' && !S.when.t) S.when.t = ilNow(Date.now() + 10 * MIN); go() },
  open: d => openTrip(S.list[d.i]),
  again() { if (S.view === 'list') go(); else if (S.view === 'line') poll(); else { S.deps = null; S.depErr = false; render(); loadDeps(true) } },
  more() { S.more = true; render(); snap(2) },
  dep(d) { const x = S.deps.find(y => y.routeId === d.r); openLine({ ...x, tripId: x.times[0].tripId }, x.times) },
  start: () => startGuide(), next: () => step(1), prev: () => step(-1), home,
  menu() { S.menu = !S.menu; draw() },
  async replan() { S.from = null; S.when = { m: 'now', t: '' }; store.set('trip', null); lock?.release?.(); go() },
  async locate() { S.free = false; if (S.view !== 'home') return camera(true); try { await here(); watch(); fly(S.me) } catch { toast('Libere a localização para este site nas configurações do navegador.', 'navigation') } },
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a;
  if (a === 'stop' && b.dataset.i != null) { S.line.stop = +b.dataset.i; S.line.focus = null; buzz(8); const pr = live.get(S.line.leg.tripId)?.pr || S.line.pr; lineDraw(pr); draw(); moveBuses(); $('body').scrollTo({ top: 0, behavior: 'smooth' }); snap(1); return setTimeout(lineCamera, 60) }
  if (a === 'stop') return stopGuide();
  DO[a]?.(b.dataset);
});
$('locate').dataset.a = 'locate';
const aimAt = () => { const c = map.getContainer(); return [(c.clientWidth + (wide() ? pad.left - 36 : 0)) / 2, (c.clientHeight - (wide() ? 0 : sheetHeight())) / 2] };
function aim() { const [x, y] = aimAt(); $('aim').style.transform = `translate(${x}px,${y}px)` }

// ---------- partida ----------
async function boot() {
  history.replaceState(null, '');
  document.body.dataset.view = 'home';
  draw(); setSheet(['head', .5, 'full'], 1, true);
  watch();
  setTimeout(() => { if (S.view === 'home') loadDeps() }, 1200); // dá tempo de chegar o GPS, mas não espera o mapa
  await initMap('map', S.me && inIsrael(S.me) ? S.me : CENTER);
  if (S.me) { setMe(S.me); if (map && inIsrael(S.me)) map.jumpTo({ center: [S.me.lon, S.me.lat] }) }
  bend($('locate'));
  map?.on('click', e => {
    const t = tapped(e.point);
    if (t?.bus && S.view === 'home') return openBus(t.bus);
    if (S.view === 'line' && t?.stop) { const pr = live.get(S.line.leg.tripId)?.pr || S.line.pr, i = pr.stops.findIndex(s => s.id === t.stop); if (i >= 0) { S.line.stop = i; S.line.focus = null; lineDraw(pr); render(); moveBuses() } }
    else if (S.view === 'home') snap(0);
  });
  map?.on('movestart', e => { if (e.originalEvent) S.free = true });
  let settle;
  map?.on('moveend', e => { if (S.view !== 'home' && S.view !== 'pick') return; clearTimeout(settle); settle = setTimeout(() => { nearby(); if (!S.me || !inIsrael(S.me)) loadDeps() }, 500) });
  const t = store.get('trip', null);
  if (t?.it && ms(t.it.endTime) + 60 * MIN > Date.now()) { S.from = t.from; S.to = t.to; openTrip(t.it); startGuide(Math.min(t.i, S.steps.length - 1)) }
  else if (S.view === 'home') { fly(S.me && inIsrael(S.me) ? S.me : CENTER); loadDeps(); poll() }
}
setInterval(poll, 30000);
setInterval(() => { if (!document.hidden) moveBuses() }, 1000);
setInterval(() => { if (!document.hidden && S.view !== 'search' && S.view !== 'pick') render() }, 3000);
setInterval(() => { if (!document.hidden && S.view === 'guide' && !S.free) camera(true) }, 12000);
setInterval(() => { if (!document.hidden && S.view === 'home') loadDeps() }, 45000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); awake(); if (S.view === 'home') loadDeps() } });
boot();
