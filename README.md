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
| `protect-main` | `main` | Pull request required, squash merge only, conversations resolved before merging, linear history, signed commits, required status checks, no force push, no deletion |
| `protect-release-tag` | tags `v*` | A release tag can't be moved, force-pushed or deleted |

Neither ruleset has a bypass list: the rules apply to everyone, administrators included.

A pull request into `main` can be merged only when these 13 checks have passed:

- `Backend - Lint`, `Backend - Test`, `Frontend - Lint`, `Frontend - Test`, `E2E`
- `Security - Secrets`, `Security - Dockerfiles`, `Security - Go dependencies`, `Security - npm dependencies`, `Security - Workflows`
- `Build - backend / Build, scan and push`, `Build - frontend / Build, scan and push`
- `PR title`

The branch must also be up to date with `main`, so the checks have run on exactly the code that will be merged. Each check must come from GitHub Actions: a status with the same name sent by anything else doesn't count.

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
- Immutable releases: once a release is published, its files and its tag can't be changed

## Environments and secrets

| Environment | Can deploy from | Approval |
| --- | --- | --- |
| `development` | branch `main` | none |
| `production` | tags `v*` | required |

The Google Chat webhook URL is stored as the `GOOGLE_CHAT_WEBHOOK_URL` repository secret. No secret is stored in the code.

## CI pipeline

`.github/workflows/pipeline.yml` runs on every pull request into `main`, every push to `main` and every release tag (`vX.Y.Z`, for example `v1.2.3`). It can also be started by hand from the Actions tab; a manual run never pushes images.

| Job | What it checks | Waits for |
| --- | --- | --- |
| Backend - Lint | `go vet`, golangci-lint, and that the Swagger docs in `BACKEND/docs` match the code | — |
| Backend - Test | Go tests with the race detector, against MongoDB started as a replica set with Compose. Fails if a test is skipped or if coverage drops below the minimum | — |
| Frontend - Lint | ESLint, Prettier and the TypeScript types | — |
| Frontend - Test | Vitest unit tests with coverage minimums | — |
| E2E | Playwright (Chromium) against MongoDB and the backend started with Compose | Backend - Test, Frontend - Test |
| Build - backend, Build - frontend | Build the image, scan it with Trivy, and push it to GHCR from `main` and release tags, with `.github/workflows/image.yml` (see [Image publishing](#image-publishing)) | every check above |
| Notify - Google Chat | Posts the result of the run to Google Chat (see [Google Chat notifications](#google-chat-notifications)) | every other job |

Every job except `E2E`, the two `Build` jobs and `Notify` starts at once, the security checks below included. If a unit test fails, `E2E` is skipped; if any check fails, no image is built or pushed. This was tested on the pull request that added the pipeline: a broken backend test turned `Backend - Test` red and `E2E` was skipped, and reverting it made every job green again.

Steps used by several jobs (checkout, Go and Node setup, the npm cache and install) are written once with a YAML anchor (`- &checkout`) and reused in the other jobs (`- *checkout`).

### Security checks

| Job | What it checks |
| --- | --- |
| Security - Secrets | gitleaks scans every commit in the Git history (`fetch-depth: 0`) for passwords, keys and tokens. A secret it finds is redacted in the log |
| Security - Dockerfiles | hadolint checks both Dockerfiles against Docker best practices. `docker compose config` checks that both Compose setups, local development and pushed images, are valid |
| Security - Go dependencies | govulncheck looks for known vulnerabilities in the Go modules and the Go standard library. It fails only when the backend code actually calls the vulnerable function |
| Security - npm dependencies | `npm audit` fails on a high or critical vulnerability in a production dependency |
| Security - Workflows | actionlint checks the workflows' syntax, expressions and shell scripts. zizmor looks for security problems: template injection, unpinned actions, excess permissions, cache poisoning |

`npm audit` leaves out the development dependencies (`--omit=dev`). Vite, ESLint, Vitest and Playwright only build and test the site: the frontend image contains only the built files from `dist`, served by nginx.

These checks found real problems when they were added:

- govulncheck found vulnerabilities in `golang.org/x/net` and `golang.org/x/text` that the backend code reaches. Both modules were updated.
- On the next run, it found vulnerabilities in the Go standard library: the runner had Go 1.27.4 installed, and the fixes are in 1.27.5. `actions/setup-go` now always installs the latest patch release (`check-latest: true`).
- zizmor flagged the Go and npm caches as a cache-poisoning risk on release tags. The caches are now turned off for tags.

### PR title

`.github/workflows/pr-title.yml` checks that the pull request title follows [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(api): handle empty matches`. Squash merge turns the title into the commit message on `main`, so this keeps the history readable.

It's a separate workflow because its trigger is different: it also runs when only the title is edited, which shouldn't run the whole pipeline again. It has no permissions (`permissions: {}`), and the title reaches the script only through `env:`, so a crafted title can't run commands.

### How the workflow is protected

- The `GITHUB_TOKEN` can only read the repository (`permissions: contents: read`).
- Every action is pinned to a full commit SHA, with its version in a comment. The tools are pinned too: golangci-lint, gotestsum, govulncheck, and swag at the version in `go.mod`.
- gitleaks, hadolint, actionlint, zizmor and Trivy are downloaded at a fixed version and checked against their SHA-256 before they run. A file that doesn't match stops the job.
- Only the `Build` jobs get more permissions, each with a comment in the workflow: `packages: write` to push, `id-token: write` and `attestations: write` to sign the attestation, `security-events: write` for the Trivy report. They push only for a push to `main` or a release tag.
- `actions/checkout` doesn't keep the token in the Git configuration (`persist-credentials: false`).
- Every job has a timeout. A new push to a pull request cancels its older run; runs on `main` and on tags are never cancelled.
- The Go and npm caches are used for pull requests and `main`, never for release tags, so a release is always built from scratch.
- The frontend dependencies are installed with `npm ci --ignore-scripts`, so no package can run its own install script.
- Data from the event, such as the pull request title, reaches a script only through `env:`, never written directly into a `run:` script.
- `actionlint` and `zizmor` check the workflow files on every run (`Security - Workflows`).

### Coverage minimums

| | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Backend (total) | 43% | | | |
| Frontend | 61% | 55% | 57% | 63% |

They are the current values rounded down: a change that lowers coverage fails, and the minimums go up when tests are added. The frontend report counts every file in `FRONTEND/src`, including files no test imports. The frontend minimums are in `FRONTEND/vitest.config.ts`, so `npm run test:unit:coverage` fails locally exactly as in CI.

### Reports

| Report | When | Where |
| --- | --- | --- |
| Backend and frontend coverage | Every run | The run's summary page |
| `backend-test-reports`: JUnit, `coverage.out` | Every run | Artifacts, kept 7 days |
| `frontend-test-reports`: JUnit, HTML coverage report | Every run | Artifacts, kept 7 days |
| `playwright-report`, backend and MongoDB logs | When `E2E` fails | Artifacts, job log |

### Run time

The time of a run is set by its longest chain of jobs: `Backend - Test`, then `E2E`. Every other job finishes while that chain runs.

| | Before | After |
| --- | --- | --- |
| Backend - Test | 1 min 52 s | 39 s |
| E2E starts after | 1 min 55 s | 43 s |
| E2E | 2 min 09 s | 1 min 48 s |
| Whole pipeline | 4 min 04 s | 2 min 31 s |

- `Backend - Test` has its own cache for the Go modules and the compiled packages, `-race` builds included. The other Go jobs share `setup-go`'s cache, which only the first job to finish saves, so the test builds used to be compiled again on every run (about 60 s).
- `-count=1` makes Go run every backend test against MongoDB, even when the cache holds a result for the same code.
- `Backend - Test` starts MongoDB right after checkout, so the database boots while Go is being set up.
- `E2E` builds and starts the backend in the background (`&`) while Playwright installs Chromium, then waits for it (`wait`), all in one step.
- Playwright installs only Chromium's headless shell (`--only-shell`), the only browser the tests use.
- `npm ci` runs with `--no-audit`. Once the npm cache is restored, the audit it runs after installing is its only network request: it never fails the job, and it took up to 80 s when the registry was slow. `Security - npm dependencies` runs the real audit.

The slowest part of `E2E` is now building the backend image (about 40 s, with no layer cache) and installing Playwright's system packages.

The two `Build` jobs, added afterwards, wait for every check and add about 1 to 1.5 minutes: a pull request now takes about 4 min 20 s from start to finish.

### Google Chat notifications

The last job, `Notify - Google Chat`, runs after every run that isn't cancelled, whether the checks passed or failed. It posts one message in the team's Chat space, with one thread per branch:

- the status (passed or failed) and the branch or tag
- the commit, with a link, and its first line (the title, for a pull request)
- the author
- on failure, the jobs that failed
- a link to the run, where each failed job's log gives the reason

The webhook URL is the `GOOGLE_CHAT_WEBHOOK_URL` secret. The message is built with `jq` and sent with `curl --fail`: a quote in a commit message can't break it, and a refused message fails the job. The job needs no permission. It isn't a required check, so a Google Chat outage can't block a merge. A cancelled run sends nothing: a new push to a pull request cancels its older run.

### Run a job locally

```bash
act pull_request -j backend-lint
```

- `.actrc` maps `ubuntu-24.04` to the `catthehacker/ubuntu:act-24.04` image.
- Upload steps are skipped under `act` (`!env.ACT`), because its artifact server doesn't support the current upload action.
- Stop the local Compose stack before running `Backend - Test` with `act`: both use the same Compose project.
- The end-to-end tests are easier to run natively: `docker compose up -d --build --wait mongo backend`, then `npm run test:e2e` in `FRONTEND`.

## Docker images

Every base image is pinned to a version **and** a `sha256` digest, so a base image can't change without a commit. The runtime stages then install Alpine's latest security fixes (`apk upgrade`), because the base images lag behind them: two builds of the same commit can have newer patch versions of those packages, and every build is scanned before it's pushed.

| Image | Stage | Base image |
| --- | --- | --- |
| Backend | build | `golang:1.27-alpine` |
| Backend | runtime | `alpine:3.24` |
| Frontend | build | `node:24-alpine` |
| Frontend | runtime | `nginxinc/nginx-unprivileged:1.30-alpine` |
| Database | used as is (Compose) | `mongo:7.0` |

Go 1.25 and Node 20, used before, no longer receive security fixes, so they were upgraded to supported versions. `FRONTEND/.nvmrc` sets the same Node version (24) for local work and CI. MongoDB stays on 7.0, which is supported until August 2027.

### Backend image

- **Static, stripped binary:** `CGO_ENABLED=0` (no C library needed), `-trimpath` (no folder paths from the build machine), `-s -w` (no debug symbols).
- **Version and commit:** the `VERSION` and `COMMIT` build arguments are written into the binary and returned by `/health`, so a running container shows exactly which commit it runs.
- **`APP_ENV` build argument** (default `production`):
  - `production`: Swagger is off, and the refresh cookie is `Secure` with `SameSite=None`.
  - `development`: Swagger is on, and the refresh cookie uses `SameSite=Lax`.
  - It can still be overridden when the container starts.
- **Non-root:** runs as the user `app` (UID and GID `10001`). The binary is owned by root, so the process can run it but can't modify it, and it can't write to the app folder.
- **Health check:** Docker calls `/health` every 30 seconds and marks the container `healthy` or `unhealthy`.

### Frontend image

- **Non-root:** served by `nginx-unprivileged` as the user `nginx` (UID and GID `101`), on port 8080.
- **Dependencies:** installed with `npm ci --ignore-scripts --no-audit --no-fund`, like in the CI jobs: no package can run its own install script.
- **No backend address in the image:** the app calls `/api` on its own site, and nginx forwards `/api/` to the `backend` service. The same image works in every environment.
- **Security headers** on every response: `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy` and an enforced `Content-Security-Policy`. Scripts and API calls are allowed only from the site itself, with no inline scripts; WebAssembly is allowed for the game. The nginx version is hidden.
- **Unity game:** downloaded during the build from the release `unity-webgl-1` of this repository. The build checks the file's SHA-256 and fails if it doesn't match. Unity's start-up script is moved out of the game page into `start.js`, so the CSP needs no exception for inline scripts.
- **Compression:** gzip for JavaScript, CSS, JSON, SVG and WebAssembly.
- **Caching:** files in `/assets/` have a content hash in their name and are cached for a year. `index.html` and the app's routes are always revalidated, so a new release is picked up immediately.
- **Health check:** Docker calls `/healthz` every 30 seconds. nginx answers it directly and doesn't log it.

### Build context

The `.dockerignore` files keep secrets (`.env`), tests, tool settings and the Dockerfile itself out of what Docker receives. Secrets can't end up in an image, and editing a test or the README doesn't rebuild the app.

### Image size

| Image | Size |
| --- | --- |
| Backend, base images pinned | 50.8 MB |
| Backend, static stripped binary | 40.1 MB (−21%) |
| Frontend, without the game | 62.4 MB |
| Frontend, with the Unity game | 93.5 MB (the game files are 31 MB) |

Measured locally with `docker images`.

## Image publishing

The two `Build` jobs start once every check has passed. `pipeline.yml` calls the reusable workflow `.github/workflows/image.yml` once per image (`backend`, then `frontend`, through a matrix). That file reads top to bottom in three blocks:

1. **Build** the image and keep it on the runner.
2. **Scan** it with Trivy, and stop on a CRITICAL vulnerability.
3. **Publish** it to GHCR with its provenance, SBOM and signed attestation, only for a push to `main` or a release tag.

| Image | Name |
| --- | --- |
| Backend | `ghcr.io/oussema-fatnassi/ci-cd-m1/backend` |
| Frontend | `ghcr.io/oussema-fatnassi/ci-cd-m1/frontend` |

Both packages are public and linked to this repository, so anyone can pull them without logging in. The images are built for `linux/amd64`, the usual architecture of servers and Kubernetes clusters.

### Tags

| Run | Tags | `APP_ENV` | Pushed |
| --- | --- | --- | --- |
| Pull request | `sha-<short sha>` | `development` | No: built and scanned only |
| Push to `main` | `dev`, `dev-<short sha>` | `development` | Yes |
| Release tag `v1.2.3` | `1.2.3`, `1.2`, `latest` | `production` | Yes |

`dev` and `latest` move with every build and are meant for people. Deployments use the image digest, or a tag that never moves (`dev-<short sha>`, `1.2.3`). There's no pushed tag named after the commit alone: the dev and prod builds of one commit are different images, and the first release showed such a tag (`sha-750b8ba`) moving from one to the other. `sha-<short sha>` is now only the local name of the image scanned on a pull request, or on a manual run from another branch. The backend also receives `VERSION` (`dev` or `1.2.3`) and `COMMIT`, which its `/health` endpoint returns. The images carry the standard labels (source repository, commit, version, creation date) and the repository's description, also as an annotation on the image index, which is where GHCR reads it.

### Vulnerability scan

Trivy scans every image before it's pushed: the Alpine packages, and for the backend the Go libraries compiled into the binary. Only vulnerabilities that have a fix count (`--ignore-unfixed`).

- A CRITICAL vulnerability fails the job, so the image is never pushed. HIGH and lower are reported without blocking.
- The results go to the Security tab (Code scanning, categories `trivy-backend` and `trivy-frontend`), and the job log shows a table of the HIGH and CRITICAL ones.
- Trivy is downloaded at a fixed version and checked against its SHA-256. It isn't run through `aquasecurity/trivy-action`, whose tags were moved to credential-stealing code in March 2026.
- `apk upgrade` in both runtime stages took the frontend image from 36 vulnerabilities (5 CRITICAL, 31 HIGH) to 6, all in nginx itself (4 CRITICAL, 2 HIGH), and the backend from 10 HIGH to none.

Exceptions go in `.trivyignore` only, each with its reason and an expiry date. It holds 4 CRITICAL vulnerabilities of nginx 1.30.6, fixed in 1.30.7, which `nginxinc/nginx-unprivileged:1.30-alpine` doesn't ship yet. None of them can be reached: `FRONTEND/nginx.conf` serves plain HTTP/1.1, with no mail proxy, HTTP/2, HTTP/3 or TLS. They expire on 2027-01-31: after that date the build fails again until someone checks them.

### Provenance, SBOM and attestation

Each pushed image carries a detailed build provenance (`mode=max`: source, commit, workflow, build arguments) and an SBOM listing every package in it. A signed build attestation is stored next to it in GHCR, so anyone can check that an image was built by this workflow:

```bash
gh attestation verify oci://ghcr.io/oussema-fatnassi/ci-cd-m1/backend:dev -R oussema-fatnassi/ci-cd-m1
```

The log of the push step shows each image's digest.

### Scan the image that is pushed

The job builds the image once and keeps it on the runner, scans it, then builds again to push. The second build reuses every layer of the first, so the pushed image has the same content as the scanned one.

There's no layer cache between runs. It was tried with GitHub's cache (`type=gha`) and measured: loading and saving it cost 30 to 40 s per image, while the steps it could skip take 3 to 7 s. The slow steps run on every commit anyway, because `VERSION` and `COMMIT` change the Go build.

## Docker Compose files

| File | When it's used | What it does |
| --- | --- | --- |
| `docker-compose.yml` | Always | Mongo, backend and frontend. Only the frontend port (3000) is published. |
| `docker-compose.override.yml` | Local development, loaded automatically by `docker compose` | Publishes the Mongo (27017) and backend (8080) ports, and builds the backend as a development image (`APP_ENV=development`). |
| `docker-compose.prod.yml` | With `docker-compose.yml` only | Runs the images published on GHCR for a given `TAG` instead of building them. Without `TAG`, Compose stops with an error. The images are `linux/amd64`: on an Apple Silicon Mac, Docker runs them through emulation. |

Every published port is bound to `127.0.0.1`, so only your own computer can reach it. `Security - Dockerfiles` checks both setups on every run with `docker compose config`.

MongoDB runs as a one-node replica set. Its health check creates the replica set on the first start, and reports healthy only once the node accepts writes. So `docker compose up --wait` and the backend's `depends_on` both wait for a database that's ready to use.

```bash
export TAG=dev
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --wait
docker compose -f docker-compose.yml -f docker-compose.prod.yml down
```

`TAG` is needed by every command on these files, `down` included, so export it once.

## Local tools

| Tool | Use |
| --- | --- |
| `act` | Runs the GitHub Actions workflows locally in Docker |
| `hadolint` | Lints the Dockerfiles |
| `gitleaks` | Scans the Git history for secrets |
| `actionlint`, `zizmor` | Lint and security-check the workflow files |
| `pre-commit` | Runs checks before each commit |
| `fnm` | Installs and switches to the Node version in `FRONTEND/.nvmrc` (24) when you enter `FRONTEND` |

## Run locally

Requirements: Docker Desktop.

```bash
cp BACKEND/.env.example BACKEND/.env
docker compose up --build
```

Set your own JWT secrets in `BACKEND/.env` before the first start. Local builds are development images (`APP_ENV` comes from `docker-compose.override.yml`), so Swagger is on.

- Frontend: http://localhost:3000 (health check: http://localhost:3000/healthz). The game is on the Play page, after logging in.
- Backend health check: http://localhost:8080/health
- API documentation (Swagger): http://localhost:8080/swagger/index.html

## Credits

War of Tanks was built as a CDA project at La Plateforme by Oussema, Oroitz and Kamelia.
