export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function hue(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
const genBg = (film) => {
  const h = hue(film.id + film.title);
  return `linear-gradient(160deg, hsl(${h} 45% 28%), hsl(${(h + 40) % 360} 35% 12%))`;
};

/** Site name for the header. */
export function brandHTML(name) {
  return esc(name);
}

/** Landscape (16:9) image: backdrop, then the Mux frame, then the poster, then a generated one. */
export function thumbHTML(film) {
  const src = film.backdrop || film.thumbnail || film.poster;
  if (src) return `<div class="thumb"><img src="${esc(src)}" alt="" loading="lazy"></div>`;
  return `<div class="thumb gen" style="--g:${genBg(film)}"><span>${esc(film.title)}</span></div>`;
}

/** Portrait (2:3) poster for the film page. */
export function posterHTML(film) {
  if (film.poster) return `<div class="poster"><img src="${esc(film.poster)}" alt="" loading="lazy"></div>`;
  return `<div class="poster gen" style="--g:${genBg(film)}"><span>${esc(film.title)}</span></div>`;
}

export function metaLine(film) {
  return [film.year, film.runtime && `${film.runtime} min`, film.rating, film.genres?.[0]].filter(Boolean).map(esc);
}
