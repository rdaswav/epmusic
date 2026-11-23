---
description: Run one EPmusic build phase to its gate using cheap sub-agents. Usage: /build-phase <phase number>
---
Run phase $ARGUMENTS of the EPmusic build. Follow `deliverables/F-build-plan.md` §5 exactly.

1. Read `CLAUDE.md`, `BUILD_STATUS.md` and phase $ARGUMENTS in `deliverables/F-build-plan.md` §3.
2. Loop: pick the next unchecked `AUTO` task in this phase whose dependencies are met. Dispatch it to the agent named on the task with a brief: task ID, input file paths, acceptance criteria. Orchestrator tasks you do yourself.
3. Dispatch `qa-verifier` with the task's checks. PASS → commit `[P$ARGUMENTS-<id>] <summary>`, tick the task in `BUILD_STATUS.md`, log any judgement calls in `DECISIONS.md`. FAIL → retry the same agent with the failure evidence; on a second failure retry with `model: sonnet`; on a third, mark `BLOCKED: <reason>` and move on.
4. When no `AUTO` task is runnable, run the phase exit checks via `qa-verifier`.
5. Push the branch. Replace the gate report at the top of `BUILD_STATUS.md` with: done, blocked (with reasons), and each HUMAN/DECISION action needed, one line each. Then stop. If running under /loop, end the loop.

Never cross a HUMAN or DECISION task, never change copy, design, prices or licence terms, and never use live Stripe keys. Those are stop conditions, not judgement calls.
