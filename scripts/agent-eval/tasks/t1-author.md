Create a reusable prompt for our support team, using the promptel CLI that is installed in this project.

Write `ticket.prompt` that summarizes a customer support ticket. It needs:
- the ticket text as a required input,
- a `priority` input that can only be low, medium or high, defaulting to medium,
- JSON output with a summary and a suggested next action.

Then:
1. make sure the file is valid,
2. save the exact prompt text it produces for this sample ticket to `rendered.txt`: "Our dashboard has been down for 2 hours and customers are complaining.",
3. try it end to end without calling a paid model and save the command's JSON result to `run.json`,
4. turn it into a Claude Agent Skill under `skills/`.

No API keys are available in this environment.
