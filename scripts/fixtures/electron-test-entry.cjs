// Test-only OS boundary adapter for containers that cannot create Unix sockets.
// The shipped application always uses Electron's real single-instance lock.
const { app } = require('electron');
app.requestSingleInstanceLock = () => true;
require('../../apps/desktop/dist/main/index.cjs');
