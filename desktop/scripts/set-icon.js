'use strict';

const path = require('path');
const { rcedit } = require('rcedit');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconPath = path.resolve(__dirname, '..', 'build', 'icon.ico');
  console.log(`Embedding FileForge Studio icon into ${exePath} ...`);
  await rcedit(exePath, {
    icon: iconPath,
    'version-string': {
      ProductName: 'FileForge Studio',
      FileDescription: 'FileForge Studio — PDF, Conversor, IA Sin Fondo y OCR Local',
      CompanyName: 'Pablo.L',
      LegalCopyright: 'Developed by Pablo.L'
    }
  });
  console.log('Embedded FileForge Studio icon successfully.');
};
