# NaijaIndie

A site for hosting films you upload, free to watch, paid for by ads. The look (system fonts, colours, dark mode) matches dejiomoloja.com; the colours are CSS variables at the top of `public/styles.css`.

- **Trailers**: each film can have a trailer or excerpt. It is what plays in previews. Films without one preview a clip from the film itself.
- **Featured film**: picked at random from the Top 10 (ranked by views, then likes) on every page load, and never the same one twice in a row. Its trailer plays silently at the top of the home page and whenever the cursor is on it.
- **Previews**: Resting the cursor on a card grows it into a small player with Play, Add to My List, Like and More, plus a sound button.
- **Viewer site** (`/`): a featured banner, landscape cards in rows by genre, a Top 10 by views, search, Browse, and a My List saved in the browser.
- **Player**: fills the page width. It plays a video ad before the film using Google's IMA SDK; if an ad blocker stops the ad, the film plays anyway. Mux streams play through hls.js (natively in Safari).
- **Banner ad slots**: on the home, browse and film pages. They show a placeholder until you add AdSense IDs.
- **Studio** (`/admin`): for you and anyone you add. Upload films with a trailer, poster and backdrop; add, replace or remove a trailer later; see each upload's status, views and likes; delete films.
- **Accounts**: everyone signs in with their own email and password. You are the owner; you add other people and tick what each of them may do.

## Run it

Needs Node 20 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000 for the site. The first time you open http://localhost:3000/admin **on the computer running the server**, Studio asks for an email and a password and makes you the owner. After that, signing in is that email and that password.

- Accounts are kept in `data/users.json`, which the server creates with owner-only file permissions. Passwords are stored hashed (scrypt), never in plain text. Both this file and `media/` are in `.gitignore`, so your accounts and films never reach GitHub.
- First-time setup only works from that computer, so nobody online can claim your Studio before you do.
- Signing in keeps you in for 30 days on that browser. Studio has Sign out and Change password buttons.
- Five wrong tries lock sign-in from that address for 15 minutes.
- Forgot the password? Stop the server, delete `data/users.json`, start it again and open Studio on that computer to set the owner up afresh. (This also clears everyone you added.)

### People and permissions

Open **People** in Studio. Add someone with their email and a first password, which you send them yourself; they can change it once they sign in. Tick what they may do:

| Permission | What it allows |
| --- | --- |
| Upload films and trailers | Upload a new film; add or replace a trailer |
| Edit films and remove trailers | Remove a trailer from a film |
| Delete films | Delete a film and its video |
| Manage people | Add and remove people, and change their permissions |

Everyone who can sign in sees the film list with views and likes. Buttons for things an account can't do are hidden, and the server refuses those requests too, so hiding them is not the only protection. You are the owner: you always hold every permission, your account can't be removed, and only you (or anyone you give **Manage people** to) can change what others may do. You can also set a new password for someone who has lost theirs, which signs them out everywhere.

## Videos: Mux or local

Without Mux keys, videos are stored in `media/` and sent straight from this server. That's fine for testing.

With Mux:
- The browser uploads each film **straight to Mux** in resumable chunks, so large files never pass through your server.
- Mux converts the film into adaptive streams that adjust to each viewer's connection, and serves them from its CDN.
- Mux also provides the thumbnail used on the landscape cards when you don't upload a backdrop.

Steps:

1. Create a free account at mux.com, then go to **Settings → Access Tokens** and create a token with **Mux Video** read and write access.
2. Start the site with the token:

```bash
MUX_TOKEN_ID=xxxx MUX_TOKEN_SECRET=yyyy npm start
```

3. Upload in Studio. The film shows **Uploading to Mux**, then **Mux is processing**, and appears on the site once it's ready. That's usually under a minute for short films and longer for feature-length ones. Studio refreshes the status on its own.

To try Mux without paying, add `MUX_TEST=1`. Test videos are free but watermarked, cut to 10 seconds, and deleted after 24 hours.

Deleting a film in Studio also deletes its video on Mux. Films uploaded before you added Mux keep playing from `media/`.

## Settings (environment variables)

| Variable | What it does | Default |
|---|---|---|
| `ADMIN_EMAIL` | Optional: the owner's sign-in email, set from the server instead (handy on a host). Needs `ADMIN_PASSWORD` too | empty: you create the owner in Studio |
| `ADMIN_PASSWORD` | The password for `ADMIN_EMAIL`. Both are needed together; this owner can't change their own password in Studio | empty |
| `SITE_NAME` | Name shown in the header and tab | `NaijaIndie` |
| `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` | Mux access token; turns Mux on | empty (local files) |
| `MUX_TEST` | `1` = free Mux test uploads | off |
| `AD_TAG_URL` | Your video ad tag (VAST) from Google Ad Manager | Google's sample tag, which shows a test ad and pays nothing |
| `ADSENSE_CLIENT` | Your AdSense publisher ID, `ca-pub-…` | empty (placeholders shown) |
| `ADSENSE_SLOT` | The AdSense ad unit ID for banners | empty |
| `PORT` | Port to listen on | `3000` |

## How it's built

```
server.js          Express server: accounts and permissions, catalog API, uploads, Mux uploads and status checks, local video streaming
data/catalog.json  The film list (a JSON file)
data/users.json    Studio accounts: email, scrypt password hash, permissions (never committed)
media/             Posters, backdrops, and videos when Mux is off (never committed)
public/            The site: index.html + app.js (viewer, player), admin.html + admin.js, shared.js, styles.css
.env.example       Every environment variable, with notes. Copy to .env and fill in what you need
```

## Before going live

1. **Earning money from ads.**
   - Video ads: apply for Google Ad Manager (or AdSense for video), create a video ad unit, and set `AD_TAG_URL` to its tag. Other video ad networks that give you a VAST tag work the same way.
   - Banners: get approved for AdSense, then set `ADSENSE_CLIENT` and `ADSENSE_SLOT`.
   - Ad networks only pay out on content you own or have licensed, and they review the site before approving it.
2. **Images and database.** Posters and backdrops are still stored on this server. Move them to object storage (S3 or R2), and move `catalog.json` to a database (SQLite or Postgres), once you run more than one server.
3. **Mux status updates.** The server checks Mux every 5 seconds while a film is processing. That's enough for one server. At larger scale, switch to Mux webhooks.
4. **Studio security.** Serve the site over HTTPS so passwords and sign-in cookies are encrypted. Sign-ins are kept in memory, so restarting the server signs everyone out. On a host, either create the owner account before the site goes public, or set `ADMIN_EMAIL` and `ADMIN_PASSWORD` there. Keep `data/users.json` out of backups you share.
5. **Legal pages.** Add a privacy policy and a cookie consent banner. Ad networks require them, especially for visitors in the EU and UK.

The three demo films in the catalog are generated test patterns. Delete them from `/admin`.
