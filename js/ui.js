// Peças da interface: atualização sem piscar, painel que arrasta, avisos e vidro.
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const icon = (n, c = '') => `<svg class="i ${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
export const wide = () => matchMedia('(min-width:900px)').matches;
export const buzz = n => { try { navigator.vibrate?.(n) } catch {} };

// Troca só o que mudou: mantém rolagem, detalhes abertos e animações em andamento
export function paint(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  morph(el, t.content);
}
function morph(a, b) {
  const old = [...a.childNodes], now = [...b.childNodes];
  now.forEach((n, i) => {
    const o = old[i];
    if (!o) return a.append(n);
    if (o.nodeName !== n.nodeName || (n.nodeType === 1 && o.dataset?.k !== n.dataset?.k)) return o.replaceWith(n);
    if (n.nodeType !== 1) { if (o.data !== n.data) o.data = n.data; return }
    for (const x of [...o.attributes]) if (!n.hasAttribute(x.name) && !(x.name === 'open')) o.removeAttribute(x.name);
    for (const x of n.attributes) if (o.getAttribute(x.name) !== x.value) o.setAttribute(x.name, x.value);
    morph(o, n);
  });
  old.slice(now.length).forEach(n => n.remove());
}

// ---------- painel ----------
const el = $('sheet'), head = $('head'), body = $('body'), inner = $('inner'), side = $('side');
let full = 0, stops = [0], at = 0, cur = 0, conf = ['fit'], moved = () => {};
const safe = () => $('safe').offsetHeight;
export const onSheet = f => moved = f;
export const sheetHeight = () => wide() ? 0 : Math.min(cur, full);

function measure() {
  if (wide()) { el.style.transform = el.style.height = ''; side.style.transform = ''; return }
  full = innerHeight - $('safetop').offsetHeight - 10;
  el.style.height = full + 'px';
  const fit = head.offsetTop + head.offsetHeight + inner.offsetHeight + 6;
  const list = conf.map(c => c === 'fit' ? Math.min(fit, full * .82) : c === 'full' ? full : c === 'head' ? head.offsetTop + head.offsetHeight + safe() + 8 : Math.min(innerHeight * c, Math.max(fit, 220)));
  stops = [...new Set(list.map(Math.round))].sort((a, b) => a - b);
}
function apply(h, now) {
  cur = h;
  el.classList.toggle('still', !!now); side.classList.toggle('still', !!now);
  el.style.transform = `translate3d(0,${full - h}px,0)`;
  side.style.transform = `translate3d(0,${-Math.min(h, full * .72)}px,0)`;
  side.classList.toggle('gone', h > full * .74);
  body.classList.toggle('scrolls', h >= full - 2 || stops.length === 1);
}
export function snap(i, now) {
  if (wide()) return;
  at = Math.max(0, Math.min(stops.length - 1, i));
  apply(stops[at], now);
  moved();
}
// `list` vai do menor para o maior: 'head', 'fit', 'full' ou fração da tela
export function setSheet(list, start = 0, now) {
  conf = list; body.scrollTop = 0; measure(); snap(start, now);
}
export function refit() { const i = at; measure(); if (!wide() && !drag?.on) { if (stops[Math.min(i, stops.length - 1)] !== cur) snap(i) } }
new ResizeObserver(() => refit()).observe(inner);
new ResizeObserver(() => refit()).observe(head);
addEventListener('resize', () => { measure(); snap(at, true) });

let drag = null;
el.addEventListener('touchstart', e => {
  if (wide() || e.touches.length > 1) return;
  const t = e.touches[0];
  drag = { y: t.clientY, x: t.clientX, h: cur, last: t.clientY, time: e.timeStamp, v: 0, on: false, off: !!e.target.closest('.slide'), head: !body.contains(e.target) };
}, { passive: true });
el.addEventListener('touchmove', e => {
  if (!drag || drag.off) return;
  const t = e.touches[0], dy = t.clientY - drag.y, dx = t.clientX - drag.x;
  if (!drag.on) {
    if (Math.hypot(dx, dy) < 7) return;
    const scrolls = body.classList.contains('scrolls') && !drag.head && !(dy > 0 && body.scrollTop <= 0);
    if (Math.abs(dx) > Math.abs(dy) || scrolls || stops.length < 2) { drag.off = true; return }
    drag.on = true; drag.y = t.clientY;
  }
  if (e.cancelable) e.preventDefault();
  const dt = Math.max(1, e.timeStamp - drag.time);
  drag.v = .6 * drag.v + .4 * (drag.last - t.clientY) / dt; drag.last = t.clientY; drag.time = e.timeStamp;
  let h = drag.h - (t.clientY - drag.y);
  const top = stops.at(-1), low = stops[0];
  if (h > top) h = top + (h - top) * .15;
  if (h < low) h = low - (low - h) * .3;
  apply(h, true);
}, { passive: false });
const drop = () => {
  if (drag?.on) {
    const goal = cur + drag.v * 220;
    let best = 0;
    stops.forEach((s, i) => { if (Math.abs(s - goal) < Math.abs(stops[best] - goal)) best = i });
    drag = null; snap(best);
  }
  drag = null;
};
el.addEventListener('touchend', drop);
el.addEventListener('touchcancel', drop);
$('grab').onclick = () => snap(at >= stops.length - 1 ? 0 : at + 1);
el.addEventListener('wheel', e => { if (!wide() && e.deltaY > 0 && at < stops.length - 1) snap(at + 1) }, { passive: true });

// ---------- avisos ----------
let hide;
export function toast(text, name = 'triangle-alert') {
  paint($('toast'), icon(name) + `<span>${esc(text)}</span>`);
  $('toast').classList.add('on');
  clearTimeout(hide); hide = setTimeout(() => $('toast').classList.remove('on'), 4200);
}

// ---------- refração ----------
// O Chrome aceita filtro SVG no fundo, então dá para curvar o mapa nas bordas do vidro.
// No Safari fica o desfoque do CSS.
const canBend = !!navigator.userAgentData?.brands?.some(b => b.brand === 'Chromium');
const made = new Map();
export function bend(node) {
  if (!canBend) return;
  const w = node.offsetWidth, h = node.offsetHeight;
  if (!w || !h) return;
  const r = Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0, h / 2, w / 2), key = [w, h, Math.round(r)].join('x');
  if (!made.has(key)) {
    const c = document.createElement('canvas'), edge = Math.min(18, h / 2.6);
    c.width = w; c.height = h;
    const x = c.getContext('2d'), img = x.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const px = i + .5 - w / 2, py = j + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; // distância até a borda
      let nx = 0, ny = 0;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = qx / l; ny = qy / l } else if (qx > qy) nx = 1; else ny = 1;
      const k = Math.max(0, 1 + out / edge) ** 2, o = (j * w + i) * 4;
      img.data[o] = 128 - nx * Math.sign(px) * k * 127; img.data[o + 1] = 128 - ny * Math.sign(py) * k * 127; img.data[o + 2] = 128; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const id = 'lente' + made.size;
    $('lentes').insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceGraphic" stdDeviation="5" result="b"/><feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" result="m"/><feDisplacementMap in="b" in2="m" scale="46" xChannelSelector="R" yChannelSelector="G"/></filter>`);
    made.set(key, id);
  }
  node.style.backdropFilter = `url(#${made.get(key)}) saturate(1.7) brightness(1.1)`;
}
