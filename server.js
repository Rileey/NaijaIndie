import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(root, 'data');
const MEDIA_DIR = path.join(root, 'media');
const CATALOG = path.join(DATA_DIR, 'catalog.json');

const PORT = Number(process.env.PORT) || 3000;
const SITE_NAME = process.env.SITE_NAME || 'NaijaIndie';
// Optional: set the owner's Studio sign-in from the environment (useful on a host).
// Both are needed together. Otherwise you create the account the first time you
// open /admin on this computer.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const OWNER_FILE = path.join(DATA_DIR, 'owner.json'); // from older versions; see the migration below
// Google's public sample VAST tag: a test pre-roll that pays nothing.
// Replace with your own Google Ad Manager video ad tag when you go live.
const AD_TAG_URL =
  process.env.AD_TAG_URL ||
  'https://pubads.g.doubleclick.net/gampad/ads?iu=/21775744923/external/single_ad_samples&sz=640x480&cust_params=sample_ct%3Dlinear&ciu_szs=300x250%2C728x90&gdfp_req=1&output=vast&unviewed_position_start=1&env=vp&impl=s&correlator=';
// Optional: your AdSense publisher ID (ca-pub-...) and ad unit for banner slots.
const ADSENSE_CLIENT = process.env.ADSENSE_CLIENT || '';
const ADSENSE_SLOT = process.env.ADSENSE_SLOT || '';

// Mux: set both tokens to send videos to Mux. Without them, videos are stored in ./media.
const MUX_TOKEN_ID = process.env.MUX_TOKEN_ID || '';
const MUX_TOKEN_SECRET = process.env.MUX_TOKEN_SECRET || '';
const MUX = Boolean(MUX_TOKEN_ID && MUX_TOKEN_SECRET);
const MUX_API = (process.env.MUX_API_BASE || 'https://api.mux.com').replace(/\/$/, '');
const MUX_TEST = process.env.MUX_TEST === '1'; // Mux test assets: free, watermarked, 10 s, deleted after 24 h

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ---------- catalog store (a JSON file; swap for a database later) ----------
function loadCatalog() {
  try {
    return JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  } catch {
    return [];
  }
}
let films = loadCatalog();
function saveCatalog() {
  const tmp = CATALOG + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(films, null, 2));
  fs.renameSync(tmp, CATALOG);
}
const isReady = (f) => (f.status || 'ready') === 'ready';

// ---------- Mux ----------
async function mux(method, apiPath, body) {
  const res = await fetch(MUX_API + apiPath, {
    method,
    headers: {
      authorization: 'Basic ' + Buffer.from(`${MUX_TOKEN_ID}:${MUX_TOKEN_SECRET}`).toString('base64'),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Mux ${method} ${apiPath}: ${json.error?.messages?.join('; ') || res.status}`);
  return json.data;
}

/** Ask Mux to accept one direct upload from the browser. */
async function createMuxUpload(req, passthrough) {
  const up = await mux('POST', '/video/v1/uploads', {
    cors_origin: req.get('origin') || '*',
    new_asset_settings: { playback_policies: ['public'], video_quality: 'basic', passthrough },
    ...(MUX_TEST ? { test: true } : {}),
  });
  return { uploadId: up.id, url: up.url };
}

/** Follow one Mux upload: upload → asset → ready. Returns the ready asset, or null while waiting. */
async function followMux(job) {
  if (!job.assetId) {
    const up = await mux('GET', `/video/v1/uploads/${job.uploadId}`);
    if (['errored', 'cancelled', 'timed_out'].includes(up.status)) {
      job.status = 'errored';
      job.error = `Upload ${up.status}`;
      return null;
    }
    if (!up.asset_id) return null;
    job.assetId = up.asset_id;
    job.status = 'processing';
  }
  const asset = await mux('GET', `/video/v1/assets/${job.assetId}`);
  if (asset.status === 'errored') {
    job.status = 'errored';
    job.error = asset.errors?.messages?.join('; ') || 'Mux could not process this video';
    return null;
  }
  if (asset.status !== 'ready') return null;
  const pb = asset.playback_ids?.find((p) => p.policy === 'public') || asset.playback_ids?.[0];
  job.status = 'ready';
  job.playbackId = pb?.id;
  return { ...asset, playbackId: pb?.id, stream: `https://stream.mux.com/${pb?.id}.m3u8` };
}
const pending = (status) => status === 'uploading' || status === 'processing';

/** Check films and trailers still processing at Mux, and fill in their streams once ready. */
let syncing = false;
async function syncMux() {
  if (!MUX || syncing) return;
  syncing = true;
  try {
    for (const film of films) {
      try {
        if (pending(film.status) && film.muxUploadId) {
          // The film itself; its job fields live on the film for older catalogs.
          const job = { uploadId: film.muxUploadId, assetId: film.muxAssetId, status: film.status };
          const asset = await followMux(job);
          film.muxAssetId = job.assetId;
          film.status = job.status;
          if (job.error) film.error = job.error;
          if (asset) {
            film.muxPlaybackId = asset.playbackId;
            film.video = asset.stream;
            film.thumbnail = `https://image.mux.com/${asset.playbackId}/thumbnail.jpg?width=640&time=${Math.min(10, Math.floor((asset.duration || 20) / 3))}`;
            film.quality = asset.resolution_tier || asset.max_stored_resolution || null;
            if (!film.runtime && asset.duration) film.runtime = Math.max(1, Math.round(asset.duration / 60));
          }
        }
        if (film.trailerJob && pending(film.trailerJob.status)) {
          const asset = await followMux(film.trailerJob);
          if (asset) film.trailer = asset.stream;
        }
      } catch (e) {
        console.error(`Mux sync for ${film.id}:`, e.message);
      }
    }
    saveCatalog();
  } finally {
    syncing = false;
  }
}
if (MUX) setInterval(syncMux, 5000);

// ---------- uploads ----------
const ALLOWED = {
  video: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' },
  trailer: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' },
  poster: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' },
  backdrop: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' },
};
const upload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) =>
      cb(null, crypto.randomBytes(12).toString('hex') + ALLOWED[file.fieldname][file.mimetype]),
  }),
  limits: { fileSize: 20 * 1024 ** 3, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (MUX && (file.fieldname === 'video' || file.fieldname === 'trailer'))
      return cb(new Error('Videos go straight to Mux; send only images here'));
    const ok = ALLOWED[file.fieldname]?.[file.mimetype];
    cb(ok ? null : new Error(`Unsupported ${file.fieldname} type: ${file.mimetype}`), Boolean(ok));
  },
});

// ---------- Studio accounts: email + password, with per-person permissions ----------
// The first account is the owner. The owner can add other people and choose what
// each of them may do. Everything lives in data/users.json next to the catalog.
const PERMS = ['upload', 'edit', 'delete', 'people'];
const ALL_PERMS = Object.fromEntries(PERMS.map((p) => [p, true]));
const cleanPerms = (perms) => Object.fromEntries(PERMS.map((p) => [p, Boolean(perms?.[p])]));
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const looksLikeEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;

function readUsers() {
  try {
    const list = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function writeUsers(list) {
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}
let users = readUsers();
const saveUsers = () => writeUsers(users);
const findUser = (id) => users.find((u) => u.id === id);
const findByEmail = (email) => users.find((u) => u.email === normalizeEmail(email));
// What the browser is allowed to know about a person.
const publicUser = (u) => ({ id: u.id, email: u.email, role: u.role, perms: u.role === 'owner' ? { ...ALL_PERMS } : cleanPerms(u.perms), createdAt: u.createdAt || null });
const can = (user, perm) => Boolean(user && (user.role === 'owner' || cleanPerms(user.perms)[perm]));

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}
function makeUser({ email, password, role, perms }) {
  return {
    id: crypto.randomBytes(8).toString('hex'),
    email: normalizeEmail(email),
    role,
    perms: role === 'owner' ? { ...ALL_PERMS } : cleanPerms(perms),
    ...hashPassword(password),
    createdAt: new Date().toISOString(),
  };
}
const sameBytes = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
function passwordMatches(user, password) {
  const given = hashPassword(String(password || ''), user.salt).hash;
  return sameBytes(Buffer.from(given, 'hex'), Buffer.from(user.hash, 'hex'));
}
function setPassword(user, password) {
  Object.assign(user, hashPassword(password));
  saveUsers();
}
const passwordProblem = (password) => (String(password || '').length < 8 ? 'Use at least 8 characters' : null);

// An owner set from the environment, for hosts where you'd rather not keep a users file.
const ENV_OWNER =
  ADMIN_EMAIL && ADMIN_PASSWORD
    ? { id: 'env-owner', email: normalizeEmail(ADMIN_EMAIL), role: 'owner', perms: { ...ALL_PERMS }, fromEnv: true }
    : null;

/** The account for this email and password, or null. */
function authenticate(email, password) {
  email = normalizeEmail(email);
  password = String(password || '');
  if (ENV_OWNER && email === ENV_OWNER.email && sameBytes(Buffer.from(password), Buffer.from(ADMIN_PASSWORD)))
    return ENV_OWNER;
  const user = findByEmail(email);
  return user && passwordMatches(user, password) ? user : null;
}
const hasAccount = () => Boolean(ENV_OWNER || users.length);

// Older versions kept one password and no email in data/owner.json. Keep it out of
// the way and ask for an email the next time Studio is opened on this computer.
if (!users.length && fs.existsSync(OWNER_FILE)) {
  fs.renameSync(OWNER_FILE, OWNER_FILE + '.old');
  console.log('Studio now signs in with an email and a password. Your old password file was renamed to data/owner.json.old; open /admin on this computer to set up your account again.');
}

// First-time setup only from the computer the server runs on, so nobody else can claim the Studio.
// A request passed on by a proxy also arrives from 127.0.0.1, so any forwarding header disqualifies it.
const isLocal = (req) =>
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
  !req.get('x-forwarded-for') && !req.get('forwarded') && !req.get('x-real-ip');

const SESSION_DAYS = 30;
const sessions = new Map(); // token -> { userId, expires }
function readCookie(req, name) {
  const m = String(req.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}
/** The signed-in account for this request, or null. */
function currentUser(req) {
  const token = readCookie(req, 'ni_session');
  const session = token && sessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) return sessions.delete(token), null;
  const user = session.userId === 'env-owner' ? ENV_OWNER : findUser(session.userId);
  if (!user) return sessions.delete(token), null; // the account was removed
  return user;
}
function startSession(req, res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId: user.id, expires: Date.now() + SESSION_DAYS * 864e5 });
  res.setHeader(
    'set-cookie',
    `ni_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${req.secure ? '; Secure' : ''}`,
  );
}
const endSessionsFor = (userId) => {
  for (const [token, s] of sessions) if (s.userId === userId) sessions.delete(token);
};

// Slow down password guessing: 5 wrong tries per 15 minutes per address.
const attempts = new Map();
function tooManyAttempts(req) {
  const a = attempts.get(req.ip);
  return a && a.until > Date.now() && a.count >= 5;
}
function noteFailure(req) {
  const a = attempts.get(req.ip);
  if (!a || a.until < Date.now()) attempts.set(req.ip, { count: 1, until: Date.now() + 15 * 60e3 });
  else a.count++;
}

/** Guard a route: signed in, and holding this permission. */
function requirePerm(perm) {
  return (req, res, next) => {
    // Requests that change things must come from this site's own pages.
    const origin = req.get('origin');
    if (origin && req.method !== 'GET' && new URL(origin).host !== req.get('host'))
      return res.status(403).json({ error: 'Cross-site request refused' });
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in to Studio' });
    if (perm && !can(user, perm))
      return res.status(403).json({ error: 'Your account does not have permission to do that' });
    req.user = user;
    next();
  };
}
const requireAdmin = requirePerm(null);

function removeFiles(...names) {
  for (const n of names)
    if (n && n.startsWith('/media/')) fs.rm(path.join(MEDIA_DIR, path.basename(n)), { force: true }, () => {});
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');

app.get('/api/config', (_req, res) =>
  res.json({ siteName: SITE_NAME, adTagUrl: AD_TAG_URL, adsenseClient: ADSENSE_CLIENT, adsenseSlot: ADSENSE_SLOT, mux: MUX }),
);

app.get('/api/films', (_req, res) => res.json(films.filter(isReady)));

app.get('/api/films/:id', (req, res) => {
  const film = films.find((f) => f.id === req.params.id && isReady(f));
  film ? res.json(film) : res.status(404).json({ error: 'Not found' });
});

app.post('/api/films/:id/view', (req, res) => {
  const film = films.find((f) => f.id === req.params.id && isReady(f));
  if (!film) return res.status(404).end();
  film.views = (film.views || 0) + 1;
  saveCatalog();
  res.status(204).end();
});

app.get('/api/admin/me', (req, res) => {
  const user = currentUser(req);
  res.json({
    signedIn: Boolean(user),
    user: user ? publicUser(user) : null,
    hasAccount: hasAccount(),
    canSetUp: !hasAccount() && isLocal(req),
  });
});

// Create the owner account: an email and a password, on this computer, once.
app.post('/api/admin/setup', express.json(), (req, res) => {
  if (hasAccount()) return res.status(409).json({ error: 'Studio already has an owner' });
  if (!isLocal(req))
    return res.status(403).json({ error: 'Create the owner account on the computer running NaijaIndie' });
  const email = normalizeEmail(req.body.email);
  if (!looksLikeEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  const problem = passwordProblem(req.body.password);
  if (problem) return res.status(400).json({ error: problem });
  const owner = makeUser({ email, password: req.body.password, role: 'owner' });
  users.push(owner);
  saveUsers();
  startSession(req, res, owner);
  res.json({ user: publicUser(owner) });
});

app.post('/api/admin/login', express.json(), (req, res) => {
  if (tooManyAttempts(req)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
  const user = authenticate(req.body.email, req.body.password);
  if (!user) {
    noteFailure(req);
    // One message for both, so nobody can learn which emails have an account.
    return res.status(401).json({ error: 'That email and password do not match an account' });
  }
  attempts.delete(req.ip);
  startSession(req, res, user);
  res.json({ user: publicUser(user) });
});

app.post('/api/admin/logout', (req, res) => {
  sessions.delete(readCookie(req, 'ni_session'));
  res.setHeader('set-cookie', 'ni_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});

// Change your own password.
app.post('/api/admin/password', requireAdmin, express.json(), (req, res) => {
  if (req.user.fromEnv)
    return res.status(400).json({ error: 'This account is set by ADMIN_EMAIL and ADMIN_PASSWORD on the server' });
  if (!passwordMatches(req.user, req.body.current))
    return res.status(401).json({ error: 'Current password is not right' });
  const problem = passwordProblem(req.body.next);
  if (problem) return res.status(400).json({ error: problem });
  setPassword(req.user, req.body.next);
  endSessionsFor(req.user.id); // sign out everywhere else
  startSession(req, res, req.user);
  res.json({ ok: true });
});

// ---------- people: the owner decides who else may sign in, and what they may do ----------
const people = requirePerm('people');

app.get('/api/admin/users', people, (_req, res) => res.json(users.map(publicUser)));

app.post('/api/admin/users', people, express.json(), (req, res) => {
  const email = normalizeEmail(req.body.email);
  if (!looksLikeEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (findByEmail(email) || email === ENV_OWNER?.email)
    return res.status(409).json({ error: 'Someone already signs in with that email' });
  const problem = passwordProblem(req.body.password);
  if (problem) return res.status(400).json({ error: `${problem} for their first password` });
  const user = makeUser({ email, password: req.body.password, role: 'admin', perms: req.body.perms });
  users.push(user);
  saveUsers();
  res.status(201).json(publicUser(user));
});

app.patch('/api/admin/users/:id', people, express.json(), (req, res) => {
  const user = findUser(req.params.id);
  if (!user) return res.status(404).json({ error: 'No such account' });
  if (user.role === 'owner') return res.status(400).json({ error: "The owner always has every permission" });
  if (req.body.perms) user.perms = cleanPerms(req.body.perms);
  if (req.body.password !== undefined) {
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    Object.assign(user, hashPassword(req.body.password));
    endSessionsFor(user.id); // their old sign-ins stop working
  }
  saveUsers();
  res.json(publicUser(user));
});

app.delete('/api/admin/users/:id', people, (req, res) => {
  const user = findUser(req.params.id);
  if (!user) return res.status(404).json({ error: 'No such account' });
  if (user.role === 'owner') return res.status(400).json({ error: 'The owner account cannot be removed' });
  users = users.filter((u) => u !== user);
  saveUsers();
  endSessionsFor(user.id);
  res.status(204).end();
});

app.post('/api/films/:id/like', express.json(), (req, res) => {
  const film = films.find((f) => f.id === req.params.id && isReady(f));
  if (!film) return res.status(404).end();
  film.likes = Math.max(0, (film.likes || 0) + (req.body.liked ? 1 : -1));
  saveCatalog();
  res.json({ likes: film.likes });
});

// Admin list includes films still uploading or processing.
app.get('/api/admin/films', requireAdmin, async (_req, res) => {
  await syncMux();
  res.json(films);
});

app.post(
  '/api/films',
  requirePerm('upload'),
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'trailer', maxCount: 1 },
    { name: 'poster', maxCount: 1 },
    { name: 'backdrop', maxCount: 1 },
  ]),
  async (req, res, next) => {
    const video = req.files?.video?.[0];
    const poster = req.files?.poster?.[0];
    const backdrop = req.files?.backdrop?.[0];
    const trailer = req.files?.trailer?.[0];
    const title = String(req.body.title || '').trim();
    const cleanup = () => removeFiles(...[video, trailer, poster, backdrop].map((f) => f && `/media/${f.filename}`));
    if (!title || (!MUX && !video)) {
      cleanup();
      return res.status(400).json({ error: MUX ? 'A title is required' : 'A title and a video file are required' });
    }
    const film = {
      id: crypto.randomBytes(6).toString('hex'),
      title: title.slice(0, 200),
      description: String(req.body.description || '').trim().slice(0, 2000),
      year: Number(req.body.year) || null,
      runtime: Number(req.body.runtime) || null,
      genres: String(req.body.genres || '')
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 6),
      rating: String(req.body.rating || '').trim().slice(0, 10),
      video: video ? `/media/${video.filename}` : null,
      trailer: trailer ? `/media/${trailer.filename}` : null,
      poster: poster ? `/media/${poster.filename}` : null,
      backdrop: backdrop ? `/media/${backdrop.filename}` : null,
      thumbnail: null,
      status: 'ready',
      views: 0,
      createdAt: new Date().toISOString(),
    };

    let uploadUrl = null, trailerUploadUrl = null;
    if (MUX) {
      try {
        // The browser sends the videos straight to these URLs, so big files never pass through this server.
        const up = await createMuxUpload(req, film.id);
        film.status = 'uploading';
        film.muxUploadId = up.uploadId;
        uploadUrl = up.url;
        if (req.body.hasTrailer === '1') {
          const t = await createMuxUpload(req, `${film.id}:trailer`);
          film.trailerJob = { uploadId: t.uploadId, status: 'uploading' };
          trailerUploadUrl = t.url;
        }
      } catch (e) {
        cleanup();
        return next(e);
      }
    }
    films.unshift(film);
    saveCatalog();
    res.status(201).json({ film, uploadUrl, trailerUploadUrl });
  },
);

async function deleteMuxAsset(assetId, uploadId) {
  try {
    if (assetId) await mux('DELETE', `/video/v1/assets/${assetId}`);
    else if (uploadId) await mux('PUT', `/video/v1/uploads/${uploadId}/cancel`);
  } catch (e) {
    console.error('Could not delete Mux video:', e.message);
  }
}

app.post('/api/films/:id/trailer', requirePerm('upload'), upload.single('trailer'), async (req, res, next) => {
  const film = films.find((f) => f.id === req.params.id);
  if (!film) {
    if (req.file) removeFiles(`/media/${req.file.filename}`);
    return res.status(404).json({ error: 'Not found' });
  }
  // Out with the old trailer.
  removeFiles(film.trailer);
  if (MUX && film.trailerJob) await deleteMuxAsset(film.trailerJob.assetId, film.trailerJob.uploadId);
  film.trailer = null;
  delete film.trailerJob;

  if (MUX) {
    try {
      const t = await createMuxUpload(req, `${film.id}:trailer`);
      film.trailerJob = { uploadId: t.uploadId, status: 'uploading' };
      saveCatalog();
      return res.json({ film, trailerUploadUrl: t.url });
    } catch (e) {
      saveCatalog();
      return next(e);
    }
  }
  if (!req.file) return res.status(400).json({ error: 'Choose a trailer file' });
  film.trailer = `/media/${req.file.filename}`;
  saveCatalog();
  res.json({ film });
});

app.delete('/api/films/:id/trailer', requirePerm('edit'), async (req, res) => {
  const film = films.find((f) => f.id === req.params.id);
  if (!film) return res.status(404).json({ error: 'Not found' });
  removeFiles(film.trailer);
  if (MUX && film.trailerJob) await deleteMuxAsset(film.trailerJob.assetId, film.trailerJob.uploadId);
  film.trailer = null;
  delete film.trailerJob;
  saveCatalog();
  res.json(film);
});

app.patch('/api/films/:id', requireAdmin, express.json(), (req, res) => {
  const film = films.find((f) => f.id === req.params.id);
  if (!film) return res.status(404).json({ error: 'Not found' });
  // The browser reports when its upload to Mux finished (or failed): 'video' or 'trailer'.
  const job = (which) => (which === 'trailer' ? film.trailerJob : { get status() { return film.status; }, set status(v) { film.status = v; }, set error(v) { film.error = v; } });
  const done = req.body.uploadFinished && job(req.body.uploadFinished === 'trailer' ? 'trailer' : 'video');
  const failed = req.body.uploadFailed && job(req.body.uploadFailed === 'trailer' ? 'trailer' : 'video');
  if (done?.status === 'uploading') done.status = 'processing';
  if (failed?.status === 'uploading') {
    failed.status = 'errored';
    failed.error = 'Upload to Mux failed';
  }
  saveCatalog();
  res.json(film);
});

app.delete('/api/films/:id', requirePerm('delete'), async (req, res) => {
  const film = films.find((f) => f.id === req.params.id);
  if (!film) return res.status(404).json({ error: 'Not found' });
  if (MUX) {
    if (film.muxUploadId) await deleteMuxAsset(film.muxAssetId, film.muxUploadId);
    if (film.trailerJob) await deleteMuxAsset(film.trailerJob.assetId, film.trailerJob.uploadId);
  }
  films = films.filter((f) => f !== film);
  saveCatalog();
  removeFiles(film.video, film.trailer, film.poster, film.backdrop);
  res.status(204).end();
});

// Media files: express.static answers Range requests, so the player can seek.
app.use('/media', express.static(MEDIA_DIR, { maxAge: '7d', index: false }));
app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

app.use((err, _req, res, _next) => {
  const status = err instanceof multer.MulterError || /Unsupported|Videos go straight/.test(err.message) ? 400 : 502;
  res.status(status).json({ error: err.message });
});

app.listen(PORT, () => {
  console.log(`${SITE_NAME} running at http://localhost:${PORT}`);
  console.log(`Studio: http://localhost:${PORT}/admin`);
  console.log(MUX ? `Videos: Mux${MUX_TEST ? ' (test mode)' : ''}` : 'Videos: stored locally in ./media (set MUX_TOKEN_ID and MUX_TOKEN_SECRET to use Mux)');
  if (!hasAccount())
    console.log(`Open http://localhost:${PORT}/admin on this computer to create your owner account (email and password).`);
});
