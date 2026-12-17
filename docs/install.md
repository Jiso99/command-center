# Installing Command Center

Every pull request and every change to `main` builds fresh installers for Mac and Windows.

## Get the installer

1. Open the repository on GitHub and click **Actions**.
2. Click the newest **Checks and installers** run with a green tick.
3. Scroll to **Artifacts** and download **Command-Center-macOS** (or **Command-Center-Windows**).
4. Unzip it.

## Mac

1. Open the `.dmg` that ends in `arm64` (Apple chip, any Mac from late 2020 on) or `x64` (older Intel Mac).
2. Drag **Command Center** into **Applications**.
3. Open it. The first time, macOS says it cannot verify the app, because it is not yet signed with an Apple developer certificate. Click **Done**.
4. Open **System Settings > Privacy & Security**, scroll down, and click **Open Anyway** next to Command Center. You only do this once.

## Windows 11

1. Run the `.exe`. If Windows SmartScreen appears, click **More info > Run anyway** (the app is not yet signed).
2. It installs and opens. It appears in the Start menu as **Command Center**.

## First launch

The app opens on setup. It already lists the projects in your Claude Code history on this computer.
To add your GitHub projects, click **Open GitHub's token page**, choose **All repositories**, click **Generate token**, and paste the token into the app.
The token can only read, and it is kept in your computer's keychain, never in the data folder.
To add your claude.ai Projects, click **Open Claude's privacy settings**, then **Export data**. Claude emails a download link within a few minutes (it works for 24 hours). Download it and click **Pick the downloaded file** (the zip, or the folder a Mac unpacks it into). Only each Project's name, description, instructions and what Claude remembers about it are read; chats are left alone. Do it again any time to bring them up to date.
Your home folder, Downloads, Desktop and Documents are never offered as projects.
Tick what matters and click **Add projects**. If you were using sample data, it is moved to `.archive` in the data folder, not deleted.

## Settings

**Settings** (top right) lists your projects. **Remove** takes one off the list (it is kept in `.archive` in the data folder). Add a project by name, or use **Find or import projects** to go back to setup. It also shows the GitHub connection, the Claude API key, the version with **Check for updates**, and **Open data folder**.

## Talking to it

Hold **Space** (or the talk button) and speak; let go when you are done. Your words appear in the capture box to fix and park.
A quick tap of Space opens the box for typing instead.
The first time, the app downloads its speech model (about 80 MB) once. After that, voice works offline and nothing you say leaves the computer.
On a Mac, the first time you talk, macOS asks to allow the microphone. Click **Allow**.

## Talking to Claude

Click **Ask Claude** at the top, or type in the box on any project. Say what you want ("add a task to call the printer", "fix the leaderboard") or ask "what got done this week?".
Claude adds tasks straight to the plan. When it offers to work on something, nothing starts until you press **Yes, go**.
Each project also shows **Claude suggests**: two or three next steps, with **Add to plan** or **Let Claude do it**. They refresh when something new gets done; **Think again** asks for fresh ones.
This uses this computer's Claude sign-in (or the API key under **Claude's work**).

## Letting Claude work

On the task at the top of your briefing, or in a project's Now column, click **Let Claude handle it**.
Pick how: **What do you think?** (the default: Claude looks and suggests a plan, changing nothing; then **Go ahead** or **Keep going until it's done**), **Keep going until…** (Claude works on its own until the finish line you write, then hands back), or **Do it**.
Claude works in a separate copy of the project on its own git branch, so your own files stay as they are.
Whatever the level, it never touches money or brokers, never opens files like `.env` that hold passwords, never changes anything outside the project, and asks you before anything leaves the computer (a push, a publish, an email). Each run stops at a spend and time cap: $2 and 10 minutes to suggest a plan, $5 and 30 minutes to do it, $20 and 2 hours to keep going until a goal.
When it asks, a banner appears; click **Review**, then **Allow once** or **Say no**.
The first run downloads Claude Code (about 100 MB) once. Runs use this computer's Claude Code sign-in; if that isn't set up, paste an API key under **Claude's work**.
The project needs a folder on this computer that is a git project; projects found in your Claude Code history have one.

## Always there

Command Center sits in the menu bar on a Mac and in the taskbar corner on Windows (click the little ring).
Closing the window keeps it running there, so Claude's runs carry on; quit from that menu.
It starts with the computer, quietly in the background. Turn that off with **Start with the computer** in the same menu.

## Updates

Install by hand once (version 0.6.0 or later). After that the app updates itself.
It looks for a new version a few seconds after it starts, every hour, and whenever you open the window after a while. **Settings > Check for updates** looks right away. It works without GitHub connected.
When a new version is downloaded and checked, a banner says **Update ready**; click **Restart to update**, or use the same item in the tray menu. Your data folder is not touched.
On a Mac, keep the app in **Applications**: an app opened straight from Downloads can't replace itself.

## Your data

The app keeps everything in a folder called **Command Center** inside your **Documents** folder, as plain files.
**Settings > Open data folder** opens it. Syncing that folder between the Mac and the PC comes in a later build.
