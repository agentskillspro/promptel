# Security

Report vulnerabilities privately through GitHub's "Report a vulnerability" button on
https://github.com/agentskillspro/promptel/security, not in public issues.

What promptel does to keep you safe:

- Expressions in prompt files are evaluated by a small interpreter: no `eval`, no function calls,
  no access to anything but `params` and loop variables, no prototype access.
- API keys are read only from environment variables, never accepted as flags, never printed
  (`--dry-run` shows the request without them), and an AgentSkillsPro key saved for one server
  is never sent to another.
- The MCP server only reads and writes inside the directory it was started with, and its `run`
  tool uses the offline mock model unless the caller names a real one.
- Nothing is overwritten without `--force`, except files promptel itself generated.
