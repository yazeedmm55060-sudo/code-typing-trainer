# Three Lines code-typing trainer

The user is a trainee at 3Lines (المسارات الثلاثية الدفاعية). They write in Saudi Arabic and want replies in Arabic.
Read `PROGRESS.md` first: it covers what is finished, the file map, the decisions made and what remains.

- Open the trainer: double-click `start-trainer.cmd` (runner on port 5050, Chrome full screen on `three-lines-trainer.html`).
- Never edit `three-lines-trainer.html` by hand. Edit `build-source/` and rebuild: `node build-source/assemble.js .`
- Don't delete `code-typing-trainer.html`; the build reads the Task Board data from it.
- Tests: the files in `build-source/` (production.test.js, verify.js, chrome-all.js, chrome-typing.js, ...).
- The user hates anything that deletes their typed work without asking. They want VS Code behaviour and real testing of every button.
- Demo data is fictional. Don't publish anything carrying the company name or logo as a public page.
