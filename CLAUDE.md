# Admission CRM

Django REST backend (`backend/`) + React/Vite frontend (`frontend/`). See `README.md` to run it.

**Before doing anything, read `docs/PROGRESS.md`.** It says which BRD phase we are in, what is done,
what is next, and the decisions the owner already made (do not re-ask them). Full plan: `docs/roadmap.md`.

Rules for this project:
- Founder and Admin are the same role: Admin.
- Work phase by phase; the owner approves each phase. Existing tests must always stay green.
- When a task or phase is finished, update `docs/PROGRESS.md` (and mark the phase in `docs/roadmap.md`) and commit it.
- Backend tests: `cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe manage.py test leads`
- **Never add a `Co-Authored-By` line (or any Claude attribution) to commit messages or PR descriptions.** The owner does not want it.
