#!/usr/bin/env node
// React's development reconciler records a performance.measure entry for every
// commit and never clears them; a long session reaches Node's million-entry
// warning, which prints straight into the TUI. NODE_ENV has to be set before
// any module loads React: a static import cannot guarantee that, because Node
// evaluates CommonJS dependencies ahead of ESM siblings, and loading both React
// builds breaks rendering.
process.env.NODE_ENV ??= "production";
await import("./main.js");
