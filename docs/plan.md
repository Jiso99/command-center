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
| Supervised | Reading, searching | Every edit, command and outside action |
| Balanced | Reading, edits inside the project folder | Shell commands, anything outside the folder, network |
| Run to goal | Everything not blocked by a hard rule | Hard-rule hits and the final review |

Hard rules apply in every tier and are enforced by hooks and deny rules before a tool call runs:

- No real-money actions. The engine never holds trading or payment credentials.
- No destructive changes outside the project folder. Each run works on its own git branch.
- Nothing is sent outside without approval.
- A spend cap, a time cap and a folder boundary per run.

A goal is saved with its success checks. The engine runs the checks itself and attaches the output.

## MVP features

1. Morning briefing as the home screen
2. Today plan
3. Commitments with escalating, never blocking, reminders
4. Voice-first capture with a voice-to-brief step
5. Project cards
6. Run with Claude, including "let Claude handle it" on decisions
7. Tray and startup on both systems

Behaviors: projects at 90% stay visible until closed or shelved; projects untouched for days are flagged as going cold; ideas captured mid-day are parked in Idea Lab and never displace the day's plan.

## Build order

0. Clickable design
1. Local store and briefing screen
2. Project cards and commitments
3. Capture, typed then voice
4. Runs, tiers and hard rules
5. Tray and startup
6. Self-hosting: the app works on this repository

Later: email and news in the briefing, schedules, Idea Lab, focus settings, themes, more connections.

## How changes are approved

The owner does not read code. Every change comes with a plain-English summary, passing automated checks and screenshots of the result.
