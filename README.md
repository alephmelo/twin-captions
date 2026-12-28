# Twin Captions

Pick two subtitle tracks for the same video on desktop YouTube or Netflix. Either line can use any language the player offers. Optional offline packs translate words and captions into English in Brave, without a Twin Captions account or API key.

## Install in Brave

If you cloned the repository or downloaded GitHub’s source ZIP, open the project directory in a terminal and build the extension with Node.js 24 and npm.

```sh
npm ci
npm run build
```

This creates the `extension` directory. If you already have a packaged `twin-captions.zip`, extract it and skip the build.

1. Open `brave://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `extension` or the extracted directory containing `manifest.json`. Keep the directory in place.
3. Refresh any existing YouTube or Netflix tabs. On a video, press **Option+C** on a Mac or **Alt+C** elsewhere, or click the Twin Captions icon in the toolbar.
4. Switch on **Twin Captions**. Select either row to search by language name or code. Use the button to the left of the pair to swap languages. Choose **Off** on the bottom row for one line.

The extension starts off. It remembers your choices locally and tries to reuse the pair on the next title.

**Updating an existing install** — Click **Reload** on the Twin Captions card in `brave://extensions`. Refresh each open YouTube or Netflix tab once when you’re ready to resume with the new version. Your saved words and language choices stay in place.

If Brave reports `Extension context invalidated` after an update, a tab may still be running an older copy. Refresh that tab. Starting with 0.4.4, Twin Captions releases the player and restores its subtitle settings when the extension disconnects. It leaves the video running until you choose to refresh.

**Try it on YouTube.** Open [Angela Duckworth’s talk](https://www.youtube.com/watch?v=H14bBuluwB8&t=47s). Select Japanese and English, then replace English with Arabic. Try swapping the pair and jumping to a different line in **Transcript**. What YouTube serves can vary by session.

**Try it on Netflix.** Open [the Stranger Things title page](https://www.netflix.com/title/80057281) and expand its trailer. The Twin Captions button appears inside the expanded player. Try Japanese and English, then Brazilian Portuguese and Arabic. In an episode, choose either language from the same menu.

<img src="docs/player-menu.png" alt="The player controls with Japanese above English" width="320"> <img src="docs/settings.png" alt="Settings with live controls for text size, caption width, height and background" width="320">

## Offline English

1. Open **Offline** in the toolbar popup or player menu. You can download packs from the toolbar without playing a video.
2. Search by language name or code and click **Download** next to the language you’re learning. Each pack translates from that language into English. Closing the menu leaves downloads running. The size shown is the space needed on disk.
3. Click a subtitle word to see its English meaning and the translated sentence in the video. Japanese readings and dictionary entries still work without a translation pack.
4. For a full translated line, select the source subtitle under **Languages**, then choose **English** under **On this device** for the other line. If you haven’t picked a second language and the video lacks an English track, Twin Captions can select offline English for you. An existing English track, your chosen language pair and **Off** are respected.

<img src="docs/offline.png" alt="Offline tab showing installed Portuguese and Traditional Chinese packs" width="320"> <img src="docs/translation.png" alt="A Portuguese word with its English translation and example sentence" width="315">

The 54 packs cover the released desktop models in the bundled catalog. Portuguese covers both Brazilian and European tracks. Simplified and Traditional Chinese use separate packs. English is the only offline translation target. The original YouTube and Netflix language choices still work in either direction.

Generated English follows the source track’s timing, even when you swap lines. Adjust the original line to move both. The transcript translates rows as you scroll. Search matches the original text and English translations already loaded. A live caption can take a moment to translate. Translation needs a readable subtitle, transcript or imported file. It cannot transcribe audio.

Use **Cancel** to stop a download, **Retry** after a failed transfer or **Remove** to free space. On removal, a generated line falls back to the video’s English track when available. Saved words remain on your device.

## Watch and study

- **Languages** separates subtitles from automatically generated captions, closed captions and YouTube auto-translations. Search by a name or language code, such as `ja` or `pt-BR`. The file icon beside a row imports a subtitle file into that row. You can also drop the file onto the row in the player.
- **Caption size** changes both lines in 5% steps from 60% to 170%. Hover over the Twin Captions icon in the player or open **Languages** and use **−** and **+**. Click the percentage to reset to 100%. Brave remembers your size for both sites.
- **Match bottom line to top** is on by default for two full Netflix subtitle tracks. If one language splits a sentence in two, both parts stay with the matching line in the player and transcript. Swap the languages to change which line sets the pace. Matching uses timing, so translations that divide dialogue differently can still disagree. Turn it off under **Languages → Adjust timing** to use the original intervals.
- **Adjust timing** shifts either timed line in quarter-second steps. Positive values display the line later. Different offsets suspend automatic matching. Tap the numbers to reset. Offsets and imported subtitles belong to the current title.
- **Transcript** searches both languages. Select a line to play from there. Replay, loop, change speed or enable **Pause after each line**. Timing follows the first line with timestamped text. On Netflix, both captions stay clickable at an automatic pause. The player bridges tiny gaps between captions while leaving longer silences blank.
- **Settings** applies changes immediately, even while the video is paused. Drag **Text size**, **Caption width**, **Height** or **Background** in the player or toolbar popup to preview both lines. The player menu moves out of the way during a drag. Click a percentage to reset that setting. Set **Background** to 0% for text only.
- **Caption width** starts on **Auto**, which keeps the subtitle file’s line breaks. Choose 30–100% of the video width to let both languages wrap to fit. Try 75% if short lines are taking up too much vertical space. Click the percentage to return to **Auto**. If a long caption would run off the screen, Twin Captions temporarily moves it down or reduces its size. Your saved settings stay the same.
- **Show bottom line** can reveal the translation only on pause or on request for listening practice. **Pause over subtitles** pauses when the pointer enters a caption.
- **Interface font** changes the popup, player menu, transcript, word cards and saved words together. The default **Sans + serif** pairs Source Sans 3 controls with Source Serif 4 headings. Choose **Source Sans 3**, **Source Serif 4** or **System** to use one font throughout the interface.
- **Subtitle font** controls the two caption lines independently of the interface. Choose Source Sans 3, Source Serif 4 or your system font. Japanese uses matching system fonts for the kana and kanji. **Bottom line tone** offers White, Soft white and Silver. The default is Soft white.
- **Click a word** on either line or its Japanese reading to pause and inspect it, including in fullscreen. Closing the card resumes a video that was playing and leaves a paused video paused. Japanese segmentation, hiragana, romaji and English glosses work offline. Readings and definitions can be wrong, especially for names. Local pronunciation appears when the browser has a matching on-device voice.
- **Translate** is an optional Google Translate link for languages without an installed pack. It opens the word and sentence on separate lines using the other subtitle language as the target. With a pack, the card displays English directly. Context comes from the current caption, so a sentence that continues into the next caption may be incomplete. The highlighted meaning can cover several words or be wrong.
- **Save word** keeps the word and its example lines. Open **Saved words** at the top of the menu and use the pencil to add a note. Search and language filters apply to both **Review** and **Export TSV**. In a review, **Again** puts the word at the end of the deck. Review progress lasts for that session.

<img src="docs/lookup.png" alt="Japanese and English captions, a local dictionary entry for cat and the quick size controls" width="660">

| Shortcut | Action |
| --- | --- |
| Alt + C | Open or close the player menu |
| Alt + − or Alt + = | Decrease or increase both captions. Hold to keep resizing. |
| Alt + 0 | Reset caption size to 100% |
| Alt + R | Reveal the hidden line until it changes |
| Alt + ←, ↓, → | Previous line, replay, next line |
| Esc | Back out of a picker or close the current panel |
| Space, then ← or → | Show a flashcard answer, then mark Again or Got it |

On macOS, Alt is the Option key. If a browser shortcut takes precedence, use the same controls in the player menu.

## Availability and troubleshooting

- **YouTube** supplies both its own tracks and the list of [auto-translation targets](https://support.google.com/youtube/answer/100078?hl=en). When available, auto-translation uses the other selected track as the source, or another translatable source if needed. If the caption response is empty, the extension checks for a transcript in the requested language. This also works with the combined Chapters and Transcript layout. It can briefly open and close the transcript panel for menu-specific choices. Transcript timing is approximate. An auto-translation needs text from the native player.
- **Netflix** supports expanded public previews and regular playback. Shows and films still require normal viewing access. Its [available languages](https://help.netflix.com/en/node/101798) vary by title, episode, region and profile. When a language appears twice, choose the full track for dialogue. **Selected scenes only** covers parts of a video. Some subtitle files load only after the player selects the language. Twin Captions restores your original selection after loading them. Image-only or inaccessible subtitles cannot be used as a second text track.
- **Waiting for player captions** means the player has been asked for visible text. Wait for dialogue. If a track stays blank, check the service’s CC or subtitle menu, press **Retry**, choose another language or import a file. At most one line can mirror live player text. A mirrored line on its own has no searchable timeline or cue controls.
- **Import** accepts SRT, WebVTT, TTML, DFXP, plain YouTube caption XML/JSON3 and text dialogue in SSA/ASS up to 8 MiB per file. Use names such as `lesson.ja.ass` or `lesson.pt-BR.srt` so the extension can select the right word splitter and decoder. UTF-8 is preferred. UTF-16 with a byte-order mark and common legacy encodings such as Shift-JIS are also recognized. Style instructions, drawings and attachments are ignored.
- If another subtitle extension also draws text, try turning one of the overlays off. The Twin Captions switch restores the player’s subtitle controls.

## Privacy

The manifest declares local storage, an offscreen document for translation, and content scripts on `www.youtube.com` and `www.netflix.com` only. No analytics, cloud sync, extension account, browser history, cookie permission or Language Reactor service is used. Both typefaces and the translation engine are bundled locally. Video access still goes through the streaming service.

**Download** and **Retry** fetch model data from [Mozilla’s public model archive](https://github.com/mozilla/translations) on Google Cloud Storage. The host can see the requested files and your IP address. Downloads omit credentials and referrers. Twin Captions verifies the files and stores them in the extension’s IndexedDB. Translation runs locally. No caption, word, filename or video URL is sent to the model host. Translation failures never send your text to a cloud translation service.

Track selection can make the player request subtitle data. The extension also requests the subtitle or transcript choices supplied by YouTube or Netflix, including Netflix subtitle delivery hosts. It may read the original YouTube transcript to check whether the service silently returned it for a different language. It keeps recent track data in memory. A page may see text displayed on it. Imported files are parsed locally.

Preferences and words you explicitly save are kept in extension-local storage. Saving a word also saves its sentence and the other visible language as context. No video title or URL is stored with the word. Export anything you want to keep before removing the extension. The downloaded `twin-captions.tsv` contains your notes and saved captions in plain text.

Following **Dictionary** sends the word’s base form to Wiktionary. Following **Translate** sends the clicked word and its sentence to Google Translate, including when you click a word from an imported file. The text is part of the link and may appear in browser history. Opening the word card alone keeps the lookup local.

## Development

After installing the dependencies above, you can run the tests and create a packaged ZIP.

```sh
npm test
npm run test:live
npm run package
```

`npm test` exercises the unpacked extension in a disposable Brave profile. It uses a silent clip and controlled YouTube and Netflix pages, including caption requests, a transcript-language menu, delayed Netflix metadata and episode navigation. `npm run test:live` also downloads German and Japanese packs into temporary profiles, checks offline playback, and tests a public YouTube talk and an expanded Netflix trailer. It needs network access and signed-out player sessions offering the relevant languages. These checks can vary by region. Set `BROWSER_PATH` to choose another Chromium browser. Packaging uses `zip` and `unzip` and verifies an explicit list of extension files.

The ignored build outputs are `extension/` and `dist/twin-captions.zip`. The Japanese dictionary is built locally from pinned packages. Attribution and license files are in `extension/notices/`. See the [implementation and verification notes](docs/engineering.md) for what was inspected and tested.
