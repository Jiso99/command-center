# Plan

The living plan is kept here: https://claude.ai/artifact/9JDHyTMrDqFSKVdiXUxGf5

This file is the short version for anyone working in the repository.

## Architecture

- **Shell:** Electron with a React interface, TypeScript throughout. One codebase for Mac and Windows 11.
- **Engine:** a background TypeScript process that runs the Claude Agent SDK. It keeps working when the window is closed.
- **State:** plain readable files, one folder per project, synced through a private GitHub repository, with a local index for speed. Both computers show the same dashboard.
- **Two computers:** each runs its own engine. A project card shows which computer holds that project's folder; a run starts there.
- **Sign-in:** the owner's Claude plan login to start, with an API key as a switchable option.

## Autonomy tiers

| Tier | Runs without asking | Stops and asks |
| --- | --- | --- |
| Look only ("What do you think?") | Reading, searching | Nothing: every edit, command and web call is refused; it returns a plan |
| Supervised | Reading, searching | Every edit, command and outside action |
| Balanced | Reading, edits inside the project folder | Shell commands, anything outside the folder, network |
| Run to goal | Everything not blocked by a hard rule | Hard-rule hits and the final review |

The owner picks a mode, not a tier (sam, 2026-12-17): "What do you think?" = Look only, "Do it" = Balanced, "Keep going until…" = Run to goal with a finish line, then hand back.

Hard rules apply in every tier and are enforced by hooks and deny rules before a tool call runs:

- No real-money actions. The engine never holds trading or payment credentials.
- No destructive changes outside the project folder. Each run works on its own git branch.
- Nothing is sent outside without approval.
- A spend cap, a time cap and a folder boundary per run.

A goal is saved with its success checks. The engine runs the checks itself and attaches the output.

## Mission

For everyone who feels like a "90%er": get them to the 100% mark on whatever they are working on. Judge every feature against this.

## MVP features

1. Morning briefing as the home screen: what got done while away, what needs a decision, what is running, what is due, and a planned day
2. Today plan
3. Commitments with escalating, never blocking, reminders ("you have pushed this off 3 times")
4. Voice-first capture with a voice-to-brief step that turns a ramble into goal, details and done-when
5. Project cards (Done, Now, Next, Needs you)
6. Run with Claude, including "let Claude handle it" on decisions
7. Tray and startup on both systems, and in-app updates: the app checks for a newer version and installs it on restart with one click, keeping projects, settings and history

Behaviors: projects at 90% stay visible until closed or shelved; projects untouched for days are flagged as going cold; ideas captured mid-day are parked in Idea Lab and never displace the day's plan.

The look is direction G. See `design/README.md`.

## Setup finds the work

Rule: the least possible effort. Never ask the owner to enter by hand what the app could find. Give it a link and it does the rest.

First run scans, then asks only for confirmation:

- GitHub repositories, ranked by recent activity (MVP)
- Claude Code session history on this computer (MVP)
- A short voice check: "is this everything, and what matters most?" (MVP)
- Recently changed folders, with permission (later)
- School deadlines from a Brightspace link, and tasks with due dates from email (later)
- claude.ai Projects, from Claude's data export (the owner downloads it once; built in build 8). Home, Downloads, Desktop and Documents are never offered as projects.

The app keeps watching for new repositories and folders. For sites that need a login, the owner signs in themselves in a built-in browser window; the app never sees or stores the password.

## Working with Claude Duet

Command Center is the finishing layer beside Duet. It does not rebuild inbox triage or news, and reads email only for tasks and due dates. After the MVP it publishes its own connector so Duet can read projects and commitments and add tasks.

## Build order

0. Clickable design (done, direction G)
1. Local store and briefing screen
2. Project cards and commitments
3. Capture, typed then voice
4. First-run setup from GitHub and Claude Code history
5. Runs, tiers and hard rules
6. Tray, startup and in-app updates
7. Self-hosting: the app works on this repository
8. After first use: chat with Claude, suggested next steps, plain Done list, simpler runs (build 7); Claude Projects import and a Settings page (build 8); calendar and important Gmail (build 9)

Later: Brightspace and email deadlines, schedules, Idea Lab, focus settings, themes, more connections (Slack, Outlook), the Duet connector.

## How changes are approved

The owner does not read code. Every change comes with a plain-English summary, passing automated checks and screenshots of the result.
