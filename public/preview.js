// Silent previews: the featured film plays at the top of the page and on hover,
// and cards grow into a small player with actions when the cursor rests on them.
import { esc, thumbHTML } from './shared.js';

// ---------- shared bits ----------
export const icons = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  like: '<svg viewBox="0 0 24 24"><path d="M7 10.5V20H4.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1zM7 10.5l3.6-6.3a1.9 1.9 0 0 1 3.5 1.3l-.7 3.9h5a2 2 0 0 1 2 2.3l-1.2 6.6a2 2 0 0 1-2 1.7H7" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/></svg>',
  liked: '<svg viewBox="0 0 24 24"><path d="M7 10.5V20H4.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1zM7 10.5l3.6-6.3a1.9 1.9 0 0 1 3.5 1.3l-.7 3.9h5a2 2 0 0 1 2 2.3l-1.2 6.6a2 2 0 0 1-2 1.7H7z" fill="currentColor"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M6.5 9.5l5.5 5.5 5.5-5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  soundOn: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/></svg>',
};

/** Point a <video> at a file or a Mux HLS stream. Returns a cleanup function. */
export function attachSource(video, url, { preview = false } = {}) {
  let hls;
  if (/\.m3u8($|\?)/.test(url) && !video.canPlayType('application/vnd.apple.mpegurl')) {
    import('https://cdn.jsdelivr.net/npm/hls.js@1/+esm')
      .then(({ default: Hls }) => {
        if (!Hls.isSupported()) return (video.src = url);
        // Previews start at the lowest quality so they appear fast.
        hls = new Hls(preview ? { startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 10 } : {});
        hls.loadSource(url);
        hls.attachMedia(video);
      })
      .catch(() => (video.src = url));
  } else {
    video.src = url;
  }
  return () => {
    hls?.destroy();
    video.removeAttribute('src');
    video.load();
  };
}

const prefs = {
  get muted() { return localStorage.getItem('previewSound') !== 'on'; },
  set muted(v) { localStorage.setItem('previewSound', v ? 'off' : 'on'); },
};
const soundIcon = () => (prefs.muted ? icons.soundOff : icons.soundOn);
const soundLabel = () => (prefs.muted ? 'Turn sound on' : 'Turn sound off');
export const soundButton = (cls = '') =>
  `<button class="icon-btn ${cls}" data-sound type="button" aria-label="${soundLabel()}">${soundIcon()}</button>`;

/** What a preview plays: the trailer if there is one, otherwise the film itself. */
const previewSource = (film) => film.trailer || film.video;

/** A film used as its own preview skips its opening titles; a trailer starts at the beginning. */
function seekIn(video, film) {
  if (film.trailer) return;
  video.addEventListener('loadedmetadata', () => {
    if (video.duration > 30) video.currentTime = Math.min(video.duration * 0.12, 180);
  }, { once: true });
}

/** Play muted if the browser refuses sound before the visitor has clicked anything. */
function playPreview(video) {
  video.muted = prefs.muted;
  return video.play().catch(() => {
    if (video.muted) return Promise.reject();
    video.muted = true;
    return video.play();
  });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sound]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  prefs.muted = !prefs.muted;
  document.querySelectorAll('video.preview').forEach((v) => (v.muted = prefs.muted));
  document.querySelectorAll('[data-sound]').forEach((x) => {
    x.innerHTML = soundIcon();
    x.setAttribute('aria-label', soundLabel());
  });
});

export const fmtRuntime = (min) => (!min ? '' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`);

// ---------- featured film ----------
let hero = null;

export function startHeroPreview(section, film) {
  hero?.destroy();
  const video = section.querySelector('video.preview');
  let detach = null, hovering = false, suspended = false, playing = false;

  const update = () => {
    const want = !document.hidden && !suspended && (hovering || window.scrollY < 80);
    if (want && !playing) {
      playing = true;
      if (!detach) {
        seekIn(video, film);
        detach = attachSource(video, previewSource(film), { preview: true });
      }
      playPreview(video).then(() => section.classList.add('playing')).catch(() => (playing = false));
    } else if (!want && playing) {
      playing = false;
      video.pause();
      section.classList.remove('playing');
    }
  };
  const enter = () => ((hovering = true), update());
  const leave = () => ((hovering = false), update());
  section.addEventListener('mouseenter', enter);
  section.addEventListener('mouseleave', leave);
  window.addEventListener('scroll', update, { passive: true });
  document.addEventListener('visibilitychange', update);
  update();

  hero = {
    suspend(v) { suspended = v; update(); },
    destroy() {
      window.removeEventListener('scroll', update);
      document.removeEventListener('visibilitychange', update);
      video.pause();
      detach?.();
      hero = null;
    },
  };
}
export const stopHeroPreview = () => hero?.destroy();

// ---------- cards that grow on hover ----------
const canHover = matchMedia('(hover: hover) and (pointer: fine)');
let pop = null, popTimer = null, popDetach = null, helpers = null;

/** helpers: { getFilm(id), inList(id), liked(id) } */
export function initCardPreviews(h) {
  helpers = h;
  document.addEventListener('mouseover', (e) => {
    if (!canHover.matches) return;
    const card = e.target.closest('.card[data-id]');
    if (!card || card.contains(e.relatedTarget)) return;
    clearTimeout(popTimer);
    popTimer = setTimeout(() => openPop(card), 450);
  });
  document.addEventListener('mouseout', (e) => {
    const card = e.target.closest('.card[data-id]');
    if (!card || card.contains(e.relatedTarget) || pop?.contains(e.relatedTarget)) return;
    clearTimeout(popTimer);
    if (pop && pop.dataset.for === card.dataset.id) closePop();
  });
  window.addEventListener('scroll', () => closePop(), { passive: true });
  window.addEventListener('hashchange', () => closePop());
  window.addEventListener('resize', () => closePop());
}

function openPop(card) {
  const film = helpers.getFilm(card.dataset.id);
  if (!film) return;
  closePop(true);
  const r = card.querySelector('.thumb').getBoundingClientRect();
  if (r.width === 0) return;
  const margin = 16;
  const width = Math.min(r.width * 1.5, innerWidth - margin * 2);
  const mediaH = (width * 9) / 16;
  const left = Math.max(margin, Math.min(r.left + r.width / 2 - width / 2, innerWidth - margin - width)) + scrollX;
  const top = Math.max(scrollY + 72, r.top + scrollY + r.height / 2 - mediaH / 2);

  const inList = helpers.inList(film.id);
  const liked = helpers.liked(film.id);
  pop = document.createElement('div');
  pop.className = 'card-pop';
  pop.dataset.for = film.id;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', film.title);
  pop.style.cssText = `left:${left}px;top:${top}px;width:${width}px;transform-origin:${r.left + scrollX + r.width / 2 - left}px ${r.top + scrollY + r.height / 2 - top}px;--from:${r.width / width}`;
  pop.style.setProperty("--media-h", `${mediaH - 52}px`); // sound button sits at the bottom-right of the video
  pop.innerHTML = `
    <a class="pop-media" href="#/film/${film.id}" aria-label="Open ${esc(film.title)}">
      ${thumbHTML(film)}
      <video class="preview" playsinline loop></video>
      <span class="pop-title">${esc(film.title)}</span>
    </a>
    ${soundButton('pop-sound')}
    <div class="pop-body">
      <div class="pop-actions">
        <a class="icon-btn fill" href="#/film/${film.id}?play=1" aria-label="Play ${esc(film.title)}">${icons.play}</a>
        <button class="icon-btn" type="button" data-mylist="${film.id}" data-style="icon" aria-pressed="${inList}" aria-label="${inList ? 'Remove from My List' : 'Add to My List'}">${inList ? icons.check : icons.plus}</button>
        <button class="icon-btn" type="button" data-like="${film.id}" aria-pressed="${liked}" aria-label="${liked ? 'Unlike' : 'Like'}">${liked ? icons.liked : icons.like}</button>
        <a class="icon-btn push" href="#/film/${film.id}" aria-label="More about ${esc(film.title)}">${icons.more}</a>
      </div>
      <div class="pop-meta">
        <span>Film</span>
        ${film.rating ? `<span class="badge">${esc(film.rating)}</span>` : ''}
        ${film.runtime ? `<span>${fmtRuntime(film.runtime)}</span>` : ''}
        ${film.year ? `<span>${esc(film.year)}</span>` : ''}
        ${film.quality ? `<span class="badge">${/2160|4k/i.test(film.quality) ? '4K' : 'HD'}</span>` : ''}
      </div>
      ${film.genres?.length ? `<div class="pop-genres">${film.genres.map(esc).join('<i>·</i>')}</div>` : ''}
    </div>`;
  document.body.appendChild(pop);
  pop.addEventListener('mouseleave', (e) => {
    if (!card.contains(e.relatedTarget)) closePop();
  });
  requestAnimationFrame(() => pop?.classList.add('open'));

  hero?.suspend(true);
  const video = pop.querySelector('video');
  seekIn(video, film);
  popDetach = attachSource(video, previewSource(film), { preview: true });
  playPreview(video).then(() => pop?.classList.add('playing')).catch(() => {});
}

function closePop(instant) {
  clearTimeout(popTimer);
  if (!pop) return;
  const el = pop;
  pop = null;
  el.querySelector('video')?.pause();
  popDetach?.();
  popDetach = null;
  hero?.suspend(false);
  if (instant) return el.remove();
  el.classList.remove('open');
  setTimeout(() => el.remove(), 200);
}
