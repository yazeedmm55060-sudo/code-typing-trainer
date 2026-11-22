# Three Lines code-typing trainer

The user is a trainee at 3Lines (المسارات الثلاثية الدفاعية). They write in Saudi Arabic and want replies in Arabic.
Read `PROGRESS.md` first: it covers what is finished, the file map, the decisions made and what remains.

- Open the trainer: double-click `start-trainer.cmd` (runner on port 5050, Chrome full screen on `three-lines-trainer.html`).
- On the Mac: double-click `start-trainer.command` (same thing; Node is in `~/.local/bin`). Close its Terminal window to stop the runner.
- Never edit `three-lines-trainer.html` by hand. Edit `build-source/` and rebuild: `node build-source/assemble.js .`
- Don't delete `code-typing-trainer.html`; the build reads the Task Board data from it.
- Tests: the files in `build-source/` (production.test.js, verify.js, chrome-all.js, chrome-typing.js, ...).
- Typed work is protected: `trainer-runner.js` never shrinks `workspace/parts-desk` for a page that has not seen the files (409), and a new browser resumes from the files. Test: `node build-source/resume.test.js . <chrome>` (runs on a copy).
- The user hates anything that deletes their typed work without asking. They want VS Code behaviour and real testing of every button.
- Demo data is fictional. Don't publish anything carrying the company name or logo as a public page.
- One project per repository. THREE LINES AI HQ lives in its own repo (`yazeedmm55060-sudo/three-lines-ai-hq`, locally `~/three-lines-ai-hq`), not here. Never create a new project inside this repo: make a sibling folder and its own GitHub repo. `.githooks/pre-commit` refuses commits that add an unknown top-level folder or a nested repo; enable it on a new clone with `git config core.hooksPath .githooks`.
