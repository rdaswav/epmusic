---
description: Run the EPmusic build through its dependency graph using cheap sub-agents. Usage: /build [track: A, C, S or L; default all]
---
Run the EPmusic build, restricted to track "$ARGUMENTS" if one was given. Follow `deliverables/F-build-plan.md` §5 exactly.

1. Read `CLAUDE.md`, `BUILD_STATUS.md` and `DECISIONS.md`.
2. Detect: for every unticked HUMAN task that has a `detect:` check, run the check. If it passes, tick the task. Do not ask anyone whether they finished.
3. Pick runnable tasks: type AUTO, unticked, every `needs:` ticked, not BLOCKED, in the requested track. Run at most one task per track at a time (Tracks A and C can run together), each in its own git worktree (worktrees start from `main`: the brief must first fast-forward the worktree to the working branch), dispatched to the agent named on the task (on the model named by `model:` if the task has one) with a brief: task ID, input paths, acceptance criteria. Orchestrator tasks you do yourself.
4. Verify each result with `qa-verifier` and the task's checks. PASS: merge the worktree, commit `[<task id>] <summary>`, tick the task, log any judgement call in `DECISIONS.md`. FAIL: retry the same agent with the failure evidence; on the second failure retry with `model: sonnet`; on the third mark `BLOCKED: <reason>` and carry on with other tasks.
5. Repeat from step 3 until nothing is runnable. Push the branch.
6. Replace the hand-off report at the top of `BUILD_STATUS.md`: done this run; blocked tasks with reasons; the human packs still needed, each with the tasks it unlocks; any open decision and the default in use. Then stop. Under `/loop`, a run that finds nothing runnable and nothing newly detected should end immediately without rewriting the report.

Never cross a HUMAN task or a DECISION with no default. Never make a visual choice before Track S: use the `wireframe` theme only. Never change copy, prices or licence terms. Never use live Stripe keys. These are stop conditions, not judgement calls.
