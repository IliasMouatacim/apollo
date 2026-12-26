# YouTube MP3 import

Search by title or artist in the main search field. After a short pause, signed-in searches with no library matches go to YouTube through Render. Tap Download MP3 to start the phone download or Save to Apollo to convert and store the recording in your private library. Neither action navigates to another site. If your browser blocks an automatic download, tap Download again. Once Apollo confirms a background save, changing searches or closing the app no longer cancels it. Download MP3 remains a browser download. Apollo can reuse an existing Apify run for the same open result. Saving after a Yout download starts a separate conversion and uses another credit.

If YouTube blocks the native server, use “Use a Yout API key” in search to enable the [Yout API](https://yout.com/api/) for this page session. This requires your own [paid credits](https://yout.com/pricing/api/). New conversions while enabled send the selected URL, title, artist and key through Apollo’s authenticated endpoint directly to Yout. Apollo does not persist the key. Disconnect, reload or sign out to return to the native converter. The separate Upload dialog always uses the native converter.

Alternatively, open Upload, paste a YouTube video link, and tap Get MP3. Once ready, Download MP3 saves a copy to the phone (on iOS the browser may offer a preview or Share → Save to Files). The converted file also fills the existing upload form: review its metadata and tap Add to Apollo Library to save it privately in your library. Conversion alone does not save to the library. Keep the screen open during conversion; closing the dialog cancels the request.

Only download audio you own or have permission to download. This does not bypass login, DRM, regional restrictions, or YouTube blocking. Supports individual public videos up to ten minutes, with a 30 MB source/output limit. Playlist imports are excluded.

## Hosting

Requires a persistent Node.js server with Python, current yt-dlp, FFmpeg, outbound access to YouTube and the Apollo website, and writable temporary storage. It will not work with static hosting or a standard Vercel deployment lacking these binaries. It needs no database or storage keys. If the website isn't at its usual address, set `APOLLO_URL`.

The included Dockerfile installs the conversion tools:

```sh
docker build -t apollo .
docker run --rm -p 3000:3000 apollo
```

Serve behind HTTPS for phone/PWA use. On another Node host install yt-dlp and FFmpeg on PATH, set YOUTUBE_IMPORT_ENABLED=true, then build/start normally. Without that flag the endpoint returns a helpful unavailable message. Rebuild the image periodically to update yt-dlp as YouTube changes.

On the website the endpoint checks the sign-in cookie. On the conversion server it asks the website about a token that lasts five minutes. Conversion runs one request per server process, with a 150-second subprocess timeout, unique temporary directories, and cleanup. This is sized for a personal deployment. Multiple replicas need shared rate limiting and a job queue before wider use. Browser downloads and the manual link form depend on an open page.

Search result saves use Next.js `after()` on the authenticated endpoint with a 300-second function limit. One row per account and video in the `imports` table prevents simultaneous starts. The worker polls Apify or requests audio from Yout or the native converter, uploads to private media and inserts the song for that account only. It removes the row on success. A failure updates it for the next status check. Explicit retries can replace failed rows or abandoned ones after 330 seconds.

Only the recording ID, title, account ID and request time are kept in a local pending receipt. Returning to the page reads progress and checks the library. It does not resubmit a paid conversion. The worker is bounded by the function lifetime. A server interruption, timeout or provider failure can require manual retry.

## Validation

Run `node --experimental-strip-types --test tests/youtube.test.mjs` on Node 24, then `npm run build`. For a live smoke test, sign in and import a short video you have permission to download; confirm its MP3 plays and downloads, then save it and confirm it appears in the private library. Also check invalid links, logged-out requests, unavailable videos, cancellation and repeated imports on a phone.

## Keep the existing Vercel app

Deploy this repo's `render.yaml` Blueprint on Render. It uses the Dockerfile and a free web instance (which can sleep when idle). The health endpoint is `/api/health`. After deployment, set `YOUTUBE_IMPORT_SERVICE_URL=https://YOUR-SERVICE.onrender.com` on Vercel for production, and redeploy. Leave that variable unset on Render to avoid a relay loop. The phone continues using its existing Vercel URL and account; only conversion requests go to Render. The website vouches for the account with a token that lasts five minutes. Audio responses are streamed through Vercel.

If a free instance's cold start takes too long, retry after it wakes. A paid always-on instance can improve this, but requires a separate billing decision. YouTube can also block datacenter addresses; test the actual deployment before relying on downloads. The Cloud workspace's outbound proxy rejected the YouTube test request with HTTP 403, so a live conversion could not be verified here.
