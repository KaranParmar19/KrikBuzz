# Krikbuzz Live design

The match centre opens with the batting team, score, overs and chase equation. Every delivery stays readable as text while the poster changes with the batting side. Heatwave XI plays in orange against a setting sun. Monsoon XI plays in blue under storm clouds.

## Finding a match

- Open `/` to follow the live simulator. The team and player names are fictional.
- Open `/matches` for the match list or `/m/:id` for a specific match.
- Predictions, fan chat and Ask Krikbuzz use the match URL with `?view=predict`, `?view=chat` or `?view=ask`. Switching views keeps the live connection open.
- On a phone, the bottom navigation puts those views within thumb reach. Each has a smaller scoreboard to leave room for typing. The full poster returns on the match tab.

## Following play

The over strip tracks six legal balls, with additional markers for wides and no-balls. The score uses Barlow Condensed, controls use Hind and longer commentary uses the system serif stack. Both custom fonts are self-hosted. The text includes the outcome so colour and motion are supplemental.

The commentary tab shows the latest delivery first. A score or chase line fills the space until commentary arrives. AI-generated lines carry a label. Highlights collect boundaries and wickets. On desktop, pick a bar in Runs per over to read that over. On smaller screens the chart is in the scorecard tab. Scrolling beyond the scoreboard reveals a compact score button that returns to the top.

The first visit uses the daylight theme. A saved preference takes priority. The app respects reduced motion for score updates, delivery stamps and match events. Keyboard users can navigate tabs with arrows, Home and End. The scoreboard and announcements describe key events separately from the decorative artwork.

## Colour and contrast

These ratios use WCAG relative luminance for solid foreground and background pairs in the theme. They cover the named pairs only.

| Use | Text | Background | Contrast |
| --- | --- | --- | --- |
| Paper | #0c1224 | #faf8f1 | 17.53:1 |
| Secondary | #50576a | #faf8f1 | 6.79:1 |
| Active link | #c42715 | #faf8f1 | 5.42:1 |
| Night | #fff9ec | #0b1225 | 17.75:1 |
| Night secondary | #b9c3da | #0b1225 | 10.54:1 |
| Night link | #ff8562 | #0b1225 | 7.79:1 |
| Score | #fffaf0 | #071538 | 17.20:1 |
| Chase | #ffda46 | #071538 | 13.10:1 |

## Assets and verification

- The team art lives in `apps/web/public/heatwave.webp` and `apps/web/public/monsoon.webp`. The scoreboard crops each image using its available width. Scores, labels and interactive controls are rendered by React.
- The production service worker precaches the artwork and WOFF2 fonts with the application shell. Offline match history comes from the last saved local snapshot.
- Run `npm test` to check the match equation, replay behaviour and scoring logic. Run `npm run build --workspace=@krikbuzz/web` to type-check and build the frontend and service worker.
