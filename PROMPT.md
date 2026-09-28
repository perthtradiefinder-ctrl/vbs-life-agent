# Life Agent Build Prompt

Read MASTER_PRD.md, PRD.json, AGENTS.md, SECURITY_INVARIANTS.md, ACCEPTANCE_TESTS.md and PROGRESS.md.

Execute exactly one iteration:

1. Select the first story with passes=false, blocked=false and all dependencies passed.
2. Inspect existing code and tests.
3. Implement only that story.
4. Run every verification command on the story and the full repository test command.
5. Repair failures caused by this story.
6. Verify affected security invariants.
7. Update PRD.json and PROGRESS.md with evidence.
8. Commit the change.
9. Stop and report the story, evidence, commit and next eligible story.

If no story is eligible, stop and report the exact blocker. Never invent credentials, real mailbox data, deployment evidence or approval. Never ask for repeated continuation prompts.

