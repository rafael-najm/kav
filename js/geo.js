const R = 6371000, rad = Math.PI / 180;

export function dist(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * R;
}
export function bearing(a, b) {
  const x = (b[1] - a[1]) * Math.cos(a[0] * rad), y = b[0] - a[0];
  return (Math.atan2(x, y) / rad + 360) % 360;
}

// polyline do Google, com a precisão que a API informar
export function decode(str, precision) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let r = 0, s = 0, b;
    do { b = str.charCodeAt(i++) - 63; r += (b & 31) * 2 ** s; s += 5 } while (b >= 32);
    return r % 2 ? -(r + 1) / 2 : r / 2;
  };
  while (i < str.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]) }
  return out;
}

export function path(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum };
}

// ponto -> metros ao longo do trajeto. `cost` desempata quando a linha passa duas vezes no mesmo lugar
export function project(line, q, cost = () => 0, min = 0) {
  let best = { along: min, off: Infinity, score: Infinity };
  const k = Math.cos(q[0] * rad), { pts, cum } = line;
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < min) continue;
    const a = pts[i - 1], b = pts[i];
    const bx = (b[1] - a[1]) * k, by = b[0] - a[0], px = (q[1] - a[1]) * k, py = q[0] - a[0], L = bx * bx + by * by;
    const t = L ? Math.max(0, Math.min(1, (px * bx + py * by) / L)) : 0;
    const off = Math.hypot(px - t * bx, py - t * by) * rad * R, along = cum[i - 1] + t * (cum[i] - cum[i - 1]);
    if (along < min) continue;
    const score = off + cost(along);
    if (score < best.score) best = { along, off, score };
  }
  return best;
}

export function pointAt(line, along) {
  const { pts, cum } = line;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < along) i++;
  const a = pts[i - 1], b = pts[i] || a, w = (cum[i] || 0) - cum[i - 1], t = w ? Math.max(0, Math.min(1, (along - cum[i - 1]) / w)) : 0;
  return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, bearing: bearing(a, b) };
}

// pedaço do trajeto entre duas distâncias
export function slice(line, from, to) {
  const s = pointAt(line, from), e = pointAt(line, to);
  return [[s.lat, s.lon], ...line.pts.filter((_, i) => line.cum[i] > from && line.cum[i] < to), [e.lat, e.lon]];
}
