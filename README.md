# Ntasks for Orca

See your [Ntasks](https://ntasks.notice.cx/) tasks in Orca's sidebar, and start an agent on one with a press.

Ntasks is an open-source task list that people and their AI agents share. Agents claim work, record progress and ask you for decisions there. You run it on your own Cloudflare account, within the free plan. [Orca](https://orca.dev/) is a desktop app for running coding agents side by side, each in its own workspace.

![Orca's sidebar with the Ntasks panel: tasks that are ready to start, grouped by Area, and one task open with its project, agent and Start button.](assets/cover.png)

## What it does

- **Ready** lists the tasks nothing holds up, by Area (Ntasks's name for a project or part of your work). Tasks you put in Next come first.
- **For you** lists what waits for a person: approvals, choices, questions and steps.
- **Started** lists the tasks you started from this Orca, each with its workspace.
- **Search** finds tasks in every Area you connected.
- A task shows its description, acceptance, state, links and latest comments, and opens in Ntasks.
- **Start** creates a workspace in the project you pick and starts your agent there. The panel remembers the project for each Area.

You answer approvals and choices in Ntasks: the panel links to the task.

## Install

You need Orca 1.4.274 or later on your computer. In a terminal:

```sh
orca plugin install notice-cx/orca-ntasks
```

Orca lists the access the plugin asks for, and gives you the command to approve it. You can also find **Ntasks** under **Settings → Plugins**.

## Set up Ntasks

Skip this if you have an Ntasks already. To have your AI agent install it, paste this into Claude Code, Codex or Gemini CLI:

```text
Install Ntasks for me by following https://ntasks.notice.cx/docs/install-with-an-agent
```

To do it yourself, run `npx ntasks deploy` and follow the [Ntasks guide](https://github.com/notice-cx/Ntasks#get-started).

Then connect your agents, so the ones you start from Orca can claim their task:

```sh
curl -fsSL https://raw.githubusercontent.com/notice-cx/Ntasks/main/install.sh | bash
```

## Connect

1. Open **Ntasks** in Orca's right sidebar.
2. Enter the address of your Ntasks and press **Continue**.
3. Press **Open**. Your browser shows Ntasks's approval page. Choose the Areas Orca may read, and approve.

Your tasks appear in the panel. To change the Areas or disconnect, press the settings icon.

## Access

Orca asks you to approve this access. A plugin with its own worker runs with your user account's access to your computer, as any program you install does. Here is what this one uses.

| Access | What the plugin does with it |
|---|---|
| Run its own code | Talks to your Ntasks, and receives the sign-in from your browser on `127.0.0.1` |
| Its own secrets | Keeps your Ntasks sign-in in Orca's encrypted secrets |
| Its own storage | Remembers your Ntasks address, the project for each Area, your agent, and which workspace belongs to which task |
| Read projects and workspaces | Lists the projects you can start a task in, and checks that a started workspace still exists |
| Create workspaces | Creates the workspace when you press Start |
| Start agents | Starts your agent in that workspace |
| Open workspaces | Shows the new workspace, and opens it from its task |

In Ntasks, the plugin gets permission to read tasks in the Areas you chose, and nothing else. It cannot change a task. It sends requests to your Ntasks only.

**What the agent is told.** The prompt holds the task's id and link, and asks the agent to claim the task and read it through Ntasks. It holds none of the task's text, because other people and agents may have written that. The agent runs with the settings and permissions you gave it in Orca.

**Disconnect** ends the sign-in at Ntasks and removes it from Orca.

## Develop

```sh
npm install
orca plugin types .     # Orca's typings
npm run typecheck
orca plugin test .
orca plugin check .     # draws every screen with invented tasks
orca plugin dev load .  # loads the folder into your Orca
```

`src/ntasks/` is the Ntasks client and knows nothing of Orca. `src/worker.ts` answers the panel, and holds the sign-in and the start of agents. `src/panel.tsx` draws what `src/state.ts` holds. Tests and pictures use invented tasks.

Report a problem in this repository's issues.

## License

[MIT](LICENSE). Ntasks itself is a separate program under AGPL-3.0; this plugin talks to it over its public API and contains none of its code.
