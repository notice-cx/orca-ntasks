# Ntasks for Orca

See your [Ntasks](https://ntasks.notice.cx/) tasks in Orca's sidebar, and start an agent on one or on several.

Ntasks is an open-source task list that people and their AI agents share. Agents claim work, record progress and ask you for decisions there. You run it on your own Cloudflare account, within the free plan. [Orca](https://orca.dev/) is a desktop app for running coding agents side by side, each in its own workspace.

![Ntasks: Pick up where the last agent stopped. A checklist, 1 of 3 done, and a route up Half Dome that Claude Code began and Codex continues.](assets/cover.webp)

## What it does

- **Ready** lists the tasks nothing holds up, by Area (Ntasks's name for a project or part of your work). Tasks you put in Next come first.
- **For you** lists what waits for a person: approvals, choices, questions and steps.
- **Started** lists the tasks you started from this Orca, each with its workspace. Tasks one agent was given together stay together, with how many are done.
- **Search** finds tasks in every Area you connected.
- A task shows its state, priority, description, acceptance, links and latest comments, and opens in Ntasks.
- **Comment**, **Claim** and **Close** change the task from the panel. Claim takes a task so no agent does, and **Release** gives it back. Ntasks shows “Ntasks for Orca” as who did it.
- **Start** creates a workspace in the Area's project and starts your agent there. The project stands above the button, and **Change** changes it or the agent ([how it picks the project](#how-it-picks-the-project)). The agent opens as a chat or in a terminal, as you set in Orca ([chat or terminal](#chat-or-terminal)).
- **Select several tasks** to give them all to one agent ([how that works](#one-agent-for-several-tasks)).
- **The status bar** counts the tasks waiting for you, and shows nothing when none wait.

You answer approvals and choices in Ntasks: the button on a task opens the request there, ready to answer.

### What the symbols mean

They are the ones Ntasks uses, and a screen reader says each one's name.

| Symbol | Meaning |
|---|---|
| Checklist, bug, bulb, wrench, layers | A task, a bug, a feature, a chore, an epic |
| Fork, stamp, clipboard, in amber | A choice, an approval or steps that wait for you |
| Solid purple **P0**, light purple **P1** | What to do first. **P2** to **P4** stay grey |
| Open, amber, half blue, red and dashed circle, green tick | Ready, waiting for you, in progress, not ready yet, set aside, closed |
| Square beside a task, an epic or an Area | Selects it for one agent. A tick: all of it is selected. A dash: a part |
| Green ring | How much of an epic or a checklist is done |
| Letter on a colour | The Area, by the first letter of its task ids |
| Claude's or OpenAI's mark, robot, person | Who holds the task or wrote the comment |

### How it picks the project

For each Area, the first of these that gives one answer:

1. The project you last chose for the Area.
2. The project whose Git remote is the GitHub repository the Area's finished tasks went to: the latest ones, or older ones when none finished in the last eight weeks. A fork counts when you have no clone of the repository itself.
3. The project, or its repository, with the same name as the Area. Capitals, spaces and dashes make no difference. A project whose repository is known to be another one does not count.

When none fits, or two fit as well, the panel asks you once for that Area. What you choose is kept from then on, for the agent too, and an update of the plugin keeps it.

### Chat or terminal

The agent opens as the ones you start in Orca yourself do: as **Settings → Agents → Open agents as** says. With **Chat** chosen there, it still opens in a terminal when:

- Orca has no chat for that agent, or needs a newer version of the agent for it.
- The project is on another computer or in WSL.
- The `orca` command (`orca-ide` on Linux) is not installed, or your Orca is too old to do this from its command.

The plugin starts agents with that command, so Orca marks their workspaces as created by the Orca CLI.

### One agent for several tasks

Press the square beside a task, an epic or an Area. Pressing the task itself still opens it. The bar at the bottom shows how many you selected and starts one agent on them, in one workspace.

- **Order.** The agent gets the tasks in the order to do them: Next and urgent ones first, and each after the selected tasks it comes after in Ntasks. It claims, finishes and closes one before it claims the next.
- **Several projects.** Each project gets its own agent and workspace, and the bar lists them before you start.
- **Ten at most.** The agent keeps all its tasks in one conversation, which fills up.
- **What changes meanwhile.** A selected task that is no longer ready is let go, and the bar names it. A task that comes after one you did not select stays selected, with a warning.
- **When a start fails.** The panel names the tasks and the workspaces that were started. The rest stay selected.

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
3. Press **Open**. Your browser shows Ntasks's approval page. Choose the Areas to share with Orca, and approve.

Your tasks appear in the panel. To change the Areas or disconnect, press the settings icon.

Orca can only read your tasks at first. When you press **Comment**, **Claim** or **Close** on one, the panel offers to let Orca change tasks too, and you approve that in Ntasks. Choose your Areas again there: the new approval replaces the last one. To go back, press the settings icon, then **Only read tasks**.

## Access

Orca asks you to approve this access. A plugin with its own worker runs with your user account's access to your computer, as any program you install does. Here is what this one uses.

| Access | What the plugin does with it |
|---|---|
| Run its own code | Talks to your Ntasks, receives the sign-in from your browser on `127.0.0.1`, and runs Orca's `orca` command to create a workspace with your agent in it |
| Its own secrets | Keeps your Ntasks sign-in in Orca's encrypted secrets |
| Its own storage | Remembers your Ntasks address, the project you chose for each Area, your agent, and which workspace belongs to which task |
| Read projects and workspaces | Lists the projects you can start a task in, reads the remotes in the Git config of those on this computer to find the Area's, and checks that a started workspace still exists |
| Create workspaces | Creates the workspace when you press Start, if the `orca` command cannot |
| Start agents | Starts your agent in that workspace, in a terminal |
| Open workspaces | Shows the new workspace, and opens it from its task |

In Ntasks, the plugin gets permission to read tasks in the Areas you chose. It gets permission to change them only if you approve that, and then changes one only when you press a button for it. It can never answer an approval or a choice for you. It sends requests to your Ntasks only.

While it is enabled, the plugin asks your Ntasks every five minutes whether anything changed, to keep the count in the status bar right.

**What the agent is told.** The prompt holds the task's id and link, and asks the agent to claim the task and read it through Ntasks. For several tasks, it holds their ids and links in order, and asks the agent to do them one at a time. It holds none of a task's text, because other people and agents may have written that. The agent runs with the settings and permissions you gave it in Orca.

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

`src/ntasks/` is the Ntasks client and knows nothing of Orca. `src/worker.ts` answers the panel, and holds the sign-in and the start of agents. `src/orca-command.ts` runs the `orca` command. `src/match.ts` decides which project an Area's tasks belong to, and `src/session.ts` the order of several tasks and their split by project. `src/panel.tsx` draws what `src/state.ts` holds. `node tools/marks.mjs` draws the symbols again, and `node tools/cover.mjs` the cover, both with Google Chrome. Tests and pictures use invented tasks.

Report a problem in this repository's issues.

## License

[MIT](LICENSE). Ntasks itself is a separate program under AGPL-3.0; this plugin talks to it over its public API and contains none of its code. The symbols in `assets/marks/` include work of others: [their notices](assets/NOTICE.md).
