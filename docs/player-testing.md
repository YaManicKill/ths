# Episode player and transcript testing

Allow about 90 minutes on the PR 614 preview. Start with a desktop browser
and a physical phone. Use headphones for the device tests. The preview uses
the real MP3 URLs, so playback may count towards podcast analytics.

## Episodes to try

These links open the deploy preview directly.

- [Game Of The Year 2026](https://deploy-preview-614--thspod.netlify.app/episode/year3/winter/12-26-game-of-the-year-2026/) has chapters, multiple speakers and a long transcript.
- [Star Birds](https://deploy-preview-614--thspod.netlify.app/episode/year3/summer/10-11-star-birds/) has different caption and transcript counts.
- [Dredge](https://deploy-preview-614--thspod.netlify.app/episode/year2/summer/2-2-4-dredge/) uses older caption ranges.
- [Year 1 Summer 21](https://deploy-preview-614--thspod.netlify.app/episode/year1/summer/1-2-21-ac-nh-fall-update/) has two chapter titles at 15:14 and no transcript.
- [Mid Year Check In](https://deploy-preview-614--thspod.netlify.app/episode/year3/summer/10-06-mid-year-check-in/#t=49) has two speakers at 0:49.

## Desktop playback · 15 minutes

- [ ] Load a fresh episode in Zen. Check the player in light and dark modes, then resize to a narrow window. Text, menus and controls should stay readable.
- [ ] Before pressing Play, inspect MP3 requests in the Network panel. Metadata can include audio bytes. Check that the whole file isn't downloaded and opening a timestamp doesn't fetch a distant range.
- [ ] Play, pause, scrub, jump back 15 seconds and forward 30. Try both ends of the recording.
- [ ] Change speed before and during playback. Listen at 0.75×, 1.5× and 2×. Check the label and audible speed agree.
- [ ] Change volume, mute and unmute. Try keyboard navigation, arrow keys on sliders, Enter and Escape in the speed menu.

## Chapters and progress · 15 minutes

- [ ] Expand and collapse chapters. Test previous and next, first and last, and the current chapter highlight.
- [ ] Select chapters while playing and paused. Check both names at 15:14 on Summer 21.
- [ ] Open a copied timestamp in another tab. Refresh before playing. Confirm it still starts at the shared time.
- [ ] Listen further, pause, reload and resume. Repeat with Start over. Finish an episode and confirm it no longer offers to resume.
- [ ] Pause one tab at 1 minute and another at 10 minutes. Close the older one, then reopen the episode. Expect 10 minutes.

## Transcript · 25 minutes

- [ ] Jump to the transcript and read several passages. Check names, paragraphs, chapter headings, colours and long lines in both themes.
- [ ] Select timestamps while paused and playing. Compare the spoken words with the active passage, including after scrubbing backwards and changing speed.
- [ ] Read ahead. The page should stay put until Follow playback is checked. Enable it, watch a few changes, then scroll away manually. Following should turn off.
- [ ] Search for farmers and check the matching words are highlighted. Try previous, next, Enter, Shift+Enter, no matches and clearing the field. Searching should pause following and leave playback alone.
- [ ] Copy a passage link and open it in a fresh tab. Check the time, including a passage after one hour. Try copying on mobile too.
- [ ] Open a timestamp link, choose Read transcript and refresh before pressing play. The timestamp should survive.
- [ ] Check both speakers are highlighted at 0:49 in Mid Year Check In. Check that the Transcriptionist credit at the bottom of Game Of The Year is a separate working link.
- [ ] Confirm the WebVTT request only happens when the transcript comes into view. While blocking the MP3, check that the transcript toolbar offers Retry too.
- [ ] Repeat on Star Birds and Dredge. Check that an episode without a transcript has no dead transcript controls.
- [ ] Disable JavaScript and reload. Check the original transcript and native audio controls remain usable.

## Phone, mini-player and system controls · 25 minutes

- [ ] Test portrait and landscape with the on-screen keyboard open. Check search, chapter links and the last transcript passage remain reachable.
- [ ] Scroll past the playing deck. Pause, skip, return to the full player and dismiss the mini-player. Check it reappears after revisiting the deck and scrolling away.
- [ ] Lock the phone and check title, artwork, play and pause. Try available seek and chapter controls, then Bluetooth headphone buttons. Device support varies.
- [ ] Switch apps, interrupt playback and return. Verify the time, active passage and play button agree. Check the phone's physical volume controls.

## Recovery · 10 minutes

- [ ] Block the MP3 request in desktop developer tools and reload with cache disabled. Check the error and Retry button. Unblock and retry from a timestamp.
- [ ] Interrupt the network while playing, then seek outside the buffer. Check loading and recovery from both players, including saved position.
- [ ] Test with site storage blocked. Playback should still work without remembering progress.

For a failure, note the device, browser version, preview commit, episode,
timestamp, expected result and actual result. Include a screenshot if useful.
