# Workflows, goals and wake-ups

This page covers the features for procedures and longer tasks: saved workflows
for steps you repeat, goals for work that spans several turns, attention flags
for things you should look at, and wake-ups for checks at a later time. Pi and
native sessions get the tools for all of them.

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
