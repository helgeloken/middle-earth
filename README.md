# Atlas of Middle-earth

An interactive, 3D-ready cartographic atlas of **Middle-earth** deployed via GitHub Pages.

## Features (Phase 1 — The Lord of the Rings, Third Age)

- **Three Live Visual Themes**: Switch seamlessly between **Classic Tolkien Parchment**, **Painterly Fantasy Relief** (directional hillshading from a procedural heightmap), and **Dark Illuminated Atlas**.
- **Interactive Cartography**: Smooth pan, zoom, double-click zoom, keyboard navigation (`+`, `-`, `0`, arrows), region quick-jumps (*Shire & Eriador*, *Moria & Lórien*, *Rohan & Gondor*, *Mordor*), and zoom-aware collision-free calligraphy labels.
- **Rich Location Lore**: Click any of 45+ canonical Third Age locations for Elvish names, aliases, chronicles, key events, notable figures, estimated elevation, and connected places.
- **Animated Journeys of the Ring**: Toggle and follow *The Fellowship of the Ring*, *Frodo & Sam to Mount Doom*, and *The Three Hunters & War of the Ring* with a timeline scrubber and live milestone cards.
- **Distance & Travel-Time Ruler**: Measure any route across Middle-earth in miles, leagues, days on foot, days on horseback, or Great Eagle flight hours.
- **3D-Ready Architecture**: All geography, elevation heightmaps (`Float32Array`), and lore live in a renderer-agnostic core so a future Three.js 3D terrain view, *The Hobbit*, and *The Rings of Power (Second Age)* can plug in cleanly.

## Development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```
