// Integration test for Minimal Self-Hosting OS on Sinclaude (Z80).
// Verifies seed reproducibility, boot, hardware probe, 60Hz timer preemption,
// identical first- and second-generation self-hosted rebuilds, live editing,
// install/reboot, and running one parameterized counter program twice concurrently
// on lines 1 and 2 from 1 to 10000.

const assert = require('node:assert/strict');
require('./node_test_globals.js');
const { buildSystemSource, compileSystem, APP_SOURCE } = require('./build_minimal_os_node.js');

const KERNEL_CAPACITY = 0x1800;
const SCREEN_ADDR = 60000;
const SCREEN_ROWS = 24;
const SCREEN_COLS = 32;
const MAX_SEND_FRAMES = 4000;
const MAX_CONCURRENT_FRAMES = 10000;

function readRow(memory, row) {
  return ZX81.decode(memory.slice(SCREEN_ADDR + row * SCREEN_COLS, SCREEN_ADDR + (row + 1) * SCREEN_COLS));
}

function readScreen(memory) {
  return Array.from({ length: SCREEN_ROWS }, (_unused, row) => readRow(memory, row).trimEnd()).join('\n').trim();
}

function verifyMinimalOs() {
  // 1. Verify committed minimal_os_asm.js matches the seed compiler output.
  const sysText = buildSystemSource();
  const seeded = compileSystem(sysText);

  const assembler = new Z80Assembler();
  const assembled = assembler.assemble(MINIMAL_OS_ASM);
  assert.ok(assembled.success, JSON.stringify(assembled.errors));

  const memory = new Uint8Array(65536);
  Z80Assembler.loadOpcodesIntoMemory(memory, assembled.instructionDetails);
  assert.deepEqual(memory.slice(0, seeded.code.length), seeded.code, 'Loaded kernel matches seed compiler');

  const originalKernel = memory.slice(0, KERNEL_CAPACITY);
  const iomap = new Uint8Array(256).fill(255);
  const cpu = new Z80CPU();
  cpu.memory = memory;
  cpu.iomap = iomap;
  const keyQueue = [];
  cpu.InPort = port => (port === 5 && keyQueue.length > 0 ? keyQueue.shift() : 255);
  cpu.set(0, 0xffff);

  let totalInstructions = 0;
  let totalFrames = 0;

  function stepFrame() {
    cpu.requestInterrupt();
    totalFrames++;
    const batch = cpu.executeSteps(memory, iomap, RUN_BATCH_INSTRUCTIONS);
    assert.equal(batch.error, null, `CPU fault at PC=0x${cpu.PC.toString(16)}: ${batch.error}`);
    totalInstructions += batch.instructionsExecuted;
    iomap[0] = (iomap[0] + 1) & 0xff;
  }

  function send(text, expectedPattern) {
    for (const ch of text) keyQueue.push(ZX81.encodeCharacter(ch));
    for (let frame = 0; frame < MAX_SEND_FRAMES; frame++) {
      stepFrame();
      const cursorAddr = memory[0xa000] | (memory[0xa001] << 8);
      const atPrompt = keyQueue.length === 0 && cursorAddr >= SCREEN_ADDR && memory[cursorAddr] === 0x80;
      if (atPrompt && expectedPattern.test(readScreen(memory))) return;
    }
    throw new Error(`Expected ${expectedPattern} after ${JSON.stringify(text)} (PC=0x${cpu.PC.toString(16)} SP=0x${cpu.SP.toString(16)} IE=${cpu.interruptsEnabled}); screen:\n${readScreen(memory)}`);
  }

  // 2. Boot and hardware probe (M)
  send('', /MINIMAL SELF-HOSTING OS[\s\S]*SYSTEM>$/);
  send('M', /SP \d+ TASKS 0 AT FFF0H 42330\nSYSTEM>$/);
  assert.equal(memory[0xfff0] | (memory[0xfff1] << 8), 0xa55a, 'High 64K RAM probe verified');

  // 3. 60Hz timer-driven preemptive threads (T)
  send('T', /60HZ PREEMPTION TEST\nROUNDS 5 SWITCHES \d+\nSYSTEM>$/);
  const switches = Number(readScreen(memory).match(/ROUNDS 5 SWITCHES (\d+)/)[1]);
  assert.ok(switches >= 7, `Expected >= 7 preemptive switches, got ${switches}`);
  assert.equal(memory[0xa074] | (memory[0xa075] << 8), 0, 'Worker slot freed after JOIN');

  // 4. First-generation self-hosted rebuild (B)
  send('B', new RegExp(`BUILT ${seeded.code.length} BYTES\\nSYSTEM>$`));
  assert.deepEqual(memory.slice(0x2000, 0x2000 + KERNEL_CAPACITY), originalKernel,
    'Guest Z80 compiler reproduced generation-0 kernel byte-for-byte');

  // 5. Run one parameterized counter APP twice concurrently: line 1 (ARG=1) and line 2 (ARG=2), 1..10000
  send('X1\n', /ARG\? 1\nAPP>$/);
  assert.equal(memory[0xa074] | (memory[0xa075] << 8), 1, 'First instance running in background while shell is live');
  const row1Counter = () => readRow(memory, 1).slice(27, 32);
  const row2Counter = () => readRow(memory, 2).slice(27, 32);
  const c1AtSecondLaunch = Number(row1Counter());
  assert.ok(c1AtSecondLaunch >= 1 && c1AtSecondLaunch < 10000,
    `Line 1 counter should be in progress (1..9999), got ${JSON.stringify(row1Counter())}`);

  // Launch second instance on line 2 while first instance is still counting on line 1!
  send('X2\n', /ARG\? 2\nAPP>$/);
  assert.equal(memory[0xa074] | (memory[0xa075] << 8), 2, 'Both instances running concurrently with shell');
  const snap1A = Number(row1Counter());
  const snap2A = Number(row2Counter());
  assert.ok(snap1A >= c1AtSecondLaunch && snap1A < 10000, `Line 1 active: ${snap1A}`);
  assert.ok(snap2A >= 1 && snap2A < 10000, `Line 2 active: ${snap2A}`);

  // Advance a few 60Hz frames and verify both counters progress independently without touching keys
  for (let frame = 0; frame < 6; frame++) stepFrame();
  const snap1B = Number(row1Counter());
  const snap2B = Number(row2Counter());
  assert.ok(snap1B > snap1A, `Line 1 counter advanced (${snap1A} -> ${snap1B})`);
  assert.ok(snap2B > snap2A, `Line 2 counter advanced (${snap2A} -> ${snap2B})`);

  // Run until both background instances complete 10000 and exit cleanly
  let waitFrames = 0;
  while ((memory[0xa074] | (memory[0xa075] << 8)) !== 0) {
    stepFrame();
    assert.ok(++waitFrames < MAX_CONCURRENT_FRAMES, 'Concurrent counters exceeded frame budget');
  }
  assert.equal(row1Counter(), '10000', 'Line 1 instance finished at 10000');
  assert.equal(row2Counter(), '10000', 'Line 2 instance finished at 10000');

  // 6. Edit SYSTEM banner on line 29, verify X guard, install (W+Y), reboot (Q), and second-generation B
  send('S', /SYSTEM>$/);
  send('L29\nQ', /29 :BANNER "MINIMAL,SELF-HOSTING\n,OS ;[\s\S]*SYSTEM>$/);
  send('R29\n:BANNER "MYOS ;\n', /:BANNER "MYOS ;\nSYSTEM>$/);
  send('X', /INSTALL AND REBOOT FIRST\nSYSTEM>$/);
  send('W', /INSTALL\? Y$/);
  send('Y', /INSTALLED\nSYSTEM>$/);
  const installedKernel = memory.slice(0xb000, 0xb000 + KERNEL_CAPACITY);
  assert.notDeepEqual(installedKernel, originalKernel, 'Installed kernel reflects edited banner');

  send('Q', /^MYOS\nM MODE  T TEST  H HELP[\s\S]*SYSTEM>$/);
  send('B', /BUILT \d+ BYTES\nSYSTEM>$/);
  assert.deepEqual(memory.slice(0x2000, 0x2000 + KERNEL_CAPACITY), installedKernel,
    'Rebooted second-generation MYOS kernel reproduced itself byte-for-byte');

  // 7. APP insertion, listing, deletion, and custom app execution
  send('A', /APP>$/);
  send('I2\n:EXTRA $0002 ;\n', /:EXTRA \$0002 ;\nAPP>$/);
  send('L1\n', /2 :EXTRA \$0002 ;\n3  \$0001 - SWAP[\s\S]*APP>$/);
  send('R2\n\n', /TEXT\? EMPTY DELETES\n\nAPP>$/);
  const appEnd = memory.indexOf(0xff, 0x8000);
  assert.deepEqual(memory.slice(0x8000, appEnd), Uint8Array.from(ZX81.encode(APP_SOURCE)),
    'App insert + delete restored exact source');

  console.log(
    `Minimal Self-Hosting OS passed: ${seeded.code.length} kernel bytes, probe, ${switches} preemptive switches, ` +
    `gen-1 & gen-2 identical rebuilds, dual concurrent 1..10000 counters on rows 1 & 2, install/reboot, and editor ` +
    `(${totalFrames} frames, ${totalInstructions.toLocaleString()} instructions).`
  );
}

module.exports = verifyMinimalOs;
if (require.main === module) verifyMinimalOs();
