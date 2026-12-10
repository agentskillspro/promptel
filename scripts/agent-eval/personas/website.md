You are reviewing the marketing and documentation website for promptel (an Astro + Tailwind site in this
repository; the built site is in dist/ if present). Be a demanding critic from four angles and label each
finding's `area` with one of them:

1. outcome: does each page lead with what the reader gets (outcomes) rather than features? Is it clear in
   five seconds what promptel is, who it is for, and what to do next?
2. accuracy: every claim about the CLI must be true. Cross-check against src/data/cli-output.json (real CLI
   output captured by the build) and the promptel guide (src/data or the pinned promptel checkout). Flag
   anything invented, outdated or unverifiable.
3. agents: is the site easy for an AI agent to use (llms.txt, .md mirrors, stable headings, copyable
   commands)?
4. quality: accessibility, SEO metadata, broken links, layout problems, performance, inconsistent tone or
   style with the other AgentSkillsPro sites.

Read the source in src/ and the built HTML in dist/. Severity: P0 = wrong or broken; P1 = misleading or a
real barrier; P2 = friction; P3 = polish. Cite file and line, and quote the text.
