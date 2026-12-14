import { esc, posterHTML, thumbHTML, metaLine, brandHTML } from './shared.js';
import { icons, attachSource, soundButton, startHeroPreview, stopHeroPreview, initCardPreviews } from './preview.js';

const view = document.getElementById('view');
let config = {};
let films = [];

// ---------- My List (kept in this browser) ----------
const myList = {
  get: () => JSON.parse(localStorage.getItem('mylist') || '[]'),
  has: (id) => myList.get().includes(id),
  toggle(id) {
    const list = myList.get();
    const next = list.includes(id) ? list.filter((x) => x !== id) : [id, ...list];
    localStorage.setItem('mylist', JSON.stringify(next));
    return next.includes(id);
  },
};

const likes = {
  get: () => JSON.parse(localStorage.getItem('liked') || '[]'),
  has: (id) => likes.get().includes(id),
  toggle(id) {
    const list = likes.get();
    const on = !list.includes(id);
    localStorage.setItem('liked', JSON.stringify(on ? [id, ...list] : list.filter((x) => x !== id)));
    fetch(`/api/films/${id}/like`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ liked: on }) }).catch(() => {});
    return on;
  },
};

// ---------- pieces ----------
const card = (f) => `
  <a class="card" href="#/film/${f.id}" data-id="${f.id}">
    ${thumbHTML(f)}
    <div class="t">${esc(f.title)}</div>
    <div class="s">${metaLine(f).slice(0, 2).join(' · ')}</div>
  </a>`;

const row = (title, list, ranked = false) =>
  list.length
    ? `<section class="section"><h2>${esc(title)}</h2><div class="row">${list
        .map((f, i) => (ranked ? `<div class="rank"><b>${i + 1}</b>${card(f)}</div>` : card(f)))
        .join('')}</div></section>`
    : '';

const grid = (title, list, emptyMsg) => `
  <section class="section"><h2>${esc(title)}</h2>
    ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : `<p class="s" style="color:var(--ink-2)">${esc(emptyMsg)}</p>`}
  </section>`;

function adSlot() {
  if (!config.adsenseClient || !config.adsenseSlot) return `<div class="ad-slot placeholder">Ad slot · 728 × 90</div>`;
  return `<div class="ad-slot"><ins class="adsbygoogle" style="display:block;width:100%" data-ad-client="${esc(config.adsenseClient)}" data-ad-slot="${esc(config.adsenseSlot)}" data-ad-format="auto" data-full-width-responsive="true"></ins></div>`;
}
function fillAdSlots() {
  if (!config.adsenseClient) return;
  document.querySelectorAll('ins.adsbygoogle:not([data-adsbygoogle-status])').forEach(() => {
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
  });
}

function myListButton(id) {
  return `<button class="btn" data-mylist="${id}">${myList.has(id) ? '✓ In My List' : '+ My List'}</button>`;
}
function likeButton(id) {
  const on = likes.has(id);
  return `<button class="btn" data-like="${id}" aria-pressed="${on}">${on ? icons.liked : icons.like}<span>${on ? 'Liked' : 'Like'}</span></button>`;
}
// These buttons appear on pages and in the hover cards, so listen on the whole document.
document.addEventListener('click', (e) => {
  const list = e.target.closest('[data-mylist]');
  const like = e.target.closest('[data-like]');
  if (list) {
    e.preventDefault();
    const on = myList.toggle(list.dataset.mylist);
    document.querySelectorAll(`[data-mylist="${list.dataset.mylist}"]`).forEach((b) => {
      b.setAttribute('aria-pressed', on);
      if (b.dataset.style === 'icon') {
        b.innerHTML = on ? icons.check : icons.plus;
        b.setAttribute('aria-label', on ? 'Remove from My List' : 'Add to My List');
      } else b.textContent = on ? '✓ In My List' : '+ My List';
    });
  } else if (like) {
    e.preventDefault();
    const on = likes.toggle(like.dataset.like);
    document.querySelectorAll(`[data-like="${like.dataset.like}"]`).forEach((b) => {
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', on ? 'Unlike' : 'Like');
      b.innerHTML = b.classList.contains('icon-btn') ? (on ? icons.liked : icons.like) : `${on ? icons.liked : icons.like}<span>${on ? 'Liked' : 'Like'}</span>`;
    });
  }
});

// ---------- Top 10 and the featured film ----------
// Ranked by views, then likes, then newest.
const topTen = () =>
  [...films]
    .sort((a, b) => (b.views || 0) - (a.views || 0) || (b.likes || 0) - (a.likes || 0) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 10);
// Picked at random once per page load, so every refresh features a different Top 10 film.
let featuredId = null;
function featuredFilm(top) {
  if (!top.some((f) => f.id === featuredId)) {
    const last = sessionStorage.getItem('lastFeatured');
    const choices = top.length > 1 ? top.filter((f) => f.id !== last) : top; // never the same one twice in a row
    featuredId = choices[Math.floor(Math.random() * choices.length)].id;
    sessionStorage.setItem('lastFeatured', featuredId);
  }
  return top.find((f) => f.id === featuredId);
}

// ---------- pages ----------
function home() {
  if (!films.length) {
    view.innerHTML = `<div class="empty"><h1>Nothing showing yet</h1><p>Upload your first film from the <a href="/admin" style="color:var(--accent)">admin page</a>.</p></div>`;
    return;
  }
  const popular = topTen();
  const hero = featuredFilm(popular);
  const rank = popular.indexOf(hero) + 1;
  const genres = [...new Set(films.flatMap((f) => f.genres || []))];
  const bg = hero.backdrop || hero.thumbnail || hero.poster;
  view.innerHTML = `
    <section class="hero">
      <video class="preview hero-video" playsinline loop preload="none" aria-hidden="true"></video>
      <div class="hero-bg" style="${bg ? `background-image:url('${esc(bg)}')` : `background:${'radial-gradient(circle at 70% 30%, #3a2a14, var(--bg) 70%)'}`}"></div>
      <div class="hero-body">
        <div class="kicker">#${rank} in the Top 10 today${hero.genres?.[0] ? ' · ' + esc(hero.genres[0]) : ''}${hero.year ? ' · ' + esc(hero.year) : ''}</div>
        <h1>${esc(hero.title)}</h1>
        <div class="meta">${metaLine(hero).join('<span>·</span>')}</div>
        <p>${esc(hero.description).slice(0, 260)}</p>
        <div class="actions">
          <a class="btn primary" href="#/film/${hero.id}?play=1">▶ Play</a>
          ${myListButton(hero.id)}
        </div>
      </div>
      ${soundButton('hero-sound')}
    </section>
    ${row('New arrivals', films.slice(0, 20))}
    ${adSlot()}
    ${films.length >= 3 ? row('Top 10 right now', popular, true) : ''}
    ${genres.map((g) => row(g, films.filter((f) => f.genres?.includes(g)))).join('')}
  `;
  fillAdSlots();
  startHeroPreview(view.querySelector('.hero'), hero);
}

function browse(genre) {
  const genres = [...new Set(films.flatMap((f) => f.genres || []))];
  const list = genre ? films.filter((f) => f.genres?.includes(genre)) : films;
  view.innerHTML = `
    <section class="section"><div class="tags">
      <a href="#/browse" ${!genre ? 'style="color:var(--ink);border-color:var(--accent)"' : ''}>All</a>
      ${genres.map((g) => `<a href="#/browse/${encodeURIComponent(g)}" ${g === genre ? 'style="color:var(--ink);border-color:var(--accent)"' : ''}>${esc(g)}</a>`).join('')}
    </div></section>
    ${grid(genre || 'All films', list, 'No films here yet.')}
    ${adSlot()}`;
  fillAdSlots();
}

function search(q) {
  const needle = q.toLowerCase();
  const list = films.filter((f) =>
    [f.title, f.description, ...(f.genres || [])].some((s) => String(s || '').toLowerCase().includes(needle)),
  );
  view.innerHTML = grid(`Results for “${q}”`, list, 'No films match that search.');
}

function mylist() {
  const ids = myList.get();
  view.innerHTML = grid('My List', ids.map((id) => films.find((f) => f.id === id)).filter(Boolean), 'Films you save will show up here.');
}

function filmPage(id, autoplay) {
  const f = films.find((x) => x.id === id);
  if (!f) {
    view.innerHTML = `<div class="empty"><h1>Film not found</h1><p><a href="#/" style="color:var(--accent)">Back home</a></p></div>`;
    return;
  }
  const more = films.filter((x) => x.id !== f.id && x.genres?.some((g) => f.genres?.includes(g)));
  view.innerHTML = `
    <div class="film">
      <div class="player" id="player">
        <video id="video" playsinline preload="metadata"></video>
        <div class="ad-layer" id="adLayer"></div>
        <span class="ad-badge">Ad</span>
        <div class="gate" id="gate" style="${f.backdrop || f.thumbnail || f.poster ? `background-image:url('${esc(f.backdrop || f.thumbnail || f.poster)}')` : ''}">
          <div class="play" role="button" aria-label="Play ${esc(f.title)}"></div>
          <small>A short ad plays before the film</small>
        </div>
      </div>
      <div class="film-info">
        ${posterHTML(f)}
        <div>
          <h1>${esc(f.title)}</h1>
          <div class="meta">${metaLine(f).join('<span>·</span>')}</div>
          <div class="tags">${(f.genres || []).map((g) => `<a href="#/browse/${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</div>
          <p>${esc(f.description)}</p>
          <div class="actions">${myListButton(f.id)}${likeButton(f.id)}</div>
        </div>
      </div>
    </div>
    ${adSlot()}
    ${row('More like this', more.slice(0, 20))}`;
  fillAdSlots();
  setupPlayer(f, autoplay);
}

// ---------- player with pre-roll ad (Google IMA SDK) ----------
let activePlayer = null;

function setupPlayer(film, autoplay) {
  activePlayer?.destroy();
  const wrap = document.getElementById('player');
  const video = document.getElementById('video');
  const gate = document.getElementById('gate');
  const adLayer = document.getElementById('adLayer');
  let adsManager, adsLoader, started = false, counted = false;

  const detach = attachSource(video, film.video); // Mux streams are HLS; handled there

  const playFilm = () => {
    wrap.classList.remove('ad-playing');
    video.controls = true;
    video.play().catch(() => {});
  };
  const onResize = () => adsManager?.resize(wrap.clientWidth, wrap.clientHeight, google.ima.ViewMode.NORMAL);

  video.addEventListener('play', () => {
    if (counted) return;
    counted = true;
    fetch(`/api/films/${film.id}/view`, { method: 'POST' }).catch(() => {});
  });

  function start() {
    if (started) return;
    started = true;
    gate.remove();
    const ima = window.google?.ima;
    if (!ima || !config.adTagUrl) return playFilm(); // ad blocker or no ad tag: play the film

    const display = new ima.AdDisplayContainer(adLayer, video);
    display.initialize(); // must run inside the user's click
    adsLoader = new ima.AdsLoader(display);
    adsLoader.addEventListener(ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, (e) => {
      adsManager = e.getAdsManager(video);
      adsManager.addEventListener(ima.AdEvent.Type.CONTENT_PAUSE_REQUESTED, () => {
        video.pause();
        video.controls = false;
        wrap.classList.add('ad-playing');
      });
      adsManager.addEventListener(ima.AdEvent.Type.CONTENT_RESUME_REQUESTED, playFilm);
      adsManager.addEventListener(ima.AdEvent.Type.ALL_ADS_COMPLETED, () => wrap.classList.remove('ad-playing'));
      adsManager.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, () => { adsManager?.destroy(); playFilm(); });
      try {
        adsManager.init(wrap.clientWidth, wrap.clientHeight, ima.ViewMode.NORMAL);
        adsManager.start();
      } catch {
        playFilm();
      }
    });
    adsLoader.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, playFilm);
    video.addEventListener('ended', () => adsLoader.contentComplete());

    const req = new ima.AdsRequest();
    req.adTagUrl = config.adTagUrl + Date.now(); // fresh correlator
    req.linearAdSlotWidth = wrap.clientWidth;
    req.linearAdSlotHeight = wrap.clientHeight;
    adsLoader.requestAds(req);
  }

  gate.addEventListener('click', start);
  window.addEventListener('resize', onResize);
  activePlayer = {
    destroy() {
      window.removeEventListener('resize', onResize);
      adsManager?.destroy();
      adsLoader?.destroy();
      video.pause();
      detach();
    },
  };
  // Arriving from a Play button: start straight away (the click that brought us here allows it).
  if (autoplay) start();
}

// ---------- router ----------
async function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const parts = (path || '/').split('/').filter(Boolean).map(decodeURIComponent);
  activePlayer?.destroy();
  activePlayer = null;
  stopHeroPreview();
  document.querySelectorAll('.topbar nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${parts[0] || ''}`));
  window.scrollTo(0, 0);
  if (parts[0] === 'film') filmPage(parts[1], params.has('play'));
  else if (parts[0] === 'browse') browse(parts[1]);
  else if (parts[0] === 'search') search(params.get('q') || '');
  else if (parts[0] === 'mylist') mylist();
  else home();
  const f = parts[0] === 'film' && films.find((x) => x.id === parts[1]);
  document.title = f ? `${f.title} · ${config.siteName}` : config.siteName;
}

document.getElementById('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('searchInput').value.trim();
  if (q) location.hash = `#/search?q=${encodeURIComponent(q)}`;
});

async function init() {
  [config, films] = await Promise.all([fetch('/api/config').then((r) => r.json()), fetch('/api/films').then((r) => r.json())]);
  document.getElementById('brand').innerHTML = brandHTML(config.siteName);
  document.getElementById('footName').textContent = config.siteName;
  if (config.adsenseClient) {
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(config.adsenseClient)}`;
    document.head.appendChild(s);
  }
  window.addEventListener('hashchange', route);
  initCardPreviews({ getFilm: (id) => films.find((f) => f.id === id), inList: myList.has, liked: likes.has });
  // Header is clear over the hero and turns to frosted glass once you scroll.
  const bar = document.querySelector('.topbar');
  const onScroll = () => bar.classList.toggle('is-solid', window.scrollY > 8 || !document.querySelector('.hero'));
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('hashchange', () => requestAnimationFrame(onScroll));
  requestAnimationFrame(onScroll);
  route();
}
init();
