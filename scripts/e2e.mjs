// Each production Electron scenario owns its native process, workspace and teardown.
// A rejected import exits nonzero and prevents subsequent scenarios from running.
await import('./e2e-workstation.mjs');
await import('./e2e-grading-key.mjs');
await import('./e2e-classroom.mjs');
await import('./e2e-english-listening.mjs');
await import('./e2e-character-library.mjs');
await import('./e2e-courseware.mjs');
await import('./e2e-bank-import.mjs');
await import('./e2e-product-navigation.mjs');
await import('./e2e-paper-crop.mjs');

await import('./e2e-homework.mjs');
await import('./e2e-attendance.mjs');
await import('./e2e-roster-import.mjs');

await import('./e2e-selects.mjs');
await import('./e2e-observation-tags.mjs');
await import('./e2e-parent-evidence.mjs');
await import('./e2e-quick-note.mjs');
await import('./e2e-recorder-import.mjs');
await import('./e2e-record-photos.mjs');
await import('./e2e-recording-permission.mjs');
await import('./e2e-hotwords.mjs');

await import('./e2e-seating.mjs');
await import('./e2e-fn-templates.mjs');
await import('./e2e-interaction.mjs');
await import('./e2e-motion.mjs');
await import('./e2e-workstation-layout.mjs');
await import('./e2e-pagination.mjs');
await import('./e2e-presentation-terminal-ux.mjs');

await import('./e2e-resource-profile.mjs');

await import('./e2e-welcome.mjs');

await import('./e2e-pane-scrolling.mjs');

await import('./e2e-reminders.mjs');

await import('./e2e-sidebar.mjs');

await import('./e2e-original-practice.mjs');

await import('./e2e-editor-interactions.mjs');
await import('./e2e-workstation-editing.mjs');
await import('./e2e-observation-save.mjs');
await import('./e2e-sync-settings.mjs');
await import('./e2e-sync-conflict-editor.mjs');
