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

## Your data

The app keeps everything in a folder called **Command Center** inside your **Documents** folder, as plain files.
The first launch fills it with sample projects, marked "SAMPLE DATA" on screen. The **Open data folder** button opens it.
Syncing that folder between the Mac and the PC comes in a later build.
