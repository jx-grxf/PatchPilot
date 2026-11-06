// React's development reconciler records a performance.measure entry for every
// commit and never clears them; a long streaming session reaches Node's
// million-entry warning, which prints straight into the TUI.
// Must be imported before ink so react-reconciler picks its production build.
process.env.NODE_ENV ??= "production";
