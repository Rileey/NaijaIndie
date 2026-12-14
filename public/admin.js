import { esc, thumbHTML, metaLine, brandHTML } from './shared.js';

const $ = (id) => document.getElementById(id);
let config = {};
let refreshTimer = null;

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, credentials: 'same-origin' });
  if (res.status === 401 && !path.startsWith('/api/admin/login')) showAuth();
  if (!res.ok && res.status !== 204) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.status === 204 ? null : res.json();
}
const patch = (id, body) =>
  api(`/api/films/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
let mode = 'login';
let me = null; // the signed-in account: { id, email, role, perms }

const PERM_LABELS = {
  upload: 'Upload films and trailers',
  edit: 'Edit films and remove trailers',
  delete: 'Delete films',
  people: 'Manage people',
};

function showStudio(user) {
  if (user) me = user;
  $('login').hidden = $('locked').hidden = true;
  $('studio').hidden = false;
  $('who').innerHTML = me ? `Signed in as <b>${esc(me.email)}</b>${me.role === 'owner' ? ' · owner' : ''}` : '';
  applyPermissions();
  loadList();
}

/** Hide what this account isn't allowed to do, so nobody is offered a button that will refuse them. */
function applyPermissions() {
  const may = (p) => Boolean(me?.perms?.[p]);
  $('peopleBtn').hidden = !may('people');
  if (!may('people')) $('people').hidden = true;
  $('uploadPanel').hidden = !may('upload');
}

async function showAuth() {
  const state = await fetch('/api/admin/me', { credentials: 'same-origin' }).then((r) => r.json());
  if (state.signedIn) return showStudio(state.user);
  me = null;
  $('studio').hidden = true;
  if (!state.hasAccount && !state.canSetUp) {
    $('login').hidden = true;
    $('locked').hidden = false;
    return;
  }
  mode = state.hasAccount ? 'login' : 'setup';
  $('login').hidden = false;
  $('authTitle').textContent = mode === 'setup' ? 'Create your owner account' : 'Sign in';
  $('authHint').textContent =
    mode === 'setup'
      ? 'Your email and password open Studio. Use 8 or more characters for the password, and keep it somewhere safe. You can add other people once you are in.'
      : 'Studio is for the site owner and anyone they have added.';
  $('confirmRow').hidden = mode !== 'setup';
  $('pw2').required = mode === 'setup';
  $('pw').autocomplete = mode === 'setup' ? 'new-password' : 'current-password';
  $('email').autocomplete = mode === 'setup' ? 'email' : 'username';
  $('authBtn').textContent = mode === 'setup' ? 'Create account' : 'Sign in';
  $('email').focus();
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = $('loginStatus');
  status.className = 'status';
  status.textContent = '';
  if (mode === 'setup' && $('pw').value !== $('pw2').value) {
    status.className = 'status err';
    status.textContent = "The two passwords don't match.";
    return;
  }
  try {
    const res = await api(
      mode === 'setup' ? '/api/admin/setup' : '/api/admin/login',
      json({ email: $('email').value, password: $('pw').value }),
    );
    $('loginForm').reset();
    showStudio(res.user);
  } catch (err) {
    status.className = 'status err';
    status.textContent = err.message;
    $('pw').select();
  }
});

// ---------- people ----------
const setStatus = (id, text, isErr) => {
  $(id).className = isErr ? 'status err' : 'status';
  $(id).textContent = text;
};

function personHTML(u) {
  const isMe = u.id === me?.id;
  return `
  <div class="person" data-user="${esc(u.id)}">
    <div>
      <div class="email">${esc(u.email)}${isMe ? ' <span class="pill">you</span>' : ''}</div>
      <div class="s">${u.role === 'owner' ? 'Owner · can do everything' : 'Added' + (u.createdAt ? ' ' + new Date(u.createdAt).toLocaleDateString() : '')}</div>
    </div>
    <div class="acts">
      ${u.role === 'owner' ? '' : `<button class="btn" data-reset="${esc(u.id)}" data-email="${esc(u.email)}">Set password</button>
      <button class="btn danger" data-remove="${esc(u.id)}" data-email="${esc(u.email)}">Remove</button>`}
    </div>
    ${
      u.role === 'owner'
        ? ''
        : `<fieldset class="perms">${Object.entries(PERM_LABELS)
            .map(
              ([key, label]) =>
                `<label class="check"><input type="checkbox" data-perm="${key}" ${u.perms[key] ? 'checked' : ''}> ${esc(label)}</label>`,
            )
            .join('')}</fieldset>`
    }
  </div>`;
}

async function loadPeople() {
  try {
    const list = await api('/api/admin/users');
    $('peopleList').innerHTML = list.map(personHTML).join('');
  } catch (err) {
    setStatus('peopleStatus', err.message, true);
  }
}

$('peopleBtn').addEventListener('click', () => {
  $('people').hidden = !$('people').hidden;
  if (!$('people').hidden) loadPeople();
});

// Ticking a box saves straight away.
$('peopleList').addEventListener('change', async (e) => {
  const box = e.target.closest('[data-perm]');
  if (!box) return;
  const row = box.closest('.person');
  const perms = Object.fromEntries([...row.querySelectorAll('[data-perm]')].map((b) => [b.dataset.perm, b.checked]));
  try {
    await api(`/api/admin/users/${row.dataset.user}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ perms }),
    });
    setStatus('peopleStatus', 'Saved.');
  } catch (err) {
    box.checked = !box.checked;
    setStatus('peopleStatus', err.message, true);
  }
});

$('peopleList').addEventListener('click', async (e) => {
  const reset = e.target.closest('[data-reset]');
  const remove = e.target.closest('[data-remove]');
  try {
    if (reset) {
      const password = prompt(`New password for ${reset.dataset.email} (8 or more characters). Send it to them yourself.`);
      if (password === null) return;
      await api(`/api/admin/users/${reset.dataset.reset}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      setStatus('peopleStatus', `Password set for ${reset.dataset.email}. They have been signed out.`);
    } else if (remove && confirm(`Remove ${remove.dataset.email}? They will not be able to sign in to Studio again.`)) {
      await api(`/api/admin/users/${remove.dataset.remove}`, { method: 'DELETE' });
      setStatus('peopleStatus', `Removed ${remove.dataset.email}.`);
      loadPeople();
    }
  } catch (err) {
    setStatus('peopleStatus', err.message, true);
  }
});

$('addUserForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api(
      '/api/admin/users',
      json({
        email: f.email.value,
        password: f.password.value,
        perms: Object.fromEntries(Object.keys(PERM_LABELS).map((k) => [k, f[k].checked])),
      }),
    );
    const added = f.email.value;
    f.reset();
    f.upload.checked = true;
    loadPeople();
    setStatus('peopleStatus', `Added ${added}. Send them the password you chose.`);
  } catch (err) {
    setStatus('peopleStatus', err.message, true);
  }
});

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-reveal]');
  if (!b) return;
  const input = $(b.dataset.reveal);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.textContent = show ? 'Hide' : 'Show';
  b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});

$('signOutBtn').addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
  me = null;
  showAuth();
});
$('changePwBtn').addEventListener('click', () => {
  $('changePw').hidden = !$('changePw').hidden;
});
$('changePwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/admin/password', json({ current: f.current.value, next: f.next.value }));
    f.reset();
    setStatus('changePwStatus', 'Password changed. Your other devices have been signed out.');
  } catch (err) {
    setStatus('changePwStatus', err.message, true);
  }
});

const STATUS = {
  uploading: 'Uploading to Mux',
  processing: 'Mux is processing',
  errored: 'Failed',
};

function trailerState(f) {
  const j = f.trailerJob;
  if (j && j.status !== 'ready') return `Trailer: <span class="pill ${j.status}">${esc(STATUS[j.status])}${j.error ? ': ' + esc(j.error) : ''}</span>`;
  return f.trailer ? 'Trailer: ✓ plays as the preview' : 'No trailer: previews show a clip from the film';
}

async function loadList() {
  const films = await api('/api/admin/films');
  $('list').innerHTML = films.length
    ? films
        .map((f) => {
          const status = f.status && f.status !== 'ready' ? f.status : null;
          return `
      <div class="item">
        ${thumbHTML(f)}
        <div>
          <div>${status ? esc(f.title) : `<a href="/#/film/${f.id}">${esc(f.title)}</a>`}
            ${status ? `<span class="pill ${status}">${esc(STATUS[status])}${f.error ? ': ' + esc(f.error) : ''}</span>` : ''}</div>
          <div class="s">${[...metaLine(f), `${f.views || 0} views`, `${f.likes || 0} likes`, f.muxPlaybackId ? 'Mux' : 'Local file'].join(' · ')}</div>
          <div class="s">${trailerState(f)}</div>
        </div>
        <div class="acts">
          ${me?.perms?.upload ? `<button class="btn" data-trailer="${f.id}">${f.trailer || f.trailerJob ? 'Replace trailer' : 'Add trailer'}</button>` : ''}
          ${(f.trailer || f.trailerJob) && me?.perms?.edit ? `<button class="btn" data-untrailer="${f.id}">Remove trailer</button>` : ''}
          ${me?.perms?.delete ? `<button class="btn danger" data-delete="${f.id}" data-title="${esc(f.title)}">Delete</button>` : ''}
        </div>
      </div>`;
        })
        .join('')
    : '<p class="s" style="color:var(--ink-2)">No films yet. Upload one above.</p>';
  // Keep checking while Mux is still working on something.
  clearTimeout(refreshTimer);
  const busy = (st) => st === 'uploading' || st === 'processing';
  if (films.some((f) => busy(f.status) || busy(f.trailerJob?.status))) refreshTimer = setTimeout(loadList, 5000);
}

$('list').addEventListener('click', async (e) => {
  const add = e.target.closest('[data-trailer]');
  const remove = e.target.closest('[data-untrailer]');
  const del = e.target.closest('[data-delete]');
  try {
    if (add) {
      pickFor = add.dataset.trailer;
      $('trailerPick').value = '';
      $('trailerPick').click();
    } else if (remove && confirm('Remove this trailer? Previews will show a clip from the film instead.')) {
      await api(`/api/films/${remove.dataset.untrailer}/trailer`, { method: 'DELETE' });
      loadList();
    } else if (del && confirm(`Delete “${del.dataset.title}” and its video? This can't be undone.`)) {
      await api(`/api/films/${del.dataset.delete}`, { method: 'DELETE' });
      loadList();
    }
  } catch (err) {
    alert(err.message);
  }
});


// ---------- add or replace a trailer ----------
let pickFor = null;
$('trailerPick').addEventListener('change', async () => {
  const file = $('trailerPick').files[0];
  const id = pickFor;
  if (!file || !id) return;
  $('uploadBtn').disabled = true;
  try {
    const body = new FormData();
    if (!config.mux) body.append('trailer', file);
    const res = await xhr('POST', `/api/films/${id}/trailer`, body, {}, (p) => setProgress(p, `Uploading trailer… ${p}%`));
    if (config.mux) {
      loadList();
      await sendToMux(res.trailerUploadUrl, file, 'Uploading trailer to Mux');
      await patch(id, { uploadFinished: 'trailer' });
    }
    loadList();
    done(config.mux ? 'Trailer uploaded. Mux is processing it.' : 'Trailer added.');
  } catch (err) {
    if (config.mux) await patch(id, { uploadFailed: 'trailer' }).catch(() => {});
    loadList();
    done(esc(err.message), true);
  }
});

// ---------- upload ----------
function setProgress(pct, text) {
  $('progress').classList.add('on');
  $('progress').firstElementChild.style.width = pct + '%';
  $('uploadStatus').className = 'status';
  $('uploadStatus').textContent = text;
}
function done(msgHTML, isErr) {
  $('uploadBtn').disabled = false;
  $('progress').classList.remove('on');
  $('uploadStatus').className = isErr ? 'status err' : 'status';
  $('uploadStatus').innerHTML = msgHTML;
}

/** POST with upload progress (fetch can't report it). */
function xhr(method, url, body, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
    x.upload.onprogress = (ev) => ev.lengthComputable && onProgress?.(Math.round((ev.loaded / ev.total) * 100));
    x.onload = () => {
      let json = {};
      try { json = JSON.parse(x.responseText); } catch {}
      x.status >= 200 && x.status < 300 ? resolve(json) : reject(new Error(json.error || `Upload failed (${x.status})`));
    };
    x.onerror = () => reject(new Error('Network error'));
    x.send(body);
  });
}

/** Send the video to Mux in chunks (resumable); fall back to a single PUT. */
async function sendToMux(url, file, label = 'Uploading film to Mux') {
  try {
    const UpChunk = await import('https://cdn.jsdelivr.net/npm/@mux/upchunk@3/+esm');
    await new Promise((resolve, reject) => {
      const up = UpChunk.createUpload({ endpoint: url, file, chunkSize: 30720 });
      up.on('progress', (e) => setProgress(Math.round(e.detail), `${label}… ${Math.round(e.detail)}%`));
      up.on('success', resolve);
      up.on('error', (e) => reject(new Error(e.detail?.message || 'Upload to Mux failed')));
    });
  } catch (e) {
    if (!/Failed to fetch dynamically|import/i.test(e.message)) throw e;
    await xhr('PUT', url, file, { 'content-type': file.type || 'application/octet-stream' }, (p) =>
      setProgress(p, `${label}… ${p}%`),
    );
  }
}

$('uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form);
  const file = data.get('video');
  if (!file || !file.size) return done('Choose a video file.', true);
  $('uploadBtn').disabled = true;
  setProgress(0, 'Starting…');

  const trailer = data.get('trailer');
  const hasTrailer = trailer && trailer.size > 0;
  if (!hasTrailer) data.delete('trailer');
  if (config.mux) {
    // The videos go straight to Mux, not through this server.
    data.delete('video');
    data.delete('trailer');
    if (hasTrailer) data.set('hasTrailer', '1');
  }
  let created;
  try {
    created = await xhr('POST', '/api/films', data, {}, (p) =>
      setProgress(config.mux ? 0 : p, config.mux ? 'Saving details…' : `Uploading… ${p}%`),
    );
  } catch (err) {
    return done(esc(err.message), true);
  }

  if (config.mux) {
    loadList();
    try {
      await sendToMux(created.uploadUrl, file, 'Uploading film to Mux');
      await patch(created.film.id, { uploadFinished: 'video' });
    } catch (err) {
      await patch(created.film.id, { uploadFailed: 'video' }).catch(() => {});
      loadList();
      return done(esc(err.message), true);
    }
    if (created.trailerUploadUrl) {
      try {
        await sendToMux(created.trailerUploadUrl, trailer, 'Uploading trailer to Mux');
        await patch(created.film.id, { uploadFinished: 'trailer' });
      } catch (err) {
        await patch(created.film.id, { uploadFailed: 'trailer' }).catch(() => {});
        loadList();
        return done(`The film uploaded, but the trailer didn't: ${esc(err.message)}. Use “Add trailer” to try again.`, true);
      }
    }
    form.reset();
    loadList();
    return done(`Uploaded “${esc(created.film.title)}”. Mux is processing it; it goes live on the site when ready.`);
  }

  form.reset();
  loadList();
  done(`Uploaded <a href="/#/film/${created.film.id}" style="color:var(--accent)">${esc(created.film.title)}</a>.`);
});

fetch('/api/config')
  .then((r) => r.json())
  .then((c) => {
    config = c;
    $('brand').innerHTML = brandHTML(c.siteName);
    document.title = `Studio · ${c.siteName}`;
    $('videoMode').textContent = c.mux
      ? 'Videos upload straight to Mux, which streams them to viewers.'
      : 'Videos are stored on this server. Set MUX_TOKEN_ID and MUX_TOKEN_SECRET to use Mux.';
  });
showAuth();
