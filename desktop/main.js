'use strict';

const path = require('path');
const { app, BrowserWindow, shell, dialog } = require('electron');

app.commandLine.appendSwitch('enable-unsafe-webgpu');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;

function configureRuntimePaths() {
  process.env.FILEFORGE_DATA_DIR = app.getPath('userData');
  process.env.FILEFORGE_BIN_DIR = app.isPackaged
    ? path.join(process.resourcesPath, 'bin')
    : path.join(__dirname, 'bin');
}

async function createMainWindow() {
  configureRuntimePaths();

  const serverModule = require(path.join(__dirname, 'app-core', 'server.js'));
  const { port, host } = await serverModule.startServer(0);

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 940,
    minHeight: 640,
    title: 'FileForge Studio',
    backgroundColor: '#090d16',
    icon: path.join(__dirname, 'build', iconFile),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://${host}:${port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    await createMainWindow();
  } catch (err) {
    dialog.showErrorBox('Error al iniciar FileForge Studio', err && err.message ? err.message : String(err));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
