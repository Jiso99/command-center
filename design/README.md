# Design reference

The design canvas with every direction explored: https://claude.ai/artifact/XEeUc2oaeqc8sccYUbL9nz

`briefing-g.dc.html` is the source of direction G, the look the owner chose for the morning briefing. Build the briefing screen to match it. It is a mock with sample data, not app code. Earlier directions (A to F) are on the canvas only.

## The look

- Dark, clean base with a living background: two large soft glows (teal and violet) that drift slowly, over a faint dot grid.
- A glowing orb in the header is the app's voice. Beside it, a "hold space to talk" button with small level bars that move while it listens.
- The first thing to finish is the hero: a large glowing percentage (for example 90%), the task title, a progress bar to 100, and one button to take it to 100%. Copy speaks plainly about finishing ("this is where things usually stall").
- Every task in the day's list shows its own percentage and a thin progress bar.
- Console elements used sparingly: an attention ring that shows where the week went, small monospace labels, a live-run indicator.
- Depth comes from clicking into things, not from more on screen. Do not add clutter.
- Motion reacts to real activity and respects reduced-motion settings.
- Type: Manrope for text, JetBrains Mono for labels and numbers.
- Colors: ground `#07090D`, card `#0E1218`, lines `#1A212C` and `#273040`, text `#ECEFF4`, muted `#96A1AE`, accent `#5EE6FF`, needs-you `#FFB65C`, done `#6EE7A8`, secondary `#B9A1FF`.

## What the owner has said

- Clean and simple, but with personality. An earlier version was "a little plain".
- Must not look generic or "made by AI". Avoid adding more equal-sized boxes and more glow to fix that.
- Themes and a theme editor come later; build colors and fonts as swappable values now.
