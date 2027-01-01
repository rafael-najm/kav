// Mapa preto, trajeto, ônibus e a posição da pessoa.
import { store } from './data.js';
import { dist } from './geo.js';

const STYLE = 'https://tiles.openfreemap.org/styles/dark';
const FONT = '-apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,sans-serif';
const fc = features => ({ type: 'FeatureCollection', features });
const line = (pts, p = {}) => ({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: pts.map(([a, b]) => [b, a]) } });
const dot = (p, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });

export let map = null;
let ready = false, broken = false;
const waiting = [];
const whenReady = f => ready ? f() : broken || waiting.push(f);

const TONES = {
  background: ['background-color', '#08080a'],
  water: ['fill-color', '#101319'],
  landuse_park: ['fill-color', '#0c100e'],
  landuse_residential: ['fill-color', '#0a0a0c'],
  highway_path: ['line-color', '#1d1d20'],
  highway_minor: ['line-color', '#1f1f23'],
  highway_major_casing: ['line-color', '#0d0d0f'],
  highway_major_inner: ['line-color', '#2d2d32'],
  highway_major_subtle: ['line-color', '#2a2a2e'],
  highway_motorway_casing: ['line-color', '#0d0d0f'],
  highway_motorway_inner: ['line-color', '#3b3b42'],
};
async function darkStyle() {
  const s = await (await fetch(STYLE)).json();
  const label = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
  for (const l of s.layers) {
    const t = TONES[l.id];
    if (t) l.paint = { ...l.paint, [t[0]]: t[1] };
    if (l.type !== 'symbol' || !l.layout?.['text-field']) continue;
    const road = l.id.startsWith('highway_name');
    if (l.id !== 'highway_name_motorway') l.layout['text-field'] = label;
    delete l.layout['text-transform'];
    l.layout['text-size'] = l.id === 'place_city_large' ? 17 : road ? 12 : 13;
    l.paint = { ...l.paint, 'text-color': road ? '#8b8b94' : '#b4b4bd', 'text-halo-color': '#08080a', 'text-halo-width': 1.4 };
  }
  s.layers = s.layers.filter(l => !/^road_oneway|^building$/.test(l.id));
  const firstLabel = s.layers.findIndex(l => l.type === 'symbol' && l.id !== 'water_name');
  s.layers.splice(firstLabel, 0, {
    id: 'predios', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, '#121215', 40, '#1b1b20', 150, '#26262d'],
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, ['coalesce', ['get', 'render_height'], 6]],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': .9,
    },
  });
  return s;
}

export async function initMap(el, center) {
  let style;
  try { style = await darkStyle() }
  catch { style = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#08080a' } }] } }
  const gl = window.maplibregl || {};
  try { gl.setRTLTextPlugin('https://cdn.jsdelivr.net/npm/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js', true) } catch {}
  try { map = new gl.Map({
    container: el, style, center: [center.lon, center.lat], zoom: center.zoom || 14.6, minZoom: 7, maxPitch: 60, attributionControl: false,
    maxBounds: [[33.2, 28.8], [36.9, 34]], dragRotate: false, fadeDuration: 150,
  }) } catch (e) { // sem aceleração gráfica: o resto do app continua
    console.warn('mapa', e); broken = true; waiting.length = 0;
    document.getElementById(el).innerHTML = '<p class="nomap">Este navegador não conseguiu abrir o mapa. Rotas, horários e guia continuam funcionando.</p>';
    return null;
  }
  map.touchZoomRotate.disableRotation();
  map.addControl(new gl.AttributionControl({ compact: true }), 'top-right');
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  map.on('styleimagemissing', () => {});
  map.once('style.load', () => { addLayers(); ready = true; waiting.splice(0).forEach(f => f()) });
  map.on('idle', learnNames);
  return map;
}

function addLayers() {
  for (const id of ['rota', 'pe', 'pontos', 'onibus', 'eu']) map.addSource(id, { type: 'geojson', data: fc([]) });
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const grow = (a, b) => ['interpolate', ['linear'], ['zoom'], 11, a, 17, b];
  map.addLayer({ id: 'rota-luz', type: 'line', source: 'rota', layout: round, paint: { 'line-color': '#fff', 'line-width': grow(12, 30), 'line-blur': 18, 'line-opacity': ['*', .22, ['get', 'o']] } });
  map.addLayer({ id: 'rota-borda', type: 'line', source: 'rota', layout: round, paint: { 'line-color': '#000', 'line-width': grow(6, 13), 'line-opacity': ['get', 'o'] } });
  map.addLayer({ id: 'rota', type: 'line', source: 'rota', layout: round, paint: { 'line-color': '#fff', 'line-width': grow(3.5, 8), 'line-opacity': ['get', 'o'] } });
  map.addLayer({ id: 'pe', type: 'line', source: 'pe', layout: round, paint: { 'line-color': '#4aa3ff', 'line-width': grow(4, 7), 'line-dasharray': [.01, 1.9] } });
  map.addLayer({
    id: 'pontos', type: 'circle', source: 'pontos', minzoom: 11,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['case', ['get', 'big'], 5, 1.4], 17, ['case', ['get', 'big'], 9, 4.5]],
      'circle-color': ['case', ['get', 'big'], '#fff', '#08080a'], 'circle-stroke-color': ['case', ['get', 'big'], '#000', '#fff'],
      'circle-stroke-width': ['case', ['get', 'big'], 3, 1.6],
    },
  });
  map.addLayer({ id: 'eu-raio', type: 'circle', source: 'eu', paint: { 'circle-radius': 22, 'circle-color': '#0a84ff', 'circle-opacity': .2 } });
  map.addLayer({ id: 'eu', type: 'circle', source: 'eu', paint: { 'circle-radius': 8, 'circle-color': '#0a84ff', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'meu-halo', type: 'circle', source: 'onibus', filter: ['get', 'mine'], paint: { 'circle-radius': 26, 'circle-color': '#30d158', 'circle-opacity': .3, 'circle-blur': .5 } });
  map.addImage('seta', arrow('#fff'), { pixelRatio: 3 });
  map.addImage('seta-meu', arrow('#30d158'), { pixelRatio: 3 });
  const free = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'z'] };
  const big = (a, b) => ['case', ['get', 'mine'], a, b];
  const size = ['interpolate', ['linear'], ['zoom'], 12, big(1.1, .74), 14.5, big(1.25, 1), 17, big(1.4, 1.15)];
  map.addLayer({
    id: 'onibus-seta', type: 'symbol', source: 'onibus', filter: ['!', ['get', 'still']],
    layout: { ...free, 'icon-image': ['case', ['get', 'mine'], 'seta-meu', 'seta'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-offset': ['array', 'number', 2, ['get', 'off']], 'icon-size': size },
    paint: { 'icon-opacity': ['get', 'o'] },
  });
  map.addLayer({ id: 'onibus', type: 'symbol', source: 'onibus', layout: { ...free, 'icon-image': ['get', 'img'], 'icon-size': size }, paint: { 'icon-opacity': ['get', 'o'] } });
}

// ---------- desenho dos ônibus ----------
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * 3; c.height = h * 3;
  const x = c.getContext('2d');
  x.scale(3, 3);
  return x;
}
const pixels = x => x.getImageData(0, 0, x.canvas.width, x.canvas.height);
function arrow(color) {
  const x = canvas(16, 10);
  x.fillStyle = color; x.beginPath(); x.moveTo(8, 1); x.lineTo(14, 8.5); x.quadraticCurveTo(8, 5.5, 2, 8.5); x.closePath(); x.fill();
  return pixels(x);
}
const widths = new Map();
function busImage(label, mine) {
  const id = (mine ? 'm:' : 'o:') + label;
  if (map.hasImage(id)) return id;
  const probe = canvas(1, 1);
  probe.font = `700 15px ${FONT}`;
  const w = Math.max(30, Math.ceil(probe.measureText(label).width) + 16), h = 26, x = canvas(w + 8, h + 8);
  widths.set(label, w);
  x.translate(4, 3);
  x.shadowColor = 'rgba(0,0,0,.7)'; x.shadowBlur = 12; x.shadowOffsetY = 4;
  const g = x.createLinearGradient(0, 0, 0, h);
  if (mine) { g.addColorStop(0, '#fff'); g.addColorStop(1, '#dcdce2') } else { g.addColorStop(0, '#4b4b52'); g.addColorStop(.5, '#2f2f34'); g.addColorStop(1, '#26262a') }
  x.fillStyle = g; x.beginPath(); x.roundRect(0, 0, w, h, 9); x.fill();
  x.shadowColor = 'transparent';
  const e = x.createLinearGradient(0, 0, 0, h);
  e.addColorStop(0, mine ? '#fff' : 'rgba(255,255,255,.65)'); e.addColorStop(.5, 'rgba(255,255,255,.12)'); e.addColorStop(1, 'rgba(255,255,255,.3)');
  x.strokeStyle = e; x.lineWidth = 1; x.beginPath(); x.roundRect(.5, .5, w - 1, h - 1, 8.5); x.stroke();
  x.fillStyle = mine ? '#000' : '#fff'; x.font = `700 15px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.direction = 'ltr';
  x.fillText(label, w / 2, h / 2 + 1);
  map.addImage(id, pixels(x), { pixelRatio: 3 });
  return id;
}

// cada ônibus desliza da posição antiga para a nova em vez de pular
const shown = new Map();
let wanted = [];
export function setBuses(list) { wanted = list }
function tick(t) {
  if (ready && !document.hidden) {
    const keep = new Set();
    let moved = wanted.length !== shown.size;
    for (const b of wanted) {
      keep.add(b.id);
      let s = shown.get(b.id);
      if (!s) { s = { lat: b.lat, lon: b.lon, b: b.bearing, o: 0 }; shown.set(b.id, s); moved = true }
      const far = dist([s.lat, s.lon], [b.lat, b.lon]), k = far > 2500 ? 1 : .07;
      const turn = ((b.bearing - s.b + 540) % 360) - 180;
      if (far > .4 || Math.abs(turn) > 1 || s.o < (b.dim ? .5 : 1) - .01 || s.mine !== b.mine) moved = true;
      s.lat += (b.lat - s.lat) * k; s.lon += (b.lon - s.lon) * k; s.b += turn * .15;
      s.o += ((b.dim ? .5 : 1) - s.o) * .15; s.mine = b.mine;
      const img = busImage(b.label, b.mine), a = s.b * Math.PI / 180;
      // a seta encosta na borda da plaquinha em qualquer direção
      const edge = Math.min(widths.get(b.label) / 2 / Math.abs(Math.sin(a) || 1e-6), 13 / Math.abs(Math.cos(a) || 1e-6)) + 5;
      s.f = dot(s, { id: b.id, img, off: [0, -edge], b: s.b, still: !!b.still, mine: !!b.mine, o: s.o, z: b.mine ? 2 : 1 });
    }
    for (const id of shown.keys()) if (!keep.has(id)) { shown.delete(id); moved = true }
    if (moved) map.getSource('onibus').setData(fc([...shown.values()].map(s => s.f)));
    if (Math.floor(t / 60) % 2) map.setPaintProperty('meu-halo', 'circle-radius', 24 + 7 * Math.sin(t / 420));
  }
  setTimeout(() => requestAnimationFrame(tick), 40);
}
requestAnimationFrame(tick);

// ---------- trajeto ----------
export function setRoute({ rides = [], walks = [], stops = [], ends = [] } = {}) {
  whenReady(() => {
    map.getSource('rota').setData(fc(rides.map(r => line(r.pts, { o: r.dim ? .28 : 1 }))));
    map.getSource('pe').setData(fc(walks.map(p => line(p))));
    map.getSource('pontos').setData(fc([...stops.map(s => dot(s, { big: false, sid: s.id || '' })), ...ends.map(s => dot(s, { big: true, sid: s.id || '' }))]));
  });
}
export function setMe(p) { whenReady(() => map.getSource('eu').setData(fc(p ? [dot(p)] : []))) }

// ---------- câmera ----------
export const pad = { top: 90, bottom: 120, left: 36, right: 36 };
const safePad = () => {
  const c = map.getContainer(), p = { ...pad };
  p.bottom = Math.min(p.bottom, c.clientHeight - p.top - 120);
  p.left = Math.min(p.left, c.clientWidth - p.right - 120);
  return p;
};
export function fit(pts, { max = 16, pitch = 0, slow } = {}) {
  if (!map || !pts.length) return;
  const b = new window.maplibregl.LngLatBounds();
  pts.forEach(([a, o]) => b.extend([o, a]));
  map.fitBounds(b, { padding: safePad(), maxZoom: max, pitch, duration: slow ? 1400 : 700, bearing: 0 });
}
export function fly(p, zoom = 14.9, pitch = 0) {
  if (!map) return;
  const q = safePad();
  map.easeTo({ center: [p.lon, p.lat], zoom, pitch, bearing: 0, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], duration: 800 });
}
export function box(near) {
  if (!map) return { s: near.lat - .012, n: near.lat + .012, w: near.lon - .014, e: near.lon + .014 };
  const b = map.getBounds();
  return { s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() };
}
export function tapped(pt) {
  if (!ready) return null;
  const at = (layer, r) => map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: [layer] })[0];
  return { bus: at('onibus', 8)?.properties.id, stop: at('pontos', 12)?.properties.sid };
}

// ---------- nomes em letras latinas ----------
// As placas e a tabela só vêm em hebraico. O mapa traz os dois nomes de cada rua e bairro,
// então aprendemos a tradução dali.
const words = new Map(Object.entries(store.get('words', {})));
const GENERIC = {
  'תחנה מרכזית': 'Rodoviária', 'ת. מרכזית': 'Rodoviária', 'מסוף': 'Terminal', 'ת. מרכזית תל אביב': 'Rodoviária de Tel Aviv', 'ת. מרכזית ירושלים': 'Rodoviária de Jerusalem', 'תל אביב יפו': 'Tel Aviv', 'תל אביב': 'Tel Aviv', 'ירושלים': 'Jerusalem', 'חיפה': 'Haifa',
  'באר שבע': 'Beer Sheva', 'רמת גן': 'Ramat Gan', 'גבעתיים': 'Givatayim', 'חולון': 'Holon', 'בת ים': 'Bat Yam', 'ראשון לציון': 'Rishon LeZion', 'פתח תקווה': 'Petah Tikva',
  'בני ברק': 'Bnei Brak', 'הרצליה': 'Herzliya', 'נתניה': 'Netanya', 'רעננה': "Ra'anana", 'כפר סבא': 'Kfar Saba', 'אשדוד': 'Ashdod', 'אשקלון': 'Ashkelon', 'רחובות': 'Rehovot',
  'מודיעין': 'Modiin', 'לוד': 'Lod', 'רמלה': 'Ramla', 'אילת': 'Eilat', 'טבריה': 'Tiberias', 'עכו': 'Akko', 'נצרת': 'Nazareth', 'קרית אונו': 'Kiryat Ono', 'עירייה': 'Prefeitura', 'רכבת מרכז': 'Estação Savidor',
  'רמת השרון': 'Ramat HaSharon', 'הוד השרון': 'Hod HaSharon', 'קרית גת': 'Kiryat Gat', 'קרית שמונה': 'Kiryat Shmona', 'קרית אתא': 'Kiryat Ata', 'קרית ביאליק': 'Kiryat Bialik', 'קרית מוצקין': 'Kiryat Motzkin', 'קרית ים': 'Kiryat Yam', 'קרית מלאכי': 'Kiryat Malakhi',
  'יבנה': 'Yavne', 'נס ציונה': 'Ness Ziona', 'אור יהודה': 'Or Yehuda', 'יהוד מונוסון': 'Yehud', 'ראש העין': 'Rosh HaAyin', 'שוהם': 'Shoham', 'בית שמש': 'Beit Shemesh', 'מעלה אדומים': "Ma'ale Adumim", 'דימונה': 'Dimona', 'ערד': 'Arad', 'שדרות': 'Sderot', 'נתיבות': 'Netivot', 'אופקים': 'Ofakim',
  'כרמיאל': 'Karmiel', 'נהריה': 'Nahariya', 'עפולה': 'Afula', 'חדרה': 'Hadera', 'צפת': 'Safed', 'זכרון יעקב': 'Zikhron Yaakov', 'בית שאן': "Beit She'an", 'גבעת שמואל': 'Givat Shmuel', 'אריאל': 'Ariel', 'ביתר עילית': 'Beitar Illit', 'אלעד': "El'ad", 'יפו': 'Yafo',
  'דיזנגוף': 'Dizengoff', 'דיזנגוף סנטר': 'Dizengoff Center', 'אלנבי': 'Allenby', 'רוטשילד': 'Rothschild', "המלך ג'ורג'": 'King George', 'אבן גבירול': 'Ibn Gabirol', 'בן יהודה': 'Ben Yehuda', 'הירקון': 'HaYarkon', 'בן גוריון': 'Ben Gurion', 'ארלוזורוב': 'Arlozorov', 'נמיר': 'Namir', 'מנחם בגין': 'Begin', 'בגין': 'Begin',
  'יצחק רבין': 'Rabin', 'קפלן': 'Kaplan', 'השלום': 'HaShalom', 'ההגנה': 'HaHagana', 'לוינסקי': 'Levinski', 'הרצל': 'Herzl', 'ויצמן': 'Weizmann', 'וייצמן': 'Weizmann', "ז'בוטינסקי": 'Jabotinsky', 'ביאליק': 'Bialik', 'סוקולוב': 'Sokolov', 'בן ציון': 'Ben Tsiyon', 'הבימה': 'Habima', 'היכל התרבות': 'Heichal HaTarbut',
  'לונדון מיניסטור': 'London Ministore', 'רדינג': 'Reading', 'כרמלית': 'Carmelit', 'הלוחמים': 'HaLohamim', 'אלוף שדה': 'Aluf Sadeh', 'עתידים': 'Atidim', 'קריית עתידים': 'Kiryat Atidim', 'קרית עתידים': 'Kiryat Atidim', 'מכללת לוינסקי': 'Levinsky College', 'קניון עזריאלי': 'Azrieli', 'עזריאלי': 'Azrieli', 'שדה דב': 'Sde Dov',
  'אוניברסיטת ת"א': 'Universidade de Tel Aviv', 'אוניברסיטת תל אביב': 'Universidade de Tel Aviv', 'אוניברסיטה': 'Universidade', 'ת. רכבת תל אביב סבידור': 'Estação Savidor', 'ת. רכבת תל אביב - סבידור': 'Estação Savidor', 'נתב"ג': 'Aeroporto Ben Gurion', 'בי"ח שיב"א': 'Hospital Sheba', 'שער מזרחי שיבא': 'Hospital Sheba', 'בי"ח איכילוב': 'Hospital Ichilov', 'בי"ח בילינסון': 'Hospital Beilinson', 'בית רבקה': 'Beit Rivka',
  'בלפור': 'Balfour', 'נורדאו': 'Nordau', 'שיינקין': 'Sheinkin', 'נחמני': 'Nahmani', 'גורדון': 'Gordon', 'פרישמן': 'Frishman', 'יהודה המכבי': 'Yehuda HaMaccabi', 'בזל': 'Basel', 'כיכר המדינה': 'Kikar HaMedina', 'קיבוץ גלויות': 'Kibbutz Galuyot', 'הרכבת': 'HaRakevet', 'תרס"ט': 'Tarsat',
  'מסילת ישרים': 'Mesilat Yesharim', 'הנביאים': "HaNevi'im", 'אגריפס': 'Agripas', 'עמק רפאים': 'Emek Refaim', 'חברון': 'Hebron', 'בר אילן': 'Bar Ilan', 'גולדה מאיר': 'Golda Meir', 'ההסתדרות': 'HaHistadrut', 'העצמאות': 'HaAtzmaut', 'רוקח': 'Rokach', 'איינשטיין': 'Einstein', 'החשמונאים': 'HaHashmonaim',
  'יהודה הלוי': 'Yehuda HaLevi', 'לה גוארדיה': 'La Guardia', 'יגאל אלון': 'Yigal Alon', 'שלבים': 'Shlavim', 'שלמה': 'Shlomo', 'קרליבך': 'Carlebach', 'נחלת בנימין': 'Nahalat Binyamin', 'הכרמל': 'HaCarmel', 'מונטיפיורי': 'Montefiore', 'פינסקר': 'Pinsker', 'בוגרשוב': 'Bograshov', 'טרומפלדור': 'Trumpeldor', 'פנקס': 'Pinkas',
  'משה שרת': 'Moshe Sharett', 'אחד העם': 'Ahad HaAm', 'שאול המלך': 'Shaul HaMelech', 'דוד המלך': 'King David', 'שלמה המלך': 'Shlomo HaMelech', 'ההגנה/החרש': 'HaHagana', 'החרש': 'HaHarash', 'ישראל גורי': 'Israel Guri', 'קריית שלום': 'Kiryat Shalom', 'בן צבי': 'Ben Zvi', 'על פרשת דרכים': 'Al Parashat Drachim', 'הטייסים': 'HaTayasim', 'אזור תעשייה': 'zona industrial', 'קדמה': 'Kedma',
  'יפו/כיכר השעון': 'Torre do Relógio', 'הכותל המערבי': 'Muro das Lamentações', 'הר הרצל': 'Monte Herzl', 'יד ושם': 'Yad Vashem', 'מחנה יהודה': 'Mahane Yehuda', 'ממילא': 'Mamilla', 'בנייני האומה': "Binyanei HaUma", 'הדסה עין כרם': 'Hadassah Ein Kerem', 'בבלי': 'Bavli', 'תלפיות': 'Talpiot', 'גילה': 'Gilo', 'רמות': 'Ramot', 'פסגת זאב': "Pisgat Ze'ev",
};
const clean = s => String(s).replace(/''|״/g, '"').replace(/׳/g, "'").replace(/[–־-]/g, ' ').replace(/ת\.(?=\S)/, 'ת. ').replace(/\s+/g, ' ').replace(/^(רחוב|רח'|דרך|שדרות|שד'|שד\.)\s+/, '').trim();
const fixed = new Map(Object.entries(GENERIC).map(([k, v]) => [clean(k), v]));
const find = k => fixed.get(k) || words.get(k);
let lastLearn = 0;
function learnNames() {
  if (!map || map.getZoom() < 11.5 || Date.now() - lastLearn < 4000) return;
  lastLearn = Date.now();
  let n = 0;
  for (const sourceLayer of ['transportation_name', 'place', 'poi']) {
    let list = [];
    try { list = map.querySourceFeatures('openmaptiles', { sourceLayer }) } catch { return }
    for (const { properties: p } of list) {
      const en = p['name:en'] || p['name:latin'], he = p.name;
      if (!he || !en || !/[\u0590-\u05ff]/.test(he) || /[\u0590-\u05ff]/.test(en)) continue;
      const k = clean(he);
      if (!words.has(k)) { words.set(k, en.replace(/\s+(Street|St\.?)$/i, '').replace(/\bBoulevard\b/i, 'Blvd')); n++ }
    }
  }
  if (n) { store.set('words', Object.fromEntries([...words].slice(-3500))); document.dispatchEvent(new Event('kav:names')) }
}
const one = s => {
  const k = clean(s);
  if (!k) return '';
  if (!/[\u0590-\u05ff]/.test(k)) return k;
  if (find(k)) return find(k);
  const m = /^(מסוף|ת\. מרכזית|תחנה מרכזית|קניון|צומת|ת\. רכבת|כיכר|ככר)\s+(.+)$/.exec(k), rest = m && find(clean(m[2]));
  return rest ? ({ 'מסוף': 'Terminal', 'קניון': 'Shopping', 'צומת': 'Cruzamento', 'ת. רכבת': 'Estação', 'כיכר': 'Praça', 'ככר': 'Praça' }[m[1]] || 'Rodoviária') + ' ' + rest : null;
};
// só devolve se todas as partes tiverem tradução: meio nome confunde mais do que ajuda
export function latin(name, sep = /[\/]/) {
  const parts = String(name || '').split(sep).map(s => s.trim()).filter(Boolean).map(one);
  return parts.length && parts.every(Boolean) ? [...new Set(parts)].join(' / ') : null;
}
