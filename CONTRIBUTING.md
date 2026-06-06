# Contributing to @nowarzz/claude-telegram

Thanks for your interest! This guide covers how to set up the project, write code, and submit changes.

## Quick Start

```bash
git clone <repo-url>
cd claude-telegram
yarn install
yarn build
```

See [README.md](README.md) for full setup and testing instructions.

## Project Architecture

```
src/
  notify.ts    CLI entry point — setup, notify, help
  server.ts    MCP server — tool + prompt registration
dist/          Compiled output
```

**Key constraint:** `notify.ts` uses only built-in Node.js modules (`fs`, `path`, `os`, `fetch`). The Stop hook runs it as a standalone process — no `node_modules` resolution, no Yarn PnP. This avoids `MODULE_NOT_FOUND` errors. Keep it dependency-free.

`server.ts` is the MCP server and can freely import the MCP SDK and other packages.

## Code Style

- **TypeScript strict mode** is enabled (`tsconfig.json`). All code must pass strict checks.
- **No runtime dependencies in `notify.ts`** — built-in Node.js APIs only.
- Follow the existing patterns: named exports, `async`/`await`, early returns for validation.
- Keep functions small and focused. If `notify.ts` grows too large, split by responsibility (e.g., transcript parsing, Telegram API, setup).

## Commit Style

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add retry logic for Telegram API calls
fix: resolve credential fallback for project-level settings
docs: clarify setup instructions for group chats
refactor: extract message formatter from notify function
chore: bump MCP SDK dependency
```

## Pull Request Process

1. **Fork and branch.** Create a branch from `main`:
   ```bash
   git checkout -b feat/my-feature
   ```

2. **Make your changes.** Keep PRs focused — one concern per PR is ideal.

3. **Build and verify:**
   ```bash
   yarn build
   ```

4. **Test manually** if applicable (see README for testing with real credentials).

5. **Open a PR** against `main` with a clear description:
   - What changed and why
   - How to test it
   - Any breaking changes or migration steps

### PR Checklist

- [ ] `yarn build` passes with no errors
- [ ] Changes to `notify.ts` introduce no new runtime dependencies
- [ ] New features include a manual test confirmation in the PR description
- [ ] README updated if user-facing behavior changed
- [ ] Commit messages follow conventional commit format

## Reporting Issues

When filing a bug, include:

- Node.js version (`node --version`)
- Package version (`claude-telegram --version` or check `package.json`)
- Steps to reproduce
- Expected vs actual behavior
- Relevant log output (redact any tokens or chat IDs)

## Release Process (maintainers)

1. Bump `version` in `package.json` following [semver](https://semver.org/)
2. Update `CHANGELOG.md` (if applicable)
3. Commit and push to `main`
4. Publish:
   ```bash
   yarn build
   npm publish
   ```

The `prepublishOnly` script runs `yarn build` automatically. Only `dist/` is included in the published package.

## License

By contributing, you agree that your contributions will be licensed under the same license as the project.
