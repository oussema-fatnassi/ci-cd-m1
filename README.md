# War of Tanks: CI/CD pipeline

CI/CD M1 project at La Plateforme. This repository builds a CI/CD pipeline (GitHub Actions, Docker, GitHub Container Registry) around **War of Tanks**, an existing full-stack application.

## The application

War of Tanks is a 2D top-down real-time strategy game. A player commands 3 tanks against 3 AI tanks to capture and hold a control zone. Match history, player stats and a leaderboard are stored by a backend and shown in a web frontend.

| Part | Technology | Folder |
| --- | --- | --- |
| Game | Unity 2020.3 (WebGL) | `UNITY/` |
| Backend | Go + Gin | `BACKEND/` |
| Frontend | React + TypeScript (Vite) | `FRONTEND/` |
| Database | MongoDB | (Docker Compose) |

## Starting point

- The code was imported from the original War of Tanks repository (commit `8611127`) as a single commit, without its Git history.
- The original CI/CD was removed so the pipeline could be rebuilt from scratch:
  - 4 GitHub Actions workflows (backend CI, code quality, E2E tests, WebGL build)
  - the Render deployment blueprint (`render.yaml`)
  - the Vercel configuration (`FRONTEND/vercel.json`)
  - the deployment guide (`DEPLOYMENT.md`) and the old CI badge
- Kept as they were: the Dockerfiles, `docker-compose.yml`, the tests (Go, Vitest, Playwright) and the lint configurations (golangci-lint, ESLint, Prettier).

## Git workflow

- **GitHub flow:** `main` plus one short-lived branch per issue. Every change goes through a pull request into `main`.
- **Squash merge only:** each pull request becomes a single commit on `main`, titled with the pull request title (Conventional Commits: `feat:`, `fix:`, `build:`, `ci:`, `docs:`). Merged branches are deleted automatically.
- **Planning:** the work is tracked in a GitHub Project, one issue per task. Labels: `Brief` (required by the subject), `bonus` (optional Kubernetes part), `extra` (beyond the subject).

## Repository protection

| Ruleset | Applies to | Rules |
| --- | --- | --- |
| `protect-main` | `main` | Pull request required, squash merge only, conversations resolved before merging, linear history, signed commits, no force push, no deletion |
| `protect-release-tag` | tags `v*` | A release tag can't be moved, force-pushed or deleted |

Neither ruleset has a bypass list: the rules apply to everyone, administrators included.

## GitHub Actions settings

- Actions must be pinned to a full-length commit SHA (a tag such as `@v4` is refused).
- The `GITHUB_TOKEN` is read-only by default. Each workflow has to ask for any extra permission it needs.
- GitHub Actions can't create or approve pull requests.
- Workflows from contributors' forks need approval before they run.

## Security features

- Dependency graph, Dependabot alerts and grouped Dependabot security updates
- CodeQL code scanning (default setup)
- Secret scanning with push protection
- Private vulnerability reporting

## Environments and secrets

| Environment | Can deploy from | Approval |
| --- | --- | --- |
| `development` | branch `main` | none |
| `production` | tags `v*` | required |

The Google Chat webhook URL is stored as the `GOOGLE_CHAT_WEBHOOK_URL` repository secret. No secret is stored in the code.

## Docker images

Every base image is pinned to a version **and** a `sha256` digest, so the same commit always builds the same image.

| Image | Stage | Base image |
| --- | --- | --- |
| Backend | build | `golang:1.27-alpine` |
| Backend | runtime | `alpine:3.24` |
| Frontend | build | `node:24-alpine` |
| Frontend | runtime | `nginx:1.30-alpine` |

Go 1.25 and Node 20, used before, no longer receive security fixes, so they were upgraded to supported versions.

### Backend binary

The Go backend is built as a static, stripped binary:

- `CGO_ENABLED=0`: needs no C library, so it runs on a minimal base image
- `-trimpath`: contains no folder paths from the build machine
- `-s -w`: contains no debug symbols

### Backend container

- Runs as the non-root user `app` (UID and GID `10001`), so the API process can't write to the app folder or to system folders.
- The binary is owned by root: the process can run it but can't modify it.

### Image size

| Backend image | Size |
| --- | --- |
| Base images pinned | 50.8 MB |
| Static, stripped binary | 40.1 MB (−21%) |

Measured locally with `docker images`.

## Local tools

| Tool | Use |
| --- | --- |
| `act` | Runs the GitHub Actions workflows locally in Docker |
| `hadolint` | Lints the Dockerfiles |
| `gitleaks` | Scans the Git history for secrets |
| `actionlint`, `zizmor` | Lint and security-check the workflow files |
| `pre-commit` | Runs checks before each commit |

## Run locally

Requirements: Docker Desktop.

```bash
cp BACKEND/.env.example BACKEND/.env    # then set your own JWT secrets
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend health check: http://localhost:8080/health
- API documentation (Swagger): http://localhost:8080/swagger/index.html

## Credits

War of Tanks was built as a CDA project at La Plateforme by Oussema, Oroitz and Kamelia.
