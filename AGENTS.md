# Quadra — agent rules

## Vocab imports (do not ask again)

These are standing preferences for this repo. Apply on every vocab import without re-prompting.

1. **Translate missing sides — add anyway.**  
   If a note has only English, or only Japanese/Korean/Chinese (or only a reading), the user does not know the translation. **Translate the missing side and add the card.** Never skip a headword because one side is blank. Target language → `term`, English → `meaning`. Infer language from the deck they named or the note’s script.

2. **Skip duplicates; group similar words.**  
   Match on the target-language term (ignore parenthetical readings and spacing). If it already exists, skip.  
   When notes contain many near-synonyms, shade/variation sets, or tightly related phrases (e.g. airline names, 画画 / 画油画 / 画得很好), **merge them into one flashcard** instead of creating a pile of tiny overlapping cards. Put the main form in `term`, list the clustered forms in `notes` (with a short example). Truly distinct senses stay separate (e.g. 都会 vs 都会と田舎の間).  
   Do **not** add a separate card for a simple derivative of a word already in the deck (e.g. skip 伝統的な / “traditional” if 伝統 / “tradition” exists — mention 伝統的な on the 伝統 card instead). Same for obvious noun↔な-adjective pairs and other transparent inflections.  
   **Exception — Chinese colors:** each color word (粉色、紫色、灰色、红色, etc.) and shade words 浅 / 深 get their **own** flashcard; do not cluster them.

3. **Audio on every new card.**  
   Generate TTS for `term`, upload via `/api/media/upload`, set `audioKey` + `audioSource: "tts"`. Never finish an import with silent new cards.  
   For short Japanese katakana loanwords, prefer hiragana input and a slightly slower rate (about `-20%`) so playback does not sound rushed.

4. **Every card gets a simple example + usage context.**  
   In `notes`, always include: (1) one short example sentence in the target language using the word naturally, (2) its English translation on the next line, (3) a brief note on how the word is generally used when that isn’t obvious from the gloss (register, near-synonyms, “not X”, common collocations).  
   Never leave provenance in notes: no `From class notes`, dates (`9/30`), `From sticky notes.`, “quote/unquote,” or “translated per import rules.” Replace those with a real example + usage context; keep only useful linguistic disambiguation from the source.  
   Never use meta placeholders that name the word instead of using it — e.g. `これは〜の例です` / “This is an example of X” / “Kanji compound for X.” Write a real sentence a learner would hear or say.

4b. **Phrases get a word breakdown.**  
   If the term is a phrase, idiom, or multi-word expression (not a single dictionary word), add a `Breakdown:` line after the translation that glosses each content word/morpheme (e.g. `Breakdown: 귀가 = ears · 어둡다 = to be dark → “ears are dark” = hard of hearing / didn’t catch it`). Keep particles brief when they matter for the meaning.

4c. **Japanese multi-kanji terms get a kanji breakdown.**  
   When the Japanese `term` has two or more kanji, add a `Breakdown:` line glossing each kanji’s contribution (e.g. `Breakdown: 機 = opportunity/machine · 会 = meet → opportunity`). Also add a short usage-context line when notes are example-only. Keep hiragana readings in examples (rule 5); do not use romaji.

5. **Japanese examples: hiragana furigana, never romaji.**  
   In example sentences, put readings for harder kanji in parentheses as **hiragana** only (e.g. `彼（かれ）の話（はなし）`). Do **not** add a romaji transliteration of the sentence (`Nihongo ga…`, `Ōame de…`). Never use English romaji in those parentheses (`kare`, `hanashi`). Keep the English translation on its own line after the Japanese.

5b. **Chinese cards get pinyin (reading + notes).**  
   Put tone-marked pinyin in `reading` for every Chinese card (e.g. `zhǔn bèi shèng dàn jié le`). Space syllables; keep list separators like `／` in the reading when the term is a cluster.  
   In `notes`, because the learner may not read characters yet: put a full pinyin line under every Chinese example sentence, and add `(pinyin)` after Chinese words/phrases in Breakdown and usage-context lines.

6. Prefer the live cloud store of **your own deployment** (`$QUADRA_APP_URL/api/store`) so cards show up in study immediately. If `QUADRA_APP_URL` isn't set, ask the user for their app's URL — never write to someone else's deployment. See "Adding cards to a live deployment" below.
7. Card orientation: English (`meaning`) front; target language (`term`) back — including Korean Hangul as the target script.

8. Study uses an Anki-style **new cards per day** cap (default **20** via `settings.anki.newCardsPerDay`). Do not remove or bypass this when changing queue logic. New cards must be **interleaved with reviews** (not dumped first); learning steps return mid-session. Same queue rules for every language/deck.
Also mirrored in `.cursor/rules/vocab-imports.mdc` (`alwaysApply: true`).

## Adding cards to a live deployment

The API has no auth layer of its own; these steps work against any deployment you are allowed to write to.

1. **Dedupe:** `GET $QUADRA_APP_URL/api/store` returns every deck, card and review. Find the deck id by `language` (`ja`, `ko`, `zh`) and compare terms per rule 2.
2. **Audio:** generate an MP3 of the term (e.g. `edge-tts --voice ja-JP-NanamiNeural`, `ko-KR-SunHiNeural`, `zh-CN-XiaoxiaoNeural`; for Japanese prefer the hiragana reading). Upload it with `POST /api/media/upload`, body = raw bytes, headers `content-type: audio/mpeg` and `x-filename: tts_<lang>_v2_<cardId>.mp3`. Use the returned `audioKey`.
3. **Cards:** `POST /api/cards/upsert` with `{"cards":[...]}`. Each card needs `id`, `deckId`, `term`, `reading`, `meaning`, `notes`, `audioKey`, `audioSource: "tts"`, `imageKey: null`, `deletedAt: null`, `createdAt`/`updatedAt` (ISO), and new-card `anki` state: `{"phase":"new","due":<now>,"ease":2.5,"reps":0,"lapses":0,"intervalDays":0,"learningStep":0,"lastReview":null}`. This endpoint only adds/updates — it never deletes other cards.
4. **Verify:** re-fetch the store and confirm the ids are present and each `GET /api/media/<audioKey>` returns `audio/mpeg`.
5. **Delete** (only duplicates you created): upsert the same card with `deletedAt` set — a soft delete.

## Stack reminders

- Monorepo: `apps/web` (Next.js), `apps/mobile` (Expo), `packages/shared` (Anki SM-2).
- See `apps/web/AGENTS.md` / `apps/mobile/AGENTS.md` for framework-specific notes.
