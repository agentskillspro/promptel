`legacy/solver.prompt` was written for an old version of promptel (the CLI installed in this project) and no longer validates.

Make it valid for the installed version without losing what the prompt is meant to do (keep its steps and its inputs).
Then also produce a YAML version of the same prompt next to it as `legacy/solver.prompt.yml`, and make sure both files validate.
