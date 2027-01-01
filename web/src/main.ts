import "@fontsource/alegreya-sans/400.css";
import "@fontsource/alegreya-sans/700.css";
import "@fontsource/marcellus/400.css";
import "./style.css";
import { Sfx } from "./audio/sfx.ts";
import { formatClock, LOW_MS, TIME_CONTROLS } from "./clock.ts";
import { Core, type Side } from "./core.ts";
import { describeEnd, formatCount, formatScore, numberedLine, whiteShare } from "./format.ts";
import { type Kind, materialBalance, placementOf, turnOf } from "./position.ts";
import { type BoardState, BoardView } from "./render/board-view.ts";
import { pieceSymbol } from "./render/pieces.ts";
import { theme, type ThemeName } from "./render/themes.ts";
import { markOf, ReviewPanel } from "./review-panel.ts";
import { LEVELS, type Seat, Session, type SessionEvent } from "./session.ts";
import wasmUrl from "./wasm/grandmaster.wasm?url";
import { EngineClient } from "./worker/client.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);

const THEMES: ThemeName[] = ["marble", "obsidian", "neon"];
const SIDES: Side[] = ["w", "b"];
const SIDE_NAMES: Record<Side, string> = { w: "White", b: "Black" };

/** Settings survive a reload where storage is allowed. */
const settings = {
  get: (key: string) => {
    try {
      return localStorage.getItem(`grandmaster.${key}`);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => {
    try {
      localStorage.setItem(`grandmaster.${key}`, value);
    } catch {
      // Private browsing: the setting lasts until the page closes.
    }
  },
};

async function start(): Promise<void> {
  const [module] = await Promise.all([
    WebAssembly.compileStreaming(fetch(wasmUrl)),
    // The board's lettering is drawn into a texture, so its font has to be there first.
    document.fonts.load("40px Marcellus"),
  ]);
  const core = await Core.create(module);
  const engine = new EngineClient(module);
  const view = new BoardView($<HTMLCanvasElement>("board"));
  const sfx = new Sfx();
  const session = new Session(core, engine, onEvent, {
    timeMs: 2500,
    paceMs: 900,
    puzzleDelayMs: 500,
    random: Math.random,
  });
  const review = new ReviewPanel(() => new EngineClient(module), (ply) => session.show(ply), () => render());

  let showArrows = settings.get("arrows") !== "off";
  let shownPly = 0;
  let themeName: ThemeName = "marble";
  let ticking = false;

  // Drawing

  function onEvent(event: SessionEvent): void {
    if (event.type === "move") sfx.move(event.san, answeredAtOnce() ? 0.4 : 0);
    else if (event.type === "telemetry") {
      renderTelemetry();
      renderBoard();
    } else render();
  }

  /** Whether the engine replied from its book while the person's piece was still moving. */
  const answeredAtOnce = () => session.booked && !session.watching;

  function render(): void {
    review.sync(session.state);
    renderBoard();
    renderMoves();
    renderOpening();
    renderStatus();
    renderTelemetry();
    renderPuzzles();
    renderClocks();
    review.render(session.state, session.ply);
    const { state, ply, puzzle } = session;
    button("first").disabled = button("previous").disabled = ply === 0;
    button("last").disabled = button("next").disabled = session.live;
    button("undo").disabled = !session.canUndo;
    button("resign").disabled = !session.canResign;
    button("review-start").disabled = puzzle !== null || state.moves.length === 0 || review.running;
    button("hint").disabled = !session.humanToMove;
    button("analyse").disabled = puzzle !== null;
    button("analyse").setAttribute("aria-pressed", String(session.analysing));
    button("pause").hidden = !session.watching || session.over;
    button("pause").textContent = session.paused ? "Resume" : "Pause";
    button("perft").disabled = session.thinking;
    const { white, black, lead } = materialBalance(placementOf(state.positions[ply]!.fen));
    $("material").textContent =
      white.length + black.length === 0
        ? "even"
        : [
            white.length > 0 ? `White +${white.join(" ")}` : "",
            black.length > 0 ? `Black +${black.join(" ")}` : "",
            lead === 0 ? "(level)" : `(${lead > 0 ? "+" : ""}${lead})`,
          ].filter(Boolean).join(", ").replace(", (", " (");
  }

  function renderBoard(): void {
    const { state, ply, telemetry, hint, puzzle } = session;
    const position = state.positions[ply]!;
    const current = session.live && session.telemetryPly === ply;
    const missed = showArrows ? review.missed(ply) : null;
    const board: BoardState = {
      fen: position.fen,
      move: (ply >= shownPly ? state.moves[ply - 1] : state.moves[ply]) ?? null,
      follow: session.live && ply > shownPly && answeredAtOnce(),
      lastMove: state.moves[ply - 1] ?? null,
      check: position.check,
      legal: session.humanToMove ? state.legal : [],
      line: showArrows && !puzzle && current && !session.over && telemetry && (session.thinking || session.analysing) ? telemetry.pv : [],
      hint:
        hint && session.live
          ? { move: hint, full: !puzzle || puzzle.hintLevel === 2 }
          : missed
            ? { move: missed, full: true }
            : null,
    };
    shownPly = ply;
    view.show(board);
  }

  function renderMoves(): void {
    const { sans, positions } = session.state;
    const list = $("moves");
    const rows: HTMLElement[] = [];
    sans.forEach((san, i) => {
      const fen = positions[i]!.fen;
      const black = turnOf(fen) === "b";
      let row = rows.at(-1);
      if (!black || !row) {
        row = document.createElement("div");
        const number = document.createElement("span");
        number.textContent = `${fen.split(" ")[5]}.`;
        row.append(number);
        if (black) row.append(document.createElement("i"));
        rows.push(row);
      }
      const entry = document.createElement("button");
      entry.type = "button";
      entry.textContent = san;
      const grade = review.grade(i + 1);
      const mark = markOf(grade);
      if (mark) {
        const annotation = document.createElement("b");
        annotation.textContent = mark;
        annotation.dataset.grade = grade!;
        entry.append(annotation);
      }
      if (session.ply === i + 1) entry.setAttribute("aria-current", "true");
      entry.addEventListener("click", () => session.show(i + 1));
      row.append(entry);
    });
    list.replaceChildren(...rows);
    const current = list.querySelector<HTMLElement>("[aria-current]");
    if (current) {
      // Not scrollIntoView, which would also scroll the page on a phone.
      const top = current.parentElement!.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top + current.offsetHeight > list.scrollTop + list.clientHeight - 8) {
        list.scrollTop = top - list.clientHeight / 2;
      }
    }
  }

  /** The opening reached by the position on show, and the moves the book knows from there. */
  function renderOpening(): void {
    const { state, ply, puzzle } = session;
    const opening = puzzle ? null : state.positions.slice(0, ply + 1).findLast((position) => position.opening)?.opening;
    $("opening").hidden = puzzle !== null;
    $("opening-eco").textContent = opening?.eco ?? "";
    $("opening-name").textContent = opening?.name ?? (state.moves.length === 0 ? "Opening book" : "No named opening");
    const moves = (puzzle ? [] : state.positions[ply]!.book).map((san) => {
      const entry = document.createElement("button");
      entry.type = "button";
      entry.textContent = san;
      entry.title = `Play ${san}`;
      entry.disabled = !session.humanToMove;
      entry.addEventListener("click", () => session.play(san));
      return entry;
    });
    $("book").replaceChildren(...(moves.length > 0 ? moves : ["Out of book"]));
  }

  function renderClocks(): void {
    const { clock } = session;
    for (const side of SIDES) {
      const element = $(`clock-${side}`);
      element.hidden = !clock;
      if (!clock) continue;
      const left = clock.remaining(side);
      const [main, fraction] = formatClock(left);
      $(`time-${side}`).textContent = main;
      $(`fraction-${side}`).textContent = fraction;
      element.classList.toggle("running", clock.running === side);
      element.classList.toggle("low", left < LOW_MS);
    }
    if (!clock?.running || ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      renderClocks();
    });
  }

  function renderStatus(): void {
    const { state, puzzle, error } = session;
    const status = $("status");
    let text: string;
    let mood = "";
    if (error) {
      text = `The engine failed: ${error}`;
      mood = "bad";
    } else if (puzzle) {
      const { mateIn } = session.puzzles[puzzle.index]!;
      const side = SIDE_NAMES[turnOf(state.positions[0]!.fen)];
      if (puzzle.feedback === "solved") [text, mood] = ["Solved. That is mate.", "good"];
      else if (puzzle.feedback === "wrong") [text, mood] = ["Not this one: it lets the king go. Try again.", "bad"];
      else if (state.moves.length > 0) [text, mood] = ["Right. Keep going.", "good"];
      else text = `${side} to move and mate in ${mateIn}.`;
    } else if (!session.live) text = `Looking back at move ${session.ply} of ${state.moves.length}.`;
    else if (session.over) text = describeEnd(state);
    else {
      const seat = session.seats[state.turn];
      const check = state.positions.at(-1)!.check ? " You are in check." : "";
      if (seat !== "human") text = session.paused ? "Paused." : `${LEVELS[seat]!.name} is thinking.`;
      else if (session.seats[state.turn === "w" ? "b" : "w"] === "human") text = `${SIDE_NAMES[state.turn]} to move.`;
      else text = `Your move.${check}`;
    }
    status.textContent = text;
    status.className = `status ${mood}`;

    const finished = puzzle ? puzzle.feedback === "solved" : session.over;
    $("banner").hidden = !finished;
    if (finished) {
      $("banner-text").textContent = puzzle ? "Solved" : describeEnd(state);
      const last = puzzle?.index === session.puzzles.length - 1;
      $("banner-action").textContent = puzzle ? (last ? "First puzzle" : "Next puzzle") : "New game";
      button("banner-review").hidden = puzzle !== null || state.moves.length === 0;
    }
  }

  function renderTelemetry(): void {
    const { telemetry, state } = session;
    const reviewed = session.live ? null : review.score(session.ply);
    const score = reviewed ?? telemetry?.score;
    const ended = session.over && !reviewed;
    const decided = ended && state.winner;
    const share = decided ? (state.winner === "w" ? 1 : 0) : ended || !score ? 0.5 : whiteShare(score);
    const text = decided ? state.result : ended ? "½" : score ? formatScore(score) : "0.0";
    const upright = matchMedia("(min-width: 60.01rem)").matches;
    $("eval-white").style.transform = `${upright ? "scaleY" : "scaleX"}(${share})`;
    $("eval-text").textContent = text;
    $("evalbar").setAttribute("aria-label", `Evaluation ${text}, from White's side`);
    if (!telemetry) {
      for (const id of ["depth", "nodes", "nps", "tt"]) $(id).textContent = "–";
      $("pv").textContent = session.booked ? "Played from its opening book." : "Its best line appears here while it thinks.";
      return;
    }
    $("depth").textContent = `${telemetry.depth}/${telemetry.selectiveDepth}`;
    $("nodes").textContent = formatCount(telemetry.nodes);
    $("nps").textContent = formatCount(telemetry.nps);
    $("tt").textContent = `${Math.round(telemetry.ttHitRate * 100)}%`;
    const from = state.positions[session.telemetryPly];
    // A line from a puzzle would give the answer away.
    $("pv").textContent = session.puzzle
      ? "Hidden while you solve."
      : from
        ? numberedLine(from.fen, telemetry.pvSan)
        : "";
  }

  function renderPuzzles(): void {
    [...$("puzzles").children].forEach((item, i) => {
      const entry = item.firstElementChild!;
      entry.classList.toggle("solved", session.solved.has(i));
      entry.querySelector(".number")!.textContent = session.solved.has(i) ? "✓" : String(i + 1);
      if (session.puzzle?.index === i) entry.setAttribute("aria-current", "true");
      else entry.removeAttribute("aria-current");
    });
  }

  // Playing

  async function tryMove(from: string, to: string): Promise<void> {
    const options = session.state.legal.filter((move) => move.startsWith(from + to));
    const move = options.length > 1 ? await choosePromotion(from + to) : options[0];
    if (move) session.play(move);
    else render();
  }

  view.onMove = (from, to) => void tryMove(from, to);

  function choosePromotion(move: string): Promise<string | null> {
    const dialog = $<HTMLDialogElement>("promotion");
    const names: [Kind, string][] = [["Q", "Queen"], ["R", "Rook"], ["B", "Bishop"], ["N", "Knight"]];
    const colors = theme(themeName).symbols[session.state.turn];
    $("promotion-choices").replaceChildren(
      ...names.map(([kind, name]) => {
        const choice = document.createElement("button");
        choice.value = kind.toLowerCase();
        const image = new Image();
        image.src = pieceSymbol(kind, ...colors).toDataURL();
        image.alt = name;
        choice.append(image);
        return choice;
      }),
    );
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue ? move + dialog.returnValue : null), { once: true });
    });
  }

  function newGame(): void {
    const form = new FormData($<HTMLFormElement>("setup"));
    const level = Number(form.get("level"));
    const side = form.get("side");
    const seats: Record<Side, Seat> =
      side === "watch"
        ? { w: Number($<HTMLSelectElement>("white-level").value), b: level }
        : side === "b"
          ? { w: level, b: "human" }
          : { w: "human", b: level };
    face(side === "b" ? "b" : "w");
    session.newGame(seats, undefined, chosenControl());
    if (!matchMedia("(min-width: 60.01rem)").matches) window.scrollTo(0, 0);
  }

  const chosenControl = () => TIME_CONTROLS[Number(new FormData($<HTMLFormElement>("setup")).get("control"))] ?? null;

  function startPuzzle(index: number): void {
    session.startPuzzle(index);
    face(session.state.turn);
  }

  function face(side: Side): void {
    view.face(side);
    $("evalbar").classList.toggle("from-black", side === "b");
    for (const other of SIDES) $(`clock-${other}`).classList.toggle("far", other !== side);
  }

  function setTheme(name: ThemeName): void {
    themeName = name;
    document.documentElement.dataset.theme = name;
    $<HTMLSelectElement>("theme").value = name;
    sfx.material = theme(name).sound;
    view.setTheme(name);
    settings.set("theme", name);
    document.querySelector('meta[name="theme-color"]')!.setAttribute(
      "content",
      getComputedStyle(document.documentElement).getPropertyValue("--wall").trim(),
    );
  }

  // Controls

  const press = (id: string, on: boolean) => button(id).setAttribute("aria-pressed", String(on));
  const actions: Record<string, () => void> = {
    flip: () => face(view.viewedFrom === "w" ? "b" : "w"),
    flat: () => {
      view.setFlat(!view.flat);
      press("flat", view.flat);
    },
    arrows: () => {
      showArrows = !showArrows;
      settings.set("arrows", showArrows ? "on" : "off");
      press("arrows", showArrows);
      renderBoard();
    },
    analyse: () => session.setAnalysing(!session.analysing),
    hint: () => void session.suggest(),
    undo: () => session.undo(),
    resign: () => session.resign(),
    sound: () => {
      sfx.muted = !sfx.muted;
      settings.set("sound", sfx.muted ? "off" : "on");
      press("sound", !sfx.muted);
    },
    first: () => session.show(0),
    previous: () => session.show(session.ply - 1),
    next: () => session.show(session.ply + 1),
    last: () => session.show(session.state.moves.length),
    pause: () => session.setPaused(!session.paused),
  };
  for (const [id, action] of Object.entries(actions)) button(id).addEventListener("click", action);

  const keys: Record<string, () => void> = {
    f: actions.flip!,
    "2": actions.flat!,
    v: actions.arrows!,
    a: actions.analyse!,
    h: actions.hint!,
    u: actions.undo!,
    m: actions.sound!,
    t: () => setTheme(THEMES[(THEMES.indexOf(themeName) + 1) % THEMES.length]!),
    arrowleft: actions.previous!,
    arrowright: actions.next!,
    home: actions.first!,
    end: actions.last!,
  };
  addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (event.ctrlKey || event.metaKey || event.altKey || target.closest("input, textarea, select, dialog, [role=tablist]")) return;
    const action = keys[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    const control = Object.entries(actions).find(([, known]) => known === action)?.[0];
    if (!control || !button(control).disabled) action();
  });
  addEventListener("pointerdown", () => sfx.unlock(), { capture: true });
  addEventListener("keydown", () => sfx.unlock(), { capture: true });

  const tabs = ["play", "tactics", "review", "studio"];
  const openTab = (name: string) => {
    for (const other of tabs) {
      const open = other === name;
      button(`tab-${other}`).setAttribute("aria-selected", String(open));
      button(`tab-${other}`).tabIndex = open ? 0 : -1;
      $(`panel-${other}`).hidden = !open;
    }
  };
  tabs.forEach((name, i) => {
    button(`tab-${name}`).addEventListener("click", () => openTab(name));
    button(`tab-${name}`).addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step === 0) return;
      const next = tabs[(i + step + tabs.length) % tabs.length]!;
      openTab(next);
      button(`tab-${next}`).focus();
    });
  });
  openTab("play");

  LEVELS.forEach(({ name, rating, style }, i) => {
    const label = document.createElement("label");
    label.className = "opponent";
    label.innerHTML = `<input type="radio" name="level" value="${i}"><span><strong>${name}</strong><em>${rating}</em><small>${style}</small></span>`;
    label.querySelector("input")!.checked = i === 1;
    $("opponents").append(label);
    $<HTMLSelectElement>("white-level").add(new Option(name, String(i), i === 3, i === 3));
  });
  [{ name: "Unlimited", label: "No clock" }, ...TIME_CONTROLS].forEach(({ name, label: time }, i) => {
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="control" value="${i - 1}"><span><strong>${name}</strong><small>${time}</small></span>`;
    label.querySelector("input")!.checked = i === 0;
    $("controls").append(label);
  });
  $("setup").addEventListener("change", () => {
    const watching = new FormData($<HTMLFormElement>("setup")).get("side") === "watch";
    $("watch-white").hidden = !watching;
    document.querySelector(".opponents legend")!.textContent = watching ? "Black is played by" : "Opponent";
  });
  $("setup").addEventListener("submit", (event) => {
    event.preventDefault();
    newGame();
  });
  $("banner-action").addEventListener("click", () => {
    const { puzzle } = session;
    if (puzzle) startPuzzle((puzzle.index + 1) % session.puzzles.length);
    else newGame();
  });
  const startReview = () => {
    openTab("review");
    void review.start(session.state);
    render();
  };
  button("review-start").addEventListener("click", startReview);
  button("banner-review").addEventListener("click", startReview);

  session.puzzles.forEach(({ title, theme: motif, mateIn }, i) => {
    const item = document.createElement("li");
    const entry = document.createElement("button");
    entry.type = "button";
    entry.innerHTML = `<span class="number">${i + 1}</span><strong>${title}</strong><span>Mate in ${mateIn}</span><small>${motif}</small>`;
    entry.addEventListener("click", () => startPuzzle(i));
    item.append(entry);
    $("puzzles").append(item);
  });

  $("type-move").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $<HTMLInputElement>("move-text");
    const accepted = input.value.trim() !== "" && session.play(input.value.trim());
    input.classList.toggle("bad", !accepted);
    input.setAttribute("aria-invalid", String(!accepted));
    if (accepted) input.value = "";
  });
  $("move-text").addEventListener("input", () => $("move-text").classList.remove("bad"));

  // Studio

  const note = (text: string, bad = false) => {
    $("studio-note").textContent = text;
    $("studio-note").className = bad ? "note bad" : "note";
  };
  const currentPgn = () => {
    const name = (side: Side) => {
      const seat = session.puzzle ? "human" : session.seats[side];
      return seat === "human" ? "Human" : LEVELS[seat]!.name;
    };
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const date = `${today.getFullYear()}.${pad(today.getMonth() + 1)}.${pad(today.getDate())}`;
    return core.pgn(name("w"), name("b"), date, session.state.result);
  };
  $("fen-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const fen = $<HTMLTextAreaElement>("fen").value.trim();
    // The person takes the side to move; the chosen opponent takes the other.
    const level = Number(new FormData($<HTMLFormElement>("setup")).get("level"));
    const seats: Record<Side, Seat> = turnOf(fen) === "w" ? { w: "human", b: level } : { w: level, b: "human" };
    const error = session.newGame(seats, fen, chosenControl());
    if (error) return note(`Not loaded: ${error}.`, true);
    face(session.state.turn);
    note("Position loaded.");
  });
  $("pgn-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const error = session.loadPgn($<HTMLTextAreaElement>("pgn").value);
    if (error) return note(`Not loaded: ${error}.`, true);
    note(`Game loaded: ${session.state.moves.length} half-moves.`);
  });
  button("copy-fen").addEventListener("click", async () => {
    const { fen } = session.state.positions[session.ply]!;
    $<HTMLTextAreaElement>("fen").value = fen;
    try {
      await navigator.clipboard.writeText(fen);
      note("FEN copied.");
    } catch {
      note("Clipboard blocked; the FEN is in the field above.");
    }
  });
  button("export-pgn").addEventListener("click", () => {
    $<HTMLTextAreaElement>("pgn").value = currentPgn();
    note("The current game is in the field above.");
  });
  button("download-pgn").addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([currentPgn()], { type: "application/x-chess-pgn" }));
    link.download = "grandmaster.pgn";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    note("Saved as grandmaster.pgn.");
  });

  button("perft").addEventListener("click", async () => {
    const result = $("perft-result");
    result.textContent = "Counting…";
    const counter = new EngineClient(module);
    const counted = await counter.perft({ start: session.state.positions[0]!.fen, moves: session.state.moves }, 5);
    counter.close();
    if (!counted) return;
    const speed = formatCount((counted.nodes * 1000) / Math.max(counted.timeMs, 0.1));
    result.textContent = `${counted.nodes.toLocaleString("en-US")} sequences in ${(counted.timeMs / 1000).toFixed(2)} s, ${speed} per second.`;
  });

  $<HTMLSelectElement>("theme").addEventListener("change", (event) => setTheme((event.target as HTMLSelectElement).value as ThemeName));
  sfx.muted = settings.get("sound") === "off";
  press("sound", !sfx.muted);
  press("arrows", showArrows);
  const saved = settings.get("theme") as ThemeName;
  setTheme(THEMES.includes(saved) ? saved : "marble");
  face("w");
  render();

  // For the browser tests, which have to know where the squares are on screen.
  Object.assign(window, {
    grandmaster: {
      locate: (square: string, height?: number) => view.screenPosition(square, height),
      settled: () => !view.moving,
      frames: () => view.frames,
      state: () => session.state,
    },
  });
}

start().catch((error: unknown) => {
  console.error(error);
  const status = $("status");
  status.textContent = `This page could not start: ${error instanceof Error ? error.message : String(error)}`;
  status.className = "status bad";
});
