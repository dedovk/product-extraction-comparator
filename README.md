# React + Vite

## Quick installation on Windows

1. Install Node.js LTS.
2. Copy the whole `crm_web` folder to the computer.
3. Double-click `INSTALL_CRM.cmd`.

The installer automatically installs dependencies, builds the frontend, creates
the `CRM Web Server` task in Windows Task Scheduler, starts the server, and opens
`http://localhost:3002/` in the browser. The task starts again after every
Windows logon and keeps restarting the server after a failure. The watchdog
retries indefinitely with a delay that grows from 3 to 60 seconds when the
server repeatedly crashes.

Workspace data is stored in `DataBase`. Back up this directory and preserve it
when updating the application. Server output is stored in `logs/crm-server.log`.

## Manual development commands

```bash
npm ci
npm run build
npm start
```

## Automated checks

Run the full regression suite before changing import, comparison, merge, export,
workspace identity, or product normalization logic:

```bash
npm test
```

The test database is created in the operating system's temporary directory and
removed after every test, so the real `DataBase` directory is never modified.
The suites can also be run separately:

```bash
npm run test:unit
npm run test:api
npm run test:ui
```

Use `npm run verify` to run linting, all tests, and the production build in one
command.

Do not open `dist/index.html` directly with `file://`. Use
`http://localhost:3002/`.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
