"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deckStats,
  insertLearningIntoQueue,
  shouldRequeueInSession,
  type Card,
  type Rating,
} from "@quadra/shared";
import { EditCardModal } from "@/components/EditCardModal";
import { FitText, useStudyDisplayMaxPx } from "@/components/FitText";
import { RatingBar } from "@/components/RatingBar";
import { PillButton } from "@/components/ui";
import { mediaUrl, mediaUrls } from "@/lib/media-url";
import { useQuadra } from "@/lib/store";

/** Map a key event to a study rating — j k l ; (and Anki 1–4). */
function ratingFromKeyboard(e: KeyboardEvent): Rating | null {
  switch (e.code) {
    case "KeyJ":
    case "Digit1":
    case "Numpad1":
      return "again";
    case "KeyK":
    case "Digit2":
    case "Numpad2":
      return "hard";
    case "KeyL":
    case "Digit3":
    case "Numpad3":
      return "good";
    case "Semicolon":
    case "Digit4":
    case "Numpad4":
      return "easy";
    default:
      break;
  }
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "j" || key === "1") return "again";
  if (key === "k" || key === "2") return "hard";
  if (key === "l" || key === "3") return "good";
  if (key === ";" || key === "4") return "easy";
  return null;
}

function isRealTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.dataset.quadraStudyHotkeys === "1") return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function StudyView({ deckId }: { deckId?: string }) {
  const cards = useQuadra((s) => s.cards);
  const decks = useQuadra((s) => s.decks);
  const reviews = useQuadra((s) => s.reviews);
  const anki = useQuadra((s) => s.settings.anki);
  const getDue = useQuadra((s) => s.getDue);
  const rateCard = useQuadra((s) => s.rateCard);
  const setRoute = useQuadra((s) => s.setRoute);

  const [queue, setQueue] = useState<Card[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [startedAt] = useState(() => Date.now());
  const [flash, setFlash] = useState<string | null>(null);
  const [editingCard, setEditingCard] = useState<Card | null>(null);
  const flashTimer = useRef<number | null>(null);

  const hotkeyRef = useRef<HTMLInputElement>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const revealedRef = useRef(revealed);
  const editingRef = useRef(false);
  const currentRef = useRef<Card | undefined>(undefined);
  const playAudioRef = useRef<() => void>(() => undefined);
  const revealRef = useRef<() => void>(() => undefined);
  const rateRef = useRef<(rating: Rating) => void>(() => undefined);
  const openEditRef = useRef<() => void>(() => undefined);

  const current = queue[0];
  const deck = decks.find((d) => d.id === (deckId || current?.deckId));
  const stats = deck ? deckStats(cards, deck.id, new Date(), anki, reviews) : null;
  const totalSession = doneCount + queue.length;
  const progress = totalSession === 0 ? 1 : doneCount / totalSession;

  const audioUrl = useMemo(() => mediaUrl(current?.audioKey), [current]);
  const imageUrls = useMemo(() => mediaUrls(current?.imageKey), [current]);
  const displayMaxPx = useStudyDisplayMaxPx(28, 34);

  const focusHotkeys = useCallback(() => {
    const el = hotkeyRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
  }, []);

  const stopAudio = useCallback(() => {
    const el = audioElRef.current;
    if (el) {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // Ignore if metadata isn't ready yet.
      }
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const audioHrefFor = useCallback(
    (url: string | null | undefined, card: Card | undefined) => {
      if (!url || !card) return null;
      // Absolute URL — relative src can fail on some mobile WebViews.
      // Cache-bust helps when a regenerated clip replaced the same key.
      const absolute = new URL(url, window.location.href);
      absolute.searchParams.set("v", card.audioKey ?? card.id);
      return absolute.href;
    },
    [],
  );

  const playAudio = useCallback(() => {
    if (!current) return;
    const spoken = speakableTerm(current.term, current.reading, deck?.language);
    const href = audioHrefFor(audioUrl, current);

    if (href) {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      // One shared element for the whole session: iOS only lets a page play
      // from an element that has started inside a tap, so reusing it keeps
      // later retries (outside the gesture) allowed.
      const el = sharedAudio();
      audioElRef.current = el;
      if (el.src !== href) {
        el.src = href;
      } else {
        el.pause();
        try {
          el.currentTime = 0;
        } catch {
          // Ignore if metadata isn't ready yet.
        }
      }

      let finished = false;
      const fallback = () => {
        if (finished) return;
        finished = true;
        void speakFallback(spoken, deck?.language);
      };
      const stillCurrent = () => !finished && el.src === href;

      const tryPlay = (allowRetry: boolean) => {
        if (!stillCurrent()) return;
        void el
          .play()
          .then(() => {
            finished = true;
          })
          .catch(() => {
            if (!allowRetry || !stillCurrent()) return;
            // Another app (music, podcast, call) can leave the element stuck
            // after it takes the audio session. Reload the same element and
            // try once more before falling back to the device voice.
            el.load();
            void el
              .play()
              .then(() => {
                finished = true;
              })
              .catch(fallback);
          });
      };

      if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        tryPlay(true);
      } else {
        // Still invoke play() in the flip gesture turn — this is what unlocks
        // the element on iOS even before canplay fires.
        tryPlay(false);
        el.addEventListener("canplay", () => tryPlay(true), { once: true });
        el.addEventListener("error", fallback, { once: true });
        window.setTimeout(() => {
          if (!stillCurrent()) return;
          if (!el.paused) {
            finished = true;
            return;
          }
          if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            tryPlay(true);
          } else {
            fallback();
          }
        }, 1500);
      }
      return;
    }

    stopAudio();
    void speakFallback(spoken, deck?.language);
  }, [audioHrefFor, audioUrl, current, deck?.language, stopAudio]);

  const reveal = useCallback(() => {
    if (revealedRef.current) return;
    revealedRef.current = true;
    setRevealed(true);
    // Play in the same user-gesture turn as the flip (click / Space),
    // before any focus work that can break autoplay on iOS Safari.
    playAudio();
    requestAnimationFrame(() => focusHotkeys());
  }, [focusHotkeys, playAudio]);

  const openEdit = useCallback(() => {
    const card = currentRef.current;
    if (!card) return;
    stopAudio();
    setEditingCard(card);
  }, [stopAudio]);

  const closeEdit = useCallback(() => {
    setEditingCard(null);
    requestAnimationFrame(() => focusHotkeys());
  }, [focusHotkeys]);

  const handleRate = useCallback(
    (rating: Rating) => {
      const card = currentRef.current;
      if (!card) return;
      stopAudio();
      const updated = rateCard(card.id, rating);
      const labels: Record<Rating, string> = {
        again: "Again",
        hard: "Hard",
        good: "Good",
        easy: "Easy",
      };
      let detail = labels[rating];
      if (updated) {
        if (shouldRequeueInSession(updated)) {
          const due = new Date(updated.anki.due);
          const mins = Math.max(
            1,
            Math.round((due.getTime() - Date.now()) / 60000),
          );
          detail = `${labels[rating]} · back in ${mins}m`;
        } else {
          const days = updated.anki.intervalDays;
          detail =
            days < 1
              ? labels[rating]
              : `${labels[rating]} · next in ${days}d`;
        }
      }
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
      setFlash(detail);
      flashTimer.current = window.setTimeout(() => setFlash(null), 1200);

      setDoneCount((n) => n + 1);
      setRevealed(false);
      setQueue((q) => {
        const rest = q.slice(1);
        if (updated && shouldRequeueInSession(updated)) {
          // Park the learning step where its delay lands — not behind every new card.
          return insertLearningIntoQueue(rest, updated);
        }
        return rest;
      });
      requestAnimationFrame(() => focusHotkeys());
    },
    [rateCard, focusHotkeys, stopAudio],
  );

  revealedRef.current = revealed;
  editingRef.current = editingCard != null;
  currentRef.current = current;
  playAudioRef.current = playAudio;
  revealRef.current = reveal;
  rateRef.current = handleRate;
  openEditRef.current = openEdit;

  const handleHotkeyEvent = useCallback((e: KeyboardEvent) => {
    if (editingRef.current) return;
    if (isRealTypingTarget(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!currentRef.current) return;

    const code = e.code;

    if (code === "KeyE") {
      e.preventDefault();
      e.stopPropagation();
      openEditRef.current();
      return;
    }

    if (code === "KeyA" || code === "KeyR") {
      e.preventDefault();
      e.stopPropagation();
      playAudioRef.current();
      return;
    }

    if (!revealedRef.current) {
      const wantsReveal =
        code === "Space" ||
        code === "Enter" ||
        e.key === "Enter" ||
        ratingFromKeyboard(e) != null;
      if (wantsReveal) {
        e.preventDefault();
        e.stopPropagation();
        revealRef.current();
      }
      return;
    }

    const rating = ratingFromKeyboard(e);
    if (rating) {
      e.preventDefault();
      e.stopPropagation();
      rateRef.current(rating);
    }
  }, []);

  useEffect(() => {
    setQueue(getDue(deckId));
    setRevealed(false);
    setDoneCount(0);
    setEditingCard(null);
    requestAnimationFrame(() => focusHotkeys());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh when deck or card count changes
  }, [deckId, cards.length]);

  // Keep the current study card in sync after in-session edits / deletes.
  useEffect(() => {
    setQueue((q) => {
      if (q.length === 0) {
        // Soft-deletes don't change cards.length, so the mount effect won't
        // rebuild — refill from due when the session queue was emptied by deletes.
        const more = getDue(deckId);
        return more.length ? more : q;
      }
      const headId = q[0]?.id;
      let changed = false;
      let headRemoved = false;
      const next: Card[] = [];
      for (const item of q) {
        const fresh = cards.find((c) => c.id === item.id && !c.deletedAt);
        if (!fresh) {
          changed = true;
          if (item.id === headId) headRemoved = true;
          continue;
        }
        if (deckId && fresh.deckId !== deckId) {
          changed = true;
          if (item.id === headId) headRemoved = true;
          continue;
        }
        if (fresh.updatedAt !== item.updatedAt) {
          changed = true;
          next.push(fresh);
        } else {
          next.push(item);
        }
      }
      // Deleting the current card frees a new-card slot (if unanswered) and
      // must not leave reveal=true. Rebuild from due so the next new card
      // fills that slot instead of ending the session early.
      if (headRemoved) {
        revealedRef.current = false;
        setRevealed(false);
        stopAudio();
        return getDue(deckId);
      }
      return changed ? next : q;
    });
    setEditingCard((editing) => {
      if (!editing) return editing;
      const stillExists = cards.some((c) => c.id === editing.id && !c.deletedAt);
      if (!stillExists) {
        requestAnimationFrame(() => focusHotkeys());
        return null;
      }
      return editing;
    });
  }, [cards, deckId, focusHotkeys, getDue, stopAudio]);

  // Prefetch the current card's audio (same cache-busted URL as playAudio)
  // so flip can reuse a buffered element instead of waiting on the network.
  useEffect(() => {
    stopAudio();
    const href = audioHrefFor(audioUrl, current);
    if (!href) {
      audioElRef.current = null;
      return;
    }
    const el = sharedAudio();
    if (el.src !== href) el.src = href;
    audioElRef.current = el;
    return () => {
      el.pause();
    };
  }, [audioHrefFor, audioUrl, current, stopAudio]);

  // Window capture listener as backup; primary path is the IME-disabled input
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      handleHotkeyEvent(e);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [handleHotkeyEvent]);

  // Keep the hotkey trap focused while studying (unless user is in a real field)
  useEffect(() => {
    function onFocusIn(e: FocusEvent) {
      if (editingRef.current) return;
      if (!currentRef.current) return;
      if (isRealTypingTarget(e.target)) return;
      const t = e.target;
      if (t instanceof HTMLElement && t.dataset.quadraStudyHotkeys === "1") return;
      requestAnimationFrame(() => focusHotkeys());
    }
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [focusHotkeys]);

  // If the local queue emptied (often after deletes) but today's due set still
  // has cards — e.g. freed new-card slots — keep studying instead of Done.
  useEffect(() => {
    if (queue.length > 0) return;
    const remainingDue = getDue(deckId);
    if (!remainingDue.length) return;
    revealedRef.current = false;
    setRevealed(false);
    setQueue(remainingDue);
    requestAnimationFrame(() => focusHotkeys());
  }, [queue.length, deckId, getDue, focusHotkeys, cards, reviews]);

  if (!current) {
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    const limit = anki.newCardsPerDay ?? 20;
    const newLeftInPile =
      stats && stats.neu > stats.newDue ? stats.neu - stats.newDue : 0;
    // Still due today (effect will refill) — avoid a false "Done" flash.
    if (stats && stats.due > 0) {
      return (
        <div className="flex h-full items-center justify-center p-8 text-[14.5px] text-stone">
          Loading next cards…
        </div>
      );
    }
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-md rounded-[26px] bg-card px-10 py-12 text-center shadow-sm">
          <div className="mx-auto mb-6 flex h-10 w-10 items-center justify-center rounded-full bg-field">
            <span className="h-3 w-3 rounded-full bg-oxblood" />
          </div>
          <h2 className="font-serif text-[34px]">Done for today</h2>
          <p className="mt-3 text-[14.5px] text-stone">
            {doneCount} cards answered in {minutes} minute{minutes === 1 ? "" : "s"}.
          </p>
          {newLeftInPile > 0 ? (
            <p className="mt-3 text-[13.5px] text-stone">
              {newLeftInPile} new card{newLeftInPile === 1 ? "" : "s"} still in the
              pile — Anki-style limit is {limit} new card{limit === 1 ? "" : "s"}/day,
              so the rest wait until tomorrow.
            </p>
          ) : null}
          <div className="mt-8 flex justify-center gap-2">
            <PillButton variant="ghost" onClick={() => setRoute({ name: "today" })}>
              Back to Today
            </PillButton>
            {deck ? (
              <PillButton
                variant="oxblood"
                onClick={() => setRoute({ name: "deck", deckId: deck.id, tab: "stats" })}
              >
                See your stats
              </PillButton>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-w-0 flex-col overflow-hidden"
      onMouseDown={(e) => {
        if (isRealTypingTarget(e.target)) return;
        // Don't steal clicks from buttons — but refocus hotkeys after
        requestAnimationFrame(() => focusHotkeys());
      }}
    >
      {/*
        Password + lang=en disables CJK IMEs on most OSes so j/k/l reach us
        as raw keydowns instead of starting pinyin composition (which is why
        semicolon worked — it isn't a pinyin letter — while j/1 did not).
      */}
      <input
        ref={hotkeyRef}
        data-quadra-study-hotkeys="1"
        type="password"
        lang="en"
        inputMode="none"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label="Study shortcuts"
        value=""
        onChange={() => {
          /* keep empty */
        }}
        className="pointer-events-none absolute h-px w-px opacity-0"
        tabIndex={0}
      />

      <div className="shrink-0 px-5 pt-5 md:px-8 md:pt-8">
        <div className="mb-3 h-[3px] overflow-hidden rounded-full bg-stone/30">
          <div
            className="h-full rounded-full bg-oxblood transition-all"
            style={{ width: `${Math.max(6, progress * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-3 text-[14.5px]">
          <span className="font-medium">{deck?.name ?? "All decks"}</span>
          <div className="flex items-center gap-3">
            <span className="text-stone">
              {flash ? (
                <span className="font-medium text-oxblood">{flash}</span>
              ) : stats ? (
                stats.neu > stats.newDue
                  ? `${queue.length} due · ${stats.newDue} new today (${stats.neu} in pile)`
                  : `${queue.length} due · ${stats.neu} new · ${stats.learning} learning`
              ) : (
                `${queue.length} left`
              )}
            </span>
            <button
              type="button"
              tabIndex={-1}
              title="Edit card (E)"
              aria-label="Edit card"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                openEdit();
              }}
              className="rounded-full border border-stone/40 bg-card px-3 py-1 text-[12px] font-medium text-ink transition hover:bg-field"
            >
              Edit
            </button>
          </div>
        </div>
      </div>

      {/* Card scrolls; action footer stays pinned (esp. mobile long notes/images). */}
      <div className="mx-auto w-full min-w-0 max-w-2xl flex-1 overflow-y-auto overflow-x-hidden px-5 pb-4 pt-4 md:px-8">
        <div
          role="button"
          tabIndex={-1}
          onClick={() => {
            if (!revealed) reveal();
            else focusHotkeys();
          }}
          className="w-full min-w-0 cursor-pointer rounded-[20px] bg-card px-5 py-8 text-center shadow-sm outline-none md:px-8 md:py-10"
        >
          <div className="mb-8 text-[12px] text-stone">
            {current.anki.phase === "new" ||
            (current.anki.phase === "learning" && current.anki.reps === 0)
              ? "New"
              : current.anki.phase === "learning" || current.anki.phase === "relearning"
                ? "Learning"
                : "Review"}
          </div>
          <FitText
            maxPx={displayMaxPx}
            minPx={22}
            className="font-serif leading-snug text-ink"
          >
            {current.meaning}
          </FitText>
          {revealed ? (
            <>
              <div className="my-8 h-px bg-stone/30" />
              <div className="flex min-w-0 items-start justify-center gap-3">
                <FitText
                  maxPx={displayMaxPx}
                  minPx={22}
                  className="flex-1 font-serif leading-snug"
                >
                  {current.term}
                  {current.reading ? (
                    <span
                      className="font-sans text-stone"
                      style={{ fontSize: "0.6em" }}
                    >
                      {" "}
                      ({current.reading})
                    </span>
                  ) : null}
                </FitText>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Play audio"
                  title="Play audio (A)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    playAudio();
                  }}
                  className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-stone/50 text-ink transition hover:bg-field"
                >
                  <PlayIcon />
                </button>
              </div>
              {imageUrls.length ? (
                <div
                  className={
                    imageUrls.length > 1
                      ? "mt-6 grid grid-cols-2 gap-2"
                      : "mt-6"
                  }
                >
                  {imageUrls.map((src, i) => (
                    <div
                      key={`${src}-${i}`}
                      className="overflow-hidden rounded-[16px] bg-field"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={src}
                        alt=""
                        className="mx-auto max-h-44 w-full object-contain md:max-h-56"
                      />
                      {imageUrls.length > 1 ? (
                        <div className="px-2 py-1.5 text-center text-[11px] font-medium uppercase tracking-wide text-stone">
                          {i === 0 ? "Live fish" : "As sushi"}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {current.notes.trim() ? (
                <ExampleNotes notes={current.notes} />
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-t border-stone/25 bg-[#f3f3f0] px-5 py-3 md:px-8 md:pb-8 md:pt-4">
        <div className="mx-auto w-full max-w-2xl">
          {!revealed ? (
            <div>
              <PillButton
                variant="ink"
                className="w-full py-3.5"
                onMouseDown={(e) => e.preventDefault()}
                onClick={reveal}
              >
                Show answer
              </PillButton>
              <div className="mt-4 hidden flex-wrap justify-center gap-x-4 gap-y-2 text-[12px] text-stone md:flex">
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">Space</kbd> reveal
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">e</kbd> edit
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">a</kbd> audio
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">Esc</kbd> exit
                </span>
              </div>
            </div>
          ) : (
            <>
              <RatingBar card={current} onRate={handleRate} showKeys />
              <div className="mt-4 hidden flex-wrap justify-center gap-x-4 gap-y-2 text-[12px] text-stone md:flex">
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">j</kbd> Again
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">k</kbd> Hard
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">l</kbd> Good
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">;</kbd> Easy
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">e</kbd> edit
                </span>
                <span>
                  <kbd className="rounded bg-card px-1.5 py-0.5">Esc</kbd> exit
                </span>
              </div>
            </>
          )}
        </div>
      </div>
      <EditCardModal card={editingCard} onClose={closeEdit} />
    </div>
  );
}

function isPinyinLine(line: string) {
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(line)) return false;
  return /[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/i.test(line);
}

function ExampleNotes({ notes }: { notes: string }) {
  const lines = notes
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return null;

  // Format: example, optional pinyin, English, optional Breakdown:, then usage context.
  const example = lines[0] ?? "";
  let idx = 1;
  let pinyin: string | null = null;
  if (lines[1] && isPinyinLine(lines[1])) {
    pinyin = lines[1];
    idx = 2;
  }
  const translation = lines[idx] ?? null;
  const rest = lines.slice(idx + (translation ? 1 : 0));
  const breakdown = rest.find((l) => /^breakdown:\s*/i.test(l)) ?? null;
  const context = rest
    .filter((l) => !/^breakdown:\s*/i.test(l))
    .join(" ")
    .trim() || null;
  const hasTargetScript = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(example);
  const exampleLabel = /^ex\.?\s/i.test(example)
    ? example
    : hasTargetScript
      ? `ex. ${example}`
      : example;

  return (
    <div className="mt-6 space-y-1.5 break-words text-[14.5px] leading-relaxed [overflow-wrap:anywhere]">
      <p className="text-ink">{exampleLabel}</p>
      {pinyin ? <p className="text-stone italic">{pinyin}</p> : null}
      {translation ? <p className="text-stone">{translation}</p> : null}
      {breakdown ? (
        <p className="text-stone/90 text-[13.5px]">{breakdown}</p>
      ) : null}
      {context ? <p className="text-stone/90 text-[13.5px]">{context}</p> : null}
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
      <path fill="currentColor" d="M3 1.5v9l8-4.5-8-4.5z" />
    </svg>
  );
}

/**
 * Text for speech / TTS.
 * - Japanese: prefer kana in parentheses (or `reading`) so the engine doesn't
 *   misread rare kanji — e.g. 憧れる（あこがれる） → あこがれる.
 * - Chinese: speak Han characters, never Latin pinyin (zh voices often stay
 *   silent on pinyin-only strings).
 */
function speakableTerm(term: string, reading?: string, language?: string) {
  if (language === "zh") {
    // Drop pinyin parentheses / Latin glosses; keep Han + CJK punctuation.
    const cleaned = term
      .replace(/[（(][^）)]*[A-Za-zÀ-ÿĀ-ɏā-ɏ][^）)]*[）)]/g, "")
      .replace(/[A-Za-zÀ-ÿĀ-ɏā-ɏ0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const han = (
      cleaned.match(
        /[\u3400-\u9fff\uF900-\uFAFF\u3000-\u303f\uff00-\uffef／、，。？！：；「」『』（）·]+/g,
      ) || []
    ).join("");
    if (han) return han;
  }

  const paren = term.match(/[（(]([^）)]+)[）)]/);
  if (paren) {
    const inner = paren[1].trim();
    // Hiragana/katakana reading (allow spaces, ・, 、 for multi-part terms)
    if (/^[\u3040-\u30ff\uFF66-\uFF9F\s、・／]+$/.test(inner)) {
      return inner;
    }
  }
  if (reading?.trim()) return reading.trim();
  const stripped = term.replace(/[（(][^）)]+[）)]/g, "").trim();
  return stripped || term.trim();
}

let sharedAudioEl: HTMLAudioElement | null = null;

/** Single reusable audio element for study playback (see playAudio). */
function sharedAudio(): HTMLAudioElement {
  if (!sharedAudioEl) {
    configureAudioSession();
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = "auto";
    sharedAudioEl.setAttribute("playsinline", "");
    // After the page comes back from the background (often after another app
    // used the speaker), reset the element so the next play isn't stuck.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && sharedAudioEl?.src) {
        sharedAudioEl.load();
      }
    });
  }
  return sharedAudioEl;
}

/**
 * Safari 17+: use the "playback" session so clips play even when the iPhone's
 * silent switch is on. ("transient"/"ambient" sessions obey the silent switch,
 * which made every clip silent for anyone studying with the ringer off.)
 */
function configureAudioSession() {
  const session = (
    navigator as Navigator & { audioSession?: { type: string } }
  ).audioSession;
  if (!session) return;
  try {
    session.type = "playback";
  } catch {
    // Unsupported type on this browser — keep the default.
  }
}

async function speakFallback(text: string, language?: string) {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  const spoken = text.trim();
  if (!spoken) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(spoken);
  if (language === "ja") utter.lang = "ja-JP";
  else if (language === "ko") utter.lang = "ko-KR";
  else if (language === "zh") utter.lang = "zh-CN";
  // Prefer a matching system voice when available (helps Safari/iOS).
  const voices = window.speechSynthesis.getVoices();
  const match = voices.find((v) =>
    v.lang.toLowerCase().startsWith(utter.lang.slice(0, 2)),
  );
  if (match) utter.voice = match;
  window.speechSynthesis.speak(utter);
}
