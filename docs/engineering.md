# Implementation and verification

## What I inspected

The installed [Language Reactor](https://chromewebstore.google.com/detail/language-reactor/hoombieeljmmljlkjmnheibnpciblicm) directory identified version 6.0.1. macOS allowed file metadata checks and blocked reading the contents directly. I inspected the official 6.0.1 Chrome distribution separately. All 13 JavaScript files had matching byte counts in the installed copy. Size matches alone cannot establish byte-for-byte identity.

The distribution has separate YouTube and Netflix page adapters, content scripts and a background worker. Its player scripts reference caption tracks, timed text and messaging between page and extension contexts. The language tools reference hiragana, romaji, dictionaries and online services. These observations describe the package structure. They do not establish which individual features are currently paid.

Twin Captions is an independent implementation. It does not include Language Reactor code, assets, credentials, subscription logic or server calls. It does not alter the installed extension.

## Playback architecture

- `src/player.js` runs on the page side. It exposes catalog, load, seek and release operations to the isolated content script. On Netflix it also reads the playback position and sets speed through the matching player. Watch pages use that player for play and pause. Expanded trailers use the video element for those two actions because repeated session pauses can unload a preview. Track identifiers are resolved against the current title. Requests do not accept caller-supplied network URLs.
- `src/youtube.js` asks YouTube to select captions and reads matching timed-text responses while a load is pending. Its short-lived cache is keyed by video, source track, kind, variant and target. `src/transcript.js` uses the title’s transcript button if the native caption response is empty. It can request a transcript using a language that appears in that title’s track list. It checks for a duplicate of the original text and for the expected writing system. The checks are heuristic. For specific variants the extension can also read a choice from YouTube’s own transcript menu.
- `src/netflix.js` examines decoded subtitle metadata using both [current and older property names](https://greasyfork.org/en/scripts/26654-netflix-subtitle-downloader/discussions/331896). It matches Netflix’s current media session to the video ID and also supports the watch player’s session list. Expanded trailers have their own video ID. The adapter retains subtitle descriptions and permitted text URLs separately for each episode. It accepts plain WebVTT and XML text, including [IMSC](https://partnerhelp.netflixstudios.com/hc/en-us/articles/360053755033-Netflix-IMSC-1-1-Text-Profile). It does not modify playback manifests, request video files, or decrypt media. Direct text requests omit credentials and reject redirects.
- `src/content.js` follows the visible player, video clock and navigation. A newer selection invalidates pending work. `src/cues.js` parses timestamps, orders overlapping cues and supplies the time index used by the overlay and transcript.
- The Netflix session clock updated in roughly quarter-second steps during public trailer playback. Twin Captions measures the difference between the episode position and the video element on `timeupdate`, then follows the video clock between updates. If the session has no clock, the video supplies the time directly. Both subtitle lines, replay and transcript highlighting use this position.
- `src/overlay.js` mounts above the Netflix controls and positions the interface within the video bounds. It moves the same interface into a nested fullscreen player or a replacement watch surface. Only the active player’s native captions are hidden or mirrored. Line breaks remain word boundaries in mirrored subtitles.
- `src/panel.js` renders both the toolbar popup and the in-player controls. The extension service worker loads its packaged Japanese tokenizer and dictionary on demand. The saved-word list and personal notes live in the extension’s private library page.

## Checks and boundaries

Live, signed-out Brave sessions rendered English and Japanese on a public YouTube talk with both the standalone transcript and combined chapters interfaces. The live checks also exercised Arabic and Japanese, switched the order, sought from 0:47 to 1:42 and checked the changed text in both scripts. They verified distinct Brazilian and European Portuguese transcripts. The observed fallback used YouTube transcript timing. YouTube’s automatic translations were tested with controlled player responses.

A live Netflix check used the expanded public trailer on the [Stranger Things title page](https://www.netflix.com/title/80057281). It loaded Japanese and English, changed speed, sought from the transcript, opened a Japanese reading while paused and clicked an English word during playback. It checked pause and resume, looked up words after two consecutive automatic pauses, swapped the pair, loaded Brazilian Portuguese with Arabic and verified restoration of the original subtitle selection. The larger background videos were left alone. No personal Netflix account was accessed. Signed-in episode playback remains unverified.

Controlled Netflix tests use a real Brave video element and a simulated session. They exercise a three-second difference between the media and episode clocks, missing and coarse clock readings, transparent controls above the video, fullscreen, resizing and moving the player, and background or preloaded videos. They also cover WebVTT and TTML, regional choices, subtitle URLs delivered only after selection, native text with line breaks, scene-only options and delayed catalog updates during a loop or word lookup.

The controlled suite also covers local SRT, WebVTT and Shift-JIS ASS imports, automatic pausing, looping, transcription fallback, rapid switching, pre-roll behavior, caption visibility, small players, Japanese readings, word review, export and deletion. The short solid-color test video has no audio and was created for these tests.

The service integrations use changing player interfaces. When a provider stops supplying text for a choice, the extension can retain the working line and accept a local file on the other. It does not guarantee every language on every title.

## Typography

The build embeds [Source Sans 3](https://fontsource.org/fonts/source-sans-3) and [Source Serif 4](https://fontsource.org/fonts/source-serif-4) as local WOFF2 subsets. The content script registers the font faces under extension-specific names so the player overlay can use them inside its shadow root. The popup and library use the same stylesheet. These fonts require no web service or new browser permissions. Both SIL Open Font License notices ship with the extension.

The interface and subtitle preferences are independent. The mixed interface uses Source Sans 3 for controls and Source Serif 4 for headings and vocabulary. The popup and library listen for preference changes even when no player is active. Earlier Geist subtitle selections migrate to Source Sans 3. Tests check the loaded fonts, switch the interface during a review, and verify both settings after a reload.

## Third-party data

- [kuromoji.js](https://github.com/takuyaa/kuromoji.js), IPADIC and doublearray provide the local Japanese tokenizer. [WanaKana](https://github.com/WaniKani/WanaKana) converts readings.
- The adapted Japanese dictionary uses [@langle/ja](https://www.npmjs.com/package/@langle/ja) and [@langle/ja-en](https://www.npmjs.com/package/@langle/ja-en). It retains the first reading, alternate spellings and up to two abbreviated English meanings. These packages credit JMdict, Wiktionary and other contributors and include some AI-generated definitions. The adapted dictionary is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The build copies the upstream credits and notices into the installation folder.
