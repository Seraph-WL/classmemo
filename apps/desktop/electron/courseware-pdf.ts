import { BrowserWindow } from 'electron';

export async function renderCoursewarePdf(path: string) {
  const viewer = new BrowserWindow({
    show: false, width: 1120, height: 630,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'courseware-pdf' },
  });
  viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  viewer.webContents.on('will-navigate', event => event.preventDefault());
  try {
    await viewer.loadFile(path);
    await viewer.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...Array.from(document.images, img => img.decode())]).then(() => true)');
    return await viewer.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally { viewer.destroy(); }
}
