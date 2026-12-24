# Corbits Builder User Manual

Corbits Builder lets you build, write, design, test, and publish software or documents. You talk to one assistant, the coordinator. The coordinator talks the work through with you and brings in subagents running in isolation as needed. You approve each important step before the work continues.

This manual follows what you see in the browser, then explains self-hosting and upgrading.

## 1. Sign in

Builder supports two authentication modes:

### Multi-user mode (default)

When `BUILDER_SINGLE_USER` is unset, Builder uses Better-Auth accounts.

1. Open the app in your browser.
2. On **Welcome back**, sign in or choose **Create an account**.
3. Enter your name, email, and a password of at least eight characters.

### Single-user local mode

When `BUILDER_SINGLE_USER=1`, Builder runs for one local user with no email or password form.

1. Start `apps/server`.
2. Open the one-time boot URL printed in the server logs (containing a boot token).
3. Your browser exchanges the boot token for a non-expiring local session cookie that persists across server restarts.

The desktop app (`bun run desktop`) does this for you: it starts the server in single-user mode and signs its window in with the boot token.

## 2. Connect model providers and configure model routing

Builder runs on AI models from providers you connect. Until a provider is connected, Builder prompts you to connect one before starting a project.

Manage providers in **Settings -> Providers**. Stored keys are encrypted at rest and never shown again.

### Supported providers

Choose **Add provider** to connect any of the following:

- **OAuth / PKCE logins**:
  - **ChatGPT (Subscription)** and **xAI (Subscription)**: sign in through your browser tab.
  - **OpenRouter (PKCE)**: click to authorize through OpenRouter with PKCE; Builder exchanges the code automatically.
  - **Hugging Face (PKCE)**: sign in with Hugging Face when `HF_OAUTH_CLIENT_ID` is configured.
- **API key providers**:
  - **OpenAI**, **Anthropic**, **Google**, **xAI API**, **OpenRouter**, **Fireworks**, and **OpenCode**.
  - Paste your key and test the connection. Builder saves the key only after the test passes.
- **Custom OpenAI-compatible servers**:
  - Add a custom provider with a **Base URL** (such as Ollama, vLLM, or LiteLLM) and an optional API key.

Each provider shows its live status: **Connected**, **Key refused**, **Not reachable**, or **No key**.

### Model routing

Builder maps roles and effort tiers to connected providers and models. Open **Settings -> Model routing** (or **Settings -> Profiles**) to view and edit the routing map:

- The routing diagram shows how each tier (Low, Medium, High, Max) routes to your active provider and model.
- Each connected provider includes a default profile. Choose **Use** to make a profile active.
- Choose **New profile** to mix providers and models per tier, then save.
- Each project keeps the profile selected when it started.

## 3. Unified Secrets proxy

Builder includes a unified Secrets store under **Settings -> Secrets** so projects can call external APIs without exposing raw secret values to model prompts or logs.

- Add a secret with a name, value, and allowed host pattern.
- Builder encrypts values at rest using `CREDENTIAL_ENCRYPTION_KEY`.
- The interface displays only whether a secret is set, never the stored value.
- At runtime, Builder injects credentials through its host proxy only for requests matching the allowed hosts.

## 4. Plugins

All eleven built-in child directors and integrations live in **Settings -> Plugins**. You can inspect, enable, or configure each plugin from the plugins table.

| Plugin                  | Role                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product`               | Writes requirements, briefs, constraints, approaches, and build plans.                                                                                                             |
| `designer`              | Creates interactive UI mockups, themes, fonts, and color palettes.                                                                                                                 |
| `coder`                 | Builds and edits apps, libraries, and CLI tools inside an isolated sandbox. In a [folder project](#project-folders) set to **Unrestricted**, its commands run outside the sandbox. |
| `native-apps`           | Skills the coder uses to build Xcode projects and check mobile apps in a simulator. Needs a Mac and a [folder project](#project-folders) set to **Unrestricted**.                  |
| `presenter`             | Produces user manuals, summaries, and presentation documents.                                                                                                                      |
| `publish`               | Coordinates publishing workflows and target selection.                                                                                                                             |
| `cloudflare`            | Publishes and manages apps on Cloudflare Workers.                                                                                                                                  |
| `digitalocean`          | Provisions and manages DigitalOcean droplets for published apps.                                                                                                                   |
| `search`                | Provides keyless Exa MCP web search for models without native search.                                                                                                              |
| `server`                | Deploys and updates apps on your own Debian or Ubuntu server over SSH.                                                                                                             |
| `stakeholder-approvals` | Shares review packages with external stakeholders for sign-off.                                                                                                                    |

## 5. Preferences

Open **Settings -> Preferences** to set defaults for new projects. What you say inside a project always overrides these defaults.

- **Conversation**: control question frequency (**Every decision** by default, **Only essentials**, or **Decide for me**), reply length (**Concise** or **Detailed**), language (**Plain** or **Technical**), and the next-step status line.
- **Reviews and approvals**: choose whether you approve each document or let Builder proceed automatically, whether open questions must be answered first, and whether reviews raise real problems only or polish as well.
- **Building the app**: control whether new packages install freely or require approval, and whether sandbox internet access allows any host or npm registry only.
- **Projects** (single-user server on a Mac): choose the default **Sandbox** mode for new projects and, in the desktop app, the **Projects folder**. See [Project folders](#project-folders).
- **Notifications**: choose when Builder sends you a notification: when it needs an answer from you, completes a task or a part of a plan, or has a problem. In the Mac app, macOS asks if you allow notifications when you first open Builder: all three are on if you allow them. If you do not, they stay off until you allow Builder in **System Settings -> Notifications**. In a browser all three are off until you turn one on.
- **General**: switch between **Light**, **System**, and **Dark** themes, and show or hide the status on the project tab: a **?** when a project waits for your answer, or a **!** when something goes wrong. The tab you are in shows none. In the Mac app, choose whether Builder keeps working after you quit.
- **Account**: sign out.

## 6. Start a project

Open **New project** from the sidebar:

1. Type what you want to make or change in the prompt box.
2. Click the **+** attach button to include reference files, or use the microphone button for dictation.
3. Choose a model profile if you want to override your default.
4. Press Enter or click **Send** to start the project.

You can also choose **Import project** (an export zip or `project.json`) on the home screen. **Import a folder** is there too, except in the desktop app when [projects have folders](#project-folders).

### Project folders

When the server runs on a Mac in single-user mode with the default `seatbelt` sandbox, every new project works in a folder on that Mac. The desktop app runs such a server; a browser signed in to one gets folders too. Builder makes a new folder under `~/Builder`, named after the project, or after your prompt when Builder finds no name for it, and runs `git init` in it (this needs Apple's command line tools). In the desktop app you can edit a folder you already have in place instead: pick it with the folder control under the prompt box, or drop it on the page. The desktop app can also change `~/Builder`, in **Settings -> Preferences -> Projects folder**. If a folder you pick already holds an app, it becomes the project's first saved version.

In the folder:

- Your app is at the root.
- `builder-documents/` holds the project's documents. Git tracks them and you can commit them. Builder overwrites edits you make there. Git ignores `builder-documents/attachments/`.
- `.builder`, `.inputs`, `.scratch` and `.skills` are Builder's working folders. Git ignores them, but they show in your editor.
- The coder's `ACCEPTANCE.md` appears as a new file for you to keep or discard.

**Import as Builder project** appears when the folder you pick holds `builder-documents/project.json`. It brings back that project's documents, unapproved. Unticked, those documents are replaced by the new project's.

When the folder already holds code, Builder reads what it needs of it and starts on what you asked for. It writes a problem brief or product requirements only when the work needs them, with what it inferred marked. The same goes for a project file that has neither document.

If a project already works in the folder you pick, in one inside it or in one that contains it, Builder names that project and offers to open it, or to restore it if it is archived. What you typed goes with you. **Cancel** keeps the folder you had.

The sandbox control beside the folder sets how this project's coder runs its commands. Choose before you send the first message, or change it later under the project's prompt box:

- **Sandboxed**: commands run in a macOS sandbox with write access to the project folder only, no read access to the rest of your home folder, and a read-only `.git`.
- **Unrestricted**: Running in this mode will expose the contents of your entire computer to Builder and allow it to run commands as you.

Xcode, Swift Package Manager and simulators need **Unrestricted**. Only the coder's commands run unrestricted; the preview and every other agent stay sandboxed. Switching a project back to **Sandboxed** stops its running coder.

A new project starts in the mode set in **Settings -> Preferences -> Sandbox**, which is **Sandboxed** until you change it. Changing it there does not affect projects you already have.

In **Unrestricted** mode nothing at the system level contains the coder's commands. They can read and change any file you can, `.git` included; use the network and your login keychain (macOS asks before a key is first used); read Builder's own data, including other projects and saved secrets, and act as you in Builder; install software that changes your Mac; and start apps that stopping Builder does not close, such as a simulator. Every agent in a project can affect what goes into the folder the coder builds, so you are trusting all of them with your user account.

Also in a folder project:

- Commits, branches and staging are yours. The coder reads history, status and diffs but does not commit. Sandboxed agents cannot change `.git`; an unrestricted coder is only told not to.
- Builder saves versions of the code that you can download and publish, and never puts one back into the folder. Without git there is no undo for the folder itself. While the coder's work in the folder is unfinished, a download or a publish gets the last saved version and says so.
- Agents can read every file in the folder, `.env` included. Saved versions leave secrets out. Files that the folder's `.gitignore` covers are not saved, nor are those covered by one above it in the same repository, unless that one leaves out the whole folder. Other build output, such as `.build`, is saved with the code.
- A native app has no web preview. The coder builds it, runs it in a simulator and returns screenshots; TestFlight, notarization and devices stay with you in Xcode.
- If the folder is moved or deleted, the project opens read-only and says where it looked. Move the folder back and choose **Try again**.
- Deleting or archiving a project leaves its folder. Before it deletes a project, Builder writes the latest documents into `builder-documents`, so picking the folder again brings the project back as a new one. If it can't write them, nothing is deleted. Renaming a project does not move its folder, except that a project without a name gives its first one to the folder too while the folder is still empty.

On any other server, projects have no folder. There, and in any browser, **Import a folder** copies one into a new project.

Builder refuses your home folder or a folder that contains it, a folder that holds or sits inside Builder's own data, a folder inside or around another project's folder, a folder it cannot write in, and a folder whose `.builder`, `.inputs`, `.scratch`, `.skills` or `builder-documents` folder Builder did not make.

## 7. Workspace: chat, plan, approvals, and live preview

Inside a project, the workspace centers on your conversation with the coordinator.

### Conversation and approvals

- The coordinator lays out a plan and delegates tasks to child directors.
- When Builder needs a decision, it opens an inline question card or a dedicated decision screen (document approval, design review, font/color picker, or package install approval).
- Approvals bind to exact document versions. You can approve directly or type requested changes in the message box.
- Attach additional files at any time using the **+** button in the composer.

### Plan timeline

Open the plan panel beside the conversation to track every step:

- Steps show their live state: pending, running, done, optional, or **Stopped · Review needed** when a run stops and needs your review.
- Toggle **Ask me first** on upcoming steps to pause before they begin, or **Skip** optional steps.

### Documents and design

Open **Project** to browse documents, mockups, and the live app:

- **Documents**: read versioned Markdown documents, compare versions, or highlight passages to leave inline comments.
- **Design mockups**: preview desktop and phone layouts, switch light/dark themes, and pin tagged comments before approving.
- **Designs for other screens**: a design can be for a phone app, a watch app or another kind of screen, such as a menu bar panel, and you review its screens under each one.

### Live app preview

When the coder builds a web app, the **Live Preview** tab runs it for you:

- Shows **Loading preview…** while dependencies install and the dev server boots.
- Displays a clear error state with a **Retry** action if startup fails.
- Lets you interact with the running app, open it in a new tab, inspect the acceptance checklist, and download the code as a zip archive.

## 8. Publishing and exporting

Once your app is built, open the **Publish** tab to deploy to **Cloudflare**, **DigitalOcean**, or **Your own server**. Builder walks you through connecting credentials, confirming costs, publishing updates, and taking the app down cleanly.

Use the project menu (**...**) to rename, export (documents, designs, decks with their files, and code as a zip), mark as shipped, archive, or delete a project.

**Archive** puts a project away until you restore it. **Delete** is permanent: the conversation, approvals and saved versions go, and so do the documents and code of a project without a folder of its own. A folder project's folder stays.

If the project left something outside Builder, such as an app that is online, the dialog lists it before you delete:

- **Before this project is deleted, Builder will perform the following actions** lists what Builder does for you once you start the removal, such as taking an app down, and what happens to what people entered in it.
- **Things that Builder cannot do** lists what is left to you, such as an app on a temporary account.

Then choose:

- **Start removal** approves everything in the first list, and Builder does it in the chat. You may have to sign in to the service it was published to. Starting on an archived project restores it.
- **Delete anyway** deletes the project and leaves everything listed as it is. An app that is still online can keep costing money, and Builder can no longer update it or take it down.

While a removal runs, its steps follow the plan's own steps in the plan panel, and each shows where it stands. Click one to read what you approved in full. A line above the prompt box says how far the removal is. When nothing is left on either list it says **Ready to delete**, and **Delete project** asks you once more before it deletes. If a step fails or you don't sign in, it says **Removal not finished**: choose **Show what is left** to start again or delete anyway. **Cancel removal** ends it at any time; what was already taken down stays down, and your plan is as it was.

Neither **Start removal** nor deleting works while an agent is working. Stop it, or wait for it to finish. A project being removed can't be archived until the removal stops.

## 9. Self-Hosting & Upgrading

Run Corbits Builder as a single container with Docker Compose (`deploy/compose.yaml`) or directly with Bun. All application state (`builder.db`) and Corbits Core run logs (`core.db`) are stored locally in embedded SQLite inside `BUILDER_DATA` (no external database service is required). The small `core.db-open` beside `core.db` is only a lock, which tells a starting server whether another one has `core.db` open; it holds no data and needs no backup.

### Environment variables

| Variable                    | Required      | Description                                                                                                                                                       |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUILDER_DATA`              | No            | Directory for SQLite databases (`builder.db`, `core.db`), vault key, project files, and artifacts (defaults to an OS-native user data folder; `/data` in Docker). |
| `BUILDER_DB_PATH`           | No            | Optional override for the `builder.db` SQLite file path (defaults to `<BUILDER_DATA>/builder.db`).                                                                |
| `HOST`                      | No            | Bind address for `apps/server` (default `127.0.0.1`; `0.0.0.0` in Docker).                                                                                        |
| `PORT`                      | No            | HTTP port for `apps/server` (default `8100`).                                                                                                                     |
| `FILES_PORT`                | No            | Local HTTP port for preview/file serving (default `PORT + 1`).                                                                                                    |
| `SERVER_PUBLIC_URL`         | Reverse proxy | Public base URL of `apps/server` behind a reverse proxy (used for trusted origins and OAuth callbacks).                                                           |
| `UI_PUBLIC_URL`             | Reverse proxy | Public base URL of `apps/web` behind a reverse proxy (added to trusted origins).                                                                                  |
| `FILES_ORIGIN`              | Reverse proxy | Public origin serving built preview files behind a reverse proxy.                                                                                                 |
| `BUILDER_ISOLATION`         | No            | Sandbox target backend (`auto`, `seatbelt`, `docker`, `apple-container`, or `smolvm`).                                                                            |
| `BUILDER_SINGLE_USER`       | No            | Set to `1` for local single-user boot-token mode. Leave unset for Better-Auth multi-user mode.                                                                    |
| `BETTER_AUTH_SECRET`        | Multi-user    | Secret signing Better-Auth sessions when `BUILDER_SINGLE_USER` is unset.                                                                                          |
| `CREDENTIAL_ENCRYPTION_KEY` | Upgrading     | 32-byte hex key from an existing `origin/main` install so legacy encrypted credentials decrypt and re-seal into the vault.                                        |
| `BUILDER_COLLABORATORS`     | No            | Boolean flag (`1`/`true` or `0`/`false`, default off) enabling multi-user collaborator invitations in Settings.                                                   |
| `BUILDER_STOP_ON_STDIN_EOF` | No            | Boolean flag (default off) set by the desktop app: the server shuts down when its stdin closes, so it stops when its launcher dies.                               |
| `HF_OAUTH_CLIENT_ID`        | No            | Hugging Face OAuth client ID enabling PKCE login in Settings -> Models.                                                                                           |

### Upgrading from `origin/main`

1. Back up your `BUILDER_DATA` directory (including `builder.db`, `core.db`, and `vault.key`).
2. Keep your existing `CREDENTIAL_ENCRYPTION_KEY` so encrypted provider credentials decrypt cleanly.
3. Start the new `apps/server` build. Startup applies SQLite schema migrations automatically.
4. Verify your projects and connected providers in the browser.
