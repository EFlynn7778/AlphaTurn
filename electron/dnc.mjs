import { SerialPort } from 'serialport';
import { ipcMain } from 'electron';

let activeTransfer = null;

const isOneOf = (value, values) => values.includes(value);

function assertTransferInput(profile, program) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('DNC machine settings are invalid.');
  }
  if (typeof program !== 'string' || !program.trim() || Buffer.byteLength(program, 'utf8') > 50 * 1024 * 1024) {
    throw new Error('NC program is empty or exceeds the 50 MB transfer limit.');
  }
  if (
    typeof profile.portPath !== 'string' ||
    profile.portPath.length > 255 ||
    !(/^(COM\d+|\\\\\.\\COM\d+|\/dev\/[^/\\]+)$/i).test(profile.portPath)
  ) {
    throw new Error('Select a valid serial port.');
  }
  if (!Number.isInteger(profile.baudRate) || profile.baudRate < 50 || profile.baudRate > 4000000) {
    throw new Error('Baud rate must be between 50 and 4,000,000.');
  }
  if (!isOneOf(profile.dataBits, [5, 6, 7, 8])) throw new Error('Data bits setting is invalid.');
  if (!isOneOf(profile.parity, ['none', 'even', 'odd', 'mark', 'space'])) {
    throw new Error('Parity setting is invalid.');
  }
  if (!isOneOf(profile.stopBits, [1, 1.5, 2])) throw new Error('Stop bits setting is invalid.');
  if (!isOneOf(profile.flowControl, ['NONE', 'XON_XOFF', 'RTS_CTS'])) {
    throw new Error('Flow control setting is invalid.');
  }
  if (!isOneOf(profile.lineEnding, ['CRLF', 'LF', 'CR'])) {
    throw new Error('Line ending setting is invalid.');
  }
  if (!isOneOf(profile.transferMode, ['STREAM', 'LINE_BY_LINE'])) {
    throw new Error('Transfer mode setting is invalid.');
  }
  for (const delay of [profile.characterDelayMs, profile.lineDelayMs]) {
    if (!Number.isInteger(delay) || delay < 0 || delay > 10000) {
      throw new Error('Transfer delays must be whole numbers from 0 to 10,000 ms.');
    }
  }
  if (
    typeof profile.xany !== 'boolean' ||
    typeof profile.dtr !== 'boolean' ||
    typeof profile.rts !== 'boolean'
  ) {
    throw new Error('XANY, DTR, and RTS settings must be enabled or disabled.');
  }
}

function emitProgress(transfer, status) {
  if (!transfer.webContents.isDestroyed()) {
    transfer.webContents.send('alphaturn:dnc:progress', {
      status,
      sentLines: transfer.sentLines,
      totalLines: transfer.totalLines,
    });
  }
}

function closePort(transfer) {
  if (transfer.closePromise) return transfer.closePromise;
  if (!transfer.port.isOpen) return Promise.resolve();
  transfer.closePromise = new Promise((resolve, reject) => {
    transfer.port.close((error) => (error ? reject(error) : resolve()));
  });
  return transfer.closePromise;
}

function write(port, value) {
  return new Promise((resolve, reject) => {
    port.write(value, (error) => (error ? reject(error) : resolve()));
  });
}

function drain(port) {
  return new Promise((resolve, reject) => {
    port.drain((error) => (error ? reject(error) : resolve()));
  });
}

function delay(milliseconds) {
  return milliseconds > 0
    ? new Promise((resolve) => setTimeout(resolve, milliseconds))
    : Promise.resolve();
}

function ensureNotCanceled(transfer) {
  if (transfer.canceled) throw new Error('DNC transfer canceled.');
  if (transfer.portError) throw transfer.portError;
}

async function sendDncProgram(event, profile, program) {
  assertTransferInput(profile, program);
  if (activeTransfer) throw new Error('A DNC transfer is already in progress.');

  const endOfLine = { CRLF: '\r\n', LF: '\n', CR: '\r' }[profile.lineEnding];
  const lines = program.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0) throw new Error('NC program contains no lines to send.');

  const port = new SerialPort({
    path: profile.portPath,
    baudRate: profile.baudRate,
    dataBits: profile.dataBits,
    parity: profile.parity,
    stopBits: profile.stopBits,
    rtscts: profile.flowControl === 'RTS_CTS',
    xon: profile.flowControl === 'XON_XOFF',
    xoff: profile.flowControl === 'XON_XOFF',
    xany: profile.flowControl === 'XON_XOFF' && profile.xany,
    autoOpen: false,
  });
  const transfer = {
    port,
    webContents: event.sender,
    canceled: false,
    sentLines: 0,
    totalLines: lines.length,
    closePromise: null,
    portError: null,
  };
  port.on('error', (error) => {
    transfer.portError = error;
  });
  activeTransfer = transfer;

  try {
    emitProgress(transfer, 'CONNECTING');
    await new Promise((resolve, reject) => {
      port.open((error) => (error ? reject(error) : resolve()));
    });
    ensureNotCanceled(transfer);
    const controlLines = { dtr: profile.dtr };
    if (profile.flowControl !== 'RTS_CTS') controlLines.rts = profile.rts;
    await new Promise((resolve, reject) => {
      port.set(controlLines, (error) => (error ? reject(error) : resolve()));
    });
    emitProgress(transfer, 'SENDING');

    const paced =
      profile.transferMode === 'LINE_BY_LINE' ||
      profile.characterDelayMs > 0 ||
      profile.lineDelayMs > 0;
    if (!paced) {
      await write(port, `${lines.join(endOfLine)}${endOfLine}`);
      await drain(port);
      transfer.sentLines = lines.length;
      emitProgress(transfer, 'SENDING');
    } else {
      for (const line of lines) {
        ensureNotCanceled(transfer);
        const text = `${line}${endOfLine}`;
        if (profile.characterDelayMs > 0) {
          for (const character of text) {
            ensureNotCanceled(transfer);
            await write(port, character);
            await delay(profile.characterDelayMs);
          }
        } else {
          await write(port, text);
        }
        await drain(port);
        transfer.sentLines += 1;
        emitProgress(transfer, 'SENDING');
        await delay(profile.lineDelayMs);
      }
    }
    ensureNotCanceled(transfer);
    emitProgress(transfer, 'COMPLETED');
    return { canceled: false };
  } catch (error) {
    if (transfer.canceled) {
      emitProgress(transfer, 'CANCELED');
      return { canceled: true };
    }
    throw new Error(`DNC transfer failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try {
      await closePort(transfer);
    } catch (error) {
      // oxlint-disable-next-line no-unsafe-finally -- a port that fails to close must surface as an error
      if (!transfer.canceled) throw error;
    } finally {
      if (activeTransfer === transfer) activeTransfer = null;
    }
  }
}

export function registerDncHandlers() {
  ipcMain.handle('alphaturn:dnc:list-ports', async () => {
    const ports = await SerialPort.list();
    return ports.map(({ path, manufacturer, serialNumber, vendorId, productId }) => ({
      path,
      manufacturer,
      serialNumber,
      vendorId,
      productId,
    }));
  });

  ipcMain.handle('alphaturn:dnc:start', async (event, { profile, program }) =>
    sendDncProgram(event, profile, program)
  );

  ipcMain.handle('alphaturn:dnc:cancel', async () => {
    if (!activeTransfer) return;
    activeTransfer.canceled = true;
    await closePort(activeTransfer);
  });
}
