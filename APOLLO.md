# Apollo

[Open Apollo](https://apollo-sepia.vercel.app) · **Your sound. Your space.**

Apollo is a personal music library and player for phones and computers. Sign in with an email address and password to build a collection from your own files and recordings you have permission to save. The music you add is what powers your home screen.

## Choosing a design

When you first sign in without a saved design, pick **Signal Cut**, **Soundprint**, **Solar Lyre**, **Roomtone**, **Tape Tail**, **Sound Creature** or **Miami Vibe** and tap **Use** to confirm. Apollo saves the design to your account. **Choose later** keeps Signal Cut for this visit.

To switch designs, tap your initial at the top right and open **Settings → Appearance**. Each design changes the logo, typography, colors and controls throughout Apollo. Your music and artwork stay the same.

## Finding your way around

Tap **apollo** at the top left to go home from a search, playlist, Favorites or Library. It clears the current search and filters, scrolls back to the top and keeps the current track playing. If a sheet is open, close it first.

| Place | What you can do |
| --- | --- |
| Home | Play or shuffle **Daily Mix**, a daily selection of up to 25 playable tracks from your library. Tap the list beside Shuffle to see its tracks. |
| Recently added | Swipe through your newest 12 covers, tap one to play, or choose **See all** to open Library. Tracks without covers use abstract placeholders. |
| On repeat | Play or queue up to five of your most-played songs. This section appears after you start playing music. |
| Library | Switch between list and grid, and filter or sort your collection. Open **More options** (the three dots) beside a song to play it next, queue it, add it to a playlist, favorite it, edit its details or delete it. **Edit details** changes the title, artist, album, year and cover. |
| Favorites | Tap a heart beside a track or in the player to save or remove a favorite. Songs and favorites changed on one device show up on the others. |
| Playlists | Choose **New playlist** in Home or Library. Give it a name, select tracks and save. To add one song, choose **Add to playlist** from its three dots or from Now Playing. Open a playlist and tap **Edit** to rename it, change the selection or delete it. Playlists sync to every device you're signed in on. Ones made before syncing are added from each device the first time it opens Apollo. |
| Profile | Tap your initial or the person icon at the top right to sign in, register, sign out or open **Connected devices**. |

## Getting music into Apollo

**Search by song name.** Tap Search on your phone or use the search field on desktop. Enter a song title, artist, album or a combination. Apollo searches your entire library first. Choose **YouTube** above the results to look there instead; Apollo does so by itself when nothing in your library matches and you're signed in. It displays up to five eligible recordings. You don't need a link.

- **Download MP3** sends a file to your browser. On an iPhone, check the Downloads folder in Files. This alone doesn't add it to your Apollo account.
- **Save to Apollo** starts a server-side save. Wait for **Saving in the background. You can close Apollo.** Then you can switch tabs, lock your phone or close the app. Check **Recently added** when you return. Apollo checks the original save on this device without repeating the conversion. Provider errors and timeouts can still prevent a save.
- **Download MP3** needs the browser to stay open until the file reaches your device. You can cancel it. If you also save the same result while it stays open, Apollo reuses the Apify run. With Yout, a separate server conversion costs another credit.

**Add a file.** Tap the plus at the top or **Add music** on desktop. Choose one or more audio files. On desktop you can also drag files into Apollo. Apollo reads supported tags and embedded covers, and lets you enter a title, artist, album, year and custom cover. When uploading a batch, leave shared fields blank to keep track-specific metadata.

**Find missing covers.** Songs uploaded before 23 December 2026 lost covers larger than half a megabyte. Choose **Find covers** on Home or in Library and Apollo reads them from the song files, without downloading the music. It never replaces a cover you already have.

**Use a link.** If you already have the URL, expand **Import a YouTube link** in Add music. Use a single video, not a playlist or live stream. Search and direct import target recordings up to 10 minutes long. Availability, file size and provider limits may prevent conversion.

**Conversion services.** Apollo uses a hosted audio service for YouTube searches and direct conversions. If you connect Apify from the search results, Apollo encrypts its token for your account and uses Apify for conversion. You can disconnect it from the same place. An optional Yout key for search results lasts only for the current session. Providers may use credits. Before repeating a timed-out request, check your provider's run history.

## Listening

- Tap a track or cover to play or pause. Tap the mini-player artwork or title to open **Now Playing**. Drag the timeline to seek. Shuffle plays every track once before any repeats. Previous goes back to the start of a track, or to the one before it within the first three seconds. Repeat cycles through off, all and one track.
- **Play all** follows the current collection and sort order. Tap the plus beside a track, or its three dots on a phone, to add it to the queue. **Play next** in the same menu puts it first. In **Now Playing** on a phone, drag the cover down to close it. Open the list icon at the top to play, move, remove or clear queued tracks. The queue takes priority over normal playback.
- **Connect** lets every device signed into your account see what's playing and control it. Tap the speaker icon at the top, in the player or in Profile → **Connected devices** to see devices that have Apollo open. Choose one to move playback there, with the same track, position, queue, shuffle, repeat and volume. When music plays elsewhere, a banner shows the device. Your controls then act on that device until you tap **Switch to this device**. Each browser shows up as one device. If Apollo is open in several tabs, only one plays at a time. The others show **Playing in another tab** and a **Play in this tab** button. Tap the pencil next to **This device** to rename it. A browser may need a tap before audio can start.
- On desktop, when focus is outside a control, Space plays or pauses, the arrow keys seek ten seconds and Shift plus an arrow skips tracks. On supported devices, lock-screen media controls can also control playback.

## What stays where

| Location | Data |
| --- | --- |
| Your Apollo account | Uploaded music, saved recordings, covers, favorites, playlists, play counts, your design and an encrypted Apify connection if enabled |
| This browser on this device | Your volume, list or grid view, and a copy of your song list and playlists for a faster start. The copy is removed when you sign out. |
| Current open session | Queue, current playback, speed, search results and an optional Yout key |
| Your Apollo account, briefly | The last playing track, position, queue and active device for Connect. It's ignored after 30 minutes paused or 2 hours playing. |
| Device storage | Files explicitly downloaded through the browser |

In Safari on iPhone, tap **Share → Add to Home Screen**. In Chrome on Android, use **Install app** or **Add to Home screen**. The website still opens without a connection and shows your library, but Apollo needs internet access to search, stream account tracks, upload and convert music. Download files separately if you need to listen offline.

**Lock screen shortcuts** come with the iPhone app, installed with Sideloadly or SideStore, not with the Home Screen bookmark. Hold down on the lock screen, tap **Customize**, then add Apollo, Search, Favorites or Daily Mix under the clock (iOS 16 or later) or in the bottom corners (iOS 18 or later). Daily Mix starts playing when Apollo opens. If the installer asks about app extensions, keep them.

## How it's built

Apollo uses Next.js, React and TypeScript. GitHub hosts the source. Vercel serves the web app and handles sign-in, a Neon Postgres database keeps accounts and library data ([schema](database/schema.sql)), a private Cloudflare R2 bucket holds the music, and Render hosts the audio service with yt-dlp and FFmpeg. See [YouTube import setup](YOUTUBE-IMPORT.md) for deployment details.

The website needs these settings on Vercel. Enter the secret ones there yourself; they never belong in this repository.

| Setting | What it is |
| --- | --- |
| `DATABASE_URL` | The Neon connection string for the `apollo_app` role |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | The Cloudflare account and the private bucket |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | An R2 API token that can read and write only that bucket |

The bucket's CORS rules must allow `GET` and `PUT` from the site's address, with the `Content-Type` and `Range` headers. Without the R2 settings the library still opens, but songs can't play. `/api/health?all` shows whether both are connected.

Accounts can't be created on the site, and a forgotten password can't be reset by email.

The files under `supabase/` describe the database Apollo used before. They are no longer run.
