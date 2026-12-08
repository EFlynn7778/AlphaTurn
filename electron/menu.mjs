import { app, Menu, shell } from 'electron';
import path from 'node:path';

/**
 * Builds the native application menu. Command shortcuts are shown in the menu but handled by the
 * renderer's keyboard listeners (registerAccelerator: false) so text fields, the sketch editor and
 * the browser build keep a single source of truth for key handling.
 */
export function buildApplicationMenu({
  sendCommand,
  recentFiles,
  openRecent,
  clearRecent,
  updates,
}) {
  const command = (label, id, accelerator, extra = {}) => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: () => sendCommand(id),
    ...extra,
  });

  const recentSubmenu =
    recentFiles.length > 0
      ? [
          ...recentFiles.map((filePath, index) => ({
            label: `${index < 9 ? `&${index + 1}  ` : ''}${path.basename(filePath)}`,
            sublabel: path.dirname(filePath),
            toolTip: filePath,
            click: () => openRecent(filePath),
          })),
          { type: 'separator' },
          { label: 'Clear Recent Files', click: () => clearRecent() },
        ]
      : [{ label: 'No Recent Files', enabled: false }];

  const template = [
    {
      label: '&File',
      submenu: [
        command('&New Project…', 'new-project', 'CmdOrCtrl+N'),
        command('Guided Part &Wizard…', 'wizard'),
        command('Start &Page', 'start-page'),
        { type: 'separator' },
        command('&Open…', 'open', 'CmdOrCtrl+O'),
        { label: 'Open &Recent', submenu: recentSubmenu },
        { type: 'separator' },
        command('&Save', 'save', 'CmdOrCtrl+S'),
        command('Save &As…', 'save-as', 'CmdOrCtrl+Shift+S'),
        command('Project &Library && Backups…', 'project-library'),
        { type: 'separator' },
        command('&Import DXF / STEP / IGES…', 'import-file'),
        command('&Export Profile DXF…', 'export-dxf'),
        { type: 'separator' },
        command('Setup S&heet…', 'setup-sheet'),
        command('Send to Machine (&DNC)…', 'dnc'),
        { type: 'separator' },
        { role: 'quit', label: 'E&xit' },
      ],
    },
    {
      label: '&Edit',
      submenu: [
        command('&Undo', 'undo', 'CmdOrCtrl+Z'),
        command('&Redo', 'redo', 'CmdOrCtrl+Y'),
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: '&View',
      submenu: [
        command('&Program', 'tab-flow', 'CmdOrCtrl+1'),
        command('Part &Drawing', 'tab-contours', 'CmdOrCtrl+2'),
        command('&Tool Library', 'tab-tools', 'CmdOrCtrl+3'),
        command('P&ostprocessors', 'tab-post', 'CmdOrCtrl+4'),
        { type: 'separator' },
        command('Toggle &Light / Dark Theme', 'toggle-theme'),
        command('&High Contrast Theme', 'theme-contrast'),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
    {
      label: '&Help',
      submenu: [
        command('AlphaTurn &Help', 'help', 'F1'),
        command('&Keyboard Shortcuts  (?)', 'shortcuts'),
        { type: 'separator' },
        {
          label: 'Open &Data Folder',
          click: () => void shell.openPath(app.getPath('userData')),
        },
        { type: 'separator' },
        { label: 'Check for &Updates…', click: () => updates.check() },
        {
          label: 'Check for Updates Automatically',
          type: 'checkbox',
          checked: updates.autoCheck,
          enabled: updates.supported,
          click: (item) => updates.setAutoCheck(item.checked),
        },
        { type: 'separator' },
        command('&About AlphaTurn', 'about'),
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}
