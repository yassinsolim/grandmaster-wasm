# Grandmaster WASM

A chess engine written from scratch in Rust, compiled to WebAssembly, behind a sculpted 3D board that shows what the engine is thinking.

**Play it: <https://yassinsolim.github.io/grandmaster-wasm/>**

![The engine thinking about its reply, with its best line drawn on the board](docs/thinking.png)

Everything runs in your browser. No server takes part in the game, and no moves are sent anywhere.

## What it does

- **Play** against four opponents, or watch two of them play each other.
- **See the engine think**: its best line as glowing arrows over the board, an evaluation bar, search depth, nodes, nodes per second and transposition table hits, updated as it searches.
- **Tactics**: eight mates in one to three, with immediate right or wrong and a two-step hint. Every move that still forces mate in time is accepted, and the defence always holds out as long as it can.
- **Studio**: load a FEN or PGN, copy the position, show or download the game as PGN.
- Three boards: Carrara marble and walnut, obsidian and brushed gold, glass neon. Or a flat view from straight above.

| Key | | Key | |
| --- | --- | --- | --- |
| `2` | Flat view | `H` | Hint |
| `F` | Flip the board | `U` | Undo |
| `←` `→` | Step through the game | `V` | Show or hide arrows |
| `Home` `End` | First, current position | `A` | Keep analysing on your turn |
| `T` | Next theme | `M` | Sound |

Drag a piece or click it and its destination. Drag empty space to orbit, scroll to zoom, or type moves such as `Nf3`.

## The engine

`crates/grandmaster-core` has no dependencies.

- **Rules**: bitboards with magic lookups for sliding pieces. Castling, en passant and promotion, and every ending: checkmate, stalemate, threefold repetition, fifty moves, insufficient material. The draws apply at once, without a claim.
- **Search**: iterative deepening alpha-beta with quiescence, a transposition table, null-move pruning, late move reductions, killer moves and history.
- **Evaluation**: piece-square tables blended from middlegame to endgame, pawn structure, mobility and king safety. All weights were written for this engine.

Move generation is checked against the published [perft](https://www.chessprogramming.org/Perft_Results) counts, which any single wrong rule would change:

| Position | Depth | Move sequences |
| --- | --- | --- |
| Start | 5 | 4,865,609 |
| Kiwipete | 4 | 4,085,603 |
| Position 3 | 6 | 11,030,083 |
| Position 4, and mirrored | 5 | 15,833,292 |
| Position 5 | 4 | 2,103,487 |
| Position 6 | 4 | 3,894,594 |

The button in the engine panel runs the first one in your browser.

| Opponent | How it chooses |
| --- | --- |
| Club Casual | Three plies, a weighted pick among its four best moves, and one move in eight where it forgets to look at your reply |
| Tactician | Five plies, leaning towards checks, captures and the enemy king |
| Master | Up to nine plies |
| Grandmaster WASM | As deep as 2.5 seconds allow |

Each level reliably beats the one below it (`cargo run --release -p grandmaster-core --example arena`). The ratings shown in the app are rough guesses, not measured against rated players.

## How it fits together

- `crates/grandmaster-core`: rules, search, evaluation, personalities, puzzles.
- `crates/grandmaster-wasm`: a small C-style interface, without a binding generator.
- `web/src/worker`: the engine runs in a Web Worker, so the board stays smooth while it searches. The page keeps a second instance for the rules.
- `web/src/session.ts`: who plays what, independent of the page.
- `web/src/render`: Three.js. Pieces are lathed and carved in code, and textures are painted at startup; there are no model or image files.
- `web/src/audio`: sounds synthesised with Web Audio.

## Build

Needs Rust (the `wasm32-unknown-unknown` target installs itself) and Node 24.

```sh
cargo test --workspace
cd web
npm install
npm run dev        # local server
npm test           # unit tests against the real WebAssembly build
npm run build      # web/dist
npx playwright install chromium
npm run e2e        # browser tests against web/dist
```

`GPU=1 npm run e2e` uses the graphics card and also checks for 60 FPS during a search. `LIVE=<address> npm run e2e` tests a deployed copy.

## Licence

[MIT](LICENSE). The fonts, Marcellus and Alegreya Sans, are under the SIL Open Font License. Seven puzzles were composed for this project around classic mating patterns; the eighth is the finish of Morphy's 1858 opera game.
