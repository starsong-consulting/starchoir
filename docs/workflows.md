# Agent profiles and workflows

Use a profile for standing instructions, a workflow for a procedure you repeat,
a goal for work that spans turns and a wake-up for a check at a later time.
Pi and native sessions support all four.

## Agent profiles

Administrators can open **Settings > Agent profiles** with the target session selected. Profiles are off by default. Select a scope and an active profile, check **Effective instructions**, then save. A session setting overrides project, workspace and global settings, in that order. Inherit uses the next broader scope. Off explicitly disables the profile. The shared library, model routes and reusable instruction sets apply across scopes. Keep secrets out of instructions. Older agents need a reload.

Tech Lead plans complex work. In adaptive mode it decides when an authorized task benefits from independent workers. Ask tells it to request permission first. Orchestrator favors splitting work. These are instructions, not a permission system. Solo blocks agent-created Starchoir threads. Profiles do not grant shell access or change approval rules. They do not restrict tools outside Starchoir.

Under **Model roles**, configure a harness, provider/model, optional thinking level and solo profile for implementation, research and review. For models on the compact list, a lead profile is replaced by the implementation profile, including when you change models. A worker always gets its assigned solo profile, even on a large model. Pi applies the profile in the next turn's system instructions. Native hosts prepend it to new turns, so earlier instructions can remain in their transcripts.

A lead can call `thread_create` with `mode=brief`, `role=implementation`, `research` or `review`, and a concrete brief instead of specifying a model. These are visible threads, not forks. The coordinator counts pending launches and online unfinished workers against the lead's parallel limit. It waits for model selection before delivering the brief. Check the thread's startup status if a model is unavailable. Workers report with `thread_report(done=true)` and by default archive after going idle. The lead owns integration and verification.

### Repository profiles

A repository can offer profiles to Pi sessions started in its working directory.
Create `.starchoir/profiles.json` in that directory, for example:

```json
{
  "profiles": [
    {
      "key": "frontend",
      "label": "Frontend developer",
      "description": "Use for accessible web interface changes.",
      "harness": "pi",
      "model": "openai-codex/gpt-6.1-terra",
      "thinking": "high",
      "instructions": "Follow the web design system and check keyboard access."
    }
  ]
}
```

Each key uses letters, digits, underscores or hyphens and must be unique. The
label and one-line description are required. Harness, model, thinking and
instructions are optional. Profiles are solo by default. To define a lead, set
`mode` to `ask`, `adaptive` or `orchestrator` and optionally set `parallel`.
Keep secrets out of this file.

Settings lists repository profiles before the shared library. They can be
assigned only to the current session. Starchoir saves the selected profile as a
snapshot, so editing or removing the file does not change the running session's
role. To use changed instructions, save a different assignment, then select and
save the repository profile again. An invalid file is reported
in Settings and offers no repository profiles. Older agents need a reload to
report the file.

A lead sees repository profile keys and descriptions in its instructions. It can
start a worker with `thread_create`, `mode=brief` and `profile` set to a key.
Omit `role`, harness, model and thinking when choosing a repository profile.
The worker uses a snapshot of the profile at launch, including after resume.
Unknown keys are refused with the available keys.

### Try a lead in one session

1. Open a session and go to **Settings > Agent profiles**. Set **Apply to**
   to **This session** and **Active profile** to **Tech Lead**.
2. Under **Shared profile library**, expand **Model roles**. Pick models available on the session's machine for
   implementation, research and review. Check **Effective instructions**.
   If you see Developer instead of Tech Lead, the current model is on the
   compact list. Choose another lead model to keep the shared list unchanged.
3. Select **Save profiles**. The assignment is local to this conversation.
   Changes to the profile itself or its model routes affect everyone using it.
4. Try a request with two independent tasks, for example: “Have a researcher
   check the documented keyboard shortcuts while a developer fixes the missing
   label in the search dialog. Review the change and report both results.”
5. Open the thread picker to inspect each worker. The lead receives their
   reports in the original conversation. To undo the session assignment,
   select **Inherit** and save again.

## Saved workflows

A workflow is a saved procedure with parameters: a release checklist, a review
routine, a deploy. Agents save them with `save_workflow` after doing something
you will likely repeat, and look them up with `list_workflows` and `get_workflow`
when a request matches one.

A workflow has a name of lowercase letters, digits and dashes, a description,
up to twelve parameters (text, choice, yes/no or path) and instructions that use
the parameters as `{{name}}` placeholders. Its scope decides where it is offered:
the session, a label, a project, a workspace, or everywhere. A workflow in a
narrower scope overrides one with the same name in a broader scope. When an agent
creates or changes a global workflow, the change waits for your approval in
**Approval requests**.

**Settings > Workflows** lists all workflows. **New workflow** creates one, and
existing ones can be edited, disabled, deleted or restored to an earlier version.

![Settings, Workflows, listing four saved workflows](assets/screens/workflows.webp)
Saved workflows in **Settings > Workflows**.

![Approval requests with two workflow changes from agents](assets/screens/workspaces.webp)
Agents asked to add two global workflows; each waits in **Approval requests** until you approve or reject it.

### Run a workflow

Type `/wf:` in the composer to list the session's workflows. Choosing one opens a
form for its parameters, with **Preview** and **Insert into message**. The filled
instructions go into the composer for you to send.

## Goals

A goal lets a Pi session keep working toward an objective over several turns
without you prompting each one. In the composer or the terminal:

```text
/goal set Fix the failing import and verify the package builds
```

Include how to tell that it is done. `/goal status`, `/goal pause` and
`/goal resume` inspect and control it, and Abort stops the current run.

The agent records progress with `goal_checkpoint`. Each new checkpoint allows
one more turn, up to five per start or resume. Completion, a blocker, a turn
without progress, an abort or a provider error stops the loop, and the Work
overview shows a blocked or paused goal under **Needs you**. A goal grants no
extra permissions. Native sessions can set goals with the `set_goal` tool.

## Attention flags

An agent calls `needs_attention` to flag its session without asking a question or
interrupting its work, for example when a result is ready for review. The flag
shows in the session list and the Work overview, survives reloads, and clears
when you send the session a message or choose **Dismiss**. It does not send a
push notification.

## Suggested follow-ups

With `set_focus`, an agent records what is open after its work: a blocker, a
note, or the next step. These appear in the Work overview under **Suggested
follow-ups**.

## Wake-ups

`schedule_wakeup` brings a session back at a later time with a note, for
example to check a rollout tomorrow or to rerun a weekly report. It is meant for
waits of hours or more, or for when you ask for one. Its parameters:

- `delay` such as `90m`, `3d` or `1d12h`, or `at` with an ISO time.
- `note`: the message the session receives when it wakes.
- `end`: whether the session ends now and is resumed at the wake time. This is
  the default, so an idle session does not hold resources while it waits.
- `repeat` with an interval for recurring checks, limited by `count` or `until`.

Wake-ups can be between one minute and 366 days away, with up to 20 per
conversation. `wakeups` lists and cancels them. Resuming an ended session needs
[launching](launching.md) on its machine. Upcoming wake-ups appear in the Work
overview under **Scheduled** and in the session's details, each with **Cancel**.
