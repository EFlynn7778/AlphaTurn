import assert from 'node:assert/strict';
import test from 'node:test';
import { dncProgramLineCount, readDncProgramFile } from './dnc';

test('loads old NC programs with any extension without changing their G-code', async () => {
  const program = '%\r\nO1234\r\n\r\nG01 X10 Z-5 F0.2\r\nM30\r\n%\r\n';
  const file = await readDncProgramFile(new File([program], 'old_program'));
  assert.equal(file.fileName, 'old_program');
  assert.equal(file.program, program);
  assert.equal(dncProgramLineCount(file.program), 6);
});

test('removes a text BOM and counts CR, LF and CRLF lines like the serial sender', async () => {
  const file = await readDncProgramFile(new File(['\uFEFFO1234\rG00 X20\nM30\r\n'], 'part.tap'));
  assert.equal(file.program, 'O1234\rG00 X20\nM30\r\n');
  assert.equal(dncProgramLineCount(file.program), 3);
  assert.equal(dncProgramLineCount('O1234\n\n'), 2);
  assert.equal(dncProgramLineCount(' \r\n'), 0);
});

test('rejects empty, binary and oversized files before they can be sent', async () => {
  await assert.rejects(readDncProgramFile(new File([' \r\n'], 'empty.nc')), /empty/);
  await assert.rejects(readDncProgramFile(new File(['G00\0X20'], 'binary.exe')), /binary/);
  let read = false;
  await assert.rejects(
    readDncProgramFile({
      name: 'huge.nc',
      size: 50 * 1024 * 1024 + 1,
      text: async () => {
        read = true;
        return 'M30';
      },
    }),
    /50 MB/
  );
  assert.equal(read, false);
});

test('surfaces file read failures', async () => {
  await assert.rejects(
    readDncProgramFile({
      name: 'unreadable.nc',
      size: 5,
      text: async () => {
        throw new Error('File is no longer available');
      },
    }),
    /no longer available/
  );
});
