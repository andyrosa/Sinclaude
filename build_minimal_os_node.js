// Seed cross-compiler and generator for Minimal Self-Hosting OS on Sinclaude (Z80).
// Compiles the Z80 kernel and default app from ZX81-compatible self-hosting source,
// verifies in Z80CPU that the running OS rebuilds itself byte-for-byte, and writes
// minimal_os_asm.js for browser and Node use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ZX81 = require('./zx81_charset.js');
const Z80Assembler = require('./z80_assembler.js');
const Z80CPU = require('./z80_cpu_emulator.js');

const KERNEL_CAPACITY = 0x1800; // 6144 bytes (0000h-17FFh running, 2000h-37FFh staging, B000h-C7FFh installed)
const APP_BASE = 0x3800;
const APP_LIMIT = 0x4000;
const SYSTEM_SRC_ADDR = 0x4000;
const SYSTEM_SRC_LIMIT = 0x8000;
const APP_SRC_ADDR = 0x8000;
const APP_SRC_LIMIT = 0x9000;
const ZX81_NEWLINE = 118; // 0x76
const ZX81_EOF = 255;     // 0xFF

const HEADER_ASM = `
ORG 0
    JP 0
    DEFS 13, 0
ORG $0010
    JP RST_PUSH_HL
    DEFS 5, 0
ORG $0018
    JP RST_POP_HL
    DEFS 5, 0
ORG $0020
    JP RST_POP_HL_DE
    DEFS 5, 0
ORG $0028
    JP RST_POP_TEST
    DEFS 5, 0
ORG $0030
    JP YIELD_VOL
    DEFS 5, 0
ORG $0038
    JP ISR_TIMER
    JP MUL_OP        ; $003B
    JP DIV_OP        ; $003E
    JP MOD_OP        ; $0041
    JP EQ_OP         ; $0044
    JP LT_OP         ; $0047
    JP EMIT_OP       ; $004A
    JP KEY_OP        ; $004D
    JP CLS_OP        ; $0050
    JP INSTALL_OP    ; $0053
    JP REBOOT_OP     ; $0056
    JP SAME_OP       ; $0059
    JP ABORT_OP      ; $005C
    JP FORK_OP       ; $005F
    JP SPAWN_OP      ; $0062
    JP INIT_SYS_OP   ; $0065
    JP SP_NOW_OP     ; $0068
    JP LOOKUP_OP     ; $006B
    JP ZERO_STAGE_OP ; $006E
    JP NEXT_TOK_OP   ; $0071

RST_PUSH_HL:
    LD (IX+0), L
    LD (IX+1), H
    INC IX
    INC IX
    RET

RST_POP_HL:
    DEC IX
    DEC IX
    LD L, (IX+0)
    LD H, (IX+1)
    RET

RST_POP_HL_DE:
    DEC IX
    DEC IX
    LD L, (IX+0)
    LD H, (IX+1)
    DEC IX
    DEC IX
    LD E, (IX+0)
    LD D, (IX+1)
    RET

RST_POP_TEST:
    DEC IX
    DEC IX
    LD L, (IX+0)
    LD H, (IX+1)
    LD A, L
    OR H
    RET

MUL_OP:
    RST $20
    LD B, H
    LD C, L
    LD HL, 0
    LD A, 16
MUL_LOOP:
    ADD HL, HL
    SLA C
    RL B
    JR NC, MUL_SKIP
    ADD HL, DE
MUL_SKIP:
    DEC A
    JR NZ, MUL_LOOP
    RST $10
    RET

DIVMOD_CORE:
    RST $20
    LD B, H
    LD C, L
    LD HL, 0
    LD A, B
    OR C
    JR NZ, DIV_START
    LD D, 0
    LD E, 0
    RET
DIV_START:
    LD A, 16
DIV_LOOP:
    SLA E
    RL D
    ADC HL, HL
    SBC HL, BC
    JR NC, DIV_FIT
    ADD HL, BC
    JR DIV_NEXT
DIV_FIT:
    INC E
DIV_NEXT:
    DEC A
    JR NZ, DIV_LOOP
    RET

DIV_OP:
    CALL DIVMOD_CORE
    EX DE, HL
    RST $10
    RET

MOD_OP:
    CALL DIVMOD_CORE
    RST $10
    RET

EQ_OP:
    RST $20
    OR A
    SBC HL, DE
    LD HL, 1
    JR Z, EQ_DONE
    DEC L
EQ_DONE:
    RST $10
    RET

LT_OP:
    RST $20
    EX DE, HL
    OR A
    SBC HL, DE
    LD HL, 0
    JR NC, LT_DONE
    INC L
LT_DONE:
    RST $10
    RET

CLS_OP:
    LD HL, $EA60
    LD ($A000), HL
    LD DE, $EA61
    LD BC, 767
    LD (HL), 0
    LDIR
    RET

SCROLL_UP:
    LD HL, $EA80
    LD DE, $EA60
    LD BC, 736
    LDIR
    LD HL, $ED40
    LD DE, $ED41
    LD BC, 31
    LD (HL), 0
    LDIR
    LD HL, $ED40
    LD ($A000), HL
    RET

EMIT_OP:
    RST $18
    LD A, L
    CP $76
    JR Z, EMIT_NL
    CP $77
    JR Z, EMIT_BS
    LD HL, ($A000)
    LD (HL), A
    INC HL
    JR EMIT_SAVE
EMIT_NL:
    LD HL, ($A000)
    LD (HL), 0
    LD A, L
    AND $E0
    LD L, A
    LD DE, 32
    ADD HL, DE
    JR EMIT_SAVE
EMIT_BS:
    LD HL, ($A000)
    LD (HL), 0
    LD A, L
    AND $1F
    RET Z
    DEC HL
    LD (HL), 0
    LD ($A000), HL
    RET
EMIT_SAVE:
    LD ($A000), HL
    LD DE, $ED60
    OR A
    SBC HL, DE
    RET C
    JP SCROLL_UP

KEY_OP:
    LD HL, ($A000)
    LD (HL), $80
KEY_WAIT:
    IN A, (5)
    CP $FF
    JR NZ, KEY_GOT
    LD A, ($A074)
    OR A
    JR Z, KEY_WAIT
    RST $30
    JR KEY_WAIT
KEY_GOT:
    LD HL, ($A000)
    LD (HL), 0
    LD L, A
    LD H, 0
    RST $10
    RET

ISR_TIMER:
    PUSH AF
    PUSH BC
    PUSH DE
    PUSH HL
    PUSH IX
    PUSH IY
    LD B, 1
    JR SCHED_SAVE

YIELD_VOL:
    DI
    PUSH AF
    PUSH BC
    PUSH DE
    PUSH HL
    PUSH IX
    PUSH IY
    LD B, 0

SCHED_SAVE:
    LD A, ($A070)
    LD C, A
    ADD A, A
    ADD A, A
    ADD A, $82
    LD E, A
    LD D, $A0
    LD HL, 0
    ADD HL, SP
    EX DE, HL
    LD (HL), E
    INC HL
    LD (HL), D

SCHED_FIND:
    LD A, C
SCHED_SCAN:
    INC A
    AND 3
    LD E, A
    ADD A, A
    ADD A, A
    ADD A, $80
    LD L, A
    LD H, $A0
    LD A, (HL)
    OR A
    JR NZ, SCHED_FOUND
    LD A, E
    JR SCHED_SCAN

SCHED_FOUND:
    LD A, E
    LD ($A070), A
    CP C
    JR Z, SCHED_LOAD
    DEC B
    JR NZ, SCHED_LOAD
    PUSH HL
    LD HL, ($A072)
    INC HL
    LD ($A072), HL
    POP HL

SCHED_LOAD:
    INC HL
    INC HL
    LD E, (HL)
    INC HL
    LD D, (HL)
    EX DE, HL
    LD SP, HL
    POP IY
    POP IX
    POP HL
    POP DE
    POP BC
    POP AF
    EI
    RETI

TASK_EXIT:
    DI
    LD A, ($A070)
    LD C, A
    ADD A, A
    ADD A, A
    ADD A, $80
    LD L, A
    LD H, $A0
    LD (HL), 0
    LD HL, ($A074)
    DEC HL
    LD ($A074), HL
    LD B, 0
    JR SCHED_FIND

SPAWN_CORE:
    LD ($A076), A
    LD ($A078), BC
    DI
    LD C, 1
SPAWN_SEARCH:
    LD A, C
    ADD A, A
    ADD A, A
    ADD A, $80
    LD L, A
    LD H, $A0
    LD A, (HL)
    OR A
    JR Z, SPAWN_INIT
    INC C
    LD A, C
    CP 4
    JR C, SPAWN_SEARCH
    EI
    LD HL, 0
    RET

SPAWN_INIT:
    PUSH HL
    LD A, C
    ADD A, A
    ADD A, C
    LD B, A
    ADD A, $A4
    LD H, A
    LD L, 0
    LD A, ($A076)
    OR A
    JR Z, SPAWN_NO_ARG
    LD A, ($A078)
    LD (HL), A
    INC HL
    LD A, ($A079)
    LD (HL), A
    INC HL
SPAWN_NO_ARG:
    LD A, B
    LD B, H
    LD C, L
    ADD A, $A7
    LD H, A
    LD L, 0
    DEC HL
    LD (HL), TASK_EXIT / 256
    DEC HL
    LD (HL), TASK_EXIT - (TASK_EXIT / 256) * 256
    DEC HL
    LD (HL), D
    DEC HL
    LD (HL), E
    XOR A
    LD E, 8
SPAWN_ZERO:
    DEC HL
    LD (HL), A
    DEC E
    JR NZ, SPAWN_ZERO
    DEC HL
    LD (HL), B
    DEC HL
    LD (HL), C
    DEC HL
    LD (HL), A
    DEC HL
    LD (HL), A
    EX DE, HL
    POP HL
    LD (HL), 1
    INC HL
    INC HL
    LD (HL), E
    INC HL
    LD (HL), D
    LD HL, ($A074)
    INC HL
    LD ($A074), HL
    EI
    LD HL, 1
    RET

FORK_OP:
    POP DE
    XOR A
    CALL SPAWN_CORE
    RET

SPAWN_OP:
    RST $20
    LD B, D
    LD C, E
    EX DE, HL
    LD A, 1
    CALL SPAWN_CORE
    RST $10
    RET

INSTALL_OP:
    LD HL, $2000
    LD DE, $B000
    LD BC, $1800
    LDIR
    RET

REBOOT_OP:
    DI
    LD HL, TRAMP_CODE
    LD DE, $A300
    LD BC, 14
    LDIR
    JP $A300
TRAMP_CODE:
    LD HL, $B000
    LD DE, $0000
    LD BC, $1800
    LDIR
    JP $0000

SAME_OP:
    LD HL, $2000
    LD DE, $0000
    LD BC, $1800
SAME_LOOP:
    LD A, (DE)
    CP (HL)
    JR NZ, SAME_NO
    INC HL
    INC DE
    DEC BC
    LD A, B
    OR C
    JR NZ, SAME_LOOP
    LD HL, 1
    RST $10
    RET
SAME_NO:
    LD HL, 0
    RST $10
    RET

ABORT_OP:
    LD IX, $A400
    LD SP, $A700
    LD HL, $4000
    LD ($A004), HL
    LD HL, $8000
    LD ($A006), HL
    LD HL, ($A03A)
    JP (HL)

INIT_SYS_OP:
    DI
    POP IY
    LD A, ($B000)
    CP $C3
    JR Z, INIT_DISK_OK
    LD HL, $0000
    LD DE, $B000
    LD BC, $1800
    LDIR
INIT_DISK_OK:
    LD HL, $A000
    LD DE, $A001
    LD BC, $008F
    LD (HL), 0
    LDIR
    LD A, 1
    LD ($A080), A
    LD IX, $A400
    LD SP, $A700
    IM 1
    EI
    JP (IY)

SP_NOW_OP:
    LD HL, 0
    ADD HL, SP
    RST $10
    RET

LOOKUP_OP:
    LD HL, ($A028)
    LD DE, ($A026)
    OR A
    SBC HL, DE
    LD C, L
    LD HL, ($A024)
LOOK_ENTRY:
    LD A, H
    CP $90
    JR NZ, LOOK_STEP
    LD A, L
    OR A
    JR Z, LOOK_MISS
LOOK_STEP:
    DEC HL
    DEC HL
    DEC HL
    DEC HL
    PUSH HL
    LD E, (HL)
    INC HL
    LD D, (HL)
    LD HL, ($A026)
    LD B, C
LOOK_CMP:
    LD A, (DE)
    CP (HL)
    JR NZ, LOOK_NEXT
    INC DE
    INC HL
    DJNZ LOOK_CMP
    LD A, (DE)
    CP $0B
    JR C, LOOK_HIT
    CP $40
    JR C, LOOK_NEXT
LOOK_HIT:
    POP HL
    LD ($A02A), HL
    LD HL, 1
    RST $10
    RET
LOOK_NEXT:
    POP HL
    JR LOOK_ENTRY
LOOK_MISS:
    LD HL, 0
    RST $10
    RET

ZERO_STAGE_OP:
    LD HL, $2000
    LD DE, $2001
    LD BC, $17FF
    LD (HL), 0
    LDIR
    RET

NEXT_TOK_OP:
    LD HL, ($A008)
NTOK_WS:
    LD A, (HL)
    CP $FF
    JR Z, NTOK_EOF
    CP $76
    JR NZ, NTOK_CHK
    PUSH HL
    LD HL, ($A00A)
    INC HL
    LD ($A00A), HL
    POP HL
    INC HL
    JR NTOK_WS
NTOK_CHK:
    CP $0B
    JR C, NTOK_SKIP
    CP $40
    JR C, NTOK_START
NTOK_SKIP:
    INC HL
    JR NTOK_WS
NTOK_START:
    LD ($A026), HL
NTOK_END:
    INC HL
    LD A, (HL)
    CP $0B
    JR C, NTOK_DONE
    CP $40
    JR C, NTOK_END
NTOK_DONE:
    LD ($A028), HL
    LD ($A008), HL
    LD HL, 1
    RST $10
    RET
NTOK_EOF:
    LD ($A008), HL
    LD HL, 0
    RST $10
    RET
HEADER_END:
`;

function assembleHeaderHexLines() {
  const assembler = new Z80Assembler();
  const result = assembler.assemble(HEADER_ASM);
  assert.ok(result.success, JSON.stringify(result.errors));
  const endAddr = assembler.symbols.HEADER_END;
  const buf = new Uint8Array(endAddr);
  Z80Assembler.loadOpcodesIntoMemory(buf, result.instructionDetails);
  // Split evenly across 14 lines (each <= 72 chars: '.' + up to 70 hex chars = 35 bytes/line).
  // Wait: 14 * 35 = 490 bytes max! Let's check endAddr!
  const lines = [];
  const chunkSize = 35;
  for (let start = 0; start < endAddr; start += chunkSize) {
    const end = Math.min(endAddr, start + chunkSize);
    let hex = '.';
    for (let index = start; index < end; index++) {
      hex += buf[index].toString(16).padStart(2, '0').toUpperCase();
    }
    lines.push(hex);
  }
  return { lines, endAddr };
}

function buildSystemSource() {
  const { lines: headerLines } = assembleHeaderHexLines();
  const bodyLines = [
    ':BANNER "MINIMAL,SELF-HOSTING,OS ;',
    ':DROP .DD2BDD2B ;',
    ':DUP .DD6EFEDD66FFD7 ;',
    ':OVER .DD6EFCDD66FDD7 ;',
    ':SWAP .E7D7EBD7 ;',
    ':GET .DF5E2356EBD7 ;',
    ':SET .E7732372 ;',
    ':CR .DF6E2600D7 ;',
    ':CW .E773 ;',
    ':+ .E719D7 ;',
    ':- .E7EBB7ED52D7 ;',
    ':* .CD3B00 ;',
    ':/ .CD3E00 ;',
    ':MOD .CD4100 ;',
    ':= .CD4400 ;',
    ':< .CD4700 ;',
    ':NOT $0000 = ;',
    ':INC $0001 + ;',
    ':DEC $0001 - ;',
    ':ADDW SWAP OVER GET + SWAP SET ;',
    ':EMIT .CD4A00 ;',
    ':KEY .CD4D00 ;',
    ':CLS .CD5000 ;',
    ':NL $0076 EMIT ;',
    ':TYPE DO DUP CR DUP $00FF = ( DROP DROP ; ) EMIT INC $0000 UNTIL ;',
    ':LINE TYPE NL ;',
    ':NUM DUP $000A < NOT ( DUP $000A / NUM ) $000A MOD $001C + EMIT ;',
    ':INSTALL .CD5300 ;',
    ':REBOOT .CD5600 ;',
    ':SAME .CD5900 ;',
    ':ABORT .CD5C00 ;',
    ':FORK .C35F00 ;',
    ':SPAWN .CD6200 ;',
    ':YIELD .F7 ;',
    ':INIT-SYS .C36500 ;',
    ':SAVE-ABORT .E1223AA0E9 ;',
    ':SP-NOW .CD6800 ;',
    ':BUF $A100 ;',
    ':LEN $A002 ;',
    ':INPUT $0000 LEN SET',
    ' DO KEY DUP $0076 = ( DROP NL $00FF BUF LEN GET + CW ; )',
    ' DUP $0077 = ( LEN GET ( $FFFF LEN ADDW $0077 EMIT ) )',
    ' DUP $0040 < ( LEN GET $0048 < (',
    ' DUP EMIT DUP BUF LEN GET + CW $0001 LEN ADDW ) )',
    ' DROP $0000 UNTIL ;',
    ':ASK INPUT $0000 BUF',
    ' DO DUP CR $00FF = NOT (',
    ' DUP CR $001C < NOT ( DUP CR $0026 < (',
    ' SWAP $000A * OVER CR $001C - + SWAP ) ) INC )',
    ' DUP CR $00FF = UNTIL DROP ;',
    ':SRC $A004 ;',
    ':LIMIT $A006 ;',
    ':OS $4000 SRC SET $8000 LIMIT SET ;',
    ':APP $8000 SRC SET $9000 LIMIT SET ;',
    ':PTR $A008 ;',
    ':ROW $A00A ;',
    ':HOME SRC GET PTR SET $0001 ROW SET ;',
    ':ADVANCE $0001 PTR ADDW ;',
    ':CH PTR GET CR ;',
    ':EOF CH $00FF = ;',
    ':SKIP DO EOF ( ; ) CH ADVANCE $0076 = UNTIL ;',
    ':SEEK HOME DO ROW GET OVER < NOT ( DROP ; )',
    ' EOF ( DROP ; ) SKIP $0001 ROW ADDW $0000 UNTIL ;',
    ':LIST "START,LINE?, TYPE ASK SEEK',
    ' DO EOF ( ; ) ROW GET NUM $0000 EMIT',
    ' DO EOF ( ; ) CH DUP EMIT ADVANCE $0076 = UNTIL',
    ' ROW GET $0010 MOD NOT ( "MORE?,Q,STOPS, TYPE KEY NL',
    ' $0036 = ( ; ) ) $0001 ROW ADDW $0000 UNTIL ;',
    ':FIRST $A00C ;',
    ':LAST $A00E ;',
    ':ENDP $A010 ;',
    ':DELTA $A012 ;',
    ':APP-READY $A032 ;',
    ':APP-ENTRY $A034 ;',
    ':EDIT "LINE?, TYPE ASK SEEK PTR GET FIRST SET',
    ' $0037 = ( SKIP ) PTR GET LAST SET',
    ' "TEXT?,EMPTY,DELETES LINE INPUT',
    ' LEN GET ( $0076 BUF LEN GET + CW $0001 LEN ADDW )',
    ' FIRST GET LEN GET + LAST GET - DELTA SET',
    ' DO EOF NOT ( ADVANCE ) EOF UNTIL PTR GET ENDP SET',
    ' ENDP GET LAST GET - FIRST GET + LEN GET + LIMIT GET < NOT (',
    ' "FULL LINE ; )',
    ' FIRST GET LEN GET + LAST GET < (',
    ' LAST GET PTR SET',
    ' DO CH DUP PTR GET DELTA GET + CW ADVANCE $00FF = UNTIL )',
    ' LAST GET FIRST GET LEN GET + < (',
    ' ENDP GET PTR SET',
    ' DO CH PTR GET DELTA GET + CW PTR GET LAST GET =',
    ' $FFFF PTR ADDW UNTIL )',
    ' $0000 APP-READY SET $0000 PTR SET',
    ' DO PTR GET LEN GET < NOT ( ; )',
    ' BUF PTR GET + CR FIRST GET PTR GET + CW ADVANCE $0000 UNTIL ;',
    ':OUT $A020 ;',
    ':BASE $A022 ;',
    ':DICT $A024 ;',
    ':TOK $A026 ;',
    ':STOP $A028 ;',
    ':CUR $A02A ;',
    ':CTRL $A02C ;',
    ':ENTRY $A02E ;',
    ':MARK $A030 ;',
    ':OUT-LIM $A03C ;',
    ':BAD "COMPILE,ERROR,AT,LINE, TYPE ROW GET NUM NL ABORT ;',
    ':HERE OUT GET BASE GET + ;',
    ':BYTE OUT GET OUT-LIM GET < NOT ( BAD ) OUT GET CW $0001 OUT ADDW ;',
    ':WORD DUP BYTE $0100 / BYTE ;',
    ':LIT $0021 BYTE WORD $00D7 BYTE ;',
    ':TAKE TOK GET CR $0001 TOK ADDW ;',
    ':MORE TOK GET STOP GET < ;',
    ':IS-TOK DUP $000B < ( DROP $0000 ; ) $0040 < ;',
    ':HEX MORE NOT ( BAD ) TAKE',
    ' DUP $001C < ( BAD ) $001C - DUP $0010 < NOT ( BAD ) ;',
    ':PAIR HEX $0010 * HEX + ;',
    ':RAW DO PAIR BYTE MORE NOT UNTIL ;',
    ':LITERAL PAIR $0100 * PAIR + MORE ( BAD ) LIT ;',
    ':STRING $00C3 BYTE HERE STOP GET TOK GET - + $0003 + WORD HERE',
    ' DO MORE NOT ( $00FF BYTE LIT ; )',
    ' TAKE DUP $001A = ( DROP $0000 ) BYTE $0000 UNTIL ;',
    ':LOOKUP .CD6B00 ;',
    ':ZERO-STAGE .CD6E00 ;',
    ':NEXT-TOK .CD7100 ;',
    ':DEFINE MORE NOT ( BAD ) LOOKUP ( BAD )',
    ' DICT GET $A000 = ( BAD ) TOK GET DICT GET SET HERE ENTRY SET',
    ' HERE DICT GET $0002 + SET $0004 DICT ADDW ;',
    ':CALL-WORD LOOKUP NOT ( BAD ) $00CD BYTE CUR GET $0002 + GET WORD ;',
    ':PUSH CTRL GET $A2FC < NOT ( BAD ) CTRL GET SET $0002 CTRL ADDW ;',
    ':POP CTRL GET $A180 = ( BAD ) $FFFE CTRL ADDW CTRL GET GET ;',
    ':TEST-POP $00EF BYTE $00CA BYTE ;',
    ':OPEN TEST-POP OUT GET PUSH $0010 PUSH $0000 WORD ;',
    ':CLOSE POP $0010 = NOT ( BAD ) HERE POP SET ;',
    ':LOOP-DO HERE PUSH $0029 PUSH ;',
    ':LOOP-UNTIL POP $0029 = NOT ( BAD ) TEST-POP POP WORD ;',
    ':TOK-IS TOK GET MARK SET',
    ' DO MORE NOT ( CR $00FF = MARK GET TOK SET ; )',
    ' DUP CR TAKE = NOT ( DROP MARK GET TOK SET $0000 ; )',
    ' INC $0000 UNTIL ;',
    ':TOKEN TAKE',
    ' DUP $001B = ( DROP RAW ; )',
    ' DUP $000D = ( DROP LITERAL ; )',
    ' DUP $000E = ( DROP DEFINE ; )',
    ' DUP $000B = ( DROP STRING ; )',
    ' DROP $FFFF TOK ADDW',
    ' STOP GET TOK GET - $0001 = (',
    ' TOK GET CR $0019 = ( $00C9 BYTE ; )',
    ' TOK GET CR $0010 = ( OPEN ; )',
    ' TOK GET CR $0011 = ( CLOSE ; ) )',
    ' "DO TOK-IS ( LOOP-DO ; )',
    ' "UNTIL TOK-IS ( LOOP-UNTIL ; )',
    ' CALL-WORD ;',
    ':COMPILE HOME $A180 CTRL SET $0000 ENTRY SET',
    ' DO NEXT-TOK DUP ( TOKEN ) NOT UNTIL',
    ' CTRL GET $A180 = NOT ( BAD ) ENTRY GET NOT ( BAD ) ;',
    ':BUILD $0000 APP-READY SET',
    ' OS $9000 DICT SET $E000 BASE SET $3800 OUT-LIM SET',
    ' ZERO-STAGE $2000 OUT SET COMPILE',
    ' $2000 CR $00C3 = NOT ( BAD ) ENTRY GET $2001 SET',
    ' "BUILT, TYPE OUT GET $2000 - NUM ",BYTES LINE ;',
    ':ACTIVE-BG $A074 ;',
    ':BUSY ACTIVE-BG GET ;',
    ':JOIN DO BUSY NOT UNTIL ;',
    ':TICKS $A072 GET ;',
    ':COMPILE-APP ACTIVE-BG GET ( "TASKS,BUSY LINE $0000 ; )',
    ' BUILD SAME NOT ( "INSTALL,AND,REBOOT,FIRST LINE $0000 ; )',
    ' APP $0000 BASE SET $4000 OUT-LIM SET $3800 OUT SET',
    ' COMPILE ENTRY GET APP-ENTRY SET $0001 APP-READY SET $0001 ;',
    ':RUN APP APP-READY GET NOT ( COMPILE-APP NOT ( ; ) )',
    ' "ARG?, TYPE ASK APP-ENTRY GET SPAWN',
    ' NOT ( "SLOTS,FULL LINE ; ) YIELD ;',
    ':SENT $A036 ;',
    ':SEEN $A038 ;',
    ':RECEIVER FORK DO SENT GET SEEN SET SEEN GET $0005 = UNTIL ;',
    ':THREADS "60HZ,PREEMPTION,TEST LINE',
    ' $0000 $A072 SET $0000 SENT SET $0000 SEEN SET RECEIVER',
    ' DO SENT GET SEEN GET = ( $0001 SENT ADDW )',
    ' SENT GET $0005 = UNTIL',
    ' JOIN "ROUNDS, TYPE SEEN GET NUM ",SWITCHES, TYPE TICKS NUM NL ;',
    ':PROBE "SP, TYPE SP-NOW NUM ",TASKS, TYPE BUSY NUM',
    ' $A55A $FFF0 SET ",AT,FFF0H, TYPE $FFF0 GET NUM NL ;',
    ':MENU "M,MODE,,T,TEST,,H,HELP LINE',
    ' "S,SYS,,,A,APP,,,L,LIST LINE',
    ' "R,REPL,,I,INS,,,B,BUILD LINE',
    ' "W,INST,,X,RUN,,,Q,REBOOT LINE ;',
    ':STATUS SRC GET $4000 = ( "SYSTEM>, TYPE ; ) "APP>, TYPE ;',
    ':COMMAND',
    ' DUP $0032 = ( DROP PROBE ; )',
    ' DUP $0039 = ( DROP THREADS ; )',
    ' DUP $0038 = ( DROP OS ; )',
    ' DUP $0026 = ( DROP APP ; )',
    ' DUP $0031 = ( DROP LIST ; )',
    ' DUP $0037 = ( EDIT ; )',
    ' DUP $002E = ( EDIT ; )',
    ' DUP $0027 = ( DROP BUILD ; )',
    ' DUP $003C = ( DROP BUILD "INSTALL?,Y, TYPE KEY NL',
    ' $003E = ( INSTALL "INSTALLED LINE ) ; )',
    ' DUP $003D = ( DROP RUN ; )',
    ' DUP $0036 = ( REBOOT )',
    ' DROP MENU ;',
    ':SHELL SAVE-ABORT DO STATUS KEY DUP EMIT NL COMMAND $0000 UNTIL ;',
    ':MAIN INIT-SYS CLS OS BANNER LINE MENU SHELL ;',
  ];
  const allLines = [...headerLines, ...bodyLines];
  for (const line of allLines) {
    assert.ok(line.length <= 72, `System line exceeds 72 chars (${line.length}): ${line}`);
  }
  return allLines.join('\n') + '\n';
}

const APP_SOURCE = [
  ':PUT-DIGIT OVER $000A MOD $001C + OVER CW',
  ' $0001 - SWAP $000A / SWAP ;',
  ':SHOW-COUNT PUT-DIGIT PUT-DIGIT PUT-DIGIT',
  ' PUT-DIGIT PUT-DIGIT DROP DROP ;',
  ':DEMO $0020 * $EA7F + $0001',
  ' DO OVER OVER SWAP SHOW-COUNT INC DUP $2711 = UNTIL',
  ' DROP DROP ;',
].join('\n') + '\n';

function encodeSourceBytes(text) {
  const bytes = ZX81.encode(text);
  bytes.push(ZX81_EOF);
  return Uint8Array.from(bytes);
}

// Host seed compiler matching :COMPILE and :BUILD in SYSTEM_SOURCE byte-for-byte.
function compileSystem(srcText) {
  const out = [];
  const names = new Map();
  const stack = [];
  let entry = 0;
  const emitByte = value => { out.push(value & 0xff); };
  const emitWord = value => { out.push(value & 0xff, (value >> 8) & 0xff); };
  const emitLit = value => { emitByte(0x21); emitWord(value); emitByte(0xd7); };

  for (const token of srcText.trim().split(/\s+/)) {
    const kind = token[0];
    const arg = token.slice(1);
    if (kind === '.') {
      assert.equal(arg.length % 2, 0, `Odd raw hex in ${token}`);
      for (let pos = 0; pos < arg.length; pos += 2) {
        emitByte(parseInt(arg.slice(pos, pos + 2), 16));
      }
    } else if (kind === '$') {
      assert.equal(arg.length, 4, `Expected 4 hex digits in ${token}`);
      emitLit(parseInt(arg, 16));
    } else if (kind === ':') {
      assert.ok(arg.length > 0 && !names.has(arg), `Duplicate or empty word ${arg}`);
      entry = out.length;
      names.set(arg, entry);
    } else if (kind === '"') {
      const strBytes = Array.from(arg, ch => (ch === ',' ? 0x00 : ZX81.encodeCharacter(ch)));
      emitByte(0xc3);
      const afterStr = out.length + 2 + strBytes.length + 1;
      emitWord(afterStr);
      const strAddr = out.length;
      for (const strByte of strBytes) emitByte(strByte);
      emitByte(0xff);
      assert.equal(out.length, afterStr);
      emitLit(strAddr);
    } else if (token === ';') {
      emitByte(0xc9);
    } else if (token === '(') {
      emitByte(0xef);
      emitByte(0xca);
      stack.push({ tag: '(', patchPos: out.length });
      emitWord(0);
    } else if (token === ')') {
      const top = stack.pop();
      assert.ok(top && top.tag === '(', 'Unmatched )');
      out[top.patchPos] = out.length & 0xff;
      out[top.patchPos + 1] = (out.length >> 8) & 0xff;
    } else if (token === 'DO') {
      stack.push({ tag: 'DO', target: out.length });
    } else if (token === 'UNTIL') {
      const top = stack.pop();
      assert.ok(top && top.tag === 'DO', 'Unmatched UNTIL');
      emitByte(0xef);
      emitByte(0xca);
      emitWord(top.target);
    } else {
      assert.ok(names.has(token), `Unknown word: ${token}`);
      emitByte(0xcd);
      emitWord(names.get(token));
    }
  }
  assert.equal(stack.length, 0, 'Unclosed control block');
  assert.ok(out.length <= KERNEL_CAPACITY, `Kernel overflow: ${out.length}`);
  assert.equal(out[0], 0xc3);
  out[1] = entry & 0xff;
  out[2] = (entry >> 8) & 0xff;
  return { code: Uint8Array.from(out), names, entry };
}

function generate() {
  const sysText = buildSystemSource();
  const secondPass = compileSystem(sysText);

  const sysBytes = encodeSourceBytes(sysText);
  const appBytes = encodeSourceBytes(APP_SOURCE);
  assert.ok(sysBytes.length <= SYSTEM_SRC_LIMIT - SYSTEM_SRC_ADDR, 'system source overflow');
  assert.ok(appBytes.length <= APP_SRC_LIMIT - APP_SRC_ADDR, 'app source overflow');

  console.log(`Compiled Z80 kernel: ${secondPass.code.length} code bytes, ${sysBytes.length} system source bytes, ${appBytes.length} app source bytes`);

  // Self-hosting verification in Z80CPU: boot and press 'B'
  const memory = new Uint8Array(65536);
  const iomap = new Uint8Array(256).fill(255);
  memory.set(secondPass.code, 0);
  memory.set(sysBytes, SYSTEM_SRC_ADDR);
  memory.set(appBytes, APP_SRC_ADDR);

  const cpu = new Z80CPU();
  cpu.memory = memory;
  cpu.iomap = iomap;
  const keys = [...ZX81.encode('B')];
  cpu.InPort = port => (port === 5 && keys.length ? keys.shift() : 255);
  cpu.set(0, 0xffff);
  const startTime = Date.now();
  let totalSteps = 0;
  while (totalSteps < 150000000) {
    const batch = cpu.executeSteps(memory, iomap, 100000);
    assert.equal(batch.error, null);
    totalSteps += batch.instructionsExecuted;
    if (keys.length === 0 && memory[0xa000] !== 0 && memory[memory[0xa000] | (memory[0xa001] << 8)] === 0x80) {
      break;
    }
  }
  console.log(`Boot + B took ${totalSteps.toLocaleString()} Z80 instructions (${Date.now() - startTime} ms in Node)`);
  const screenText = Array.from({ length: 24 }, (_unused, rowIndex) =>
    ZX81.decode(memory.slice(60000 + rowIndex * 32, 60000 + (rowIndex + 1) * 32)).trimEnd()
  ).join('\n').trim();
  console.log('Boot + B screen:\n' + screenText);

  const expectedImage = new Uint8Array(KERNEL_CAPACITY);
  expectedImage.set(secondPass.code, 0);
  const guestBuilt = memory.slice(0x2000, 0x2000 + KERNEL_CAPACITY);
  for (let byteOffset = 0; byteOffset < KERNEL_CAPACITY; byteOffset++) {
    if (guestBuilt[byteOffset] !== expectedImage[byteOffset]) {
      throw new Error(`Self-hosting mismatch at +0x${byteOffset.toString(16)}: guest=0x${guestBuilt[byteOffset].toString(16)} host=0x${expectedImage[byteOffset].toString(16)}`);
    }
  }
  console.log('Self-hosting check passed: guest Z80 compiler reproduced all 6144 bytes identically!');

  const asmText = formatMinimalOsAsm(secondPass.code, sysText, APP_SOURCE);
  const assembled = new Z80Assembler().assemble(asmText);
  assert.ok(assembled.success, JSON.stringify(assembled.errors));
  const checkMem = new Uint8Array(65536);
  Z80Assembler.loadOpcodesIntoMemory(checkMem, assembled.instructionDetails);
  assert.deepEqual(checkMem.slice(0, secondPass.code.length), secondPass.code);
  assert.deepEqual(checkMem.slice(SYSTEM_SRC_ADDR, SYSTEM_SRC_ADDR + sysBytes.length), sysBytes);
  assert.deepEqual(checkMem.slice(APP_SRC_ADDR, APP_SRC_ADDR + appBytes.length), appBytes);

  const jsFileContent = [
    '// Generated by build_minimal_os_node.js. Re-run `node build_minimal_os_node.js` after changing source.',
    'const MINIMAL_OS_ASM = ' + JSON.stringify(asmText) + ';',
    '',
    "if (typeof window !== 'undefined') window.MINIMAL_OS_ASM = MINIMAL_OS_ASM;",
    "if (typeof module !== 'undefined' && module.exports) module.exports = MINIMAL_OS_ASM;",
    '',
  ].join('\n');
  const outPath = path.join(__dirname, 'minimal_os_asm.js');
  fs.writeFileSync(outPath, jsFileContent, 'utf8');
  console.log(`Wrote ${outPath} (${asmText.split('\n').length} assembly lines, ${jsFileContent.length} bytes)`);
  return { asmText, codeBytes: secondPass.code.length, sysBytes: sysBytes.length, appBytes: appBytes.length };
}

function formatSourceDbLines(text) {
  const lines = text.replace(/\n$/, '').split('\n');
  const out = lines.map(line => `    DB "${line.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}\\n"`);
  out.push('    DB $FF');
  return out.join('\n');
}

function formatMinimalOsAsm(code, sysText, appText) {
  const codeLines = [];
  for (let offset = 0; offset < code.length; offset += 16) {
    const slice = Array.from(code.slice(offset, offset + 16), byteVal => '$' + byteVal.toString(16).padStart(2, '0').toUpperCase());
    codeLines.push('    DB ' + slice.join(','));
  }
  return [
    `; Minimal Self-Hosting OS for Sinclaude (${code.length}-byte Z80 kernel, 64K RAM)`,
    '; Self-hosting native Z80 compiler, line editor, and 4-slot 60Hz preemptive scheduler.',
    ';',
    '; Quick start (click screen or hover execution area to type):',
    ';   X then 1 Enter, then X then 2 Enter -> runs APP twice concurrently on rows 1 & 2!',
    ';   B -> rebuild kernel in RAM   T -> 60Hz preemption test   M -> memory/stack probe',
    ';   S / A -> select SYSTEM / APP   L -> list   R -> replace/delete   I -> insert',
    ';   W then Y -> install rebuilt kernel   Q -> reboot into installed kernel',
    '',
    'ORG $0000',
    ...codeLines,
    '',
    '; Self-hosting SYSTEM source (ZX81 encoding, $76 newline, $FF terminator)',
    'ORG $4000',
    formatSourceDbLines(sysText),
    '',
    '; Parameterized counter APP source (counts 1..10000 on row ARG)',
    'ORG $8000',
    formatSourceDbLines(appText),
    '',
  ].join('\n');
}

module.exports = { generate, buildSystemSource, compileSystem, APP_SOURCE };

if (require.main === module) generate();
