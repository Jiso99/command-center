# Command Center

A desktop app for Mac and Windows that keeps every project, commitment and Claude run in one place.

**The goal:** help everyone who is a "90%er" reach 100% on whatever they are working on. Every feature is judged by whether it gets things past the finish line.

Status: eighth build. Setup now picks up your claude.ai Projects from Claude's data export (and matches them to the same project on GitHub or in Claude Code), and no longer offers the home folder, Downloads or a Windows profile as projects. A Settings page adds, imports and removes projects, and shows connections, the version and "Check for updates". Seventh build: Talk to Claude about any project ("Ask Claude", or the box on each project): it adds tasks, answers what's been done, and offers to work on things. Every project shows Claude's recommended next steps, and what got done reads in plain words. "Let Claude handle it" starts with "What do you think?" (a plan, nothing changed) or "Keep going until…" (works to a goal, then hands back). Earlier: It updates itself: each new version is published as a private GitHub release, downloaded and checked in the background, and installed with one click on "Restart to update". It lives in the menu bar (Mac) or the taskbar corner (Windows) and starts with the computer, so Claude's runs keep going with the window closed. "Let Claude handle it" hands a task to Claude, which works on its own git branch inside hard rules enforced in code. Hold Space to talk (speech is turned into text on the computer itself). Setup finds your projects on GitHub and in Claude Code history; the briefing, project cards and Idea Lab work with real files on Mac and Windows. See [how to install it](docs/install.md).

![Morning briefing](docs/screenshots/briefing.png)

## What it does

- **Morning briefing.** What got done while you were away, what needs you, what is running, what is due.
- **Today plan.** A day built across all projects, deadlines first.
- **Commitments.** Anything with a due date or owed to someone else is protected from newer ideas.
- **Voice-first capture.** Talk; the app turns it into a short structured brief before acting.
- **Project cards.** Done, Now, Next, Needs you.
- **Talk to Claude.** Say what you want or ask what happened; Claude adds tasks and offers to do the work.
- **Next steps.** Claude recommends the next 2-3 steps for every project.
- **Run with Claude.** "What do you think?" first, then "Do it" or "Keep going until…", with hard rules enforced in code.
- **Tray and startup.** Starts with the computer and keeps running when the window is closed.
- **Updates itself.** Finds, downloads and checks new versions; one click installs them and your data stays put.

The MVP is finished when the app can be used to continue its own development.

## For whoever works on the code

```
npm install
npm run dev        # run the app with live reload
npm run check      # type check, unit tests, build, and app tests
npm run package    # build installers into dist/
```

- `src/main` opens the window and starts the engine.
- `src/engine` is the background process that owns the data folder.
- `src/renderer` is the interface (React).
- `src/shared` is the data format, the briefing and project-card logic, shared by both.
- `src/renderer/src/voice` records the microphone and runs Whisper speech-to-text in a background worker.
- `src/main/protocols.ts` serves the interface (`app://`) and the speech model (`ccmodel://`, downloaded once, kept on disk).
- `src/engine/discover.ts` finds projects on GitHub and in Claude Code history for setup.
- `src/engine/claudeExport.ts` reads claude.ai Projects from Claude's data export (zip or unpacked folder).
- `src/engine/rules.ts` is the hard rules and autonomy tiers; every tool call in a run is judged there first.
- `src/engine/advisor.ts` is the chat and next steps; `brain.ts` asks Claude for an answer in a fixed shape (no tools).
- `src/engine/runner.ts` runs Claude (Agent SDK, `agent.ts`) on a task in a git worktree on its own branch, with spend and time caps.
- `src/main/tray.ts` is the tray icon and menu, and start-with-the-computer.
- `src/main/update.ts` and `update-core.ts` check the private releases, verify each download's SHA-512 and install it; `.github/workflows/release.yml` publishes a release for every version merged to `main`.
- `src/main/claude.ts` downloads the matching Claude Code program once, checked against its published SHA-512.

## Documents

- [Product and architecture plan](docs/plan.md)
- [Design reference](design/README.md)
- [Installing the app](docs/install.md)
