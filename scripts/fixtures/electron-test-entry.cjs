// Explicit test-only OS adapters. Neither flag is read by the shipped app.
const { app, BrowserWindow } = require('electron');
if (process.env.CLASSMEMO_TEST_NO_SINGLE_INSTANCE_LOCK === '1') app.requestSingleInstanceLock = () => true;
if (process.env.CLASSMEMO_TEST_SKIP_READY_TO_SHOW === '1') {
  const once = BrowserWindow.prototype.once;
  BrowserWindow.prototype.once = function (event, listener) {
    return event === 'ready-to-show' ? this : once.call(this, event, listener);
  };
}
require('../../apps/desktop/dist/main/index.cjs');
